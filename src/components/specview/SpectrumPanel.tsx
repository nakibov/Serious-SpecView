import { useEffect, useRef, useState } from "react";
import type { Channels, Sample, StitchMark, YScale } from "@/lib/specview/types.ts";
import { drawSpectrum } from "@/lib/specview/draw-spectrum.ts";
import type { SpectrumFrame, SpectrumSeries } from "@/lib/specview/draw-spectrum.ts";
import { downloadBlob, formatSci, imageFilename, parseLooseNumber } from "@/lib/specview/format.ts";
import { umToWavenumber } from "@/lib/specview/scale.ts";

const SCALES: Array<{ id: YScale; label: string; hint: string }> = [
  { id: "linear", label: "линейная", hint: "F, включая отрицательные" },
  { id: "ln", label: "ln", hint: "натуральный логарифм, F ≤ 0 пропускается" },
  { id: "log", label: "log", hint: "десятичный логарифм, F ≤ 0 пропускается" },
];

type AxisWindow = { min: number; max: number };

function nearest(samples: Sample[], wave: number): Sample | null {
  let best: Sample | null = null;
  let dist = Infinity;
  for (const sample of samples) {
    const d = Math.abs(sample.wave - wave);
    if (d < dist) {
      dist = d;
      best = sample;
    }
  }
  return best;
}

function wheelPixels(event: WheelEvent): { dx: number; dy: number } {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 800 : 1;
  return { dx: event.deltaX * unit, dy: event.deltaY * unit };
}

function clampSpan(min: number, max: number, lo: number, hi: number): AxisWindow {
  let nMin = min;
  let nMax = max;
  if (nMax - nMin >= hi - lo) return { min: lo, max: hi };
  if (nMin < lo) {
    nMax += lo - nMin;
    nMin = lo;
  }
  if (nMax > hi) {
    nMin -= nMax - hi;
    nMax = hi;
  }
  return { min: nMin, max: nMax };
}

export function SpectrumPanel({
  series,
  yScale,
  onYScale,
  channels,
  onToggle,
  target,
}: {
  series: Array<SpectrumSeries & { stitches?: StitchMark[] }>;
  yScale: YScale;
  onYScale: (scale: YScale) => void;
  channels: Channels;
  onToggle: (channel: 1 | 2 | 3 | 4) => void;
  target: string;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<SpectrumFrame | null>(null);
  const [xWindow, setXWindow] = useState<AxisWindow | null>(null);
  const [yWindow, setYWindow] = useState<AxisWindow | null>(null);
  const [xMinText, setXMinText] = useState("");
  const [xMaxText, setXMaxText] = useState("");
  const [yMinText, setYMinText] = useState("");
  const [yMaxText, setYMaxText] = useState("");
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const drag = useRef<{ x: number; y: number; xWindow: AxisWindow; yWindow: AxisWindow } | null>(null);
  const rangeFocus = useRef(false);

  useEffect(() => {
    setYWindow(null);
  }, [yScale]);

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const paint = () => {
      const frame = drawSpectrum(canvas, {
        width: box.clientWidth,
        height: box.clientHeight,
        dpr: Math.max(2, window.devicePixelRatio || 1),
        series,
        yScale,
        xWindow: xWindow ? { xMin: xWindow.min, xMax: xWindow.max } : null,
        yWindow: yWindow ? { yMin: yWindow.min, yMax: yWindow.max } : null,
        hoverWave: hover,
      });
      frameRef.current = frame;
      if (frame && !rangeFocus.current) {
        setXMinText(frame.xMin.toFixed(4));
        setXMaxText(frame.xMax.toFixed(4));
        setYMinText(frame.yMin.toPrecision(6));
        setYMaxText(frame.yMax.toPrecision(6));
      }
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(box);
    return () => observer.disconnect();
  }, [series, yScale, xWindow, yWindow, hover]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      const frame = frameRef.current;
      if (!frame) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const { plot, xMin, xMax, yMin, yMax } = frame;
      if (mx < plot.l || mx > plot.l + plot.w || my < plot.t || my > plot.t + plot.h) return;

      const { dx, dy } = wheelPixels(event);
      const pinch = event.ctrlKey || event.metaKey;
      const mouseWheel = !pinch && event.deltaMode !== 0;
      const coarsePixelWheel = !pinch && event.deltaMode === 0 && Math.abs(dx) < 0.5 && Math.abs(dy) >= 40;
      const fullX = series.flatMap((s) => s.samples.map((sample) => sample.wave));
      if (fullX.length === 0) return;
      const xLo = Math.min(...fullX);
      const xHi = Math.max(...fullX);

      if (pinch || mouseWheel || coarsePixelWheel) {
        const fracX = (mx - plot.l) / plot.w;
        const anchorX = xMin + fracX * (xMax - xMin);
        const intensity = pinch ? 0.01 : 0.0018;
        const factor = Math.exp(dy * intensity);
        const span = Math.max((xMax - xMin) * factor, (xMax - xMin) * 0.02);
        const nextX = clampSpan(anchorX - fracX * span, anchorX - fracX * span + span, xLo, xHi);
        setXWindow(nextX.max - nextX.min >= xHi - xLo ? null : nextX);

        if (yWindow || pinch) {
          const fracY = (my - plot.t) / plot.h;
          const anchorY = yMax - fracY * (yMax - yMin);
          const ySpan = Math.max((yMax - yMin) * factor, (yMax - yMin) * 0.02);
          setYWindow({ min: anchorY - (1 - fracY) * ySpan, max: anchorY + fracY * ySpan });
        }
        return;
      }

      const xShift = ((dx !== 0 ? dx : dy) / plot.w) * (xMax - xMin);
      const nextX = clampSpan(xMin + xShift, xMax + xShift, xLo, xHi);
      setXWindow(nextX);
      if (yWindow) {
        const yShift = (dy / plot.h) * (yMax - yMin);
        setYWindow({ min: yMin + yShift, max: yMax + yShift });
      }
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [series, yWindow]);

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    if (mx < frame.plot.l || mx > frame.plot.l + frame.plot.w) return;
    if (my < frame.plot.t || my > frame.plot.t + frame.plot.h) return;
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      xWindow: { min: frame.xMin, max: frame.xMax },
      yWindow: { min: frame.yMin, max: frame.yMax },
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const frame = frameRef.current;
    const rect = event.currentTarget.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    if (drag.current && frame) {
      const dx = event.clientX - drag.current.x;
      const dy = event.clientY - drag.current.y;
      const xSpan = drag.current.xWindow.max - drag.current.xWindow.min;
      const xShift = (-dx / frame.plot.w) * xSpan;
      setXWindow({
        min: drag.current.xWindow.min + xShift,
        max: drag.current.xWindow.max + xShift,
      });
      if (yWindow) {
        const ySpan = drag.current.yWindow.max - drag.current.yWindow.min;
        const yShift = (dy / frame.plot.h) * ySpan;
        setYWindow({
          min: drag.current.yWindow.min + yShift,
          max: drag.current.yWindow.max + yShift,
        });
      }
    }
    if (!frame || mx < frame.plot.l || mx > frame.plot.l + frame.plot.w) {
      setHover(null);
      setTip(null);
      return;
    }
    const wave = frame.xMin + ((mx - frame.plot.l) / frame.plot.w) * (frame.xMax - frame.xMin);
    setHover(wave);
    const selected = series.find((s) => s.selected) ?? series[0];
    const sample = selected ? nearest(selected.samples, wave) : null;
    if (!sample) {
      setTip(null);
      return;
    }
    const flux = Number.isFinite(sample.flux) ? `${formatSci(sample.flux, 4)} Jy` : "нет значения";
    setTip({
      x: Math.min(mx + 12, rect.width - 180),
      y: Math.max(8, my - 48),
      text: `${sample.wave.toFixed(4)} мкм · ${umToWavenumber(sample.wave).toFixed(1)} см⁻¹\n${flux} · ${sample.band}`,
    });
  }

  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  function applyManualRange() {
    const xMin = parseLooseNumber(xMinText);
    const xMax = parseLooseNumber(xMaxText);
    const yMin = parseLooseNumber(yMinText);
    const yMax = parseLooseNumber(yMaxText);
    if (xMin !== null && xMax !== null && xMax > xMin) setXWindow({ min: xMin, max: xMax });
    if (yMin !== null && yMax !== null && yMax > yMin) setYWindow({ min: yMin, max: yMax });
  }

  function resetRange() {
    setXWindow(null);
    setYWindow(null);
  }

  function save() {
    const canvas = document.createElement("canvas");
    drawSpectrum(canvas, {
      width: 1400,
      height: 780,
      dpr: 2,
      series,
      yScale,
      xWindow: xWindow ? { xMin: xWindow.min, xMax: xWindow.max } : null,
      yWindow: yWindow ? { yMin: yWindow.min, yMax: yWindow.max } : null,
      title: `${target} · ${SCALES.find((s) => s.id === yScale)?.label ?? yScale}`,
    });
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, imageFilename(target, "spectrum"));
    });
  }

  return (
    <section className="panel spectrum-panel min-h-0">
      <header className="flex flex-wrap items-end justify-between gap-2 px-3 pt-2 pb-1">
        <div>
          <h2 className="font-serif text-lg">Спектр</h2>
          <p className="narrow-only text-sm text-muted">
            Каналы ch1 и ch2 включены сразу. Щипок и колесо приближают, два пальца и перетаскивание
            сдвигают оси. Вертикальные штрихи — места сшивки подканалов.
          </p>
        </div>
        <button type="button" className="btn" onClick={save} disabled={series.length === 0}>
          Сохранить картинку
        </button>
      </header>
      <div className="flex flex-wrap gap-2 px-3">
        {([1, 2, 3, 4] as const).map((channel) => (
          <button
            key={channel}
            type="button"
            className={channels[channel] ? "btn btn-primary" : "btn"}
            aria-pressed={channels[channel]}
            onClick={() => onToggle(channel)}
          >
            ch{channel}
            {channel >= 3 ? " · добавить" : ""}
          </button>
        ))}
        <span className="mx-1 hidden h-11 w-px bg-line sm:block" />
        {SCALES.map((scale) => (
          <button
            key={scale.id}
            type="button"
            className={yScale === scale.id ? "btn btn-primary" : "btn"}
            aria-pressed={yScale === scale.id}
            title={scale.hint}
            onClick={() => onYScale(scale.id)}
          >
            {scale.label}
          </button>
        ))}
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 px-3 xl:grid-cols-5">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-muted">X min, мкм</span>
          <input
            className="field"
            inputMode="decimal"
            value={xMinText}
            onFocus={() => {
              rangeFocus.current = true;
            }}
            onChange={(event) => setXMinText(event.target.value)}
            onBlur={() => {
              rangeFocus.current = false;
              applyManualRange();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") (event.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-muted">X max, мкм</span>
          <input
            className="field"
            inputMode="decimal"
            value={xMaxText}
            onFocus={() => {
              rangeFocus.current = true;
            }}
            onChange={(event) => setXMaxText(event.target.value)}
            onBlur={() => {
              rangeFocus.current = false;
              applyManualRange();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") (event.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-muted">Y min</span>
          <input
            className="field"
            inputMode="decimal"
            value={yMinText}
            onFocus={() => {
              rangeFocus.current = true;
            }}
            onChange={(event) => setYMinText(event.target.value)}
            onBlur={() => {
              rangeFocus.current = false;
              applyManualRange();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") (event.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span className="text-muted">Y max</span>
          <input
            className="field"
            inputMode="decimal"
            value={yMaxText}
            onFocus={() => {
              rangeFocus.current = true;
            }}
            onChange={(event) => setYMaxText(event.target.value)}
            onBlur={() => {
              rangeFocus.current = false;
              applyManualRange();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") (event.target as HTMLInputElement).blur();
            }}
          />
        </label>
        <div className="flex items-end">
          <button type="button" className="btn w-full" onClick={resetRange}>
            Авто / сброс
          </button>
        </div>
      </div>
      <p className="narrow-only px-3 pt-2 text-sm text-muted">{SCALES.find((scale) => scale.id === yScale)?.hint}</p>
      <div className="flex min-h-0 flex-1 flex-col p-3 pt-2">
        <div ref={boxRef} className="spectrum-plot relative bg-plot">
          <canvas
            ref={canvasRef}
            className="h-full w-full touch-none"
            aria-label="Сшитый спектр"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={resetRange}
          />
          {tip ? (
            <div
              className="pointer-events-none absolute bg-ink px-2 py-1 text-xs whitespace-pre text-plot"
              style={{ left: tip.x, top: tip.y }}
            >
              {tip.text}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import type { Channels, Sample, YScale } from "@/lib/specview/types.ts";
import { drawSpectrum } from "@/lib/specview/draw-spectrum.ts";
import type { SpectrumFrame, SpectrumSeries } from "@/lib/specview/draw-spectrum.ts";
import { downloadBlob, formatSci, imageFilename } from "@/lib/specview/format.ts";
import { umToWavenumber } from "@/lib/specview/scale.ts";

const SCALES: Array<{ id: YScale; label: string; hint: string }> = [
  { id: "linear", label: "линейная", hint: "F, включая отрицательные" },
  { id: "ln", label: "ln", hint: "натуральный логарифм, F ≤ 0 пропускается" },
  { id: "logit", label: "logit", hint: "ln(F/(1−F)), только 0 < F < 1" },
];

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

export function SpectrumPanel({
  series,
  yScale,
  onYScale,
  channels,
  onToggle,
  target,
  scaleNote,
}: {
  series: SpectrumSeries[];
  yScale: YScale;
  onYScale: (scale: YScale) => void;
  channels: Channels;
  onToggle: (channel: 1 | 2 | 3 | 4) => void;
  target: string;
  scaleNote: string | null;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<SpectrumFrame | null>(null);
  const [xWindow, setXWindow] = useState<{ xMin: number; xMax: number } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const drag = useRef<{ x: number; xMin: number; xMax: number } | null>(null);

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
        xWindow,
        hoverWave: hover,
      });
      frameRef.current = frame;
    };
    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(box);
    return () => observer.disconnect();
  }, [series, yScale, xWindow, hover]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      const frame = frameRef.current;
      if (!frame) return;
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const { plot, xMin, xMax } = frame;
      if (mx < plot.l || mx > plot.l + plot.w) return;
      const frac = (mx - plot.l) / plot.w;
      const x = xMin + frac * (xMax - xMin);
      const factor = event.deltaY > 0 ? 1.25 : 0.8;
      const span = Math.max((xMax - xMin) * factor, (xMax - xMin) * 0.02);
      let nMin = x - frac * span;
      let nMax = nMin + span;
      const full = series.flatMap((s) => s.samples.map((sample) => sample.wave));
      if (full.length === 0) return;
      const lo = Math.min(...full);
      const hi = Math.max(...full);
      if (nMax - nMin >= hi - lo) {
        setXWindow(null);
        return;
      }
      if (nMin < lo) {
        nMax += lo - nMin;
        nMin = lo;
      }
      if (nMax > hi) {
        nMin -= nMax - hi;
        nMax = hi;
      }
      setXWindow({ xMin: nMin, xMax: nMax });
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [series]);

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    if (mx < frame.plot.l || mx > frame.plot.l + frame.plot.w) return;
    drag.current = { x: event.clientX, xMin: frame.xMin, xMax: frame.xMax };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    const frame = frameRef.current;
    const rect = event.currentTarget.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;
    if (drag.current && frame) {
      const dx = event.clientX - drag.current.x;
      const span = drag.current.xMax - drag.current.xMin;
      const shift = (-dx / frame.plot.w) * span;
      setXWindow({ xMin: drag.current.xMin + shift, xMax: drag.current.xMax + shift });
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

  function save() {
    const canvas = document.createElement("canvas");
    drawSpectrum(canvas, {
      width: 1400,
      height: 780,
      dpr: 2,
      series,
      yScale,
      xWindow,
      title: `${target} · ${SCALES.find((s) => s.id === yScale)?.label ?? yScale}`,
    });
    canvas.toBlob((blob) => {
      if (blob) downloadBlob(blob, imageFilename(target, "spectrum"));
    });
  }

  return (
    <section className="panel">
      <header className="flex flex-wrap items-end justify-between gap-3 p-4">
        <div>
          <h2 className="font-serif text-xl">Спектр</h2>
          <p className="text-sm text-muted">
            Каналы ch1 и ch2 включены сразу. Колесо мыши приближает, перетаскивание сдвигает ось.
          </p>
        </div>
        <button type="button" className="btn" onClick={save} disabled={series.length === 0}>
          Сохранить картинку
        </button>
      </header>
      <div className="flex flex-wrap gap-2 px-4">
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
      <p className="px-4 pt-2 text-sm text-muted">
        {SCALES.find((scale) => scale.id === yScale)?.hint}
        {scaleNote ? ` · ${scaleNote}` : ""}
      </p>
      <div className="p-4">
        <div ref={boxRef} className="relative h-96 bg-plot">
          <canvas
            ref={canvasRef}
            className="h-full w-full touch-none"
            aria-label="Сшитый спектр"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onDoubleClick={() => setXWindow(null)}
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

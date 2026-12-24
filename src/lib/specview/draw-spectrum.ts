import type { Sample, StitchMark, YScale } from "./types.ts";
import { classifyGap, transformY } from "./scale.ts";
import { formatTick, niceTicks } from "./format.ts";

export type SpectrumSeries = {
  id: string;
  label: string;
  samples: Sample[];
  selected: boolean;
  stitches?: StitchMark[];
};

export type PlotBox = { l: number; r: number; t: number; b: number; w: number; h: number };

export type SpectrumFrame = {
  plot: PlotBox;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
};

const STYLES = [
  { color: "#8a4b12", dash: [] as number[] },
  { color: "#1c1814", dash: [5, 4] },
  { color: "#8a4b12", dash: [2, 3] },
  { color: "#1c1814", dash: [1, 3] },
];

function theme(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

export function spectrumBounds(series: SpectrumSeries[]): { xMin: number; xMax: number } | null {
  let xMin = Number.POSITIVE_INFINITY;
  let xMax = Number.NEGATIVE_INFINITY;
  for (const s of series) {
    for (const sample of s.samples) {
      if (!Number.isFinite(sample.wave)) continue;
      if (sample.wave < xMin) xMin = sample.wave;
      if (sample.wave > xMax) xMax = sample.wave;
    }
  }
  if (!(xMax > xMin)) return null;
  return { xMin, xMax };
}

function yRange(
  series: SpectrumSeries[],
  yScale: YScale,
  xMin: number,
  xMax: number,
): { yMin: number; yMax: number } | null {
  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;
  for (const s of series) {
    for (const sample of s.samples) {
      if (sample.wave < xMin || sample.wave > xMax) continue;
      const y = transformY(sample.flux, yScale);
      if (y === null) continue;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) return null;
  if (yMax === yMin) {
    yMin -= 0.5;
    yMax += 0.5;
  } else {
    const pad = (yMax - yMin) * 0.08;
    yMin -= pad;
    yMax += pad;
  }
  return { yMin, yMax };
}

function yTitle(scale: YScale): string {
  if (scale === "linear") return "Плотность потока (Jy)";
  if (scale === "ln") return "ln(F / Jy)";
  return "log10(F / Jy)";
}

function stitchMarks(series: SpectrumSeries[]): StitchMark[] {
  const selected = series.find((item) => item.selected) ?? series[0];
  if (selected?.stitches && selected.stitches.length > 0) return selected.stitches;
  const samples = selected?.samples ?? [];
  const marks: StitchMark[] = [];
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].band !== samples[i - 1].band) {
      marks.push({ wave: samples[i].wave, left: samples[i - 1].band, right: samples[i].band });
    }
  }
  return marks;
}

export function drawSpectrum(
  canvas: HTMLCanvasElement,
  opts: {
    width: number;
    height: number;
    dpr?: number;
    series: SpectrumSeries[];
    yScale: YScale;
    xWindow: { xMin: number; xMax: number } | null;
    yWindow?: { yMin: number; yMax: number } | null;
    hoverWave?: number | null;
    title?: string;
  },
): SpectrumFrame | null {
  const dpr = opts.dpr ?? 2;
  const width = Math.max(10, opts.width);
  const height = Math.max(10, opts.height);
  canvas.width = Math.floor(width * dpr);
  canvas.height = Math.floor(height * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const paper = theme("--color-plot", "#ffffff");
  const ink = theme("--color-ink", "#1c1814");
  const brass = theme("--color-brass", "#9a5b1a");
  const muted = theme("--color-muted", "#5c564c");

  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, width, height);

  const plot: PlotBox = {
    l: 68,
    r: 18,
    t: opts.title ? 36 : 18,
    b: 46,
    w: 0,
    h: 0,
  };
  plot.w = width - plot.l - plot.r;
  plot.h = height - plot.t - plot.b;
  if (plot.w < 20 || plot.h < 20) return null;

  const full = spectrumBounds(opts.series);
  if (!full) {
    ctx.fillStyle = ink;
    ctx.font = "15px 'Source Sans 3', sans-serif";
    ctx.fillText("Нет спектра — поставьте апертуру или включите канал", plot.l, plot.t + 28);
    return null;
  }
  let xMin = opts.xWindow?.xMin ?? full.xMin;
  let xMax = opts.xWindow?.xMax ?? full.xMax;
  if (!(xMax > xMin)) {
    xMin = full.xMin;
    xMax = full.xMax;
  }
  const autoY = yRange(opts.series, opts.yScale, xMin, xMax);
  const yr =
    opts.yWindow && opts.yWindow.yMax > opts.yWindow.yMin
      ? { yMin: opts.yWindow.yMin, yMax: opts.yWindow.yMax }
      : autoY;

  ctx.save();
  ctx.beginPath();
  ctx.rect(plot.l, plot.t, plot.w, plot.h);
  ctx.clip();

  const xOf = (wave: number) => plot.l + ((wave - xMin) / (xMax - xMin)) * plot.w;
  const yOf = (y: number) =>
    yr ? plot.t + ((yr.yMax - y) / (yr.yMax - yr.yMin)) * plot.h : plot.t + plot.h / 2;

  if (yr) {
    for (const s of opts.series) {
      const samples = s.samples;
      for (let i = 0; i < samples.length; i++) {
        const gap = classifyGap(samples[i].flux, opts.yScale);
        if (!gap) continue;
        const prev = i > 0 ? samples[i - 1].wave : samples[i].wave;
        const next = i + 1 < samples.length ? samples[i + 1].wave : samples[i].wave;
        const left = i === 0 ? samples[i].wave - (next - samples[i].wave) / 2 : (prev + samples[i].wave) / 2;
        const right =
          i === samples.length - 1
            ? samples[i].wave + (samples[i].wave - prev) / 2
            : (samples[i].wave + next) / 2;
        const x0 = xOf(left);
        const x1 = xOf(right);
        if (x1 < plot.l || x0 > plot.l + plot.w) continue;
        if (gap === "nonpositive") ctx.fillStyle = "rgba(154, 91, 26, 0.16)";
        else ctx.fillStyle = "rgba(28, 24, 20, 0.06)";
        ctx.fillRect(x0, plot.t, Math.max(1, x1 - x0), plot.h);
      }
    }

    ctx.strokeStyle = "rgba(28, 24, 20, 0.12)";
    ctx.lineWidth = 1;
    for (const tick of niceTicks(xMin, xMax, 7)) {
      const x = xOf(tick);
      ctx.beginPath();
      ctx.moveTo(x, plot.t);
      ctx.lineTo(x, plot.t + plot.h);
      ctx.stroke();
    }
    for (const tick of niceTicks(yr.yMin, yr.yMax, 6)) {
      const y = yOf(tick);
      ctx.beginPath();
      ctx.moveTo(plot.l, y);
      ctx.lineTo(plot.l + plot.w, y);
      ctx.stroke();
    }
    if (opts.yScale === "linear" && yr.yMin < 0 && yr.yMax > 0) {
      ctx.strokeStyle = brass;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plot.l, yOf(0));
      ctx.lineTo(plot.l + plot.w, yOf(0));
      ctx.stroke();
    }

    const marks = stitchMarks(opts.series);
    ctx.strokeStyle = "rgba(92, 86, 76, 0.55)";
    ctx.fillStyle = muted;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.font = "10px 'Source Sans 3', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    for (const mark of marks) {
      if (mark.wave < xMin || mark.wave > xMax) continue;
      const x = xOf(mark.wave);
      ctx.beginPath();
      ctx.moveTo(x, plot.t);
      ctx.lineTo(x, plot.t + plot.h);
      ctx.stroke();
      const label = mark.right;
      if (plot.w > 420 && x + 4 + ctx.measureText(label).width < plot.l + plot.w) {
        ctx.setLineDash([]);
        ctx.fillText(label, x + 4, plot.t + 4);
        ctx.setLineDash([3, 4]);
      }
    }
    ctx.setLineDash([]);

    const ordered = [...opts.series].sort((a, b) => Number(a.selected) - Number(b.selected));
    ordered.forEach((s, seriesIndex) => {
      const style = s.selected
        ? { color: ink, dash: [] as number[] }
        : STYLES[seriesIndex % STYLES.length];
      ctx.strokeStyle = style.color;
      ctx.lineWidth = s.selected ? 1.7 : 1.15;
      ctx.setLineDash(style.dash);
      ctx.beginPath();
      let pen = false;
      const samples = s.samples;
      for (let i = 0; i < samples.length; i++) {
        if (i > 0 && samples[i].band !== samples[i - 1].band) pen = false;
        const yv = transformY(samples[i].flux, opts.yScale);
        if (yv === null) {
          pen = false;
          continue;
        }
        const samePrev = i > 0 && samples[i - 1].band === samples[i].band;
        const sameNext = i + 1 < samples.length && samples[i + 1].band === samples[i].band;
        const prevW = samePrev ? samples[i - 1].wave : samples[i].wave;
        const nextW = sameNext ? samples[i + 1].wave : samples[i].wave;
        const step = sameNext
          ? (nextW - samples[i].wave) / 2
          : samePrev
            ? (samples[i].wave - prevW) / 2
            : 0;
        const left = samePrev ? (prevW + samples[i].wave) / 2 : samples[i].wave - step;
        const right = sameNext ? (samples[i].wave + nextW) / 2 : samples[i].wave + step;
        const y = yOf(yv);
        const x0 = xOf(left);
        const x1 = xOf(right);
        if (!pen) ctx.moveTo(x0, y);
        else ctx.lineTo(x0, y);
        ctx.lineTo(x1, y);
        pen = true;
      }
      ctx.stroke();
      ctx.setLineDash([]);
    });
  }

  if (opts.hoverWave !== null && opts.hoverWave !== undefined) {
    const x = xOf(opts.hoverWave);
    if (x >= plot.l && x <= plot.l + plot.w) {
      ctx.strokeStyle = brass;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, plot.t);
      ctx.lineTo(x, plot.t + plot.h);
      ctx.stroke();
    }
  }
  ctx.restore();

  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.strokeRect(plot.l + 0.5, plot.t + 0.5, plot.w, plot.h);

  ctx.fillStyle = ink;
  ctx.font = "12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const tick of niceTicks(xMin, xMax, 7)) {
    const x = xOf(tick);
    if (x < plot.l - 1 || x > plot.l + plot.w + 1) continue;
    ctx.fillText(formatTick(tick), x, plot.t + plot.h + 8);
  }
  ctx.save();
  ctx.textAlign = "right";
  ctx.textBaseline = "middle";
  if (yr) {
    for (const tick of niceTicks(yr.yMin, yr.yMax, 6)) {
      ctx.fillText(formatTick(tick), plot.l - 8, yOf(tick));
    }
  }
  ctx.restore();

  ctx.fillStyle = muted;
  ctx.font = "13px 'Source Sans 3', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText("Длина волны (мкм)", plot.l + plot.w / 2, height - 4);

  ctx.save();
  ctx.translate(16, plot.t + plot.h / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = ink;
  ctx.fillText(yTitle(opts.yScale), 0, 0);
  ctx.restore();

  if (!yr) {
    ctx.fillStyle = ink;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = "14px 'Source Sans 3', sans-serif";
    const why =
      opts.yScale === "linear"
        ? "В окне нет чисел"
        : "Нет положительных отсчётов — заливка отмечает пропуски";
    ctx.fillText(why, plot.l + 12, plot.t + 12);
  } else if (opts.yScale !== "linear") {
    ctx.fillStyle = ink;
    ctx.font = "12px 'Source Sans 3', sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("заливка — F ≤ 0, пропуск", plot.l + 8, plot.t + plot.h - 16);
  }

  if (opts.title) {
    ctx.fillStyle = ink;
    ctx.font = "600 15px 'Source Serif 4', Georgia, serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(opts.title, plot.l, 10);
  }

  return {
    plot,
    xMin,
    xMax,
    yMin: yr?.yMin ?? 0,
    yMax: yr?.yMax ?? 1,
  };
}

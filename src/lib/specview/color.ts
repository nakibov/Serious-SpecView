/** Warm black → brass → ivory. Shared by both maps. */
export function heatRgb(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t));
  const stops: Array<[number, number, number, number]> = [
    [0, 22, 16, 12],
    [0.22, 92, 36, 16],
    [0.5, 168, 78, 32],
    [0.78, 224, 161, 90],
    [1, 244, 239, 230],
  ];
  let i = 0;
  while (i < stops.length - 2 && x > stops[i + 1][0]) i++;
  const a = stops[i];
  const b = stops[i + 1];
  const f = (x - a[0]) / (b[0] - a[0] || 1);
  return [
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
    Math.round(a[3] + (b[3] - a[3]) * f),
  ];
}

export function heatCss(): string {
  const parts = [0, 0.22, 0.5, 0.78, 1].map((t) => {
    const [r, g, b] = heatRgb(t);
    return `rgb(${r} ${g} ${b}) ${t * 100}%`;
  });
  return `linear-gradient(to top, ${parts.join(", ")})`;
}

export function percentile(values: ArrayLike<number>, p: number): number {
  const arr: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isFinite(v)) arr.push(v);
  }
  if (arr.length === 0) return Number.NaN;
  arr.sort((a, b) => a - b);
  const idx = (arr.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return arr[lo];
  const f = idx - lo;
  return arr[lo] * (1 - f) + arr[hi] * f;
}

export type SliceView = {
  rgba: Uint8ClampedArray;
  lo: number;
  hi: number;
  p95: number;
};

const HOLE: [number, number, number] = [220, 216, 208];

export function colorizeSlice(
  slice: Float32Array,
  mode: "intensity" | "ratio",
): SliceView {
  const p95 = percentile(slice, 0.95);
  const rgba = new Uint8ClampedArray(slice.length * 4);
  const values = new Float64Array(slice.length);
  let finite = 0;
  for (let i = 0; i < slice.length; i++) {
    const v = slice[i];
    let mapped = Number.NaN;
    if (mode === "intensity") {
      if (Number.isFinite(v)) mapped = v;
    } else if (Number.isFinite(v) && v !== 0 && Number.isFinite(p95)) {
      mapped = p95 / v;
    }
    values[i] = mapped;
    if (Number.isFinite(mapped)) finite++;
  }
  const loP = mode === "intensity" ? 0.02 : 0.05;
  const hiP = mode === "intensity" ? 0.98 : 0.95;
  const finiteVals = new Float64Array(finite);
  let k = 0;
  for (let i = 0; i < values.length; i++) {
    if (Number.isFinite(values[i])) finiteVals[k++] = values[i];
  }
  let lo = percentile(finiteVals, loP);
  let hi = percentile(finiteVals, hiP);
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
    lo = Number.isFinite(lo) ? lo : 0;
    hi = lo + 1;
  }
  const span = hi - lo;
  for (let i = 0; i < slice.length; i++) {
    const o = i * 4;
    const mapped = values[i];
    const rgb = Number.isFinite(mapped) ? heatRgb((mapped - lo) / span) : HOLE;
    rgba[o] = rgb[0];
    rgba[o + 1] = rgb[1];
    rgba[o + 2] = rgb[2];
    rgba[o + 3] = 255;
  }
  return { rgba, lo, hi, p95 };
}

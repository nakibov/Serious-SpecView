import type { Aperture, Sample } from "./types.ts";

export function formatSci(value: number, digits = 3): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs !== 0 && (abs < 0.01 || abs >= 10_000)) return value.toExponential(digits);
  return value.toFixed(digits);
}

export function formatFixed(value: number, digits: number): string {
  if (!Number.isFinite(value)) return "—";
  return value.toFixed(digits);
}

export function parseLooseNumber(text: string): number | null {
  const n = Number(text.trim().replace(/,/g, "."));
  return Number.isFinite(n) ? n : null;
}

function normalizeCoordText(text: string): string {
  return text.trim().replace(/,/g, ".");
}

/** Sexagesimal `aa:mm:ss` or `aa:mm` in the leading unit (hours or degrees). */
function parseSexagesimal(text: string): number | null {
  const raw = normalizeCoordText(text);
  if (!raw.includes(":")) return null;
  const sign = raw.startsWith("-") ? -1 : 1;
  const parts = raw.replace(/^[+-]/, "").split(":").map((part) => Number(part.trim()));
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !Number.isFinite(part))) return null;
  const [a, b, c = 0] = parts;
  if (a < 0 || b < 0 || b >= 60 || c < 0 || c >= 60) return null;
  return sign * (a + b / 60 + c / 3600);
}

function inRaRange(ra: number): boolean {
  return ra >= 0 && ra < 360;
}

function inDecRange(dec: number): boolean {
  return dec >= -90 && dec <= 90;
}

/**
 * RA in degrees. Sexagesimal `hh:mm:ss` (hours in `[0, 24)`) is multiplied by 15.
 * A plain number without `:` is already degrees in `[0, 360)`.
 */
export function parseRa(text: string): number | null {
  const raw = normalizeCoordText(text);
  if (!raw) return null;
  if (!raw.includes(":")) {
    const decimal = Number(raw);
    return Number.isFinite(decimal) && inRaRange(decimal) ? decimal : null;
  }
  if (raw.startsWith("-")) return null;
  const hours = parseSexagesimal(raw);
  if (hours === null || hours < 0 || hours >= 24) return null;
  const ra = hours * 15;
  return inRaRange(ra) ? ra : null;
}

/**
 * Dec in degrees. Sexagesimal `±dd:mm:ss` stays in degrees.
 * A plain number without `:` is already degrees in `[-90, 90]`.
 */
export function parseDec(text: string): number | null {
  const raw = normalizeCoordText(text);
  if (!raw) return null;
  if (!raw.includes(":")) {
    const decimal = Number(raw);
    return Number.isFinite(decimal) && inDecRange(decimal) ? decimal : null;
  }
  const dec = parseSexagesimal(raw);
  if (dec === null || !inDecRange(dec)) return null;
  return dec;
}

export type ApertureLine =
  | { ok: true; ra: number; dec: number; diameter: number }
  | { ok: false; error: string };

/** One line: `RA Dec Диаметр('')`, tokens separated by spaces or tabs. */
export function parseApertureLine(text: string): ApertureLine {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length !== 3) {
    return {
      ok: false,
      error: "Нужны RA, Dec и диаметр через пробел или табуляцию. Пример: 20:14:26.07 +41:13:32.3 0.60",
    };
  }
  const ra = parseRa(tokens[0]);
  if (ra === null) {
    return {
      ok: false,
      error: "Не удалось разобрать RA. Часы чч:мм:сс в [0, 24) или градусы в [0, 360). Пример: 20:14:26.07 или 303.608625",
    };
  }
  const dec = parseDec(tokens[1]);
  if (dec === null) {
    return {
      ok: false,
      error: "Не удалось разобрать Dec. Градусы ±дд:мм:сс или десятичные в [−90, 90]. Пример: +41:13:32.3 или 41.225639",
    };
  }
  const diameter = parseLooseNumber(tokens[2]);
  if (diameter === null || diameter <= 0) {
    return { ok: false, error: "Диаметр должен быть числом больше нуля, в секундах дуги." };
  }
  return { ok: true, ra, dec, diameter };
}

export function sanitizeToken(value: string): string {
  const cleaned = value.trim().replace(/[^\w.+-]+/g, "_");
  return cleaned.replace(/^_+|_+$/g, "") || "object";
}

export function diameterArcsec(ap: Pick<Aperture, "rOut">): number {
  return ap.rOut * 2;
}

export function spectrumFilename(target: string, ap: Pick<Aperture, "ra" | "dec" | "rOut">): string {
  return `Preview_${sanitizeToken(target)}_${ap.ra.toFixed(6)}_${ap.dec.toFixed(6)}_${diameterArcsec(ap).toFixed(3)}arcsec.csv`;
}

export function paramsFilename(target: string, ap: Pick<Aperture, "ra" | "dec" | "rOut">): string {
  return `Preview_${sanitizeToken(target)}_${ap.ra.toFixed(6)}_${ap.dec.toFixed(6)}_${diameterArcsec(ap).toFixed(3)}arcsec_aperture.csv`;
}

export function imageFilename(target: string, kind: string, waveUm?: number): string {
  const wave = waveUm === undefined ? "" : `_${waveUm.toFixed(4)}um`;
  return `Preview_${sanitizeToken(target)}_${kind}${wave}.png`;
}

function csvField(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function spectrumCsv(meta: {
  target: string;
  ap: Aperture;
  ch2Scale: number;
  bandNote: string;
  samples: Sample[];
}): string {
  const lines = [
    `# Serious SpecView`,
    `# target=${meta.target}`,
    `# kind=${meta.ap.kind}`,
    `# ra_deg=${meta.ap.ra}`,
    `# dec_deg=${meta.ap.dec}`,
    `# r_out_arcsec=${meta.ap.rOut}`,
    `# r_in_arcsec=${meta.ap.rIn}`,
    `# diameter_arcsec=${diameterArcsec(meta.ap)}`,
    `# ch2_short_scale=${meta.ch2Scale}`,
    `# bands=${meta.bandNote}`,
    `# comment=${meta.ap.comment.replace(/\s+/g, " ").trim()}`,
    `# wavelength_um,flux_Jy`,
  ];
  for (const s of meta.samples) {
    const flux = Number.isFinite(s.flux) ? s.flux.toString() : "";
    lines.push(`${s.wave.toString()},${flux}`);
  }
  return `${lines.join("\n")}\n`;
}

export function paramsCsv(meta: {
  target: string;
  ap: Aperture;
  x: number;
  y: number;
  rOutPx: number;
  rInPx: number;
  band: string;
  waveUm: number;
}): string {
  const rows: Array<[string, string]> = [
    ["target", meta.target],
    ["kind", meta.ap.kind],
    ["ra_deg", String(meta.ap.ra)],
    ["dec_deg", String(meta.ap.dec)],
    ["x_pix_0based", String(meta.x)],
    ["y_pix_0based", String(meta.y)],
    ["r_out_pix", String(meta.rOutPx)],
    ["r_in_pix", String(meta.rInPx)],
    ["r_out_arcsec", String(meta.ap.rOut)],
    ["r_in_arcsec", String(meta.ap.rIn)],
    ["diameter_arcsec", String(diameterArcsec(meta.ap))],
    ["map_band", meta.band],
    ["wavelength_um", String(meta.waveUm)],
    ["comment", meta.ap.comment],
  ];
  return `${rows.map(([k, v]) => `${csvField(k)},${csvField(v)}`).join("\n")}\n`;
}

export function downloadText(text: string, filename: string): void {
  downloadBlob(new Blob([text], { type: "text/csv;charset=utf-8" }), filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function niceTicks(min: number, max: number, maxTicks = 6): number[] {
  if (!(max > min) || !Number.isFinite(min) || !Number.isFinite(max)) return [min];
  const span = max - min;
  const rough = span / Math.max(1, maxTicks - 1);
  const exp = Math.floor(Math.log10(rough));
  const base = 10 ** exp;
  const frac = rough / base;
  const nice = frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10;
  const step = nice * base;
  const start = Math.ceil(min / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let x = start; x <= max + step * 1e-6; x += step) {
    ticks.push(Number(x.toPrecision(12)));
    if (ticks.length > 24) break;
  }
  return ticks;
}

export function formatTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  const abs = Math.abs(value);
  if (abs !== 0 && (abs < 0.001 || abs >= 10_000)) return value.toExponential(0);
  const digits = abs >= 100 ? 1 : abs >= 10 ? 2 : abs >= 1 ? 2 : 3;
  return String(Number(value.toFixed(digits)));
}

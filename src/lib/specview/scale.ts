import type { YScale } from "./types.ts";

export type GapKind = "missing" | "nonpositive";

/** Natural log or base-10 log. Null = skip the sample and break the line. */
export function transformY(flux: number, scale: YScale): number | null {
  if (!Number.isFinite(flux)) return null;
  if (scale === "linear") return flux;
  if (flux <= 0) return null;
  if (scale === "ln") return Math.log(flux);
  return Math.log10(flux);
}

export function classifyGap(flux: number, scale: YScale): GapKind | null {
  if (!Number.isFinite(flux)) return "missing";
  if (scale === "linear") return null;
  if (flux <= 0) return "nonpositive";
  return null;
}

export function umToWavenumber(um: number): number {
  return 10_000 / um;
}

export function wavenumberToUm(cm: number): number {
  return 10_000 / cm;
}

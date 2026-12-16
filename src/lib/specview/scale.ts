import type { YScale } from "./types.ts";

export type GapKind = "missing" | "nonpositive" | "logit";

/** Natural log, or logit(F) = ln(F / (1 − F)) on (0, 1). Null = skip the sample. */
export function transformY(flux: number, scale: YScale): number | null {
  if (!Number.isFinite(flux)) return null;
  if (scale === "linear") return flux;
  if (flux <= 0) return null;
  if (scale === "ln") return Math.log(flux);
  if (flux >= 1) return null;
  return Math.log(flux / (1 - flux));
}

export function classifyGap(flux: number, scale: YScale): GapKind | null {
  if (!Number.isFinite(flux)) return "missing";
  if (scale === "linear") return null;
  if (flux <= 0) return "nonpositive";
  if (scale === "logit" && flux >= 1) return "logit";
  return null;
}

export function umToWavenumber(um: number): number {
  return 10_000 / um;
}

export function wavenumberToUm(cm: number): number {
  return 10_000 / cm;
}

import type { BandId, BandSpectrum, Sample, Stitched } from "./types.ts";
import { BAND_ORDER } from "./types.ts";

/**
 * Python `for i in range(len): if cond: break` leaves `i` at `len - 1`
 * when the condition never fires on a non-empty array, and at 0 when
 * the array is empty.
 */
function remoteCut(wave: ArrayLike<number>, limit: number | null): number {
  const n = wave.length;
  if (n === 0) return 0;
  let index = 0;
  for (index = 0; index < n; index++) {
    if (limit !== null && wave[index] >= limit) break;
  }
  return index < n ? index : n - 1;
}

function sumOverLength(values: ArrayLike<number>, start: number, end: number): number {
  const n = end - start;
  let sum = 0;
  for (let i = start; i < end; i++) sum += values[i];
  return sum / n;
}

/**
 * Stitch sub-bands the way `remote_x` does:
 * each selected segment is kept up to the first sample of the next
 * selected one, ch4-long is cut at 28.629 μm, and only ch2-short is
 * scaled by `mult2 = lv / rv` from the discarded ch1-long tail and the
 * overlapping start of ch2-short. Means use `sum / length` and keep
 * NaN / Infinity.
 */
export function stitchBands(input: BandSpectrum[]): Stitched {
  const map = new Map<BandId, BandSpectrum>();
  for (const band of input) map.set(band.band, band);
  const bands = BAND_ORDER.map((id) => map.get(id)).filter((b): b is BandSpectrum => !!b);

  const cuts = bands.map((band, i) => {
    const next = bands[i + 1];
    let limit: number | null = null;
    if (next && next.wave.length > 0) limit = next.wave[0];
    if (band.band === "ch4-long") {
      limit = limit === null ? 28.629 : Math.min(limit, 28.629);
    }
    return remoteCut(band.wave, limit);
  });

  let ch2Scale = 1;
  const iLong = bands.findIndex((b) => b.band === "ch1-long");
  const iShort = bands.findIndex((b) => b.band === "ch2-short");
  if (iLong >= 0 && iShort >= 0) {
    const left = bands[iLong];
    const right = bands[iShort];
    const start = cuts[iLong];
    const leftLen = left.flux.length - start;
    const rightLen = Math.min(leftLen, right.flux.length);
    const lv = sumOverLength(left.flux, start, left.flux.length);
    const rv = sumOverLength(right.flux, 0, rightLen);
    ch2Scale = lv / rv;
  }

  const samples: Sample[] = [];
  bands.forEach((band, i) => {
    const scale = band.band === "ch2-short" ? ch2Scale : 1;
    for (let k = 0; k < cuts[i]; k++) {
      samples.push({
        wave: band.wave[k],
        flux: band.flux[k] * scale,
        band: band.band,
      });
    }
  });
  return { samples, ch2Scale };
}

import type { BandId, BandSpectrum, Sample, Stitched, StitchMark } from "./types.ts";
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

/**
 * Stitch sub-bands the way `remote_x` cuts them:
 * each selected segment is kept up to the first sample of the next
 * selected one, and ch4-long is cut at 28.629 μm.
 * Subband scaling is off: every kept sample keeps its extracted flux.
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

  const samples: Sample[] = [];
  const stitches: StitchMark[] = [];
  bands.forEach((band, i) => {
    const start = samples.length;
    for (let k = 0; k < cuts[i]; k++) {
      samples.push({
        wave: band.wave[k],
        flux: band.flux[k],
        band: band.band,
      });
    }
    if (i > 0 && start > 0 && samples.length > start) {
      stitches.push({
        wave: samples[start].wave,
        left: bands[i - 1].band,
        right: band.band,
      });
    }
  });
  return { samples, ch2Scale: 1, stitches };
}

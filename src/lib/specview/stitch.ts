import type { BandId, BandSpectrum, Sample, Stitched } from "./types.ts";
import { BAND_ORDER } from "./types.ts";

/**
 * Stitch sub-bands the way `remote_x` does:
 * each segment is kept up to the first sample of the next one,
 * ch4-long is cut at 28.629 μm,
 * and only ch2-short is scaled by the mean ratio of the discarded
 * ch1-long tail to the overlapping start of ch2-short.
 * Non-finite samples are left out of that mean so a NaN cannot zero the scale.
 */
export function stitchBands(input: BandSpectrum[]): Stitched {
  const map = new Map<BandId, BandSpectrum>();
  for (const band of input) map.set(band.band, band);
  const bands = BAND_ORDER.map((id) => map.get(id)).filter((b): b is BandSpectrum => !!b);

  const cuts = bands.map((band, i) => {
    const next = bands[i + 1];
    let limit = Number.POSITIVE_INFINITY;
    if (next && next.wave.length > 0) limit = next.wave[0];
    if (band.band === "ch4-long") limit = Math.min(limit, 28.629);
    let cut = band.wave.length;
    for (let k = 0; k < band.wave.length; k++) {
      if (band.wave[k] >= limit) {
        cut = k;
        break;
      }
    }
    return cut;
  });

  let ch2Scale = 1;
  const iLong = bands.findIndex((b) => b.band === "ch1-long");
  const iShort = bands.findIndex((b) => b.band === "ch2-short");
  if (iLong >= 0 && iShort === iLong + 1) {
    const left = bands[iLong];
    const right = bands[iShort];
    const start = cuts[iLong];
    const n = left.flux.length - start;
    if (n > 0 && right.flux.length > 0) {
      const m = Math.min(n, right.flux.length);
      let leftSum = 0;
      let leftN = 0;
      let rightSum = 0;
      let rightN = 0;
      for (let i = 0; i < m; i++) {
        const lv = left.flux[start + i];
        const rv = right.flux[i];
        if (Number.isFinite(lv)) {
          leftSum += lv;
          leftN++;
        }
        if (Number.isFinite(rv)) {
          rightSum += rv;
          rightN++;
        }
      }
      if (leftN > 0 && rightN > 0) {
        const lv = leftSum / leftN;
        const rv = rightSum / rightN;
        if (rv !== 0 && Number.isFinite(lv / rv)) ch2Scale = lv / rv;
      }
    }
  }

  const samples: Sample[] = [];
  bands.forEach((band, i) => {
    const scale = band.band === "ch2-short" ? ch2Scale : 1;
    for (let k = 0; k < cuts[i]; k++) {
      const flux = band.flux[k];
      samples.push({
        wave: band.wave[k],
        flux: Number.isFinite(flux) ? flux * scale : Number.NaN,
        band: band.band,
      });
    }
  });
  return { samples, ch2Scale };
}

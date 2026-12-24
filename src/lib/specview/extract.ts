import type { Aperture, BandSpectrum, Channels, Cube } from "./types.ts";
import { bandChannel } from "./types.ts";
import { plateScaleArcsec, skyRadiusToPixels, skyToPixel } from "./wcs.ts";
import { stitchBands } from "./stitch.ts";
import type { Stitched } from "./types.ts";

const cache = new Map<string, Float64Array>();

export function clearExtractionCache(): void {
  cache.clear();
}

function cacheKey(cube: Cube, ap: Pick<Aperture, "ra" | "dec" | "rOut" | "rIn">): string {
  return `${cube.uid}|${ap.ra}|${ap.dec}|${ap.rOut}|${ap.rIn}`;
}

function aperturePixels(
  cube: Cube,
  ap: Pick<Aperture, "ra" | "dec" | "rOut" | "rIn">,
): number[] {
  const center = skyToPixel(cube.wcs, ap.ra, ap.dec);
  const rOut = skyRadiusToPixels(cube.wcs, ap.ra, ap.dec, ap.rOut);
  const rIn = ap.rIn > 0 ? skyRadiusToPixels(cube.wcs, ap.ra, ap.dec, ap.rIn) : 0;
  const inside: number[] = [];
  for (let y = 0; y < cube.ny; y++) {
    for (let x = 0; x < cube.nx; x++) {
      const radius = Math.sqrt((y - center.y) ** 2 + (x - center.x) ** 2);
      if (radius <= rOut && radius >= rIn) inside.push(y * cube.nx + x);
    }
  }
  return inside;
}

/** Center-in-circle pixel mask, nansum of the aperture, × 1e6 × PIXAR_SR → Jy. */
export function extractAperture(
  cube: Cube,
  ap: Pick<Aperture, "ra" | "dec" | "rOut" | "rIn">,
): Float64Array {
  const key = cacheKey(cube, ap);
  const hit = cache.get(key);
  if (hit) return hit;

  const flux = new Float64Array(cube.nwave);
  const nPix = cube.nx * cube.ny;
  const inside = aperturePixels(cube, ap);
  const scale = 1e6 * cube.pixarSr;
  for (let w = 0; w < cube.nwave; w++) {
    const base = w * nPix;
    let sum = 0;
    let any = false;
    for (const p of inside) {
      const v = cube.data[base + p];
      if (!Number.isNaN(v)) {
        sum += v;
        any = true;
      }
    }
    flux[w] = any ? sum * scale : Number.NaN;
  }

  cache.set(key, flux);
  if (cache.size > 500) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  return flux;
}

export function aperturePixelCount(
  cube: Cube,
  ap: Pick<Aperture, "ra" | "dec" | "rOut" | "rIn">,
): number {
  return aperturePixels(cube, ap).length;
}

export function nearestWaveIndex(wave: ArrayLike<number>, um: number): number {
  if (wave.length <= 1) return 0;
  let lo = 0;
  let hi = wave.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (wave[mid] < um) lo = mid;
    else hi = mid;
  }
  return Math.abs(wave[lo] - um) <= Math.abs(wave[hi] - um) ? lo : hi;
}

/** Band that owns this wavelength in the stitch (overlap goes to the later segment). */
export function cubeAtWavelength(cubes: Cube[], um: number): Cube | null {
  if (cubes.length === 0) return null;
  const byStart = [...cubes].sort((a, b) => a.wave[0] - b.wave[0] || a.wave.length - b.wave.length);
  let nearest = byStart[0];
  let nearestD = Number.POSITIVE_INFINITY;
  for (let i = 0; i < byStart.length; i++) {
    const c = byStart[i];
    const start = c.wave[0];
    const end = c.wave[c.wave.length - 1];
    const d = um < start ? start - um : um > end ? um - end : 0;
    if (d < nearestD) {
      nearestD = d;
      nearest = c;
    }
    if (um < start || um > end) continue;
    const next = byStart[i + 1];
    if (next && um >= next.wave[0] && um <= next.wave[next.wave.length - 1]) continue;
    return c;
  }
  return nearest;
}

export function spectrumForAperture(
  cubes: Cube[],
  ap: Pick<Aperture, "ra" | "dec" | "rOut" | "rIn">,
  channels: Channels,
): Stitched {
  const bands: BandSpectrum[] = [];
  for (const cube of cubes) {
    if (!channels[bandChannel(cube.band)]) continue;
    bands.push({
      band: cube.band,
      wave: cube.wave,
      flux: extractAperture(cube, ap),
    });
  }
  return stitchBands(bands);
}

export function apertureGeometry(
  cube: Cube,
  ap: Pick<Aperture, "ra" | "dec" | "rOut" | "rIn">,
): { x: number; y: number; rOutPx: number; rInPx: number; scale: number } {
  const p = skyToPixel(cube.wcs, ap.ra, ap.dec);
  const scale = plateScaleArcsec(cube.wcs);
  return {
    x: p.x,
    y: p.y,
    rOutPx: skyRadiusToPixels(cube.wcs, ap.ra, ap.dec, ap.rOut),
    rInPx: skyRadiusToPixels(cube.wcs, ap.ra, ap.dec, ap.rIn),
    scale,
  };
}

export function sliceAt(cube: Cube, index: number): Float32Array {
  const n = cube.nx * cube.ny;
  return cube.data.subarray(index * n, (index + 1) * n);
}

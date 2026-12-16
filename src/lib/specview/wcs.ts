import type { Wcs } from "./types.ts";

const DEG = Math.PI / 180;

export function plateScaleArcsec(wcs: Wcs): number {
  const det = wcs.cd11 * wcs.cd22 - wcs.cd12 * wcs.cd21;
  return Math.sqrt(Math.abs(det)) * 3600;
}

/** 0-based pixel-center index → ICRS degrees. TAN projection. */
export function pixelToSky(wcs: Wcs, x: number, y: number): { ra: number; dec: number } {
  const dx = x + 1 - wcs.crpix1;
  const dy = y + 1 - wcs.crpix2;
  const xi = (wcs.cd11 * dx + wcs.cd12 * dy) * DEG;
  const eta = (wcs.cd21 * dx + wcs.cd22 * dy) * DEG;
  const ra0 = wcs.crval1 * DEG;
  const dec0 = wcs.crval2 * DEG;
  const sinD0 = Math.sin(dec0);
  const cosD0 = Math.cos(dec0);
  const denom = cosD0 - eta * sinD0;
  const ra = ra0 + Math.atan2(xi, denom);
  const dec = Math.atan2(sinD0 + eta * cosD0, Math.hypot(xi, denom));
  let raDeg = ra / DEG;
  raDeg = ((raDeg % 360) + 360) % 360;
  return { ra: raDeg, dec: dec / DEG };
}

/** ICRS degrees → 0-based pixel-center index. */
export function skyToPixel(wcs: Wcs, ra: number, dec: number): { x: number; y: number } {
  const ra0 = wcs.crval1 * DEG;
  let phi = ra * DEG - ra0;
  if (phi > Math.PI) phi -= 2 * Math.PI;
  if (phi < -Math.PI) phi += 2 * Math.PI;
  const dec0 = wcs.crval2 * DEG;
  const decR = dec * DEG;
  const sinD = Math.sin(decR);
  const cosD = Math.cos(decR);
  const sinD0 = Math.sin(dec0);
  const cosD0 = Math.cos(dec0);
  const cosPhi = Math.cos(phi);
  const den = sinD * sinD0 + cosD * cosD0 * cosPhi;
  const xi = ((cosD * Math.sin(phi)) / den) / DEG;
  const eta = ((sinD * cosD0 - cosD * sinD0 * cosPhi) / den) / DEG;
  const det = wcs.cd11 * wcs.cd22 - wcs.cd12 * wcs.cd21;
  const dx = (wcs.cd22 * xi - wcs.cd12 * eta) / det;
  const dy = (-wcs.cd21 * xi + wcs.cd11 * eta) / det;
  return { x: dx + wcs.crpix1 - 1, y: dy + wcs.crpix2 - 1 };
}

export function separationArcsec(
  ra1: number,
  dec1: number,
  ra2: number,
  dec2: number,
): number {
  const cosD = Math.cos(((dec1 + dec2) / 2) * DEG);
  const dra = (ra1 - ra2) * cosD;
  const ddec = dec1 - dec2;
  return Math.hypot(dra, ddec) * 3600;
}

export function skyOffset(
  ra: number,
  dec: number,
  eastArcsec: number,
  northArcsec: number,
): { ra: number; dec: number } {
  const cosD = Math.cos(dec * DEG) || 1;
  return {
    ra: ra + eastArcsec / 3600 / cosD,
    dec: dec + northArcsec / 3600,
  };
}

/** Sky circle as 0-based pixel-center samples. */
export function skyCirclePixels(
  wcs: Wcs,
  ra: number,
  dec: number,
  radiusArcsec: number,
  n = 96,
): Array<{ x: number; y: number }> {
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const east = radiusArcsec * Math.sin(a);
    const north = radiusArcsec * Math.cos(a);
    const p = skyOffset(ra, dec, east, north);
    pts.push(skyToPixel(wcs, p.ra, p.dec));
  }
  return pts;
}

export function solidAngleFromScale(arcsec: number): number {
  const rad = (arcsec * Math.PI) / (180 * 3600);
  return rad * rad;
}

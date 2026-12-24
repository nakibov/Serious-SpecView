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

function skyUnit(raDeg: number, decDeg: number): [number, number, number] {
  const ra = raDeg * DEG;
  const dec = decDeg * DEG;
  const cosD = Math.cos(dec);
  return [cosD * Math.cos(ra), cosD * Math.sin(ra), Math.sin(dec)];
}

/**
 * Local isotropic pixel scale in pixels per arcsec, matching
 * photutils `SkyCircularAperture.to_pixel`: geometric mean of the
 * singular values of d(pixel)/d(sky_arcsec) at `(x, y)`.
 */
export function pixelsPerArcsecAt(wcs: Wcs, x: number, y: number): number {
  const center = pixelToSky(wcs, x, y);
  const lon0 = center.ra * DEG;
  const lat0 = center.dec * DEG;
  const sinLon = Math.sin(lon0);
  const cosLon = Math.cos(lon0);
  const sinLat = Math.sin(lat0);
  const cosLat = Math.cos(lat0);
  const east: [number, number, number] = [-sinLon, cosLon, 0];
  const north: [number, number, number] = [-sinLat * cosLon, -sinLat * sinLon, cosLat];

  const edges = [
    pixelToSky(wcs, x - 0.5, y),
    pixelToSky(wcs, x + 0.5, y),
    pixelToSky(wcs, x, y - 0.5),
    pixelToSky(wcs, x, y + 0.5),
  ].map((sky) => skyUnit(sky.ra, sky.dec));

  const arcsecPerRad = 3600 * (180 / Math.PI);
  const jacobian = [
    [0, 0],
    [0, 0],
  ];
  const pairs: Array<[number, number]> = [
    [0, 1],
    [2, 3],
  ];
  for (let col = 0; col < 2; col++) {
    const [lo, hi] = pairs[col];
    const step: [number, number, number] = [
      edges[hi][0] - edges[lo][0],
      edges[hi][1] - edges[lo][1],
      edges[hi][2] - edges[lo][2],
    ];
    jacobian[0][col] = (step[0] * east[0] + step[1] * east[1] + step[2] * east[2]) * arcsecPerRad;
    jacobian[1][col] = (step[0] * north[0] + step[1] * north[1] + step[2] * north[2]) * arcsecPerRad;
  }

  const det = jacobian[0][0] * jacobian[1][1] - jacobian[0][1] * jacobian[1][0];
  if (det === 0) return Number.NaN;
  const inv = [
    [jacobian[1][1] / det, -jacobian[0][1] / det],
    [-jacobian[1][0] / det, jacobian[0][0] / det],
  ];
  const invDet = inv[0][0] * inv[1][1] - inv[0][1] * inv[1][0];
  return Math.sqrt(Math.abs(invDet));
}

/** Angular radius → scalar pixel radius via the local WCS scale at the aperture center. */
export function skyRadiusToPixels(wcs: Wcs, ra: number, dec: number, radiusArcsec: number): number {
  const pixel = skyToPixel(wcs, ra, dec);
  return radiusArcsec * pixelsPerArcsecAt(wcs, pixel.x, pixel.y);
}

import type { Aperture, BandId, Cube, Wcs } from "./types.ts";
import { pixelToSky, solidAngleFromScale } from "./wcs.ts";

type BandDef = {
  id: BandId;
  w0: number;
  w1: number;
  scale: number;
};

const BANDS: BandDef[] = [
  { id: "ch1-short", w0: 4.9, w1: 5.74, scale: 0.13 },
  { id: "ch1-medium", w0: 5.66, w1: 6.63, scale: 0.13 },
  { id: "ch1-long", w0: 6.53, w1: 7.65, scale: 0.13 },
  { id: "ch2-short", w0: 7.51, w1: 8.77, scale: 0.17 },
  { id: "ch2-medium", w0: 8.67, w1: 10.13, scale: 0.17 },
  { id: "ch2-long", w0: 10.02, w1: 11.7, scale: 0.17 },
  { id: "ch3-short", w0: 11.55, w1: 13.47, scale: 0.2 },
  { id: "ch3-medium", w0: 13.34, w1: 15.57, scale: 0.2 },
  { id: "ch3-long", w0: 15.41, w1: 17.98, scale: 0.2 },
  { id: "ch4-short", w0: 17.7, w1: 20.95, scale: 0.27 },
  { id: "ch4-medium", w0: 20.69, w1: 24.48, scale: 0.27 },
  { id: "ch4-long", w0: 24.4, w1: 28.85, scale: 0.27 },
];

export const DEMO_TARGET = "DEMO-IRAS20126_from_1802";
export const DEMO_RA = 303.607895734;
export const DEMO_DEC = 41.2261342271;

/** ch2 cubes are stored 14% low so the ch1-long / ch2-short join has something to correct. */
const CH2_STORED = 0.86;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randn(rng: () => number): number {
  const u = Math.max(1e-12, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(Math.PI * 2 * v);
}

function gauss(x: number, center: number, sigma: number): number {
  const d = (x - center) / sigma;
  return Math.exp(-0.5 * d * d);
}

/** Integrated flux of a synthetic embedded protostar, Jy. */
export function demoFluxJy(w: number): number {
  const cont = 0.048 * (w / 5) ** 0.32;
  const co2 = Math.exp(-1.05 * gauss(w, 4.27, 0.055));
  const h2o = Math.exp(-0.7 * gauss(w, 6.02, 0.16));
  const sil = Math.exp(-4.6 * gauss(w, 9.7, 0.22));
  const co2ice = Math.exp(-0.95 * gauss(w, 15.2, 0.09));
  let flux = cont * co2 * h2o * sil * co2ice;
  const lines: Array<[number, number, number]> = [
    [6.91, 0.006, 0.012],
    [8.02, 0.004, 0.015],
    [12.28, 0.011, 0.018],
    [12.81, 0.02, 0.012],
    [17.03, 0.016, 0.02],
  ];
  for (const [c, a, s] of lines) flux += a * gauss(w, c, s);
  return flux;
}

function buildCube(def: BandDef, rng: () => number): Cube {
  const nx = 31;
  const ny = 31;
  const nwave = 72;
  const wave = new Float64Array(nwave);
  for (let i = 0; i < nwave; i++) {
    wave[i] = def.w0 + ((def.w1 - def.w0) * i) / (nwave - 1);
  }
  const cdelt = def.scale / 3600;
  const wcs: Wcs = {
    crpix1: (nx + 1) / 2,
    crpix2: (ny + 1) / 2,
    crval1: DEMO_RA,
    crval2: DEMO_DEC,
    cd11: -cdelt,
    cd12: 0,
    cd21: 0,
    cd22: cdelt,
  };
  const nPix = nx * ny;
  const ra = new Float64Array(nPix);
  const dec = new Float64Array(nPix);
  const rArc = new Float64Array(nPix);
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const sky = pixelToSky(wcs, x, y);
      const i = y * nx + x;
      ra[i] = sky.ra;
      dec[i] = sky.dec;
      const cosD = Math.cos(((sky.dec + DEMO_DEC) / 2) * (Math.PI / 180));
      const dra = (sky.ra - DEMO_RA) * cosD * 3600;
      const ddec = (sky.dec - DEMO_DEC) * 3600;
      rArc[i] = Math.hypot(dra, ddec);
    }
  }
  const pixarSr = solidAngleFromScale(def.scale);
  const toJy = 1e6 * pixarSr;
  const data = new Float32Array(nwave * nPix);
  const chScale = def.id.startsWith("ch2-") ? CH2_STORED : 1;
  for (let w = 0; w < nwave; w++) {
    const lam = wave[w];
    const sigma = 0.16 + 0.018 * lam;
    const inv = 1 / (2 * sigma * sigma);
    let sumAmp = 0;
    const amp = new Float32Array(nPix);
    for (let i = 0; i < nPix; i++) {
      const a = Math.exp(-rArc[i] * rArc[i] * inv);
      amp[i] = a;
      sumAmp += a;
    }
    const peak = demoFluxJy(lam) / (sumAmp * toJy);
    const noise = 260 + 6 * lam;
    const base = w * nPix;
    for (let i = 0; i < nPix; i++) {
      data[base + i] = (peak * amp[i] + noise * randn(rng)) * chScale;
    }
  }
  return {
    uid: `demo-${def.id}`,
    band: def.id,
    filename: `jw00000-o001_t001_miri_${def.id}_s3d.fits`,
    data,
    nx,
    ny,
    nwave,
    wave,
    pixarSr,
    bunit: "MJy/sr",
    wcs,
    ra,
    dec,
  };
}

export type DemoSession = {
  cubes: Cube[];
  target: string;
  apertures: Aperture[];
  waveUm: number;
};

export function buildDemo(): DemoSession {
  const rng = mulberry32(0x5eed2012);
  const cubes = BANDS.map((band) => buildCube(band, rng));
  const apertures: Aperture[] = [
    {
      id: "a1",
      kind: "circle",
      ra: DEMO_RA,
      dec: DEMO_DEC,
      rOut: 1,
      rIn: 0,
      comment: "центр источника, демо",
    },
  ];
  return { cubes, target: DEMO_TARGET, apertures, waveUm: 5.8 };
}

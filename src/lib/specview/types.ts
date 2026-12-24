export type BandId =
  | "ch1-short"
  | "ch1-medium"
  | "ch1-long"
  | "ch2-short"
  | "ch2-medium"
  | "ch2-long"
  | "ch3-short"
  | "ch3-medium"
  | "ch3-long"
  | "ch4-short"
  | "ch4-medium"
  | "ch4-long";

export type Subband = "short" | "medium" | "long";

export type Channel = 1 | 2 | 3 | 4;

export const BAND_ORDER: BandId[] = [
  "ch1-short",
  "ch1-medium",
  "ch1-long",
  "ch2-short",
  "ch2-medium",
  "ch2-long",
  "ch3-short",
  "ch3-medium",
  "ch3-long",
  "ch4-short",
  "ch4-medium",
  "ch4-long",
];

export function bandChannel(id: BandId): Channel {
  return Number(id[2]) as Channel;
}

export function bandSub(id: BandId): Subband {
  return id.slice(4) as Subband;
}

export function bandFromFilename(name: string): BandId | null {
  const match = name.match(/ch([1-4])[-_](short|medium|long)/i);
  if (!match) return null;
  return `ch${match[1]}-${match[2].toLowerCase()}` as BandId;
}

export type Wcs = {
  crpix1: number;
  crpix2: number;
  crval1: number;
  crval2: number;
  cd11: number;
  cd12: number;
  cd21: number;
  cd22: number;
};

export type Cube = {
  uid: string;
  band: BandId;
  filename: string;
  /** Wavelength-major cube. Index ((w * ny) + y) * nx + x. */
  data: Float32Array;
  nx: number;
  ny: number;
  nwave: number;
  /** μm, strictly increasing. */
  wave: Float64Array;
  /** Pixel solid angle, steradian. */
  pixarSr: number;
  bunit: string;
  wcs: Wcs;
  /** Pixel-center RA, degrees. Length nx * ny. */
  ra: Float64Array;
  dec: Float64Array;
};

export type ApertureKind = "circle" | "annulus";

export type Aperture = {
  id: string;
  kind: ApertureKind;
  /** Degrees, ICRS. */
  ra: number;
  dec: number;
  /** Outer angular radius, arcsec. */
  rOut: number;
  /** Inner angular radius, arcsec. Zero for a filled circle. */
  rIn: number;
  comment: string;
};

export type Tool = "pan" | "circle" | "annulus";

export type YScale = "linear" | "ln" | "log";

export type WaveUnit = "um" | "cm-1";

export type Sample = {
  wave: number;
  flux: number;
  band: BandId;
};

export type StitchMark = {
  wave: number;
  left: BandId;
  right: BandId;
};

export type Stitched = {
  samples: Sample[];
  /** Subband scaling is disabled; this stays 1. */
  ch2Scale: number;
  stitches: StitchMark[];
};

export type Channels = Record<Channel, boolean>;

export type BandSpectrum = {
  band: BandId;
  wave: Float64Array;
  flux: Float64Array;
};

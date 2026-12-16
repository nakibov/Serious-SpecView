import type { BandId, Cube, Wcs } from "./types.ts";
import { BAND_ORDER, bandFromFilename } from "./types.ts";
import { pixelToSky, plateScaleArcsec, solidAngleFromScale } from "./wcs.ts";

export type FitsLoad = {
  cubes: Cube[];
  target: string;
  warnings: string[];
};

type Header = Map<string, number | string | boolean>;

const C_UM_PER_HZ = 2.99792458e14;

function headerNumber(header: Header, key: string, fallback?: number): number {
  const value = header.get(key);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`В заголовке нет ${key}`);
}

function headerString(header: Header, key: string): string {
  const value = header.get(key);
  return typeof value === "string" ? value.trim() : "";
}

function parseCard(card: string, header: Header): void {
  const key = card.slice(0, 8).trim().toUpperCase();
  if (!key || key === "COMMENT" || key === "HISTORY" || key === "CONTINUE") return;
  if (card[8] !== "=") return;
  let rest = card.slice(10).trim();
  if (rest.startsWith("'")) {
    let out = "";
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === "'") {
        if (rest[i + 1] === "'") {
          out += "'";
          i++;
          continue;
        }
        break;
      }
      out += rest[i];
    }
    header.set(key, out.trim());
    return;
  }
  const slash = rest.indexOf("/");
  if (slash >= 0) rest = rest.slice(0, slash).trim();
  if (rest === "T") {
    header.set(key, true);
    return;
  }
  if (rest === "F") {
    header.set(key, false);
    return;
  }
  const num = Number(rest);
  if (rest !== "" && Number.isFinite(num)) header.set(key, num);
}

function readHeader(view: DataView, offset: number): { header: Header; dataStart: number } {
  const header: Header = new Map();
  let cursor = offset;
  const end = view.byteLength;
  for (let cards = 0; cards < 100_000; cards++) {
    if (cursor + 80 > end) throw new Error("Обрезанный заголовок FITS");
    let card = "";
    for (let i = 0; i < 80; i++) card += String.fromCharCode(view.getUint8(cursor + i));
    cursor += 80;
    const key = card.slice(0, 8).trim().toUpperCase();
    if (key !== "END") parseCard(card, header);
    if (key === "END") break;
  }
  const block = 2880;
  const dataStart = offset + Math.ceil((cursor - offset) / block) * block;
  return { header, dataStart };
}

function dataByteLength(header: Header): number {
  const naxis = headerNumber(header, "NAXIS", 0);
  if (naxis <= 0) return 0;
  let product = 1;
  for (let i = 1; i <= naxis; i++) product *= headerNumber(header, `NAXIS${i}`, 0);
  const bitpix = Math.abs(headerNumber(header, "BITPIX", 8));
  const gcount = headerNumber(header, "GCOUNT", 1);
  const pcount = headerNumber(header, "PCOUNT", 0);
  return ((product + pcount) * gcount * bitpix) / 8;
}

function readValues(view: DataView, offset: number, n: number, bitpix: number): Float32Array {
  const out = new Float32Array(n);
  if (bitpix === -32) {
    const bytes = new Uint8Array(n * 4);
    bytes.set(new Uint8Array(view.buffer, view.byteOffset + offset, n * 4));
    const u32 = new Uint32Array(bytes.buffer);
    for (let i = 0; i < n; i++) {
      const v = u32[i];
      u32[i] = ((v & 0xff) << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24);
    }
    return new Float32Array(bytes.buffer);
  }
  for (let i = 0; i < n; i++) {
    if (bitpix === -64) out[i] = view.getFloat64(offset + i * 8);
    else if (bitpix === 16) out[i] = view.getInt16(offset + i * 2);
    else if (bitpix === 32) out[i] = view.getInt32(offset + i * 4);
    else if (bitpix === 8) out[i] = view.getUint8(offset + i);
    else if (bitpix === -32) out[i] = view.getFloat32(offset + i * 4);
    else throw new Error(`BITPIX ${bitpix} не поддерживается`);
  }
  return out;
}

function toMicrons(value: number, unitRaw: string): number {
  const u = unitRaw.trim().toLowerCase();
  if (
    u === "" ||
    u === "um" ||
    u === "µm" ||
    u === "micron" ||
    u === "microns" ||
    u === "micrometer"
  ) {
    return value;
  }
  if (u === "nm") return value * 1e-3;
  if (u === "angstrom" || u === "angstroms" || u === "a" || u === "aa") return value * 1e-4;
  if (u === "m" || u === "meter" || u === "metre") return value * 1e6;
  if (u === "hz") return C_UM_PER_HZ / value;
  if (u === "khz") return C_UM_PER_HZ / (value * 1e3);
  if (u === "mhz") return C_UM_PER_HZ / (value * 1e6);
  if (u === "ghz") return C_UM_PER_HZ / (value * 1e9);
  return value;
}

function guessUnit(crval: number): string {
  const mid = Math.abs(crval);
  if (mid > 1e8) return "hz";
  if (mid > 80 && mid < 1_000_000) return "angstrom";
  if (mid > 0 && mid < 0.01) return "m";
  return "um";
}

function spatialWcs(header: Header): Wcs {
  const crpix1 = headerNumber(header, "CRPIX1");
  const crpix2 = headerNumber(header, "CRPIX2");
  const crval1 = headerNumber(header, "CRVAL1");
  const crval2 = headerNumber(header, "CRVAL2");
  let cd11: number;
  let cd12: number;
  let cd21: number;
  let cd22: number;
  if (typeof header.get("CD1_1") === "number" || typeof header.get("CD1_2") === "number") {
    cd11 = headerNumber(header, "CD1_1", 0);
    cd12 = headerNumber(header, "CD1_2", 0);
    cd21 = headerNumber(header, "CD2_1", 0);
    cd22 = headerNumber(header, "CD2_2", 0);
  } else {
    const d1 = headerNumber(header, "CDELT1");
    const d2 = headerNumber(header, "CDELT2");
    cd11 = d1 * headerNumber(header, "PC1_1", 1);
    cd12 = d1 * headerNumber(header, "PC1_2", 0);
    cd21 = d2 * headerNumber(header, "PC2_1", 0);
    cd22 = d2 * headerNumber(header, "PC2_2", 1);
  }
  return { crpix1, crpix2, crval1, crval2, cd11, cd12, cd21, cd22 };
}

function wavelengths(
  header: Header,
  nwave: number,
  warnings: string[],
  filename: string,
): Float64Array {
  const crval = headerNumber(header, "CRVAL3");
  const crpix = headerNumber(header, "CRPIX3", 1);
  const cdelt =
    typeof header.get("CDELT3") === "number"
      ? headerNumber(header, "CDELT3")
      : headerNumber(header, "CD3_3");
  const pc = headerNumber(header, "PC3_3", 1);
  const step = cdelt * pc;
  let unit = headerString(header, "CUNIT3");
  if (!unit) {
    unit = guessUnit(crval);
    warnings.push(`${filename}: CUNIT3 нет, единица оси принята как ${unit}`);
  }
  const wave = new Float64Array(nwave);
  for (let i = 0; i < nwave; i++) wave[i] = toMicrons(crval + (i + 1 - crpix) * step, unit);
  return wave;
}

function orient(
  data: Float32Array,
  wave: Float64Array,
  nx: number,
  ny: number,
): { data: Float32Array; wave: Float64Array } {
  if (wave.length < 2 || wave[wave.length - 1] >= wave[0]) return { data, wave };
  const nwave = wave.length;
  const plane = nx * ny;
  const next = new Float32Array(data.length);
  const w2 = new Float64Array(nwave);
  for (let w = 0; w < nwave; w++) {
    const src = nwave - 1 - w;
    w2[w] = wave[src];
    next.set(data.subarray(src * plane, (src + 1) * plane), w * plane);
  }
  return { data: next, wave: w2 };
}

function cubeFromSci(
  header: Header,
  data: Float32Array,
  filename: string,
  band: BandId,
  warnings: string[],
): Cube {
  const naxis = headerNumber(header, "NAXIS", 0);
  if (naxis < 3) throw new Error("SCI не трёхмерный");
  const nx = headerNumber(header, "NAXIS1");
  const ny = headerNumber(header, "NAXIS2");
  const nwave = headerNumber(header, "NAXIS3");
  if (nx < 1 || ny < 1 || nwave < 2) throw new Error("Пустые оси SCI");
  if (data.length < nx * ny * nwave) throw new Error("Данных меньше, чем NAXIS");
  const wcs = spatialWcs(header);
  const scale = plateScaleArcsec(wcs);
  if (!Number.isFinite(scale) || scale <= 0) throw new Error("Нулевой масштаб пикселя");
  let pixarSr = headerNumber(header, "PIXAR_SR", Number.NaN);
  if (!Number.isFinite(pixarSr) || pixarSr <= 0) {
    pixarSr = solidAngleFromScale(scale);
    warnings.push(`${filename}: PIXAR_SR нет, взят квадрат масштаба пикселя`);
  }
  const spectral = wavelengths(header, nwave, warnings, filename);
  const oriented = orient(data.subarray(0, nx * ny * nwave), spectral, nx, ny);
  if (oriented.wave[0] <= 0 || oriented.wave[oriented.wave.length - 1] > 200) {
    throw new Error("Длины волн не похожи на мкм MIRI — проверьте CUNIT3");
  }
  const nPix = nx * ny;
  const ra = new Float64Array(nPix);
  const dec = new Float64Array(nPix);
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      const sky = pixelToSky(wcs, x, y);
      const i = y * nx + x;
      ra[i] = sky.ra;
      dec[i] = sky.dec;
    }
  }
  const bscale = headerNumber(header, "BSCALE", 1);
  const bzero = headerNumber(header, "BZERO", 0);
  if (bscale !== 1 || bzero !== 0) {
    for (let i = 0; i < oriented.data.length; i++) {
      oriented.data[i] = oriented.data[i] * bscale + bzero;
    }
  }
  return {
    uid: `${filename}:${oriented.data.length}:${band}`,
    band,
    filename,
    data: oriented.data,
    nx,
    ny,
    nwave,
    wave: oriented.wave,
    pixarSr,
    bunit: headerString(header, "BUNIT") || "MJy/sr",
    wcs,
    ra,
    dec,
  };
}

export function cubeFromArrayBuffer(
  buffer: ArrayBuffer,
  filename: string,
  warnings: string[],
): Cube {
  const band = bandFromFilename(filename);
  if (!band) throw new Error("В имени нет chN-short/medium/long");
  const view = new DataView(buffer);
  let offset = 0;
  let sci: { header: Header; data: Float32Array } | null = null;
  for (let hdu = 0; hdu < 40 && offset + 80 <= buffer.byteLength; hdu++) {
    const { header, dataStart } = readHeader(view, offset);
    const bytes = dataByteLength(header);
    const xtension = headerString(header, "XTENSION").toUpperCase();
    const extname = headerString(header, "EXTNAME").toUpperCase();
    const naxis = headerNumber(header, "NAXIS", 0);
    const bitpix = headerNumber(header, "BITPIX", 8);
    const compressed =
      header.get("ZIMAGE") === true ||
      headerString(header, "ZIMAGE").toUpperCase() === "T" ||
      xtension.includes("COMPRESSED");
    if (compressed) throw new Error("Сжатый FITS не читается — нужен обычный SCI");
    const isImage = hdu === 0 || xtension === "" || xtension.startsWith("IMAGE");
    if (isImage && naxis >= 3 && (extname === "SCI" || extname === "")) {
      const n =
        headerNumber(header, "NAXIS1", 1) *
        headerNumber(header, "NAXIS2", 1) *
        headerNumber(header, "NAXIS3", 1);
      if (dataStart + bytes > buffer.byteLength) throw new Error("Файл обрезан на данных SCI");
      const data = readValues(view, dataStart, n, bitpix);
      const candidate = { header, data };
      if (extname === "SCI") {
        sci = candidate;
        break;
      }
      if (!sci) sci = candidate;
    }
    const block = 2880;
    const padded = Math.ceil(bytes / block) * block;
    offset = dataStart + padded;
  }
  if (!sci) throw new Error("Нет куба SCI");
  return cubeFromSci(sci.header, sci.data, filename, band, warnings);
}

function targetFromFile(file: File): string {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
  const parts = rel.split(/[/\\]/).filter(Boolean);
  if (parts.length >= 2) return parts[parts.length - 2];
  return "observation";
}

export async function loadFitsFiles(
  files: File[],
  onProgress?: (done: number, total: number, name: string) => void,
): Promise<FitsLoad> {
  const fits = files.filter((file) => /\.fits$/i.test(file.name) && !/\.fits\.gz$/i.test(file.name));
  const warnings: string[] = [];
  if (fits.length === 0) {
    throw new Error("В выборе нет файлов .fits. Нужны s3d кубы MIRI, не .csv и не .gz.");
  }
  const groups = new Map<string, File[]>();
  for (const file of fits) {
    const key = targetFromFile(file);
    const list = groups.get(key) ?? [];
    list.push(file);
    groups.set(key, list);
  }
  let target = "";
  let chosen: File[] = [];
  for (const [key, list] of groups) {
    if (list.length > chosen.length) {
      target = key;
      chosen = list;
    }
  }
  if (groups.size > 1) {
    warnings.push(
      `В выборе несколько папок. Открыт ${target}. Чтобы сменить объект, укажите одну папку.`,
    );
  }
  const cubes: Cube[] = [];
  const seen = new Set<BandId>();
  for (let i = 0; i < chosen.length; i++) {
    const file = chosen[i];
    onProgress?.(i, chosen.length, file.name);
    if (!bandFromFilename(file.name)) {
      warnings.push(`${file.name}: пропущен, в имени нет канала chN-short/medium/long`);
      continue;
    }
    try {
      const buffer = await file.arrayBuffer();
      const cube = cubeFromArrayBuffer(buffer, file.name, warnings);
      if (seen.has(cube.band)) warnings.push(`${file.name}: повтор ${cube.band}, остаётся последний`);
      seen.add(cube.band);
      cubes.push(cube);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ошибка чтения";
      warnings.push(`${file.name}: ${message}`);
    }
  }
  onProgress?.(chosen.length, chosen.length, "");
  if (cubes.length === 0) throw new Error(warnings.join(" ") || "Ни один куб не прочитался");
  cubes.sort((a, b) => BAND_ORDER.indexOf(a.band) - BAND_ORDER.indexOf(b.band));
  return { cubes, target, warnings };
}

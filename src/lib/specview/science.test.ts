import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildDemo, demoFluxJy } from "./demo.ts";
import { classifyGap, transformY, umToWavenumber, wavenumberToUm } from "./scale.ts";
import { parseApertureLine, parseDec, parseRa } from "./format.ts";
import { stitchBands } from "./stitch.ts";
import { cubeFromArrayBuffer } from "./fits.ts";
import {
  aperturePixelCount,
  clearExtractionCache,
  extractAperture,
  spectrumForAperture,
} from "./extract.ts";
import { pixelToSky, skyRadiusToPixels, skyToPixel } from "./wcs.ts";
import { spectrumFilename } from "./format.ts";
import type { BandId } from "./types.ts";

describe("wcs", () => {
  it("round-trips the reference pixel and a small offset", () => {
    const demo = buildDemo();
    const cube = demo.cubes[0];
    const center = skyToPixel(cube.wcs, cube.wcs.crval1, cube.wcs.crval2);
    assert.ok(Math.abs(center.x - 15) < 1e-6);
    assert.ok(Math.abs(center.y - 15) < 1e-6);
    const sky = pixelToSky(cube.wcs, 18, 12);
    const back = skyToPixel(cube.wcs, sky.ra, sky.dec);
    assert.ok(Math.abs(back.x - 18) < 1e-4);
    assert.ok(Math.abs(back.y - 12) < 1e-4);
  });
});

describe("stitch", () => {
  it("keeps raw ch2-short flux and records the stitch wavelength", () => {
    const waveL = new Float64Array([7.4, 7.5, 7.6]);
    const waveS = new Float64Array([7.5, 7.6, 7.8]);
    const stitched = stitchBands([
      { band: "ch1-long", wave: waveL, flux: new Float64Array([4, 2, 2]) },
      { band: "ch2-short", wave: waveS, flux: new Float64Array([1, 1, 3]) },
    ]);
    // Last selected band is not ch4-long, so remote_x leaves the cut at len-1.
    assert.equal(stitched.samples.length, 3);
    assert.equal(stitched.samples[0].wave, 7.4);
    assert.equal(stitched.samples[0].flux, 4);
    assert.equal(stitched.ch2Scale, 1);
    assert.equal(stitched.samples[1].band, "ch2-short");
    assert.equal(stitched.samples[1].flux, 1);
    assert.equal(stitched.samples[2].flux, 1);
    assert.deepEqual(stitched.stitches, [{ wave: 7.5, left: "ch1-long", right: "ch2-short" }]);
  });

  it("cuts ch4-long at 28.629 μm", () => {
    const stitched = stitchBands([
      {
        band: "ch4-long",
        wave: new Float64Array([28, 28.5, 28.7]),
        flux: new Float64Array([1, 1, 9]),
      },
    ]);
    assert.deepEqual(
      stitched.samples.map((s) => s.wave),
      [28, 28.5],
    );
  });

  it("drops the last sample when the cut condition never fires", () => {
    const stitched = stitchBands([
      {
        band: "ch4-long",
        wave: new Float64Array([28, 28.1, 28.2]),
        flux: new Float64Array([1, 2, 3]),
      },
    ]);
    assert.deepEqual(
      stitched.samples.map((s) => s.wave),
      [28, 28.1],
    );
  });

  it("does not scale ch2-short when the overlap contains NaN or zero", () => {
    const nanJoin = stitchBands([
      {
        band: "ch1-long",
        wave: new Float64Array([7.4, 7.5, 7.6]),
        flux: new Float64Array([4, Number.NaN, 2]),
      },
      {
        band: "ch2-short",
        wave: new Float64Array([7.5, 7.6, 7.8]),
        flux: new Float64Array([1, 1, 3]),
      },
    ]);
    assert.equal(nanJoin.ch2Scale, 1);
    assert.equal(nanJoin.samples[1].flux, 1);

    const zeroJoin = stitchBands([
      {
        band: "ch1-long",
        wave: new Float64Array([7.4, 7.5, 7.6]),
        flux: new Float64Array([4, 2, 2]),
      },
      {
        band: "ch2-short",
        wave: new Float64Array([7.5, 7.6, 7.8]),
        flux: new Float64Array([0, 0, 3]),
      },
    ]);
    assert.equal(zeroJoin.ch2Scale, 1);
    assert.equal(zeroJoin.samples[1].flux, 0);
  });

  it("stitches a selected subset without scaling ch2-short", () => {
    const bands = [
      {
        band: "ch1-short" as const,
        wave: new Float64Array([5.0, 5.1, 5.2]),
        flux: new Float64Array([1, 1, 1]),
      },
      {
        band: "ch1-long" as const,
        wave: new Float64Array([7.4, 7.5, 7.6]),
        flux: new Float64Array([4, 2, 2]),
      },
      {
        band: "ch2-short" as const,
        wave: new Float64Array([7.5, 7.6, 7.8]),
        flux: new Float64Array([1, 1, 3]),
      },
      {
        band: "ch4-long" as const,
        wave: new Float64Array([28.0, 28.5, 28.7]),
        flux: new Float64Array([8, 8, 9]),
      },
    ];
    const both = stitchBands(bands.filter((b) => b.band !== "ch4-long"));
    assert.equal(both.ch2Scale, 1);
    assert.equal(both.samples.find((s) => s.band === "ch2-short")?.flux, 1);
    assert.deepEqual(
      both.samples.map((s) => s.band),
      ["ch1-short", "ch1-short", "ch1-long", "ch2-short", "ch2-short"],
    );
    assert.deepEqual(
      both.stitches.map((s) => s.wave),
      [7.4, 7.5],
    );

    const noJoin = stitchBands(bands.filter((b) => b.band === "ch2-short" || b.band === "ch4-long"));
    assert.equal(noJoin.ch2Scale, 1);
    assert.equal(noJoin.samples[0].flux, 1);
    assert.deepEqual(
      noJoin.samples.map((s) => s.wave),
      [7.5, 7.6, 28.0, 28.5],
    );
  });
});

describe("scales", () => {
  it("converts wavenumber and skips non-positive logs", () => {
    assert.ok(Math.abs(umToWavenumber(5) - 2000) < 1e-9);
    assert.ok(Math.abs(wavenumberToUm(2000) - 5) < 1e-9);
    assert.equal(classifyGap(-1, "ln"), "nonpositive");
    assert.equal(classifyGap(0.2, "ln"), null);
    assert.equal(classifyGap(-1, "log"), "nonpositive");
    assert.equal(classifyGap(0, "log"), "nonpositive");
    assert.equal(classifyGap(Number.NaN, "linear"), "missing");
    assert.equal(transformY(100, "log"), 2);
    assert.equal(transformY(0, "log"), null);
    assert.equal(transformY(-3, "log"), null);
    assert.ok(Math.abs((transformY(Math.E, "ln") ?? 0) - 1) < 1e-12);
  });

  it("parses decimal and sexagesimal coordinates", () => {
    assert.equal(parseRa("303.607896"), 303.607896);
    assert.equal(parseDec("41,226134"), 41.226134);
    assert.equal(parseRa(""), null);
    assert.equal(parseDec(""), null);
  });

  it("converts RA hh:mm:ss to degrees by multiplying hours by 15", () => {
    const hours = 20 + 14 / 60 + 26.07 / 3600;
    assert.ok(Math.abs((parseRa("20:14:26.07") ?? 0) - hours * 15) < 1e-9);
    assert.ok(Math.abs((parseRa("20:14:26.07") ?? 0) - 303.608625) < 1e-9);
    assert.equal(parseRa("24:00:00"), null);
    assert.equal(parseRa("-01:00:00"), null);
  });

  it("parses Dec ±dd:mm:ss in degrees, including negative zero degrees", () => {
    const dec = 41 + 13 / 60 + 32.3 / 3600;
    assert.ok(Math.abs((parseDec("+41:13:32.3") ?? 0) - dec) < 1e-9);
    assert.ok(Math.abs((parseDec("41:13:32.3") ?? 0) - dec) < 1e-9);
    const south = -(15 / 60 + 30 / 3600);
    assert.ok(Math.abs((parseDec("-00:15:30") ?? 0) - south) < 1e-12);
    assert.ok((parseDec("-00:15:30") ?? 0) < 0);
    assert.equal(parseDec("91:00:00"), null);
  });

  it("parses a whitespace-separated RA Dec diameter line", () => {
    const tabbed = parseApertureLine("20:14:26.07\t+41:13:32.3\t0.60");
    assert.equal(tabbed.ok, true);
    if (tabbed.ok) {
      assert.ok(Math.abs(tabbed.ra - 303.608625) < 1e-9);
      assert.ok(Math.abs(tabbed.dec - (41 + 13 / 60 + 32.3 / 3600)) < 1e-9);
      assert.equal(tabbed.diameter, 0.6);
    }

    const spaced = parseApertureLine("20:14:26.07 +41:13:32.3 0.60");
    assert.equal(spaced.ok, true);
    if (spaced.ok) {
      assert.ok(Math.abs(spaced.ra - 303.608625) < 1e-9);
      assert.equal(spaced.diameter, 0.6);
    }

    const decimal = parseApertureLine("303.608625 41.225639 0.60");
    assert.equal(decimal.ok, true);
    if (decimal.ok) {
      assert.equal(decimal.ra, 303.608625);
      assert.equal(decimal.dec, 41.225639);
      assert.equal(decimal.diameter, 0.6);
    }

    const commas = parseApertureLine("303,608625 41,225639 0,60");
    assert.equal(commas.ok, true);
    if (commas.ok) {
      assert.equal(commas.ra, 303.608625);
      assert.equal(commas.dec, 41.225639);
      assert.equal(commas.diameter, 0.6);
    }

    assert.equal(parseApertureLine("20:14:26.07 +41:13:32.3").ok, false);
    assert.equal(parseApertureLine("").ok, false);
  });
});

describe("names", () => {
  it("starts the spectrum file with Preview_ and the diameter", () => {
    const name = spectrumFilename("IRAS20126-SPECTROSCOPY_from_1802", {
      ra: 303.607896,
      dec: 41.226134,
      rOut: 1,
    });
    assert.equal(
      name,
      "Preview_IRAS20126-SPECTROSCOPY_from_1802_303.607896_41.226134_2.000arcsec.csv",
    );
  });
});

function fitsCard(key: string, value: string | number | boolean): string {
  const body =
    typeof value === "string" ? `'${value}'` : typeof value === "boolean" ? (value ? "T" : "F") : String(value);
  return `${key.padEnd(8)}= ${body}`.padEnd(80, " ");
}

function fitsFile(cards: string[], data: Float32Array): ArrayBuffer {
  const records = [...cards, "END".padEnd(80, " ")];
  const headerBytes = Math.ceil((records.join("").length) / 2880) * 2880;
  const raw = new Uint8Array(headerBytes + Math.ceil((data.length * 4) / 2880) * 2880);
  const text = records.join("");
  for (let i = 0; i < text.length; i++) raw[i] = text.charCodeAt(i);
  const view = new DataView(raw.buffer);
  for (let i = 0; i < data.length; i++) view.setFloat32(headerBytes + i * 4, data[i]);
  return raw.buffer;
}

describe("fits", () => {
  it("reads a tiny SCI cube and sums an aperture to Jy", () => {
    const nx = 5;
    const ny = 5;
    const nwave = 3;
    const data = new Float32Array(nx * ny * nwave);
    data[0 * 25 + 2 * 5 + 2] = 1000;
    data[1 * 25 + 2 * 5 + 2] = 2000;
    for (let i = 0; i < 25; i++) data[2 * 25 + i] = Number.NaN;
    const scale = 0.13 / 3600;
    const buffer = fitsFile(
      [
        fitsCard("SIMPLE", true),
        fitsCard("BITPIX", 8),
        fitsCard("NAXIS", 0),
        fitsCard("EXTEND", true),
      ].concat(
        // primary is written first; SCI follows as a second HDU in the same buffer below
        [],
      ),
      new Float32Array(),
    );
    const sci = fitsFile(
      [
        fitsCard("XTENSION", "IMAGE"),
        fitsCard("BITPIX", -32),
        fitsCard("NAXIS", 3),
        fitsCard("NAXIS1", nx),
        fitsCard("NAXIS2", ny),
        fitsCard("NAXIS3", nwave),
        fitsCard("PCOUNT", 0),
        fitsCard("GCOUNT", 1),
        fitsCard("EXTNAME", "SCI"),
        fitsCard("BUNIT", "MJy/sr"),
        fitsCard("CRPIX1", 3),
        fitsCard("CRPIX2", 3),
        fitsCard("CRVAL1", 10),
        fitsCard("CRVAL2", 20),
        fitsCard("CD1_1", -scale),
        fitsCard("CD1_2", 0),
        fitsCard("CD2_1", 0),
        fitsCard("CD2_2", scale),
        fitsCard("CRPIX3", 1),
        fitsCard("CRVAL3", 5),
        fitsCard("CDELT3", 0.2),
        fitsCard("CUNIT3", "um"),
        fitsCard("CTYPE3", "WAVE"),
        fitsCard("PIXAR_SR", 1e-13),
      ],
      data,
    );
    const primary = new Uint8Array(buffer);
    const extension = new Uint8Array(sci);
    const both = new Uint8Array(primary.length + extension.length);
    both.set(primary, 0);
    both.set(extension, primary.length);
    const warnings: string[] = [];
    const cube = cubeFromArrayBuffer(both.buffer, "jw_miri_ch1-short_s3d.fits", warnings);
    assert.equal(cube.band, "ch1-short" satisfies BandId);
    assert.equal(cube.nx, 5);
    assert.ok(Math.abs(cube.wave[0] - 5) < 1e-6);
    assert.ok(Math.abs(cube.wave[2] - 5.4) < 1e-6);
    const center = pixelToSky(cube.wcs, 2, 2);
    const flux = extractAperture(cube, { ra: center.ra, dec: center.dec, rOut: 0.2, rIn: 0 });
    const expected = 1000 * 1e6 * cube.pixarSr;
    assert.ok(Math.abs(flux[0] - expected) / expected < 1e-4);
    assert.ok(Math.abs(flux[1] - expected * 2) / (expected * 2) < 1e-4);
    assert.ok(Number.isNaN(flux[2]));
    assert.equal(cube.pixarSr, 1e-13);
    const rPix = skyRadiusToPixels(cube.wcs, center.ra, center.dec, 0.2);
    assert.ok(Math.abs(rPix - 1.5384615387291238) < 1e-6, String(rPix));
    assert.equal(aperturePixelCount(cube, { ra: center.ra, dec: center.dec, rOut: 0.2, rIn: 0 }), 9);

    const withNeighbors = cubeFromArrayBuffer(both.buffer, "jw_miri_ch1-short_s3d.fits", []);
    withNeighbors.data[0 * 25 + 2 * 5 + 1] = 10;
    withNeighbors.data[0 * 25 + 2 * 5 + 3] = 20;
    clearExtractionCache();
    const neighborFlux = extractAperture(withNeighbors, {
      ra: center.ra,
      dec: center.dec,
      rOut: 0.2,
      rIn: 0,
    });
    const expectedNeighbors = 1030 * 1e6 * withNeighbors.pixarSr;
    assert.ok(Math.abs(neighborFlux[0] - expectedNeighbors) / expectedNeighbors < 1e-4);
  });

  it("requires PIXAR_SR and reads the cube from HDU 1", () => {
    const nx = 3;
    const ny = 3;
    const nwave = 2;
    const data = new Float32Array(nx * ny * nwave);
    const scale = 0.13 / 3600;
    const sciCards = [
      fitsCard("XTENSION", "IMAGE"),
      fitsCard("BITPIX", -32),
      fitsCard("NAXIS", 3),
      fitsCard("NAXIS1", nx),
      fitsCard("NAXIS2", ny),
      fitsCard("NAXIS3", nwave),
      fitsCard("PCOUNT", 0),
      fitsCard("GCOUNT", 1),
      fitsCard("EXTNAME", "SCI"),
      fitsCard("CRPIX1", 2),
      fitsCard("CRPIX2", 2),
      fitsCard("CRVAL1", 10),
      fitsCard("CRVAL2", 20),
      fitsCard("CD1_1", -scale),
      fitsCard("CD1_2", 0),
      fitsCard("CD2_1", 0),
      fitsCard("CD2_2", scale),
      fitsCard("CRPIX3", 1),
      fitsCard("CRVAL3", 5),
      fitsCard("CDELT3", 0.2),
      fitsCard("CUNIT3", "um"),
    ];
    const primary = fitsFile(
      [fitsCard("SIMPLE", true), fitsCard("BITPIX", 8), fitsCard("NAXIS", 0), fitsCard("EXTEND", true)],
      new Float32Array(),
    );
    const missing = fitsFile(sciCards, data);
    const bothMissing = new Uint8Array(primary.byteLength + missing.byteLength);
    bothMissing.set(new Uint8Array(primary), 0);
    bothMissing.set(new Uint8Array(missing), primary.byteLength);
    assert.throws(
      () => cubeFromArrayBuffer(bothMissing.buffer, "jw_miri_ch1-short_s3d.fits", []),
      /PIXAR_SR/,
    );
  });
});

describe("channels", () => {
  it("stitches only the selected channels", () => {
    const demo = buildDemo();
    const onlyCh1 = spectrumForAperture(demo.cubes, demo.apertures[0], {
      1: true,
      2: false,
      3: false,
      4: false,
    });
    assert.ok(onlyCh1.samples.length > 0);
    assert.ok(onlyCh1.samples.every((s) => s.band.startsWith("ch1-")));
    assert.equal(onlyCh1.ch2Scale, 1);

    const ch1ch4 = spectrumForAperture(demo.cubes, demo.apertures[0], {
      1: true,
      2: false,
      3: false,
      4: true,
    });
    assert.ok(ch1ch4.samples.some((s) => s.band.startsWith("ch1-")));
    assert.ok(ch1ch4.samples.some((s) => s.band.startsWith("ch4-")));
    assert.ok(ch1ch4.samples.every((s) => s.band.startsWith("ch1-") || s.band.startsWith("ch4-")));
    assert.equal(ch1ch4.ch2Scale, 1);

    const ch1ch2 = spectrumForAperture(demo.cubes, demo.apertures[0], {
      1: true,
      2: true,
      3: false,
      4: false,
    });
    assert.equal(ch1ch2.ch2Scale, 1);
    assert.ok(ch1ch2.stitches.length > 0);
    assert.ok(ch1ch2.samples.every((s) => s.band.startsWith("ch1-") || s.band.startsWith("ch2-")));
  });
});

describe("demo", () => {
  it("keeps the unscaled continuum and a ch1/ch2 stitch", () => {
    const demo = buildDemo();
    const stitched = spectrumForAperture(
      demo.cubes,
      demo.apertures[0],
      { 1: true, 2: true, 3: false, 4: false },
    );
    assert.equal(stitched.ch2Scale, 1);
    const sample = stitched.samples.reduce((best, s) =>
      Math.abs(s.wave - 5.8) < Math.abs(best.wave - 5.8) ? s : best,
    );
    const model = demoFluxJy(5.8);
    assert.ok(sample.flux > model * 0.45 && sample.flux < model * 1.15, `${sample.flux} vs ${model}`);
    assert.ok(stitched.stitches.some((mark) => mark.left.startsWith("ch1-") && mark.right.startsWith("ch2-")));
    assert.ok(stitched.samples.some((s) => s.wave > 9.5 && s.wave < 9.9 && s.flux < 0));
  });
});

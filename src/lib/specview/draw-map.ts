import type { Aperture, Cube } from "./types.ts";
import { heatRgb } from "./color.ts";
import type { SliceView } from "./color.ts";
import { skyCirclePixels } from "./wcs.ts";
import { formatSci } from "./format.ts";

export type MapPaths = {
  id: string;
  label: string;
  selected: boolean;
  outer: Array<{ x: number; y: number }>;
  inner: Array<{ x: number; y: number }>;
};

export function aperturePaths(
  cube: Cube,
  apertures: Aperture[],
  selectedId: string | null,
): MapPaths[] {
  return apertures.map((ap, index) => ({
    id: ap.id,
    label: String(index + 1),
    selected: ap.id === selectedId,
    outer: ap.rOut > 0 ? skyCirclePixels(cube.wcs, ap.ra, ap.dec, ap.rOut) : [],
    inner:
      ap.kind === "annulus" && ap.rIn > 0
        ? skyCirclePixels(cube.wcs, ap.ra, ap.dec, ap.rIn)
        : [],
  }));
}

function polyPath(
  pts: Array<{ x: number; y: number }>,
  mapX: (x: number) => number,
  mapY: (y: number) => number,
): Path2D {
  const path = new Path2D();
  pts.forEach((p, i) => {
    const x = mapX(p.x + 0.5);
    const y = mapY(p.y + 0.5);
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  });
  path.closePath();
  return path;
}

export function renderMapFigure(opts: {
  cube: Cube;
  view: SliceView;
  mode: "intensity" | "ratio";
  title: string;
  subtitle: string;
  apertures: Aperture[];
  selectedId: string | null;
}): HTMLCanvasElement {
  const { cube, view } = opts;
  const dpr = 2;
  const width = 980;
  const height = 860;
  const canvas = document.createElement("canvas");
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#14120f";
  ctx.fillRect(0, 0, width, height);

  const plot = { l: 64, t: 78, size: 680 };
  const src = document.createElement("canvas");
  src.width = cube.nx;
  src.height = cube.ny;
  const sctx = src.getContext("2d");
  if (sctx) sctx.putImageData(new ImageData(view.rgba as unknown as ImageDataArray, cube.nx, cube.ny), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, plot.l, plot.t, plot.size, plot.size);
  ctx.strokeStyle = "#f4efe6";
  ctx.strokeRect(plot.l + 0.5, plot.t + 0.5, plot.size, plot.size);

  const mapX = (x: number) => plot.l + (x / cube.nx) * plot.size;
  const mapY = (y: number) => plot.t + (y / cube.ny) * plot.size;
  for (const ap of aperturePaths(cube, opts.apertures, opts.selectedId)) {
    if (ap.outer.length === 0) continue;
    const outer = polyPath(ap.outer, mapX, mapY);
    ctx.lineWidth = ap.selected ? 2.6 : 1.6;
    ctx.strokeStyle = "#1a120c";
    ctx.stroke(outer);
    ctx.strokeStyle = "#f4efe6";
    ctx.lineWidth = ap.selected ? 1.6 : 1;
    ctx.stroke(outer);
    if (ap.inner.length > 0) {
      const inner = polyPath(ap.inner, mapX, mapY);
      ctx.strokeStyle = "#1a120c";
      ctx.lineWidth = 2.2;
      ctx.stroke(inner);
      ctx.strokeStyle = "#e0a15a";
      ctx.lineWidth = 1.3;
      ctx.stroke(inner);
    }
    let sx = 0;
    let sy = 0;
    for (const p of ap.outer) {
      sx += p.x;
      sy += p.y;
    }
    sx /= ap.outer.length;
    sy /= ap.outer.length;
    ctx.fillStyle = "#f4efe6";
    ctx.font = "600 16px 'Source Sans 3', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(ap.label, mapX(sx + 0.5), mapY(sy + 0.5));
  }

  const barX = plot.l + plot.size + 28;
  const barW = 18;
  const barH = plot.size;
  for (let y = 0; y < barH; y++) {
    const t = 1 - y / Math.max(1, barH - 1);
    const [r, g, b] = heatRgb(t);
    ctx.fillStyle = `rgb(${r} ${g} ${b})`;
    ctx.fillRect(barX, plot.t + y, barW, 1);
  }
  ctx.strokeStyle = "#f4efe6";
  ctx.strokeRect(barX + 0.5, plot.t + 0.5, barW, barH);
  ctx.fillStyle = "#f4efe6";
  ctx.font = "12px 'Source Sans 3', sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(formatSci(view.hi), barX + barW + 8, plot.t + 8);
  ctx.fillText(formatSci(view.lo), barX + barW + 8, plot.t + barH - 8);
  ctx.textBaseline = "top";
  ctx.fillText(opts.mode === "intensity" ? cube.bunit : "p95 / сигнал", barX, plot.t + barH + 10);

  ctx.fillStyle = "#f4efe6";
  ctx.font = "600 22px 'Source Serif 4', Georgia, serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(opts.title, plot.l, 16);
  ctx.font = "14px 'Source Sans 3', sans-serif";
  ctx.fillStyle = "#a89f91";
  ctx.fillText(opts.subtitle, plot.l, 46);
  return canvas;
}

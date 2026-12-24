import { useCallback, useEffect, useRef, useState } from "react";
import type { Aperture, ApertureKind, Cube, Tool } from "@/lib/specview/types.ts";
import type { SliceView } from "@/lib/specview/color.ts";
import { aperturePaths, renderMapFigure } from "@/lib/specview/draw-map.ts";
import { downloadBlob, formatSci, imageFilename } from "@/lib/specview/format.ts";
import { pixelToSky, plateScaleArcsec, separationArcsec, skyOffset, skyToPixel } from "@/lib/specview/wcs.ts";

export type Draft = {
  kind: ApertureKind;
  ra: number;
  dec: number;
  rOut: number;
  rIn: number;
};

type Drag =
  | { kind: "pan"; cx: number; cy: number; x: number; y: number }
  | { kind: "move"; id: string; grabRa: number; grabDec: number }
  | { kind: "rout"; id: string }
  | { kind: "rin"; id: string }
  | { kind: "create"; kindAp: ApertureKind; ra: number; dec: number };

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function svgPath(pts: Array<{ x: number; y: number }>): string {
  if (pts.length === 0) return "";
  const body = pts
    .map((p, i) => `${i === 0 ? "M" : "L"}${(p.x + 0.5).toFixed(2)} ${(p.y + 0.5).toFixed(2)}`)
    .join(" ");
  return `${body} Z`;
}

function eventSky(svg: SVGSVGElement, cube: Cube, clientX: number, clientY: number) {
  const pt = svg.createSVGPoint();
  pt.x = clientX;
  pt.y = clientY;
  const ctm = svg.getScreenCTM();
  if (!ctm) return pixelToSky(cube.wcs, 0, 0);
  const p = pt.matrixTransform(ctm.inverse());
  return pixelToSky(cube.wcs, p.x - 0.5, p.y - 0.5);
}

function toleranceArcsec(svg: SVGSVGElement, cube: Cube): number {
  const ctm = svg.getScreenCTM();
  const screenPerPix = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
  const pix = 12 / Math.max(screenPerPix, 1e-3);
  return Math.max(0.12, pix * plateScaleArcsec(cube.wcs));
}

export function MapPanel({
  title,
  mode,
  note,
  cube,
  view,
  waveLabel,
  waveUm,
  apertures,
  draft,
  selectedId,
  tool,
  target,
  onSelect,
  onChange,
  onDraft,
  onCommitDraft,
}: {
  title: string;
  mode: "intensity" | "ratio";
  note: string;
  cube: Cube | null;
  view: SliceView | null;
  waveLabel: string;
  waveUm: number;
  apertures: Aperture[];
  draft: Draft | null;
  selectedId: string | null;
  tool: Tool;
  target: string;
  onSelect: (id: string) => void;
  onChange: (ap: Aperture) => void;
  onDraft: (draft: Draft | null) => void;
  onCommitDraft: (draft: Draft) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [cam, setCam] = useState({ zoom: 1, x: 0, y: 0 });
  const userCam = useRef(false);
  const drag = useRef<Drag | null>(null);
  const apRef = useRef(apertures);
  apRef.current = apertures;

  const fit = useCallback(() => {
    const stage = stageRef.current;
    if (!stage || !cube) return;
    const z = Math.min(stage.clientWidth / cube.nx, stage.clientHeight / cube.ny) * 0.94;
    if (!Number.isFinite(z) || z <= 0) return;
    setCam({
      zoom: z,
      x: (stage.clientWidth - cube.nx * z) / 2,
      y: (stage.clientHeight - cube.ny * z) / 2,
    });
  }, [cube]);

  useEffect(() => {
    userCam.current = false;
    fit();
  }, [cube?.uid, fit]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => {
      if (!userCam.current) fit();
    });
    observer.observe(stage);
    return () => observer.disconnect();
  }, [fit]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !cube || !view) return;
    canvas.width = cube.nx;
    canvas.height = cube.ny;
    canvas.getContext("2d")?.putImageData(new ImageData(view.rgba, cube.nx, cube.ny), 0, 0);
  }, [cube, view]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      userCam.current = true;
      const rect = stage.getBoundingClientRect();
      const mx = event.clientX - rect.left;
      const my = event.clientY - rect.top;
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      setCam((prev) => {
        const zoom = Math.min(80, Math.max(0.2, prev.zoom * factor));
        const ix = (mx - prev.x) / prev.zoom;
        const iy = (my - prev.y) / prev.zoom;
        return { zoom, x: mx - ix * zoom, y: my - iy * zoom };
      });
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, []);

  const shown: Aperture[] = draft
    ? [
        ...apertures,
        {
          id: "draft",
          kind: draft.kind,
          ra: draft.ra,
          dec: draft.dec,
          rOut: draft.rOut,
          rIn: draft.rIn,
          comment: "",
        },
      ]
    : apertures;

  function save() {
    if (!cube || !view) return;
    const figure = renderMapFigure({
      cube,
      view,
      mode,
      title,
      subtitle: `${target} · ${waveLabel} · ${cube.band}`,
      apertures: shown.filter((ap) => ap.id !== "draft" || ap.rOut > 0),
      selectedId,
    });
    figure.toBlob((blob) => {
      if (blob) {
        downloadBlob(
          blob,
          imageFilename(target, mode === "intensity" ? "intensity" : "not-snr", waveUm),
        );
      }
    });
  }

  function onPointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (!cube || !svgRef.current) return;
    if (event.button === 2) return;
    const svg = svgRef.current;
    svg.setPointerCapture(event.pointerId);
    const sky = eventSky(svg, cube, event.clientX, event.clientY);
    const tol = toleranceArcsec(svg, cube);
    const list = apRef.current;
    const selected = list.find((ap) => ap.id === selectedId) ?? null;

    if (selected && (tool !== "pan" || event.button === 0)) {
      const east = skyOffset(selected.ra, selected.dec, selected.rOut, 0);
      if (separationArcsec(sky.ra, sky.dec, east.ra, east.dec) <= tol) {
        drag.current = { kind: "rout", id: selected.id };
        return;
      }
      if (selected.kind === "annulus" && selected.rIn > 0) {
        const north = skyOffset(selected.ra, selected.dec, 0, selected.rIn);
        if (separationArcsec(sky.ra, sky.dec, north.ra, north.dec) <= tol) {
          drag.current = { kind: "rin", id: selected.id };
          return;
        }
      }
    }

    let hit: Aperture | null = null;
    for (let i = list.length - 1; i >= 0; i--) {
      const ap = list[i];
      const r = separationArcsec(sky.ra, sky.dec, ap.ra, ap.dec);
      const onBody = ap.kind === "annulus" ? r <= ap.rOut && r >= ap.rIn : r <= ap.rOut;
      if (onBody || r <= tol) {
        hit = ap;
        break;
      }
    }

    if (event.button === 1 || tool === "pan") {
      if (hit) onSelect(hit.id);
      drag.current = { kind: "pan", cx: event.clientX, cy: event.clientY, x: cam.x, y: cam.y };
      userCam.current = true;
      return;
    }

    if (hit) {
      onSelect(hit.id);
      drag.current = {
        kind: "move",
        id: hit.id,
        grabRa: sky.ra - hit.ra,
        grabDec: sky.dec - hit.dec,
      };
      return;
    }

    if (tool === "circle" || tool === "annulus") {
      drag.current = { kind: "create", kindAp: tool, ra: sky.ra, dec: sky.dec };
      onDraft({ kind: tool, ra: sky.ra, dec: sky.dec, rOut: 0, rIn: 0 });
    }
  }

  function onPointerMove(event: React.PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    if (!current || !cube || !svgRef.current) return;
    if (current.kind === "pan") {
      setCam({
        zoom: cam.zoom,
        x: current.x + event.clientX - current.cx,
        y: current.y + event.clientY - current.cy,
      });
      return;
    }
    const sky = eventSky(svgRef.current, cube, event.clientX, event.clientY);
    if (current.kind === "create") {
      const r = separationArcsec(sky.ra, sky.dec, current.ra, current.dec);
      onDraft({
        kind: current.kindAp,
        ra: current.ra,
        dec: current.dec,
        rOut: r,
        rIn: current.kindAp === "annulus" ? r * 0.45 : 0,
      });
      return;
    }
    const ap = apRef.current.find((item) => item.id === current.id);
    if (!ap) return;
    if (current.kind === "move") {
      onChange({ ...ap, ra: sky.ra - current.grabRa, dec: sky.dec - current.grabDec });
      return;
    }
    const radius = separationArcsec(sky.ra, sky.dec, ap.ra, ap.dec);
    if (current.kind === "rout") {
      const rOut = Math.max(radius, ap.rIn + 0.02, 0.05);
      onChange({ ...ap, rOut });
      return;
    }
    onChange({ ...ap, rIn: Math.max(0, Math.min(radius, ap.rOut - 0.02)) });
  }

  function onPointerUp(event: React.PointerEvent<SVGSVGElement>) {
    const current = drag.current;
    drag.current = null;
    if (svgRef.current?.hasPointerCapture(event.pointerId)) {
      svgRef.current.releasePointerCapture(event.pointerId);
    }
    if (!current || current.kind !== "create" || !cube || !svgRef.current) {
      if (current?.kind === "create") onDraft(null);
      return;
    }
    const sky = eventSky(svgRef.current, cube, event.clientX, event.clientY);
    let rOut = separationArcsec(sky.ra, sky.dec, current.ra, current.dec);
    if (rOut < 0.05) rOut = 0.6;
    onCommitDraft({
      kind: current.kindAp,
      ra: current.ra,
      dec: current.dec,
      rOut,
      rIn: current.kindAp === "annulus" ? rOut * 0.45 : 0,
    });
    onDraft(null);
  }

  const paths = cube ? aperturePaths(cube, shown, selectedId) : [];
  const stretch = mode === "intensity" ? "растяжка 2–98%" : "растяжка 5–95%";

  return (
    <section className="panel map-panel flex min-h-0 min-w-0 flex-col">
      <header className="flex flex-wrap items-start justify-between gap-2 px-3 pt-2 pb-1">
        <div className="min-w-0">
          <h2 className="font-serif text-lg leading-tight">{title}</h2>
          <p className="text-sm text-muted">{waveLabel}</p>
        </div>
        <button type="button" className="btn" onClick={save} disabled={!cube || !view}>
          Сохранить картинку
        </button>
      </header>
      <div className="flex min-h-0 flex-1 gap-2 px-3">
        <div ref={stageRef} className="stage map-stage relative min-w-0 flex-1">
          {cube && view ? (
            <div
              className="absolute top-0 left-0"
              style={{
                transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.zoom})`,
                transformOrigin: "0 0",
                width: cube.nx,
                height: cube.ny,
              }}
            >
              <canvas
                ref={canvasRef}
                className="pixelated absolute inset-0 h-full w-full"
                aria-label={title}
              />
              <svg
                ref={svgRef}
                viewBox={`0 0 ${cube.nx} ${cube.ny}`}
                width={cube.nx}
                height={cube.ny}
                className="absolute inset-0"
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onContextMenu={(event) => event.preventDefault()}
              >
                <rect width={cube.nx} height={cube.ny} fill="transparent" />
                {paths.map((ap) => (
                  <g key={ap.id} pointerEvents="none">
                    <path
                      d={svgPath(ap.outer)}
                      fill={ap.selected ? "rgba(224,161,90,0.18)" : "transparent"}
                      stroke="#1a120c"
                      strokeWidth={ap.selected ? 0.55 : 0.35}
                    />
                    <path
                      d={svgPath(ap.outer)}
                      fill="none"
                      stroke="#f4efe6"
                      strokeWidth={ap.selected ? 0.28 : 0.16}
                    />
                    {ap.inner.length > 0 ? (
                      <path d={svgPath(ap.inner)} fill="none" stroke="#e0a15a" strokeWidth={0.22} />
                    ) : null}
                    {ap.selected && cube
                      ? (() => {
                          const source = shown.find((item) => item.id === ap.id);
                          if (!source) return null;
                          const east = skyToPixel(
                            cube.wcs,
                            ...(() => {
                              const p = skyOffset(source.ra, source.dec, source.rOut, 0);
                              return [p.ra, p.dec] as const;
                            })(),
                          );
                          const north =
                            source.kind === "annulus"
                              ? skyToPixel(
                                  cube.wcs,
                                  ...(() => {
                                    const p = skyOffset(source.ra, source.dec, 0, source.rIn);
                                    return [p.ra, p.dec] as const;
                                  })(),
                                )
                              : null;
                          const s = 3.2 / cam.zoom;
                          return (
                            <>
                              <rect
                                x={roundCoord(east.x + 0.5 - s / 2)}
                                y={roundCoord(east.y + 0.5 - s / 2)}
                                width={roundCoord(s)}
                                height={roundCoord(s)}
                                fill="#e0a15a"
                                stroke="#1a120c"
                                strokeWidth={0.15}
                              />
                              {north ? (
                                <rect
                                  x={roundCoord(north.x + 0.5 - s / 2)}
                                  y={roundCoord(north.y + 0.5 - s / 2)}
                                  width={roundCoord(s)}
                                  height={roundCoord(s)}
                                  fill="#f4efe6"
                                  stroke="#1a120c"
                                  strokeWidth={0.15}
                                />
                              ) : null}
                            </>
                          );
                        })()
                      : null}
                    <text
                      x={roundCoord(
                        ap.outer.reduce((sum, p) => sum + p.x, 0) / Math.max(1, ap.outer.length) +
                          0.5,
                      )}
                      y={roundCoord(
                        ap.outer.reduce((sum, p) => sum + p.y, 0) / Math.max(1, ap.outer.length) +
                          0.5,
                      )}
                      textAnchor="middle"
                      dominantBaseline="middle"
                      fill="#f4efe6"
                      fontSize={12 / cam.zoom}
                      fontFamily="Source Sans 3, sans-serif"
                    >
                      {ap.label}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          ) : (
            <p className="p-6 text-sm text-muted">Нет куба на этой длине волны.</p>
          )}
        </div>
        <div className="map-colorbar flex w-12 shrink-0 flex-col items-stretch py-1">
          <span className="text-right text-xs text-muted">{view ? formatSci(view.hi, 2) : ""}</span>
          <div className="heatbar my-1 min-h-0 flex-1" />
          <span className="text-right text-xs text-muted">{view ? formatSci(view.lo, 2) : ""}</span>
          <span className="mt-2 text-right text-xs text-muted">
            {mode === "intensity" ? cube?.bunit : "p95/F"}
          </span>
        </div>
      </div>
      <p className="map-note px-3 pt-1 pb-2 text-xs text-muted">
        {note} {cube ? <span className="text-fg">{cube.band}</span> : null} · {stretch}
        {view && mode === "ratio" ? ` · 95% = ${formatSci(view.p95)} ${cube?.bunit ?? ""}` : null}
      </p>
    </section>
  );
}

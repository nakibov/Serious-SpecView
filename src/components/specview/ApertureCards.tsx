import { useEffect, useState } from "react";
import type { Aperture, Cube, Sample } from "@/lib/specview/types.ts";
import { apertureGeometry } from "@/lib/specview/extract.ts";
import {
  diameterArcsec,
  downloadText,
  formatFixed,
  paramsCsv,
  paramsFilename,
  parseDec,
  parseLooseNumber,
  parseRa,
  spectrumCsv,
  spectrumFilename,
} from "@/lib/specview/format.ts";

function NumField({
  label,
  value,
  digits,
  parse = parseLooseNumber,
  onCommit,
}: {
  label: string;
  value: number;
  digits: number;
  parse?: (text: string) => number | null;
  onCommit: (value: number) => void;
}) {
  const [text, setText] = useState(() => value.toFixed(digits));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(value.toFixed(digits));
  }, [value, digits, focused]);
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span className="text-muted">{label}</span>
      <input
        className="field"
        inputMode="decimal"
        value={text}
        onFocus={() => setFocused(true)}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          setFocused(false);
          const next = parse(text);
          if (next === null) setText(value.toFixed(digits));
          else onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

export function ApertureCards({
  apertures,
  selectedId,
  cube,
  spectra,
  target,
  waveUm,
  ch2Scale,
  onSelect,
  onChange,
  onDelete,
}: {
  apertures: Aperture[];
  selectedId: string | null;
  cube: Cube | null;
  spectra: Array<{ id: string; samples: Sample[] }>;
  target: string;
  waveUm: number;
  ch2Scale: number;
  onSelect: (id: string) => void;
  onChange: (ap: Aperture) => void;
  onDelete: (id: string) => void;
}) {
  if (apertures.length === 0) {
    return (
      <section className="panel p-4">
        <h2 className="font-serif text-xl">Апертуры</h2>
        <p className="mt-2 text-sm text-muted">
          Выберите круг или кольцо и протяните по карте. Клик без протягивания ставит радиус 0.6″.
        </p>
      </section>
    );
  }

  return (
    <section className="aperture-dock flex flex-col gap-2">
      <h2 className="narrow-only font-serif text-xl">Апертуры</h2>
      <p className="narrow-only text-sm text-muted">
        Координаты в градусах, пиксели 0-based как в photutils, на кубе текущей карты
        {cube ? ` (${cube.band})` : ""}. Диаметр — удвоенный внешний радиус.
      </p>
      {apertures.map((ap, index) => {
        const geo = cube ? apertureGeometry(cube, ap) : null;
        const samples = spectra.find((item) => item.id === ap.id)?.samples ?? [];
        const selected = ap.id === selectedId;
        return (
          <article
            key={ap.id}
            className={selected ? "panel aperture-card is-selected p-4" : "panel aperture-card p-4"}
            onClick={() => onSelect(ap.id)}
          >
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-serif text-lg">
                {index + 1}. {ap.kind === "circle" ? "круг" : "кольцо"}
              </h3>
              <button type="button" className="btn" onClick={() => onDelete(ap.id)}>
                Удалить
              </button>
            </div>
            <div className="aperture-fields grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <NumField
                label="RA, град"
                value={ap.ra}
                digits={6}
                parse={parseRa}
                onCommit={(ra) => onChange({ ...ap, ra })}
              />
              <NumField
                label="Dec, град"
                value={ap.dec}
                digits={6}
                parse={parseDec}
                onCommit={(dec) => onChange({ ...ap, dec })}
              />
              <NumField
                label="R внешний, ″"
                value={ap.rOut}
                digits={3}
                onCommit={(rOut) =>
                  onChange({
                    ...ap,
                    rOut: Math.max(0.05, rOut),
                    rIn: Math.min(ap.rIn, Math.max(0, rOut - 0.02)),
                  })
                }
              />
              <NumField
                label="R внутренний, ″"
                value={ap.rIn}
                digits={3}
                onCommit={(rIn) =>
                  onChange({
                    ...ap,
                    kind: rIn > 0 ? "annulus" : "circle",
                    rIn: Math.max(0, Math.min(rIn, ap.rOut - 0.02)),
                  })
                }
              />
            </div>
            <dl className="aperture-extra mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-muted">x, пикс</dt>
                <dd>{geo ? formatFixed(geo.x, 2) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted">y, пикс</dt>
                <dd>{geo ? formatFixed(geo.y, 2) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted">R внешний, пикс</dt>
                <dd>{geo ? formatFixed(geo.rOutPx, 2) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted">R внутренний, пикс</dt>
                <dd>{geo ? formatFixed(geo.rInPx, 2) : "—"}</dd>
              </div>
              <div>
                <dt className="text-muted">диаметр, ″</dt>
                <dd>{formatFixed(diameterArcsec(ap), 3)}</dd>
              </div>
              <div>
                <dt className="text-muted">масштаб, ″/пикс</dt>
                <dd>{geo ? formatFixed(geo.scale, 4) : "—"}</dd>
              </div>
            </dl>
            <label className="aperture-extra mt-3 flex flex-col gap-1 text-sm">
              <span className="text-muted">Комментарий</span>
              <textarea
                className="field min-h-20 py-2"
                value={ap.comment}
                onChange={(event) => onChange({ ...ap, comment: event.target.value })}
                onClick={(event) => event.stopPropagation()}
              />
            </label>
            <div className="aperture-actions mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                onClick={(event) => {
                  event.stopPropagation();
                  if (!cube || !geo) return;
                  downloadText(
                    paramsCsv({
                      target,
                      ap,
                      x: geo.x,
                      y: geo.y,
                      rOutPx: geo.rOutPx,
                      rInPx: geo.rInPx,
                      band: cube.band,
                      waveUm,
                    }),
                    paramsFilename(target, ap),
                  );
                }}
              >
                Сохранить параметры
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={(event) => {
                  event.stopPropagation();
                  const bands = [...new Set(samples.map((sample) => sample.band))].join(" ");
                  downloadText(
                    spectrumCsv({
                      target,
                      ap,
                      ch2Scale,
                      bandNote: bands,
                      samples,
                    }),
                    spectrumFilename(target, ap),
                  );
                }}
              >
                Сохранить спектр
              </button>
              <span className="aperture-extra self-center text-sm break-all text-muted">{spectrumFilename(target, ap)}</span>
            </div>
          </article>
        );
      })}
    </section>
  );
}

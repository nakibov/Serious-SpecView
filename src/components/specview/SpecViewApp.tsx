import { useEffect, useMemo, useRef, useState } from "react";
import type { Aperture, Channels, Cube, Tool, WaveUnit, YScale } from "@/lib/specview/types.ts";
import { BAND_ORDER, bandChannel } from "@/lib/specview/types.ts";
import { buildDemo } from "@/lib/specview/demo.ts";
import { colorizeSlice, heatCss } from "@/lib/specview/color.ts";
import {
  clearExtractionCache,
  cubeAtWavelength,
  nearestWaveIndex,
  sliceAt,
  spectrumForAperture,
} from "@/lib/specview/extract.ts";
import { loadFitsFiles } from "@/lib/specview/fits.ts";
import { parseCoordinate, parseLooseNumber } from "@/lib/specview/format.ts";
import { APP_VERSION } from "@/lib/specview/version.ts";
import { umToWavenumber, wavenumberToUm } from "@/lib/specview/scale.ts";
import { pixelToSky } from "@/lib/specview/wcs.ts";
import { ApertureCards } from "@/components/specview/ApertureCards.tsx";
import { MapPanel } from "@/components/specview/MapPanel.tsx";
import type { Draft } from "@/components/specview/MapPanel.tsx";
import { SpectrumPanel } from "@/components/specview/SpectrumPanel.tsx";

const TOOLS: Array<{ id: Tool; label: string }> = [
  { id: "circle", label: "Круг" },
  { id: "annulus", label: "Кольцо" },
  { id: "pan", label: "Сдвиг" },
];

export function SpecViewApp() {
  const demo = useState(buildDemo)[0];
  const [cubes, setCubes] = useState<Cube[]>(() => demo.cubes);
  const [target, setTarget] = useState(demo.target);
  const [synthetic, setSynthetic] = useState(true);
  const [apertures, setApertures] = useState<Aperture[]>(() => demo.apertures);
  const [selectedId, setSelectedId] = useState<string | null>(demo.apertures[0]?.id ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tool, setTool] = useState<Tool>("circle");
  const [waveUm, setWaveUm] = useState(demo.waveUm);
  const [unit, setUnit] = useState<WaveUnit>("um");
  const [waveText, setWaveText] = useState(demo.waveUm.toFixed(4));
  const [waveFocus, setWaveFocus] = useState(false);
  const [yScale, setYScale] = useState<YScale>("linear");
  const [channels, setChannels] = useState<Channels>({ 1: true, 2: true, 3: false, 4: false });
  const [warnings, setWarnings] = useState<string[]>([]);
  const [loading, setLoading] = useState<string | null>(null);
  const [manualRa, setManualRa] = useState("");
  const [manualDec, setManualDec] = useState("");
  const [manualDiameter, setManualDiameter] = useState("2");
  const [manualError, setManualError] = useState<string | null>(null);
  const nextId = useRef(2);
  const folderRef = useRef<HTMLInputElement>(null);

  const cube = useMemo(() => cubeAtWavelength(cubes, waveUm), [cubes, waveUm]);
  const waveIndex = cube ? nearestWaveIndex(cube.wave, waveUm) : 0;
  const sliceWave = cube ? cube.wave[waveIndex] : waveUm;

  const views = useMemo(() => {
    if (!cube) return null;
    const slice = sliceAt(cube, waveIndex);
    return {
      intensity: colorizeSlice(slice, "intensity"),
      ratio: colorizeSlice(slice, "ratio"),
    };
  }, [cube, waveIndex]);

  const plotted = useMemo(
    () =>
      apertures.map((ap, index) => {
        const stitched = spectrumForAperture(cubes, ap, channels);
        return {
          id: ap.id,
          label: String(index + 1),
          selected: ap.id === selectedId,
          samples: stitched.samples,
          stitches: stitched.stitches,
          stitchedScale: stitched.ch2Scale,
        };
      }),
    [apertures, cubes, channels, selectedId],
  );

  const ch2Scale = plotted.find((item) => item.selected)?.stitchedScale ?? plotted[0]?.stitchedScale ?? 1;

  const waveMin = cubes.reduce((min, item) => Math.min(min, item.wave[0]), Infinity);
  const waveMax = cubes.reduce(
    (max, item) => Math.max(max, item.wave[item.wave.length - 1]),
    -Infinity,
  );

  useEffect(() => {
    if (!waveFocus) {
      const shown = unit === "um" ? sliceWave : umToWavenumber(sliceWave);
      setWaveText(unit === "um" ? shown.toFixed(4) : shown.toFixed(2));
    }
  }, [sliceWave, unit, waveFocus]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (event.key === "Escape") setTool("pan");
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        setApertures((list) => list.filter((ap) => ap.id !== selectedId));
        setSelectedId((id) => {
          const rest = apertures.filter((ap) => ap.id !== id);
          return rest[0]?.id ?? null;
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, apertures]);

  function commitWave(text: string) {
    const value = parseLooseNumber(text);
    if (value === null || value <= 0) return;
    const um = unit === "um" ? value : wavenumberToUm(value);
    if (Number.isFinite(um) && um > 0) setWaveUm(um);
  }

  function step(dir: number) {
    if (!cube) return;
    const next = waveIndex + dir;
    if (next >= 0 && next < cube.nwave) {
      setWaveUm(cube.wave[next]);
      return;
    }
    const order = BAND_ORDER.map((id) => cubes.find((item) => item.band === id)).filter(
      (item): item is Cube => !!item,
    );
    const at = order.findIndex((item) => item.uid === cube.uid);
    const neighbor = order[at + dir];
    if (!neighbor) return;
    setWaveUm(dir > 0 ? neighbor.wave[0] : neighbor.wave[neighbor.wave.length - 1]);
  }

  function restoreDemo() {
    const fresh = buildDemo();
    clearExtractionCache();
    setCubes(fresh.cubes);
    setTarget(fresh.target);
    setSynthetic(true);
    setApertures(fresh.apertures);
    setSelectedId(fresh.apertures[0]?.id ?? null);
    setWaveUm(fresh.waveUm);
    setChannels({ 1: true, 2: true, 3: false, 4: false });
    setWarnings([]);
    nextId.current = 2;
  }

  async function openFiles(list: FileList | File[]) {
    setLoading("Читаю кубы…");
    setWarnings([]);
    try {
      const result = await loadFitsFiles(Array.from(list), (done, total, name) => {
        setLoading(name ? `${done + 1} / ${total} · ${name}` : `Прочитано ${total}`);
      });
      clearExtractionCache();
      setCubes(result.cubes);
      setTarget(result.target);
      setSynthetic(false);
      setWarnings(result.warnings);
      const first = result.cubes[0];
      const center = pixelToSky(first.wcs, (first.nx - 1) / 2, (first.ny - 1) / 2);
      const ap: Aperture = {
        id: "a1",
        kind: "circle",
        ra: center.ra,
        dec: center.dec,
        rOut: 1,
        rIn: 0,
        comment: "",
      };
      setApertures([ap]);
      setSelectedId("a1");
      nextId.current = 2;
      setWaveUm(first.wave[Math.min(first.nwave - 1, Math.floor(first.nwave / 5))]);
      setChannels({ 1: true, 2: true, 3: false, 4: false });
    } catch (error) {
      setWarnings([error instanceof Error ? error.message : "Не удалось прочитать файлы"]);
    } finally {
      setLoading(null);
    }
  }

  function commitDraft(next: Draft) {
    const id = `a${nextId.current++}`;
    const ap: Aperture = { ...next, id, comment: "" };
    setApertures((list) => [...list, ap]);
    setSelectedId(id);
  }

  function addManualAperture() {
    const ra = parseCoordinate(manualRa);
    const dec = parseCoordinate(manualDec);
    const diameter = parseLooseNumber(manualDiameter);
    if (ra === null || dec === null || diameter === null || diameter <= 0) {
      setManualError("Нужны RA, Dec в градусах и диаметр больше нуля.");
      return;
    }
    if (ra < 0 || ra >= 360 || dec < -90 || dec > 90) {
      setManualError("RA должна быть в [0, 360), Dec — в [−90, 90].");
      return;
    }
    const id = `a${nextId.current++}`;
    const ap: Aperture = {
      id,
      kind: "circle",
      ra,
      dec,
      rOut: diameter / 2,
      rIn: 0,
      comment: "",
    };
    setApertures((list) => [...list, ap]);
    setSelectedId(id);
    setManualError(null);
  }

  const waveLabel = cube
    ? `${sliceWave.toFixed(4)} мкм · ${umToWavenumber(sliceWave).toFixed(1)} см⁻¹`
    : "нет среза";
  const channelOff =
    cube && !channels[bandChannel(cube.band)] ? " · этот канал не включён в спектр" : "";

  const loaded = BAND_ORDER.filter((id) => cubes.some((item) => item.band === id));

  return (
    <div
      className="app-shell bg-bg text-fg"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (event.dataTransfer.files.length > 0) void openFiles(event.dataTransfer.files);
      }}
    >
      <header className="app-header">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-xs tracking-widest text-brass uppercase">MIRI MRS</p>
            <h1 className="font-serif text-3xl leading-tight">Serious SpecView {APP_VERSION}</h1>
            <p className="narrow-only max-w-xl text-sm text-muted">
              Две карты одного среза и сшитый спектр цилиндрической апертуры. Файлы читаются в
              браузере и никуда не отправляются.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={restoreDemo}>
              Демо-куб
            </button>
            <button type="button" className="btn btn-primary" onClick={() => folderRef.current?.click()}>
              Открыть папку S3D
            </button>
            <input
              ref={(node) => {
                folderRef.current = node;
                node?.setAttribute("webkitdirectory", "");
                node?.setAttribute("directory", "");
              }}
              className="hidden"
              type="file"
              multiple
              onChange={(event) => {
                if (event.target.files && event.target.files.length > 0) {
                  void openFiles(event.target.files);
                }
                event.target.value = "";
              }}
            />
          </div>
        </div>
        <div className="mt-3 grid gap-2 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_auto]">
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            <span className="text-muted">Объект в имени файла</span>
            <input
              className="field"
              value={target}
              onChange={(event) => setTarget(event.target.value)}
            />
          </label>
          <div className="flex flex-col gap-1 text-sm">
            <span className="text-muted">Длина волны среза</span>
            <div className="wave-controls flex flex-wrap gap-2">
              <button type="button" className="btn" onClick={() => step(-1)} aria-label="Предыдущий срез">
                − срез
              </button>
              <input
                className="field w-28"
                inputMode="decimal"
                value={waveText}
                onFocus={() => setWaveFocus(true)}
                onChange={(event) => setWaveText(event.target.value)}
                onBlur={() => {
                  setWaveFocus(false);
                  commitWave(waveText);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") (event.target as HTMLInputElement).blur();
                }}
              />
              <button
                type="button"
                className={unit === "um" ? "btn btn-primary" : "btn"}
                onClick={() => setUnit("um")}
              >
                мкм
              </button>
              <button
                type="button"
                className={unit === "cm-1" ? "btn btn-primary" : "btn"}
                onClick={() => setUnit("cm-1")}
              >
                см⁻¹
              </button>
              <button type="button" className="btn" onClick={() => step(1)} aria-label="Следующий срез">
                + срез
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            {TOOLS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={tool === item.id ? "btn btn-primary" : "btn"}
                aria-pressed={tool === item.id}
                onClick={() => setTool(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
        <label className="mt-2 block">
          <span className="sr-only">Длина волны</span>
          <input
            type="range"
            min={Number.isFinite(waveMin) ? waveMin : 0}
            max={Number.isFinite(waveMax) ? waveMax : 1}
            step={0.001}
            value={Math.min(Math.max(waveUm, waveMin), waveMax)}
            onChange={(event) => setWaveUm(Number(event.target.value))}
          />
        </label>
        <div className="narrow-only mt-2 flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted">
            Тяните центр, чтобы сдвинуть. Латунный квадрат — внешний радиус, светлый — внутренний.
          </span>
        </div>
        <ul className="mt-2 flex flex-wrap gap-2">
          {loaded.map((id) => {
            const on = channels[bandChannel(id)];
            return (
              <li key={id} className={on ? "chip chip-on" : "chip"}>
                {id}
              </li>
            );
          })}
        </ul>
        {synthetic ? (
          <p className="narrow-only mt-3 text-sm text-muted">
            Сейчас синтетический {target}. Это не архив MAST: континуум, лёд, силикат на 9.7 мкм и
            шум. На 9.7 мкм часть отсчётов в апертуре уходит ниже нуля — там виден пропуск
            логарифма. Стык ch1/ch2 в демо-кубе оставлен без масштабирования.
          </p>
        ) : null}
        {loading ? <p className="mt-3 text-sm text-brass">{loading}</p> : null}
        {warnings.length > 0 ? (
          <ul className="mt-3 space-y-1 text-sm text-brass">
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </header>

      <main className="app-main">
        <div className="workspace">
        <div className="maps">
          <MapPanel
            title="Интенсивность"
            mode="intensity"
            note="Поверхностная яркость среза."
            cube={cube}
            view={views?.intensity ?? null}
            waveLabel={`${waveLabel}${channelOff}`}
            waveUm={sliceWave}
            apertures={apertures}
            draft={draft}
            selectedId={selectedId}
            tool={tool}
            target={target}
            onSelect={setSelectedId}
            onChange={(ap) => setApertures((list) => list.map((item) => (item.id === ap.id ? ap : item)))}
            onDraft={setDraft}
            onCommitDraft={commitDraft}
          />
          <MapPanel
            title="не сигнал-шум"
            mode="ratio"
            note="95-й перцентиль среза, делённый на сигнал в пикселе. Это не отношение сигнал/шум: ярче там, где сигнал слабее перцентиля. Нулевой и нечисловой сигнал закрашен серым."
            cube={cube}
            view={views?.ratio ?? null}
            waveLabel={`${waveLabel}${channelOff}`}
            waveUm={sliceWave}
            apertures={apertures}
            draft={draft}
            selectedId={selectedId}
            tool={tool}
            target={target}
            onSelect={setSelectedId}
            onChange={(ap) => setApertures((list) => list.map((item) => (item.id === ap.id ? ap : item)))}
            onDraft={setDraft}
            onCommitDraft={commitDraft}
          />
        </div>
        <SpectrumPanel
          series={plotted.map(({ id, label, selected, samples, stitches }) => ({
            id,
            label,
            selected,
            samples,
            stitches,
          }))}
          yScale={yScale}
          onYScale={setYScale}
          channels={channels}
          onToggle={(channel) => setChannels((prev) => ({ ...prev, [channel]: !prev[channel] }))}
          target={target}
        />
        </div>
        <section className="panel px-3 py-2">
          <div className="flex flex-wrap items-end gap-2">
            <h2 className="mr-2 font-serif text-lg">Апертура по координатам</h2>
          <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              <span className="text-muted">RA, град</span>
              <input
                className="field"
                inputMode="decimal"
                value={manualRa}
                onChange={(event) => setManualRa(event.target.value)}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              <span className="text-muted">Dec, град</span>
              <input
                className="field"
                inputMode="decimal"
                value={manualDec}
                onChange={(event) => setManualDec(event.target.value)}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              <span className="text-muted">Диаметр, ″</span>
              <input
                className="field"
                inputMode="decimal"
                value={manualDiameter}
                onChange={(event) => setManualDiameter(event.target.value)}
              />
            </label>
            <div className="flex items-end">
              <button type="button" className="btn btn-primary w-full" onClick={addManualAperture}>
                Добавить апертуру
              </button>
            </div>
          </div>
          </div>
          {manualError ? <p className="mt-2 text-sm text-brass">{manualError}</p> : null}
        </section>
        <ApertureCards
          apertures={apertures}
          selectedId={selectedId}
          cube={cube}
          spectra={plotted}
          target={target}
          waveUm={sliceWave}
          ch2Scale={ch2Scale}
          onSelect={setSelectedId}
          onChange={(ap) => setApertures((list) => list.map((item) => (item.id === ap.id ? ap : item)))}
          onDelete={(id) => {
            setApertures((list) => list.filter((ap) => ap.id !== id));
            setSelectedId((current) => (current === id ? null : current));
          }}
        />
        <p className="narrow-only text-sm text-muted">
          Поток: сумма не-NaN пикселей внутри апертуры × 10<sup>6</sup> × PIXAR_SR, в Jy.
          Апертура — круг в пикселях после перевода центра и радиуса через WCS, как
          SkyCircularAperture.to_pixel. Сшивка как в remote_x: каждый выбранный подканал до
          начала следующего, ch4-long обрезан на 28.629 мкм. Масштабирование подканалов выключено.
        </p>
      </main>
      <style>{`.heatbar{background:${heatCss()}}`}</style>
    </div>
  );
}

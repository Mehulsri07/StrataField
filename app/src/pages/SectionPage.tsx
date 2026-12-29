import { useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useNavigate } from "react-router-dom";
import { Marker, Polygon, Polyline, CircleMarker, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import type { ElevationGrid, Section } from "@strata/core";
import { METRES_TO_FEET, groundProfile, heightAt, parseElevationGrid, COVERAGE_KM, corridorPolygons, exampleLines, midpoints, placeAlongPath, thinAlongLine, type LatLon } from "@strata/core";
import { toast } from "sonner";
import { Eraser, FileText, ImageDown, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { LoadError, Page, PageHeader } from "@/components/app/Page";
import { useConfirm } from "@/components/app/Confirm";
import { BaseMap } from "@/components/map/BaseMap";
import { BorewellPins } from "@/components/map/BorewellPins";
import { SectionDrawing, type SectionGround, type SectionWell } from "@/components/geology/SectionDrawing";
import { FAMILY_COLOURS } from "@/components/geology/LayerDialog";
import { useLayerPopup } from "@/components/geology/useLayerPopup";
import { api, isPreview } from "@/lib/api";
import { useBorewells, useDataVersion, useLoad } from "@/lib/data";
import { formatWhen } from "@/lib/format";
import { text } from "@/text";

const handleIcon = (label: string) =>
  L.divIcon({ className: "", html: `<div class="strata-handle">${label}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
/** A bend in the line: drag to move, double-click to remove. */
const bendIcon = L.divIcon({ className: "", html: `<div class="strata-bend" title="Drag to move this bend. Double-click to remove it."></div>`, iconSize: [16, 16], iconAnchor: [8, 8] });
/** The middle of a part of the line: drag it to add a bend there. */
const midIcon = L.divIcon({ className: "", html: `<div class="strata-mid" title="Drag to bend the line here"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] });

/** Zooms the map to the whole line when a line is chosen (not while dragging its points). */
function FitLine({ path, trigger }: { path: LatLon[]; trigger: number }) {
  const map = useMap();
  useEffect(() => {
    if (path.length >= 2 && trigger) map.fitBounds(path, { padding: [40, 40], animate: false });
  }, [map, trigger]); // eslint-disable-line react-hooks/exhaustive-deps -- only when a new line is chosen
  return null;
}

function TapToPlace({ onTap }: { onTap: (p: LatLon) => void }) {
  useMapEvents({ click: (e) => onTap([e.latlng.lat, e.latlng.lng]) });
  return null;
}

export function SectionPage() {
  const navigate = useNavigate();
  const { bump } = useDataVersion();
  const items = useBorewells();
  const saved = useLoad("sections", () => api.sections.list());
  // The line: A, any bends, then A′.
  const [path, setPath] = useState<LatLon[]>([]);
  const a = path[0] ?? null, b = path.length >= 2 ? path[path.length - 1] : null;
  const [half, setHalf] = useState(2);
  const [showEstimates, setShowEstimates] = useState(true);
  const [showWater, setShowWater] = useState(true);
  const [showHeights, setShowHeights] = useState(false);
  const [grid, setGrid] = useState<ElevationGrid | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [openSectionId, setOpenSectionId] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [fitLine, setFitLine] = useState(0);
  const { showLayer, showSelection, popup } = useLayerPopup();
  const { ask, dialog } = useConfirm();

  const wells: (SectionWell & { latitude: number | null; longitude: number | null })[] = useMemo(
    () => (items.data ?? []).map((i) => ({ borewell: i.borewell, strata: i.strata, latitude: i.borewell.latitude, longitude: i.borewell.longitude })),
    [items.data],
  );
  const examples = useMemo(() => exampleLines(wells), [wells]);
  const result = useMemo(() => {
    if (path.length < 2) return null;
    const all = placeAlongPath(path, half, wells);
    // With very many borewells near the line, draw the closest one in each stretch (readable, and quick).
    return { ...all, placed: thinAlongLine(all.placed, all.lengthKm), near: all.placed.length };
  }, [path, half, wells]);
  const step = b ? 3 : a ? 2 : 1;

  // Ground heights (bundled with the app; loaded the first time heights are shown).
  useEffect(() => {
    if (!showHeights || grid) return;
    import("@/assets/lucknow-elevation.bin?url")
      .then((m) => fetch(m.default))
      .then((r) => r.arrayBuffer())
      .then((buf) => setGrid(parseElevationGrid(buf)))
      .catch((e) => toast.error(`Ground heights could not be loaded: ${e}`));
  }, [showHeights, grid]);
  const ground: SectionGround | undefined = useMemo(() => {
    if (!showHeights || !grid || path.length < 2) return undefined;
    return {
      // A borewell's own recorded ground height wins; otherwise the elevation data at its location.
      heightFt: (w) => {
        const b = w.borewell;
        const m = b.groundElevationM ?? (b.latitude != null && b.longitude != null ? heightAt(grid, b.latitude, b.longitude) : null);
        return m == null ? null : m * METRES_TO_FEET;
      },
      profile: groundProfile(grid, path, 200).map((g) => ({ km: g.km, ft: g.metres == null ? null : g.metres * METRES_TO_FEET })),
    };
  }, [showHeights, grid, path]);

  const top = useRef<HTMLDivElement>(null);
  /** The drawing is above the map, so a line just drawn brings it into view. */
  const showDrawing = () => requestAnimationFrame(() => top.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  const setLine = (points: LatLon[], id: string | null = null) => { setPath(points); setSelectedKey(null); setOpenSectionId(id); setFitLine((n) => n + 1); showDrawing(); };
  const tap = (p: LatLon) => { if (path.length < 2) { setPath([...path, p]); setSelectedKey(null); if (path.length === 1) showDrawing(); } };
  const clear = () => { setPath([]); setSelectedKey(null); setOpenSectionId(null); };
  /** Changes the line (moving a point, adding or removing a bend); the saved section no longer matches it. */
  const edit = (next: LatLon[]) => { setPath(next); setSelectedKey(null); setOpenSectionId(null); };
  const moved = (e: L.LeafletEvent): LatLon => { const ll = (e.target as L.Marker).getLatLng(); return [ll.lat, ll.lng]; };
  const bends = path.length - 2;

  const depthMax = result ? Math.max(100, ...result.placed.map((p) => p.item.borewell.totalDepth ?? 0)) : 100;
  const stretch = result && result.lengthKm > 0 ? Math.round(((result.lengthKm * 1000) / 1012) / ((depthMax * 0.3048) / 330)) : 0;

  const savePicture = async () => {
    if (!result) return;
    try {
      const { printableSvg, svgToPng, saveFile, fileName } = await import("@/lib/exporting");
      const markup = renderToStaticMarkup(<SectionDrawing placed={result.placed} lengthKm={result.lengthKm} showEstimates={showEstimates} showWater={showWater} ground={ground} forPrint />);
      const png = await svgToPng(printableSvg(markup), 2);
      const name = saved.data?.find((s) => s.id === openSectionId)?.name ?? "Cross-section";
      const path = await saveFile(`${fileName(name)}.png`, "png", png.bytes);
      if (path) toast.success("Picture saved");
    } catch (e) {
      toast.error(String(e));
    }
  };

  const savePdf = async () => {
    if (!result) return;
    try {
      const { buildSectionPdf, saveFile, fileName } = await import("@/lib/exporting");
      const name = saved.data?.find((s) => s.id === openSectionId)?.name ?? "Cross-section";
      const bytes = await buildSectionPdf({
        name, line: path, lengthKm: result.lengthKm, corridorKm: half, nearby: result.near,
        drawingMarkup: renderToStaticMarkup(<SectionDrawing placed={result.placed} lengthKm={result.lengthKm} showEstimates={showEstimates} showWater={showWater} ground={ground} forPrint />),
        borewells: result.placed.map((p) => ({ borewell: p.item.borewell, alongKm: p.alongKm, offsetKm: p.offsetKm, layers: p.item.strata.length })),
      });
      const out = await saveFile(`${fileName(name)}.pdf`, "pdf", bytes);
      if (out) toast.success("PDF saved");
    } catch (e) {
      toast.error(String(e));
    }
  };

  const saveSection = async (name: string) => {
    if (path.length < 2) return;
    try {
      const existing = saved.data?.find((s) => s.id === openSectionId);
      const s: Section = {
        id: existing && existing.name === name ? existing.id : "",
        name, line: path, corridorHalfKm: half, settings: { showEstimates, showWater, showHeights }, createdAt: "", updatedAt: "",
      };
      const out = await api.sections.save(s);
      setOpenSectionId(out.id);
      setNaming(null);
      bump();
      toast.success("Cross-section saved");
    } catch (e) {
      toast.error(String(e));
    }
  };

  const openSaved = (s: Section) => {
    setHalf(s.corridorHalfKm);
    setShowEstimates(s.settings.showEstimates !== false);
    setShowWater(s.settings.showWater !== false);
    setShowHeights(s.settings.showHeights === true);
    setLine(s.line, s.id);
  };

  const drawn = result && result.placed.length > 0;
  const [big, small] = step === 1 ? ["Click where the line starts", "Then click where it ends. The soil layers under the line are drawn here."]
    : step === 2 ? ["Now click where the line ends", "The soil layers under the line are drawn here."]
      : [`No borewells within ${half} km of this line`, "Include borewells farther away, or draw the line closer to some."];

  return (
    <Page className="max-w-[1464px]">
      <div ref={top}>
        <PageHeader
          title={text.pages.section.title}
          actions={a && (
            <>
              <Button variant="outline" onClick={clear}><Eraser />New line</Button>
              {drawn && <>
                <Button variant="outline" disabled={isPreview} onClick={savePicture}><ImageDown />Picture</Button>
                <Button variant="outline" disabled={isPreview} onClick={savePdf}><FileText />PDF</Button>
                <Button disabled={isPreview} onClick={() => setNaming(saved.data?.find((s) => s.id === openSectionId)?.name ?? `A–A′ ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`)}>Save</Button>
              </>}
            </>
          )}
        >
          {!result || !drawn ? (
            <div className="grid min-h-40 place-content-center gap-2 py-6 text-center" role="status">
              <p className="text-[34px] leading-tight font-black font-stretch-semi-condensed">{big}</p>
              <p className="text-lg text-muted-foreground">{small}</p>
            </div>
          ) : (
            <>
              <p className="num mt-3 text-lg text-muted-foreground">
                {result.lengthKm.toFixed(1)} km, {result.placed.length === 1 ? "1 borewell" : `${result.placed.length} borewells`}.
                {result.near > result.placed.length && ` These are the ones closest to the line, spread along it, of ${result.near} nearby.`}
                {bends > 0 && " Distances are measured along the line."}
                {stretch > 1 && ` Depth is stretched ${stretch} times, so thin layers can be seen.`}
              </p>
              <div className="mt-4 overflow-x-auto">
                <SectionDrawing
                  placed={result.placed} lengthKm={result.lengthKm} showEstimates={showEstimates} showWater={showWater} ground={ground} selectedKey={selectedKey}
                  onLayer={(layer) => { setSelectedKey(`l${layer.id}`); showLayer(layer); }}
                  onEstimate={(sel, key) => { setSelectedKey(key); showSelection(sel); }}
                />
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4 text-[15px]">
                <Legend swatch={<rect x="7" y="0" width="12" height="14" fill="#D4B862" stroke="var(--foreground)" strokeWidth="1.4" />}>Measured</Legend>
                <Legend swatch={<><rect width="26" height="14" fill="#2e2a24" /><rect width="26" height="14" fill={FAMILY_COLOURS.SAND} fillOpacity="0.5" /><path d="M0 13H26" stroke="var(--foreground)" strokeDasharray="6 4" /></>}>Estimate (within {COVERAGE_KM.estimate} km)</Legend>
                <Legend swatch={<><rect width="26" height="14" fill="#2e2a24" /><rect width="26" height="14" fill={FAMILY_COLOURS.SAND} fillOpacity="0.28" /><path d="M0 13H26" stroke="var(--foreground)" strokeDasharray="1.5 4" /></>}>Rough estimate ({COVERAGE_KM.estimate} to {COVERAGE_KM.rough} km)</Legend>
                <Legend swatch={<rect width="26" height="14" fill="url(#p-diagonal)" stroke="var(--input)" />}>Not enough borewells</Legend>
                <Legend swatch={<path d="M0 7H26" stroke="var(--water)" strokeWidth="4" />}>Water level</Legend>
                {ground && <Legend swatch={<path d="M0 9L9 5L17 8L26 4" stroke="#6b8e23" strokeWidth="2" fill="none" />}>Ground (approximate)</Legend>}
                <span className="text-muted-foreground">Click any layer to see where it comes from.</span>
              </div>
            </>
          )}
        </PageHeader>
      </div>
      <LoadError error={items.error} />

      <div className="grid items-start gap-x-9 gap-y-8 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <section className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5 pb-3.5">
            {examples ? (
              <>
                <span className="text-base text-muted-foreground">Ready lines:</span>
                <Button variant="outline" onClick={() => setLine(examples.northSouth)}>North to south</Button>
                <Button variant="outline" onClick={() => setLine(examples.westEast)}>West to east</Button>
              </>
            ) : <p className="text-base text-muted-foreground">Ready lines appear once two borewells have a location.</p>}
            {saved.data?.map((s) => (
              <span key={s.id} className="inline-flex max-w-full items-center rounded-md border border-input">
                <Button variant={s.id === openSectionId ? "secondary" : "ghost"} className="min-w-0 shrink border-0" onClick={() => openSaved(s)} title={`Saved ${formatWhen(s.updatedAt)}`}><span className="truncate">{s.name}</span></Button>
                <Button variant="ghost" size="icon" className="text-muted-foreground" aria-label={`Delete ${s.name}`}
                  onClick={async () => { if (await ask({ title: `Delete the cross-section “${s.name}”?`, body: "Only the saved line is deleted. Borewells are not touched.", confirmLabel: "Delete cross-section", danger: true })) { await api.sections.remove(s.id); if (s.id === openSectionId) setOpenSectionId(null); bump(); } }}>
                  <Trash2 />
                </Button>
              </span>
            ))}
          </div>
          <section aria-label="Map" className="relative isolate h-[560px] overflow-hidden rounded-lg">
            <BaseMap className={step < 3 ? "cursor-crosshair" : undefined}>
              <BorewellPins borewells={wells.map((w) => w.borewell)} faint />
              {step < 3 && <TapToPlace onTap={tap} />}
              <FitLine path={path} trigger={fitLine} />
              {b && corridorPolygons(path, half).map((band, i) => (
                <Polygon key={`c${i}`} positions={band} pathOptions={{ color: "#0d6883", weight: 1, dashArray: "4 3", fillOpacity: 0.1 }} />
              ))}
              {result?.placed.map((p) => (
                <Polyline key={p.item.borewell.id} positions={[[p.item.borewell.latitude!, p.item.borewell.longitude!], p.foot]} pathOptions={{ color: "#0d6883", weight: 1.2 }} />
              ))}
              {result?.placed.map((p) => (
                <CircleMarker key={`u${p.item.borewell.id}`} center={[p.item.borewell.latitude!, p.item.borewell.longitude!]} radius={6} pathOptions={{ color: "#ffffff", weight: 2, fillColor: "#0d6883", fillOpacity: 1 }} />
              ))}
              {b && <Polyline positions={path} pathOptions={{ color: "#16202a", weight: 3, className: "strata-section-line" }} />}
              {b && midpoints(path).map((m, i) => (
                <Marker key={`m${i}-${path.length}`} position={m} icon={midIcon} draggable
                  eventHandlers={{ dragend: (e) => edit([...path.slice(0, i + 1), moved(e), ...path.slice(i + 1)]) }} />
              ))}
              {path.slice(1, -1).map((p, j) => (
                <Marker key={`b${j}-${path.length}`} position={p} icon={bendIcon} draggable
                  eventHandlers={{
                    dragend: (e) => edit(path.map((q, k) => (k === j + 1 ? moved(e) : q))),
                    dblclick: () => edit(path.filter((_, k) => k !== j + 1)),
                  }} />
              ))}
              {a && <Marker position={a} icon={handleIcon("A")} draggable eventHandlers={{ dragend: (e) => edit([moved(e), ...path.slice(1)]) }} />}
              {b && <Marker position={b} icon={handleIcon("A′")} draggable eventHandlers={{ dragend: (e) => edit([...path.slice(0, -1), moved(e)]) }} />}
            </BaseMap>
            {step < 3 && (
              <div className="pointer-events-none absolute top-3 left-1/2 z-[500] -translate-x-1/2 rounded-md bg-foreground px-4 py-2 text-base font-semibold whitespace-nowrap text-background shadow-panel">
                {step === 1 ? "Click where the line should start" : "Now click where the line should end"}
              </div>
            )}
          </section>
          <p className="pt-3 text-base text-muted-foreground">
            {step === 3 ? "Drag A or A′ to move the line. Drag a dot on it to bend it, and double-click a bend to remove it." : "Click two spots on the map, or choose a ready line."}
          </p>
        </section>

        <div className="grid min-w-0 gap-7">
          <section>
            <h2 className="pb-3 text-[34px] leading-tight">Borewells used</h2>
            <label className="grid gap-3.5 pb-5 text-base" htmlFor="s-half">
              <span>Within <b className="num text-2xl font-extrabold font-stretch-semi-condensed">{half} km</b> of the line</span>
              <Slider id="s-half" value={[half]} min={0.5} max={5} step={0.25} onValueChange={(v) => setHalf(Array.isArray(v) ? v[0] : v)} />
            </label>
            {!drawn ? <p className="border-t border-border py-3.5 text-base text-muted-foreground">{result ? `None within ${half} km.` : "They are listed here once the line is drawn."}</p> : (
              <ol className="max-h-[420px] overflow-auto border-t border-border">
                {result.placed.map(({ item: { borewell: w }, alongKm, offsetKm }) => (
                  <li key={w.id} className="border-b border-border">
                    <button type="button" onClick={() => navigate(`/borewell/${w.id}`)} className="flex w-full items-center gap-3.5 px-1 py-2.5 text-left hover:bg-muted">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xl leading-tight font-extrabold font-stretch-semi-condensed" title={w.borewellId}>{w.ownerName || w.borewellId}</span>
                        <span className="block truncate text-[15px] text-muted-foreground">{w.area || w.city}</span>
                      </span>
                      <span className="num shrink-0 text-right text-[15px]">{alongKm.toFixed(1)} km from A<br /><span className={Math.abs(offsetKm) > half * 0.66 ? "text-warn" : "text-muted-foreground"}>{Math.abs(offsetKm).toFixed(1)} km off the line</span></span>
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <fieldset className="grid gap-1 text-base">
            <legend className="pb-1.5 text-2xl font-extrabold font-stretch-semi-condensed">Show</legend>
            <label className="flex min-h-11 items-center gap-3"><Checkbox checked={showEstimates} onCheckedChange={(v) => setShowEstimates(!!v)} />Estimated layers between borewells</label>
            <label className="flex min-h-11 items-center gap-3"><Checkbox checked={showWater} onCheckedChange={(v) => setShowWater(!!v)} />Water level</label>
            <label className="flex min-h-11 items-center gap-3"><Checkbox checked={showHeights} onCheckedChange={(v) => setShowHeights(!!v)} />Heights above sea level</label>
            {showHeights && <p className="text-[15px] text-muted-foreground">Heights come from satellite data (SRTM, via Terrain Tiles on AWS) and are right within a few metres; in built-up areas they partly include buildings. A ground height recorded with a borewell is used instead.</p>}
          </fieldset>
        </div>
      </div>

      <Dialog open={naming !== null} onOpenChange={(o) => !o && setNaming(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Save this cross-section</DialogTitle></DialogHeader>
          <label className="grid gap-1.5 text-sm" htmlFor="s-name">Name
            <Input id="s-name" value={naming ?? ""} onChange={(e) => setNaming(e.target.value)} autoFocus onKeyDown={(e) => { if (e.key === "Enter" && naming?.trim()) saveSection(naming.trim()); }} />
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNaming(null)}>{text.actions.cancel}</Button>
            <Button disabled={!naming?.trim()} onClick={() => naming && saveSection(naming.trim())}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {popup}
      {dialog}
    </Page>
  );
}

function Legend({ swatch, children }: { swatch: React.ReactNode; children: React.ReactNode }) {
  return <span className="inline-flex items-center gap-2"><svg width="26" height="14" aria-hidden="true">{swatch}</svg>{children}</span>;
}

import { useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { Map as LeafletMap } from "leaflet";
import type { Borewell, BorewellListItem, StrataLayer } from "@strata/core";
import { isRecentWater, recentCutoff, recordedItems, waterColour, waterPoints } from "@strata/core";
import { Layers, MapPin, Maximize, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PhoneRow } from "@/components/app/FieldRecords";
import { BAND_BOX, BandSearch, bandToggle, LoadError, MAP_ROW, Page, PageHeader } from "@/components/app/Page";
import { BaseMap } from "@/components/map/BaseMap";
import { BorewellPins, FitBorewells } from "@/components/map/BorewellPins";
import { WaterLayer, WaterLegend, WaterPeriod } from "@/components/map/WaterLayer";
import { StrataStrip } from "@/components/geology/patterns";
import { useLayerPopup } from "@/components/geology/useLayerPopup";
import { api } from "@/lib/api";
import { useBorewells, useLoad } from "@/lib/data";
import { useWaterYears } from "@/lib/hooks";
import { formatDate } from "@/lib/format";
import { text } from "@/text";
import { cn } from "cn";
import { isPhone } from "@/lib/platform";

export function MapPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const items = useBorewells();
  const recorded = useLoad("field-records", () => (isPhone ? api.field.list() : Promise.resolve([])));
  const [showWater, setShowWater] = useState(true);
  // Opened from a borewell ("Show on map"): select it and zoom to it once, until "Show all".
  const [focusId] = useState(() => params.get("select"));
  const [selectedId, setSelectedId] = useState<string | null>(focusId);
  const [fit, setFit] = useState(0);
  const { showLayer, popup } = useLayerPopup({ canEdit: !isPhone });

  // On the phone, with those recorded here that the computer's copy does not have yet.
  const onlyHere = useMemo(() => recordedItems(recorded.data ?? [], items.data ?? []), [recorded.data, items.data]);
  const all = useMemo(() => [...(items.data ?? []), ...onlyHere], [items.data, onlyHere]);
  const borewells = useMemo(() => all.map((i) => i.borewell), [all]);
  const located = useMemo(() => borewells.filter((b) => b.latitude != null && b.longitude != null), [borewells]);
  // The side list in ID order: sorted when the borewells change, not on every click.
  const listed = useMemo(() => [...located].sort((a, b) => a.borewellId.localeCompare(b.borewellId, undefined, { numeric: true })), [located]);
  const [map, setMap] = useState<LeafletMap | null>(null);
  const missing = borewells.length - located.length;
  const [years] = useWaterYears();
  const points = useMemo(() => waterPoints(borewells, years), [borewells, years]);
  const cutoff = useMemo(() => recentCutoff(borewells, years), [borewells, years]);
  const selected = all.find((i) => i.borewell.id === selectedId);
  const focus = useMemo(() => borewells.find((b) => b.id === focusId), [borewells, focusId]);
  // The same list from one draw to the next, so the map only moves at the start and on "Show all".
  const toFit = useMemo(() => (fit === 0 && focus ? [focus] : borewells), [fit, focus, borewells]);

  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matches = q ? listed.filter((b) => [b.borewellId, b.ownerName, b.area, b.ownerPhone].some((v) => v?.toLowerCase().includes(q))).slice(0, 6) : [];
  const goTo = (b: Borewell) => { setQuery(""); setSelectedId(b.id); map?.flyTo([b.latitude!, b.longitude!], Math.max(map.getZoom(), 16)); };

  if (isPhone) {
    return (
      <div className="relative h-full [&_.leaflet-control-zoom]:hidden">
        <BaseMap onReady={setMap}>
          {showWater && <WaterLayer points={points} />}
          <BorewellPins borewells={borewells} levels={showWater} selectedId={selectedId} onSelect={(b) => setSelectedId(b.id)} />
          <FitBorewells borewells={toFit} trigger={fit} />
        </BaseMap>
        <div className="absolute inset-x-3 top-3 z-[600] grid gap-2">
          <div className="rounded-lg shadow-panel"><BandSearch label={text.pages.map.phoneSearch} placeholder="Owner, area or ID" value={query} onChange={(e) => setQuery(e.target.value)} /></div>
          {matches.length > 0 && (
            <ul className="overflow-hidden rounded-lg bg-card shadow-panel">
              {matches.map((b) => (
                <li key={b.id} className="border-b border-border last:border-0">
                  <button type="button" onClick={() => goTo(b)} className="block min-h-14 w-full px-4 py-2 text-left active:bg-muted">
                    <span className="block truncate text-xl leading-tight font-extrabold font-stretch-semi-condensed">{b.ownerName || b.borewellId}</span>
                    <span className="block truncate text-[15px] text-muted-foreground">{[b.area, b.ownerName && b.borewellId].filter(Boolean).join(", ")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className={cn("h-11 shadow-panel", !showWater && "bg-card")} variant={showWater ? "default" : "outline"} aria-pressed={showWater} onClick={() => setShowWater((v) => !v)}>{text.pages.map.water}</Button>
            <Button size="sm" className="h-11 bg-card shadow-panel" variant="outline" onClick={() => setFit((n) => n + 1)}><Maximize />Show all</Button>
            <WaterPeriod size="sm" className="h-11! border border-input bg-card font-medium shadow-panel" />
          </div>
        </div>
        {selected && <SelectedCard item={selected} onClose={() => setSelectedId(null)} onOpen={() => navigate(`/${onlyHere.includes(selected) ? "field" : "borewell"}/${selected.borewell.id}`)}
          onLayer={onlyHere.includes(selected) ? undefined : (l) => showLayer(l)} />}
        {popup}
      </div>
    );
  }

  const listedNow = q ? listed.filter((b) => [b.borewellId, b.ownerName, b.area, b.ownerPhone, b.project].some((v) => v?.toLowerCase().includes(q))) : listed;
  const older = borewells.some((b) => b.waterLevel != null && !isRecentWater(b, cutoff));

  return (
    <Page full>
      <PageHeader
        title={`${q ? `${listedNow.length} of ` : ""}${located.length} on the map`}
        actions={
          <>
            {missing > 0 && <Button variant="outline" render={<Link to="/locate" />}><MapPin />{missing} without a location</Button>}
            <Button variant="outline" render={<Link to="/section" />}><Layers />{text.pages.section.title}</Button>
          </>
        }
      >
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <BandSearch label={text.pages.map.phoneSearch} placeholder="Owner, area, zone or ID" value={query} onChange={(e) => setQuery(e.target.value)} />
          <Button variant="outline" aria-pressed={showWater} onClick={() => setShowWater((v) => !v)} className={bandToggle(showWater)}>{text.pages.map.water}</Button>
          <WaterPeriod className={BAND_BOX} />
        </div>
      </PageHeader>

      <div className={MAP_ROW}>
        <section aria-label="Map" className="relative isolate min-h-0 overflow-hidden">
          <BaseMap onReady={setMap}>
            {showWater && <WaterLayer points={points} />}
            <BorewellPins borewells={q ? listedNow : borewells} levels={showWater} selectedId={selectedId} onSelect={(b) => setSelectedId(b.id)} />
            <FitBorewells borewells={toFit} trigger={fit} />
          </BaseMap>

          <Button className="absolute top-3 right-3 z-[500] bg-card shadow-panel" variant="outline" onClick={() => setFit((n) => n + 1)}><Maximize />Show all</Button>
          {showWater && points.length > 0 && <div className="absolute bottom-6 left-3 z-[500]"><WaterLegend older={older ? cutoff : null} /></div>}

          {!items.loading && !items.error && located.length === 0 && (
            <div className="absolute inset-0 z-[500] grid place-items-center bg-card/80 p-6 text-center">
              <div className="grid max-w-md gap-2">
                <p className="text-2xl font-extrabold font-stretch-semi-condensed">No borewells have a location yet</p>
                <p className="text-base text-muted-foreground">Give a borewell its location, from a photo's GPS, typed coordinates or the address, and it appears here.</p>
              </div>
            </div>
          )}
        </section>

        <aside aria-label="Borewells on the map" className="deep flex min-h-0 flex-col bg-(--surface)">
          <LoadError error={items.error} />
          {selected ? <Chosen item={selected} onOpen={() => navigate(`/borewell/${selected.borewell.id}`)} onLayer={(l) => showLayer(l)} />
            : located.length > 0 && <p className="px-6 py-7 text-lg text-muted-foreground">Click a number on the map, or a name here, to see that borewell.</p>}
          <ul className="min-h-0 flex-1 overflow-auto border-t border-border">
            {listedNow.map((b) => (
              <li key={b.id} className="border-b border-border [contain-intrinsic-size:auto_62px] [content-visibility:auto]">
                <button
                  type="button"
                  aria-pressed={b.id === selectedId}
                  // Chosen from the list, the borewell may be off the map or inside a group, so the map goes to it.
                  onClick={() => { setSelectedId(b.id); map?.flyTo([b.latitude!, b.longitude!], Math.max(map.getZoom(), 16)); }}
                  className={cn("flex min-h-15.5 w-full items-center gap-3 px-6 py-2 text-left hover:bg-accent", b.id === selectedId && "bg-accent")}
                >
                  <WaterDot b={b} cutoff={cutoff} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xl leading-tight font-extrabold font-stretch-semi-condensed" title={b.borewellId}>{b.ownerName || b.borewellId}</span>
                    <span className="block truncate text-[15px] text-muted-foreground">{b.area || b.city}</span>
                  </span>
                  <span className="num text-2xl leading-none font-extrabold font-stretch-semi-condensed">{b.waterLevel ?? "—"}</span>
                </button>
              </li>
            ))}
            {q && listedNow.length === 0 && <li className="px-6 py-8 text-2xl font-extrabold font-stretch-semi-condensed">No borewells match</li>}
          </ul>
        </aside>
      </div>
      {popup}
    </Page>
  );
}

/** The chosen borewell, above the list. */
function Chosen({ item: { borewell: b, strata }, onOpen, onLayer }: { item: BorewellListItem; onOpen: () => void; onLayer: (l: StrataLayer) => void }) {
  return (
    <section aria-label={`${b.borewellId} details`} className="shrink-0 px-6 py-6">
      <div className="flex gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-3 text-[30px] leading-[1.04] wrap-break-word">{b.ownerName || b.borewellId}</h2>
          <p className="mt-2 text-base text-muted-foreground">
            {b.area || b.city}
            {b.ownerName && <span className="num block truncate" title={b.borewellId}>{b.borewellId}</span>}
            {b.date && <span className="block">Lowered {formatDate(b.date)}</span>}
          </p>
        </div>
        {b.waterLevel != null && (
          <div className="num shrink-0 text-right">
            <div className="text-[48px] leading-[0.9] font-black tracking-tight font-stretch-semi-condensed">{b.waterLevel}<span className="text-xl"> ft</span></div>
            <div className="mt-2 text-[15px] text-muted-foreground">water{b.totalDepth != null && `, of ${b.totalDepth} ft`}{b.waterLevelOn && <span className="block">on {formatDate(b.waterLevelOn)}</span>}</div>
          </div>
        )}
      </div>
      {strata.length > 0 && <div className="mt-4"><StrataStrip strata={strata} totalDepth={b.totalDepth} waterLevel={b.waterLevel} width={292} height={34} onLayerClick={onLayer} /></div>}
      {b.locationSource === "address" && <p className="mt-3 text-[15px] text-muted-foreground">The place is approximate, from the address.</p>}
      <Button className="mt-5" onClick={onOpen}>{text.actions.openBorewell}</Button>
    </section>
  );
}

function WaterDot({ b, cutoff }: { b: Borewell; cutoff: string }) {
  const c = isRecentWater(b, cutoff) ? waterColour(b.waterLevel!) : [150, 160, 170];
  return <span className="size-3.5 shrink-0 rounded-full border-2 border-white" style={{ background: `rgb(${c.join(",")})` }} aria-hidden="true" />;
}

/** The chosen borewell, over the phone's map. */
function SelectedCard({ item, onClose, onOpen, onLayer }: {
  item: BorewellListItem; onClose: () => void; onOpen: () => void; onLayer?: (l: StrataLayer) => void;
}) {
  const b = item.borewell;
  return (
    <div className="deep absolute inset-x-3 bottom-3 z-[700] grid grid-cols-1 gap-3.5 rounded-[10px] bg-(--surface) p-4 shadow-panel" role="dialog" aria-label={`${b.borewellId} details`}>
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1"><PhoneRow name={b.ownerName || b.borewellId} place={b.area || b.city} water={b.waterLevel} depth={b.totalDepth} /></div>
        <Button variant="ghost" size="icon" className="-mt-2 -mr-2.5" onClick={onClose} aria-label={text.actions.close}><X /></Button>
      </div>
      {item.strata.length > 0 && <StrataStrip strata={item.strata} totalDepth={b.totalDepth} waterLevel={b.waterLevel} width={window.innerWidth - 56} height={28} onLayerClick={onLayer} />}
      {b.locationSource === "address" && <p className="text-[15px] text-muted-foreground">Location is approximate (from the address).</p>}
      <Button size="lg" onClick={onOpen}>{text.actions.openBorewell}</Button>
    </div>
  );
}

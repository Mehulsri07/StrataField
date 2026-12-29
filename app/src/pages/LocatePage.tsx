import { useState } from "react";
import { Link } from "react-router-dom";
import { rememberedPlace, searchTries, type Borewell } from "@strata/core";
import { toast } from "sonner";
import { Map as MapIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LoadError, MAP_ROW, Page, PageHeader } from "@/components/app/Page";
import { PickMap, type Point } from "@/components/map/MapPicker";
import { api } from "@/lib/api";
import { useBorewells, useDataVersion } from "@/lib/data";
import { formatDate, zoneName } from "@/lib/format";
import { cn } from "cn";

const where = (b: Borewell) => [b.houseNo, b.address, b.area, b.city].filter(Boolean).join(", ");

/**
 * Gives a location to every borewell that has none, one after another: the map opens with the
 * borewell's address already searched, a click sets the spot, and the next borewell comes up.
 */
export function LocatePage() {
  const { bump } = useDataVersion();
  const all = useBorewells();
  // Borewells dealt with in this visit, so the next one comes up without waiting for the list to reload.
  const [done, setDone] = useState<string[]>([]);
  /** Left for later, in the order they were skipped: they come up again after the others. */
  const [skipped, setSkipped] = useState<string[]>([]);
  /** The borewell chosen from the list to do next, ahead of its turn. */
  const [first, setFirst] = useState<string | null>(null);

  const borewells = (all.data ?? []).map((i) => i.borewell);
  const located = borewells.filter((b) => b.latitude != null && b.longitude != null);
  const waiting = borewells.filter((b) => (b.latitude == null || b.longitude == null) && !done.includes(b.id));
  const b = waiting.find((w) => w.id === first) ?? waiting.find((w) => !skipped.includes(w.id)) ?? waiting.find((w) => w.id === skipped[0]);

  const place = async (target: Borewell, at: Point) => {
    setDone((d) => [...d, target.id]);
    setSkipped((s) => s.filter((id) => id !== target.id));
    try {
      // How the borewell first came in is not something an edit changes.
      await api.borewells.update(target.id, { ...target, importMethod: undefined, latitude: Number(at.latitude.toFixed(6)), longitude: Number(at.longitude.toFixed(6)), locationSource: at.found ? "address" : "map" });
      bump();
    } catch (e) {
      setDone((d) => d.filter((id) => id !== target.id));
      toast.error(String(e));
    }
  };
  const skip = (id: string) => { setSkipped([...skipped.filter((s) => s !== id), id]); setFirst(null); };

  return (
    <Page full={!!b}>
      <PageHeader
        title={!all.data ? "Add locations" : waiting.length ? `${waiting.length} without a location` : "Every borewell has a location"}
        sub={waiting.length ? "They are missing from the map, cross-sections and report maps. Place them one by one."
          : all.data && (done.length ? `${done.length === 1 ? "1 location" : `${done.length} locations`} added just now.` : "They all show on the map, in cross-sections and on report maps.")}
        actions={<Button variant="outline" render={<Link to="/map" />}><MapIcon />See the map</Button>}
      />
      {!all.data && (all.error ? <LoadError error={all.error} /> : <p className="text-base text-muted-foreground">Loading…</p>)}
      {b && (
        <div className={MAP_ROW}>
          {/* A fresh map and search for each borewell. */}
          <PlaceOne key={b.id} b={b} borewells={borewells} located={located} onUse={(at) => place(b, at)} onSkip={waiting.length > 1 ? () => skip(b.id) : undefined}>
            <ul className="min-h-0 flex-1 overflow-auto border-t border-border">
              {waiting.map((w) => (
                <li key={w.id} className="border-b border-border [contain-intrinsic-size:auto_64px] [content-visibility:auto]">
                  <button type="button" aria-pressed={w.id === b.id} onClick={() => setFirst(w.id)} className={cn("flex min-h-16 w-full items-center gap-3 px-6 py-2 text-left hover:bg-accent", w.id === b.id && "bg-accent")}>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xl leading-tight font-extrabold font-stretch-semi-condensed" title={w.borewellId}>{w.ownerName || w.borewellId}</span>
                      <span className="block truncate text-[15px] text-muted-foreground">{where(w) || "No address"}</span>
                    </span>
                    <span className="shrink-0 text-[15px] font-semibold">{w.id === b.id ? "Now" : skipped.includes(w.id) && "Skipped"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </PlaceOne>
        </div>
      )}
    </Page>
  );
}

function PlaceOne({ b, borewells, located, onUse, onSkip, children }: {
  b: Borewell; borewells: Borewell[]; located: Borewell[]; onUse: (at: Point) => void; onSkip?: () => void; children: React.ReactNode;
}) {
  const [point, setPoint] = useState<Point | null>(null);
  // Where to look for this one: borewells already placed at the same site, and what to search for.
  // The address goes first; a site's name is often a landmark the map knows, so it is tried when there is no address.
  const tries = searchTries([b.houseNo, b.address, b.area].filter(Boolean).join(", ") || b.ownerName || b.borewellId, b.city);
  const hint = rememberedPlace(b, borewells);
  const [status, more] = point?.found ? ["Found from the address", "This is only close. Click the exact spot on the map."]
    : point ? ["You picked this spot", `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}. Click again to move it.`]
      : hint ? ["No spot chosen yet", `The map shows the ${hint.borewells.length === 1 ? "borewell" : `${hint.borewells.length} borewells`} already placed that mention “${hint.word}”. Click exactly where this one is.`]
        : ["No spot chosen yet", "Search for a place to go there, then click where the borewell is on the map."];
  return (
    <>
      <section aria-label="Map" className="relative isolate min-h-0 overflow-hidden">
        {/* When the address has nothing particular to search for ("Station Road"), it is searched as it is. */}
        <PickMap point={point} onPoint={setPoint} search={[b.area || b.address || b.ownerName, b.city].filter(Boolean).join(", ")} tries={tries} hint={hint} others={located} />
      </section>
      <aside aria-label="Borewells without a location" className="deep flex min-h-0 flex-col bg-(--surface)">
        <div className="shrink-0 px-6 py-6">
          <h2 className="line-clamp-3 text-[32px] leading-[1.04] wrap-break-word">{b.ownerName || b.borewellId}</h2>
          <p className="mt-2 text-base text-muted-foreground">
            <strong className="line-clamp-2 font-semibold text-foreground">{where(b) || "No address recorded"}</strong>
            {zoneName(b.project)}
            {b.ownerName && <span className="block truncate" title={b.borewellId}>{b.borewellId}</span>}
            {b.date && <span className="block">Lowered {formatDate(b.date)}</span>}
          </p>
          <p role="status" className="num my-4 border-y border-border py-3.5 text-base text-muted-foreground"><strong className="block font-semibold text-foreground">{status}</strong>{more}</p>
          <div className="flex flex-wrap gap-2.5">
            <Button size="lg" disabled={!point} onClick={() => point && onUse(point)}>Use this spot</Button>
            {onSkip && <Button size="lg" variant="outline" onClick={onSkip}>Skip for now</Button>}
          </div>
        </div>
        {children}
      </aside>
    </>
  );
}

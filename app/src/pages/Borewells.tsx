import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { BorewellListItem, SearchFilters, StrataLayer } from "@strata/core";
import { missingDetails } from "@strata/core";
import { ArrowDown, ArrowUp, ChevronDown, FileText, Plus, Search, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Page, PageHeader } from "@/components/app/Page";
import { BorewellStatus } from "@/components/app/BorewellStatus";
import { LIST_SEARCH_KEY } from "@/components/app/nav";
import { StrataStrip } from "@/components/geology/patterns";
import { FieldRecords } from "@/components/app/FieldRecords";
import { WellDrawing } from "@/components/geology/WellDrawing";
import { useLayerPopup } from "@/components/geology/useLayerPopup";
import { api, isPreview } from "@/lib/api";
import { saveReport } from "@/lib/saveReport";
import { ALL_BOREWELLS, useBorewells, useLoad } from "@/lib/data";
import { formatDate, zoneName } from "@/lib/format";
import { parseNumber } from "@strata/core";
import { text } from "@/text";
import { cn } from "cn";
import { isPhone } from "@/lib/platform";

const SORT_KEYS = ["ownerName", "date", "totalDepth", "waterLevel"] as const;
type SortKey = (typeof SORT_KEYS)[number];
const ALL = "all";
/** Rows shown at first, and added by "Show more": thousands of rows at once make the screen slow. */
const PAGE = 200;
/** The window width from which the chosen borewell is shown beside the list (Tailwind's xl). */
const BESIDE = "(min-width: 1280px)";

export function Borewells() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const { showLayer, popup } = useLayerPopup({ canEdit: !isPhone });

  // The search, filters and sorting start from the address (see below), so the list opens as it was left.
  const at = (k: string) => params.get(k) ?? "";
  const [query, setQuery] = useState(() => at("q"));
  const [debounced, setDebounced] = useState(query);
  const [zone, setZone] = useState(() => at("zone") || ALL);
  const [soil, setSoil] = useState(() => at("soil") || ALL);
  const [noLocation, setNoLocation] = useState(() => at("noLocation") === "1");
  const [incomplete, setIncomplete] = useState(() => at("missing") === "1");
  const [range, setRange] = useState(() => ({ minDepth: at("minDepth"), maxDepth: at("maxDepth"), minWater: at("minWater"), maxWater: at("maxWater"), from: at("from"), to: at("to") }));
  const [more, setMore] = useState(() => Object.values(range).some(Boolean));
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>(() => {
    const key = SORT_KEYS.find((k) => k === at("sort"));
    return key ? { key, desc: at("desc") === "1" } : { key: "date", desc: true };
  });

  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(query), 250);
    return () => window.clearTimeout(id);
  }, [query]);

  // Ctrl+K and the top-bar search land here with ?focus=search.
  useEffect(() => {
    if (params.get("focus") === "search") searchRef.current?.focus();
  }, [params]);

  // Kept in the address, so going back from a borewell (or "Back to Borewells") finds the list as it was left.
  const newestFirst = sort.key === "date" && sort.desc;
  const address = new URLSearchParams(Object.entries({
    q: debounced.trim(), zone: zone === ALL ? "" : zone, soil: soil === ALL ? "" : soil, noLocation: noLocation ? "1" : "", missing: incomplete ? "1" : "",
    ...range, sort: newestFirst ? "" : sort.key, desc: newestFirst || !sort.desc ? "" : "1",
  }).filter(([, v]) => v)).toString();
  useEffect(() => {
    if (address !== params.toString()) setParams(address, { replace: true });
    try { sessionStorage.setItem(LIST_SEARCH_KEY, address); } catch { /* the list still works without it */ }
  }, [address, params, setParams]);

  const filters: SearchFilters = {
    query: debounced,
    project: zone === ALL ? undefined : zone,
    materialId: soil === ALL ? undefined : soil,
    noLocation: noLocation || undefined,
    minDepth: parseNumber(range.minDepth) ?? undefined,
    maxDepth: parseNumber(range.maxDepth) ?? undefined,
    minWaterLevel: parseNumber(range.minWater) ?? undefined,
    maxWaterLevel: parseNumber(range.maxWater) ?? undefined,
    dateFrom: range.from || undefined,
    dateTo: range.to || undefined,
  };
  const narrowed = Object.entries(filters).some(([k, v]) => v !== undefined && !(k === "query" && v === ""));
  const filtered = incomplete || narrowed;

  // With no filter the rows are the whole list, which the total needs anyway: one load serves both.
  const rows = useLoad(narrowed ? JSON.stringify(filters) : ALL_BOREWELLS, () => api.borewells.search(narrowed ? filters : {}));
  const total = useBorewells();
  const zones = useLoad("projects", () => api.projects.list());
  const materials = useLoad("materials", () => api.materials.list());

  const sorted = useMemo(() => sortRows((rows.data ?? []).filter((i) => !incomplete || missingDetails(i.borewell).length > 0), sort.key, sort.desc), [rows.data, sort, incomplete]);
  // How many rows to show; starts again at one page whenever the filters or sorting change.
  const listKey = JSON.stringify([filters, sort, incomplete]);
  const [page, setPage] = useState({ key: listKey, rows: PAGE });
  const shownCount = page.key === listKey ? page.rows : PAGE;
  const shown = sorted.length > shownCount ? sorted.slice(0, shownCount) : sorted;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const clear = () => {
    setQuery(""); setZone(ALL); setSoil(ALL); setNoLocation(false); setIncomplete(false);
    setRange({ minDepth: "", maxDepth: "", minWater: "", maxWater: "", from: "", to: "" });
  };
  const toggleSort = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "ownerName" }));

  const zoneItems = [{ value: ALL, label: "All zones" }, ...(zones.data ?? []).map((z) => ({ value: z.name, label: zoneName(z.name) }))];
  const soilItems = [{ value: ALL, label: "Any soil type" }, ...(materials.data ?? []).filter((m) => m.lithologyFamily !== "NONE").map((m) => ({ value: m.id, label: m.name }))];
  const nothingYet = total.data?.length === 0;

  const search = (
    <div className={cn("relative", isPhone ? "w-full" : "flex-[1_1_220px]")}>
      <Search className={cn("pointer-events-none absolute top-1/2 -translate-y-1/2", isPhone ? "left-2.5 size-3.5 text-muted-foreground" : "left-4.5 size-5.5 text-[#5a6774]")} aria-hidden="true" />
      <Input
        ref={searchRef}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder={text.pages.borewells.search}
        aria-label="Search borewells"
        className={isPhone ? "pl-8" : "h-14 border-0 bg-white pl-13 text-lg font-medium text-[#16202a] placeholder:text-[#5a6774] md:text-lg dark:bg-white"}
      />
    </div>
  );
  const showMore = shown.length < sorted.length && (
    <Button variant="outline" onClick={() => setPage({ key: listKey, rows: shownCount + PAGE })}>
      Show {Math.min(PAGE, sorted.length - shown.length)} more
    </Button>
  );
  const showing = <>Showing {shown.length} of {sorted.length === total.data?.length ? sorted.length : `${sorted.length} found (${total.data?.length ?? "…"} in all)`}</>;

  if (isPhone) {
    return (
      <Page>
        <PageHeader title={text.pages.borewells.title} sub={text.pages.borewells.phoneSub} />
        <FieldRecords />
        <section className="min-w-0 rounded-md border border-border">
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
            {search}
            {filtered && <Button variant="ghost" onClick={clear}><X />Clear filters</Button>}
          </div>
          {rows.error && <p className="px-4 py-3 text-sm text-destructive">{rows.error}</p>}
          <ul className="divide-y divide-border">
            {shown.map(({ borewell: b, strata }) => (
              <li key={b.id}>
                <Link to={`/borewell/${b.id}`} className="grid gap-1.5 px-4 py-3 active:bg-muted">
                  <span className="flex items-baseline gap-2">
                    <span className="num truncate font-medium text-primary">{b.borewellId}</span>
                    <span className="num ml-auto shrink-0 text-xs text-muted-foreground">{text.pages.borewells.depths(b.totalDepth, b.waterLevel)}</span>
                  </span>
                  <span className="truncate text-sm">{[b.ownerName, b.area].filter(Boolean).join(" · ") || "—"}</span>
                  {strata.length > 0 && <StrataStrip strata={strata} totalDepth={b.totalDepth} waterLevel={b.waterLevel} />}
                </Link>
              </li>
            ))}
            {!rows.loading && sorted.length === 0 && (
              <li className="px-4 py-10 text-center text-sm text-muted-foreground">{nothingYet ? text.pages.borewells.phoneEmpty : text.pages.borewells.noMatch}</li>
            )}
          </ul>
          <div className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs text-muted-foreground">{showing}{showMore}</div>
        </section>
      </Page>
    );
  }

  const all = total.data?.length;
  const count = all == null ? text.pages.borewells.title : filtered ? `${sorted.length} of ${text.status.borewells(all)}` : text.status.borewells(all);
  const chosen = sorted.find((i) => i.borewell.id === chosenId) ?? sorted[0];
  const deepest = Math.max(100, ...shown.map((i) => i.borewell.totalDepth ?? 0));
  const open = (id: string) => navigate(`/borewell/${id}`);
  /** Beside the list there is room to look at a borewell first; the dark row, or any row on a small window, opens it. */
  const pick = (id: string) => (id !== chosen?.borewell.id && window.matchMedia(BESIDE).matches ? setChosenId(id) : open(id));
  const toggle = (on: boolean) => cn("h-14 rounded-lg border-2 px-4.5 text-base", on && "border-white bg-white text-[#07384a] hover:bg-white/90 hover:text-[#07384a]");
  const pickBox = "h-14! gap-3 rounded-lg border-2 px-4 text-base font-medium dark:bg-transparent dark:hover:bg-accent";

  return (
    <Page className="max-w-[1464px]">
      <PageHeader
        title={count}
        actions={
          <>
            <Button variant="outline" render={<Link to="/import" />}><Upload />{text.nav.import}</Button>
            <Button render={<Link to="/new" />}><Plus />{text.nav.newBorewell}</Button>
          </>
        }
      >
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          {search}
          <Select value={zone} onValueChange={(v) => setZone(v ?? ALL)} items={zoneItems}>
            <SelectTrigger aria-label="Zone" className={cn(pickBox, "max-w-60")}><SelectValue /></SelectTrigger>
            <SelectContent>{zoneItems.map((z) => <SelectItem key={z.value} value={z.value}>{z.label}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={soil} onValueChange={(v) => setSoil(v ?? ALL)} items={soilItems}>
            <SelectTrigger aria-label="Soil type" className={pickBox}><SelectValue /></SelectTrigger>
            <SelectContent>{soilItems.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
          <Button variant="outline" aria-pressed={noLocation} onClick={() => setNoLocation((v) => !v)} className={toggle(noLocation)}>No location</Button>
          <Button variant="outline" aria-pressed={incomplete} onClick={() => setIncomplete((v) => !v)} className={toggle(incomplete)}>Missing details</Button>
          <Button variant="ghost" aria-expanded={more} onClick={() => setMore((v) => !v)} className="h-14 px-3 text-base">
            {more ? "Fewer filters" : "More filters"} <ChevronDown className={cn("transition-transform", more && "rotate-180")} />
          </Button>
          {filtered && <Button variant="ghost" onClick={clear} className="h-14 px-3 text-base"><X />Clear filters</Button>}
          {more && (
            <div className="grid basis-full grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 pt-2">
              <RangeInput id="f-min-depth" label="Deeper than (ft)" value={range.minDepth} onChange={(v) => setRange({ ...range, minDepth: v })} />
              <RangeInput id="f-max-depth" label="Shallower than (ft)" value={range.maxDepth} onChange={(v) => setRange({ ...range, maxDepth: v })} />
              <RangeInput id="f-min-water" label="Water deeper than (ft)" value={range.minWater} onChange={(v) => setRange({ ...range, minWater: v })} />
              <RangeInput id="f-max-water" label="Water shallower than (ft)" value={range.maxWater} onChange={(v) => setRange({ ...range, maxWater: v })} />
              <div className="grid gap-1.5"><Label htmlFor="f-from">Lowered from</Label><Input id="f-from" type="date" className={cn(FILTER, "scheme-dark")} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="f-to">Lowered until</Label><Input id="f-to" type="date" className={cn(FILTER, "scheme-dark")} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
            </div>
          )}
        </div>
      </PageHeader>

      {rows.error && <p role="alert" className="text-base text-destructive">{rows.error}</p>}

      <div className="flex items-start gap-9">
        <section className="min-w-0 flex-1">
          <Table className="min-w-[600px] text-base">
            <TableHeader>
              <TableRow className="border-b-2 border-input hover:bg-transparent">
                <SortHead label="Owner" k="ownerName" sort={sort} onSort={toggleSort} />
                <SortHead label="Lowered" k="date" sort={sort} onSort={toggleSort} />
                <SortHead label="Water (ft)" k="waterLevel" sort={sort} onSort={toggleSort} right />
                <SortHead label="Depth (ft)" k="totalDepth" sort={sort} onSort={toggleSort} className="pl-5" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(({ borewell: b, strata }) => {
                const on = b.id === chosen?.borewell.id;
                return (
                  <TableRow
                    key={b.id}
                    tabIndex={0}
                    aria-selected={on}
                    className={cn("cursor-pointer hover:bg-muted", on && "xl:deep xl:bg-(--surface) xl:hover:bg-(--surface) xl:[&>td:not(:last-child)]:shadow-[1px_0_0_var(--deep)]")}
                    onClick={() => pick(b.id)}
                    onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) open(b.id); }}
                  >
                    <TableCell className="w-full max-w-0 py-3 pl-3">
                      <div className="line-clamp-2 text-[22px] leading-tight font-extrabold wrap-break-word whitespace-normal font-stretch-semi-condensed" title={b.ownerName}>{b.ownerName || b.borewellId}</div>
                      <div className="mt-0.5 truncate text-[15px] text-muted-foreground" title={[b.area, zoneName(b.project)].filter(Boolean).join(" · ")}>{[b.area, zoneName(b.project)].filter(Boolean).join(" · ")}</div>
                      <BorewellStatus borewell={b} strata={strata} brief />
                    </TableCell>
                    <TableCell className="w-30 max-w-30 py-3">
                      {b.date ? formatDate(b.date) : "—"}
                      <div className="truncate text-sm text-muted-foreground" title={b.borewellId}>{b.borewellId}</div>
                    </TableCell>
                    <TableCell className="num py-3 text-right text-[30px] leading-none font-extrabold font-stretch-semi-condensed text-water-ink">{b.waterLevel ?? "—"}</TableCell>
                    <TableCell className="py-3 pr-3 pl-5">
                      <div className="flex w-[156px] items-center gap-2.5">
                        {strata.length > 0 && <StrataStrip strata={strata} totalDepth={b.totalDepth} waterLevel={b.waterLevel} height={28} className="mt-1.5 shrink-0"
                          width={Math.max(24, Math.round(((b.totalDepth ?? 0) / deepest) * 110))} onLayerClick={(l) => showLayer(l)} />}
                        <span className="num font-medium">{b.totalDepth ?? "—"}</span>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          {!rows.loading && sorted.length === 0 && (
            <div className="grid justify-items-center gap-4 px-4 py-16 text-center">
              <h2 className="text-[28px] leading-tight">{nothingYet ? "No borewells yet" : "No borewells match"}</h2>
              {nothingYet ? <>
                <p className="max-w-md text-base text-muted-foreground">Add your first borewell, or bring in existing drilling logs from an Excel file.</p>
                <div className="flex gap-2.5">
                  <Button className="h-11.5 px-4 text-[15px]" render={<Link to="/new" />}><Plus />{text.nav.newBorewell}</Button>
                  <Button className="h-11.5 px-4 text-[15px]" variant="outline" render={<Link to="/import" />}><Upload />{text.nav.import}</Button>
                </div>
              </> : <Button className="h-11.5 px-4 text-[15px]" onClick={clear}>Clear filters</Button>}
            </div>
          )}
          {sorted.length > 0 && <div className="flex flex-wrap items-center gap-3 px-3 py-4 text-[15px] text-muted-foreground">{showing}{showMore}</div>}
        </section>
        {chosen && <Beside item={chosen} onOpen={() => open(chosen.borewell.id)} onLayer={showLayer} />}
      </div>
      {popup}
    </Page>
  );
}

/** The chosen borewell beside the list, on a window wide enough for both. */
function Beside({ item, onOpen, onLayer }: { item: BorewellListItem; onOpen: () => void; onLayer: (l: StrataLayer) => void }) {
  const b = item.borewell;
  const record = useLoad(`borewell:${b.id}`, () => api.borewells.get(b.id));
  const r = record.data?.borewell.id === b.id ? record.data : null;
  const figure = "flex-1 rounded-lg px-3.5 py-3 text-[15px] font-medium";
  return (
    <aside aria-label="Selected borewell" className="deep sticky top-4 hidden w-[340px] shrink-0 rounded-[10px] bg-(--surface) p-6 xl:block 2xl:w-[400px]">
      <h2 className="line-clamp-3 text-[32px] leading-[1.04] wrap-break-word">{b.ownerName || b.borewellId}</h2>
      <p className="mt-2 text-base text-muted-foreground">{[b.area, zoneName(b.project)].filter(Boolean).join(" · ")}</p>
      {b.ownerName && <p className="truncate text-[15px] text-muted-foreground" title={b.borewellId}>{b.borewellId}</p>}
      <div className="mt-5">
        {item.strata.length + (r?.pipes.length ?? 0) > 0
          ? <WellDrawing borewell={b} strata={item.strata} pipes={r?.pipes ?? []} height={440} compact onLayerClick={onLayer} />
          : <p className="border-t border-border py-10 text-center text-muted-foreground">No layers or pipes yet.</p>}
      </div>
      <div className="mt-5 flex gap-2.5">
        <div className={cn(figure, "bg-gauge")}>Water level<Big value={b.waterLevel} /></div>
        <div className={cn(figure, "bg-muted")}>Total depth<Big value={b.totalDepth} /></div>
      </div>
      <div className="mt-4 flex gap-2.5">
        <Button className="h-11.5 flex-1 text-[15px]" onClick={onOpen}>Open borewell</Button>
        <Button className="h-11.5 px-4 text-[15px]" variant="outline" disabled={!r || isPreview} onClick={() => r && saveReport(r)}><FileText />PDF report</Button>
      </div>
    </aside>
  );
}

const Big = ({ value }: { value: number | null }) => (
  <div className="num text-[42px] leading-none font-black font-stretch-semi-condensed">{value ?? "—"}{value != null && <span className="text-xl"> ft</span>}</div>
);

const FILTER = "h-11.5 border-2 text-base md:text-base dark:bg-transparent";

function RangeInput({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const invalid = parseNumber(value) === undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="decimal" className={cn("num", FILTER)} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} />
      {invalid && <span className="text-xs text-destructive">Type a number</span>}
    </div>
  );
}

function SortHead({ label, k, sort, onSort, right, className }: {
  label: string; k: SortKey; sort: { key: SortKey; desc: boolean }; onSort: (k: SortKey) => void; right?: boolean; className?: string;
}) {
  const active = sort.key === k;
  return (
    <TableHead className={cn("text-[15px] font-bold", right && "text-right", className)} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => onSort(k)} className={cn("inline-flex min-h-11 items-center gap-1 text-muted-foreground hover:text-foreground", right && "flex-row-reverse", active && "text-foreground")}>
        {label}
        {active && (sort.desc ? <ArrowDown className="size-3.5" /> : <ArrowUp className="size-3.5" />)}
      </button>
    </TableHead>
  );
}

function sortRows(items: BorewellListItem[], key: SortKey, desc: boolean) {
  const val = (i: BorewellListItem) => {
    const b = i.borewell;
    return key === "ownerName" ? b.ownerName || b.borewellId : key === "date" ? b.date || b.createdAt : b[key];
  };
  return [...items].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1; // blanks always last
    if (y == null) return -1;
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return desc ? -c : c;
  });
}

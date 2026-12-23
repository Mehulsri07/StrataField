import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import type { BorewellListItem, SearchFilters } from "@strata/core";
import { missingDetails } from "@strata/core";
import { ArrowDown, ArrowUp, ChevronDown, Plus, Search, Upload, X } from "lucide-react";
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
import { useLayerPopup } from "@/components/geology/useLayerPopup";
import { api } from "@/lib/api";
import { ALL_BOREWELLS, useBorewells, useLoad } from "@/lib/data";
import { formatDate, zoneName } from "@/lib/format";
import { parseNumber } from "@strata/core";
import { text } from "@/text";
import { cn } from "cn";
import { isPhone } from "@/lib/platform";

const SORT_KEYS = ["borewellId", "date", "totalDepth", "waterLevel"] as const;
type SortKey = (typeof SORT_KEYS)[number];
const ALL = "all";
/** Rows shown at first, and added by "Show more": thousands of rows at once make the screen slow. */
const PAGE = 200;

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
  const clear = () => {
    setQuery(""); setZone(ALL); setSoil(ALL); setNoLocation(false); setIncomplete(false);
    setRange({ minDepth: "", maxDepth: "", minWater: "", maxWater: "", from: "", to: "" });
  };
  const toggleSort = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== "borewellId" }));

  const zoneItems = [{ value: ALL, label: "All zones" }, ...(zones.data ?? []).map((z) => ({ value: z.name, label: zoneName(z.name) }))];
  const soilItems = [{ value: ALL, label: "Any soil type" }, ...(materials.data ?? []).filter((m) => m.lithologyFamily !== "NONE").map((m) => ({ value: m.id, label: m.name }))];
  const nothingYet = total.data?.length === 0;

  return (
    <Page>
      <PageHeader
        title={text.pages.borewells.title}
        sub={isPhone ? text.pages.borewells.phoneSub : text.pages.borewells.sub}
        actions={isPhone ? undefined :
          <>
            <Button variant="outline" render={<Link to="/import" />}><Upload />{text.nav.import}</Button>
            <Button render={<Link to="/new" />}><Plus />{text.nav.newBorewell}</Button>
          </>
        }
      />

      {isPhone && <FieldRecords />}

      <section className="min-w-0 rounded-md border border-border">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
          <div className={cn("relative min-w-[240px] flex-[1_1_260px] max-w-[380px]", isPhone && "max-w-none min-w-0")}>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search ID, owner, area or zone"
              aria-label="Search borewells"
              className="pl-8"
            />
          </div>
          {!isPhone && <>
          <Select value={zone} onValueChange={(v) => setZone(v ?? ALL)} items={zoneItems}>
            <SelectTrigger aria-label="Zone" className="min-w-[160px]"><SelectValue /></SelectTrigger>
            <SelectContent>{zoneItems.map((z) => <SelectItem key={z.value} value={z.value}>{z.label}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={soil} onValueChange={(v) => setSoil(v ?? ALL)} items={soilItems}>
            <SelectTrigger aria-label="Soil type" className="min-w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>{soilItems.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
          </Select>
          <Button variant={noLocation ? "secondary" : "outline"} aria-pressed={noLocation} onClick={() => setNoLocation((v) => !v)}
            className={cn(noLocation && "border-primary bg-accent text-accent-foreground")}>
            No location
          </Button>
          <Button variant={incomplete ? "secondary" : "outline"} aria-pressed={incomplete} onClick={() => setIncomplete((v) => !v)}
            className={cn(incomplete && "border-primary bg-accent text-accent-foreground")}>
            Missing details
          </Button>
          <Button variant="ghost" aria-expanded={more} onClick={() => setMore((v) => !v)}>
            More filters <ChevronDown className={cn("transition-transform", more && "rotate-180")} />
          </Button>
          </>}
          {filtered && <Button variant="ghost" onClick={clear}><X />Clear filters</Button>}
        </div>

        {more && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 border-b border-border bg-muted/50 px-4 py-3">
            <RangeInput id="f-min-depth" label="Deeper than (ft)" value={range.minDepth} onChange={(v) => setRange({ ...range, minDepth: v })} />
            <RangeInput id="f-max-depth" label="Shallower than (ft)" value={range.maxDepth} onChange={(v) => setRange({ ...range, maxDepth: v })} />
            <RangeInput id="f-min-water" label="Water deeper than (ft)" value={range.minWater} onChange={(v) => setRange({ ...range, minWater: v })} />
            <RangeInput id="f-max-water" label="Water shallower than (ft)" value={range.maxWater} onChange={(v) => setRange({ ...range, maxWater: v })} />
            <div className="grid gap-1.5"><Label htmlFor="f-from">Lowered from</Label><Input id="f-from" type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} /></div>
            <div className="grid gap-1.5"><Label htmlFor="f-to">Lowered until</Label><Input id="f-to" type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} /></div>
          </div>
        )}

        {rows.error && <p className="px-4 py-3 text-sm text-destructive">{rows.error}</p>}

        {isPhone ? (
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
        ) : (
        <div className="overflow-x-auto">
          {/* Owner and Area take what room is left and cut long names short, so the columns after them stay in view. */}
          <Table className="min-w-[880px]">
            <TableHeader>
              <TableRow>
                <SortHead label="Borewell ID" k="borewellId" sort={sort} onSort={toggleSort} />
                <TableHead>Owner</TableHead>
                <TableHead>Area</TableHead>
                <SortHead label="Lowering date" k="date" sort={sort} onSort={toggleSort} />
                <SortHead label="Total depth (ft)" k="totalDepth" sort={sort} onSort={toggleSort} right />
                <SortHead label="Water level (ft)" k="waterLevel" sort={sort} onSort={toggleSort} right />
                <TableHead>Layers <span className="font-normal text-muted-foreground">(blue = water)</span></TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map(({ borewell: b, strata }) => (
                <TableRow
                  key={b.id}
                  tabIndex={0}
                  className="cursor-pointer"
                  onClick={() => navigate(`/borewell/${b.id}`)}
                  onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) navigate(`/borewell/${b.id}`); }}
                >
                  <TableCell className="num max-w-36 truncate font-medium text-primary" title={b.borewellId}>{b.borewellId}</TableCell>
                  <TableCell className="w-[24%] max-w-0 truncate" title={b.ownerName}>{b.ownerName || <span className="text-muted-foreground">Not entered</span>}</TableCell>
                  <TableCell className="w-[20%] max-w-0 truncate" title={b.area}>{b.area}<div className="truncate text-xs text-muted-foreground">{zoneName(b.project)}</div></TableCell>
                  <TableCell className="num whitespace-nowrap">{b.date ? formatDate(b.date) : "—"}</TableCell>
                  <TableCell className="num text-right">{b.totalDepth ?? "—"}</TableCell>
                  <TableCell className="num text-right">{b.waterLevel ?? "—"}</TableCell>
                  <TableCell>
                    {strata.length > 0 ? (
                      <StrataStrip strata={strata} totalDepth={b.totalDepth} waterLevel={b.waterLevel} onLayerClick={(l) => showLayer(l)} />
                    ) : <span className="text-xs text-muted-foreground">None yet</span>}
                  </TableCell>
                  <TableCell><BorewellStatus borewell={b} strata={strata} brief /></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {!rows.loading && sorted.length === 0 && (
            nothingYet ? (
              <div className="grid justify-items-center gap-3 px-4 py-14 text-center">
                <p className="font-medium">No borewells yet</p>
                <p className="max-w-md text-sm text-muted-foreground">Add your first borewell, or bring in existing drilling logs from an Excel file.</p>
                <div className="flex gap-2">
                  <Button render={<Link to="/new" />}><Plus />{text.nav.newBorewell}</Button>
                  <Button variant="outline" render={<Link to="/import" />}><Upload />{text.nav.import}</Button>
                </div>
              </div>
            ) : (
              <div className="grid justify-items-center gap-3 px-4 py-12 text-center text-muted-foreground">
                <p>No borewells match these filters.</p>
                <Button variant="outline" onClick={clear}>Clear filters</Button>
              </div>
            )
          )}
        </div>
        )}
        <div className="flex flex-wrap justify-between gap-2 px-4 py-2.5 text-xs text-muted-foreground">
          <span className="flex items-center gap-3">
            Showing {shown.length} of {sorted.length === total.data?.length ? sorted.length : `${sorted.length} found (${total.data?.length ?? "…"} in all)`}
            {shown.length < sorted.length && (
              <Button variant="outline" size="sm" onClick={() => setPage({ key: listKey, rows: shownCount + PAGE })}>
                Show {Math.min(PAGE, sorted.length - shown.length)} more
              </Button>
            )}
          </span>
          <span>All depths in feet</span>
        </div>
      </section>
      {popup}
    </Page>
  );
}

function RangeInput({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  const invalid = parseNumber(value) === undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} inputMode="decimal" className="num" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} />
      {invalid && <span className="text-xs text-destructive">Type a number</span>}
    </div>
  );
}

function SortHead({ label, k, sort, onSort, right }: {
  label: string; k: SortKey; sort: { key: SortKey; desc: boolean }; onSort: (k: SortKey) => void; right?: boolean;
}) {
  const active = sort.key === k;
  return (
    <TableHead className={right ? "text-right" : undefined} aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => onSort(k)} className={cn("inline-flex items-center gap-1 hover:text-foreground", right && "flex-row-reverse", active && "text-foreground")}>
        {label}
        {active && (sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" />)}
      </button>
    </TableHead>
  );
}

function sortRows(items: BorewellListItem[], key: SortKey, desc: boolean) {
  const val = (i: BorewellListItem) => {
    const b = i.borewell;
    return key === "borewellId" ? b.borewellId : key === "date" ? b.date || b.createdAt : b[key];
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

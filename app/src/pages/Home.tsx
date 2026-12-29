import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { Borewell, BorewellListItem, YearWater } from "@strata/core";
import { isRecentWater, median, missingDetails, recentCutoff, waterByYear, WATER_RAMP } from "@strata/core";
import { MapIcon, Plus, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LoadError, Page, PageHeader, Panel } from "@/components/app/Page";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BaseMap } from "@/components/map/BaseMap";
import { BorewellPins, FitBorewells } from "@/components/map/BorewellPins";
import { WaterPeriod } from "@/components/map/WaterLayer";
import { patternFill } from "@/components/geology/patterns";
import { api, isPreview } from "@/lib/api";
import { useBorewells, useDataVersion, useLoad } from "@/lib/data";
import { useWaterYears } from "@/lib/hooks";
import { formatDate, formatWhen, zoneName } from "@/lib/format";
import { text } from "@/text";
import { cn } from "cn";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The locality in an address: "Aliganj, Lucknow" → "Aliganj", and past a plot or sector: "Sector 5, Gomti Nagar" → "Gomti Nagar". */
const shortArea = (b: Borewell) => {
  const [first, second] = b.area.split(",").map((s) => s.trim());
  return (/^sector\b|\d/i.test(first) && second) || first || b.borewellId;
};
const daysSince = (when: string | null | undefined, now: number) => when ? (now - new Date(when.replace(" ", "T")).getTime()) / 86_400_000 : Infinity;
const BACKUP_OLD_DAYS = 7;
const SECOND_COPY_OLD_DAYS = 14;

export function Home() {
  const { bump } = useDataVersion();
  const navigate = useNavigate();
  const items = useBorewells();
  const backups = useLoad("home-backups", () => api.backups.list());
  const unlinked = useLoad("home-unlinked", () => api.soilNames.unlinked());
  const secondCopy = useLoad("second-copy", () => api.backups.secondCopy.get());
  const [backingUp, setBackingUp] = useState(false);
  const [now] = useState(() => Date.now());

  const all = useMemo(() => items.data ?? [], [items.data]);
  const borewells = useMemo(() => all.map((i) => i.borewell), [all]);
  const located = borewells.filter((b) => b.latitude != null && b.longitude != null).length;
  const [years] = useWaterYears();
  // Newest by drilling date (then by when it was added), so importing old logs does not make them "new".
  const recent = useMemo(() => [...all].sort((a, b) => b.borewell.date.localeCompare(a.borewell.date) || b.borewell.createdAt.localeCompare(a.borewell.createdAt)).slice(0, 6), [all]);
  // Water levels measured years ago say little about the water now, so only recent ones are used.
  const cutoff = useMemo(() => recentCutoff(borewells, years), [borewells, years]);
  const typicalWater = median(borewells.filter((b) => isRecentWater(b, cutoff)).map((b) => b.waterLevel!));
  const byYear = useMemo(() => waterByYear(borewells), [borewells]);
  const zones = useMemo(() => byZone(borewells, cutoff), [borewells, cutoff]);
  const loaded = !items.loading && items.data != null;

  const noLayers = all.filter((i) => i.strata.length === 0).length;
  const incomplete = borewells.filter((b) => missingDetails(b).length > 0).length;
  const soilNames = unlinked.data ?? [];
  const lastBackup = backups.data?.[0] ?? null;
  const backupAgeDays = daysSince(lastBackup?.createdAt, now);
  const backupOld = backups.data != null && backupAgeDays > BACKUP_OLD_DAYS;
  const copy = secondCopy.data;
  const copyAgeDays = daysSince(copy?.lastCopiedAt, now);

  const fixes: { title: string; sub: string; action: string; to: string }[] = [];
  if (located < all.length) fixes.push({ title: `${plural(all.length - located, "borewell")} without a location`, sub: "Not on the map yet", action: "Add", to: "/locate" });
  if (noLayers) fixes.push({ title: `${plural(noLayers, "borewell")} without soil layers`, sub: "Open the borewell and choose Edit layers & pipes", action: "Show", to: "/borewells" });
  if (incomplete) fixes.push({ title: `${plural(incomplete, "borewell")} with details missing`, sub: "No owner, water level or date", action: "Show", to: "/borewells?missing=1" });
  if (soilNames.length) fixes.push({ title: `${plural(soilNames.length, "soil name")} not recognised`, sub: soilNames.slice(0, 2).map(([n]) => `“${n}”`).join(" and ") + (soilNames.length > 2 ? " and more" : ""), action: "Choose", to: "/settings#soil-names" });
  if (copy && !copy.folder) fixes.push({ title: "Backups are only on this computer", sub: "Copy them to a USB drive or cloud folder", action: "Set up", to: "/settings#second-copy" });
  else if (copy?.lastError) fixes.push({ title: "The last backup copy failed", sub: "Is the USB drive plugged in?", action: "Open", to: "/settings#second-copy" });
  else if (copy && copyAgeDays > SECOND_COPY_OLD_DAYS) fixes.push({ title: Number.isFinite(copyAgeDays) ? `No backup copy for ${Math.floor(copyAgeDays)} days` : "No backup copy yet", sub: "Plug in the USB drive, then choose Copy now", action: "Open", to: "/settings#second-copy" });
  const toFix = fixes.length + (backupOld ? 1 : 0);

  const backUpNow = async () => {
    setBackingUp(true);
    try {
      const b = await api.backups.create();
      toast.success(`Backup made${b.borewellCount != null ? ` with ${plural(b.borewellCount, "borewell")}` : ""}.`);
      bump();
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBackingUp(false);
    }
  };

  const actions = <>
    <Button variant="outline" render={<Link to="/import" />}><Upload />{text.nav.import}</Button>
    <Button render={<Link to="/new" />}><Plus />{text.nav.newBorewell}</Button>
  </>;

  if (all.length === 0) {
    return (
      <Page>
        <PageHeader title={text.pages.home.title} sub={text.pages.home.sub(text.app.city)} actions={actions} />
        {items.error ? <LoadError error={items.error} /> : loaded && (
          <Panel>
            <div className="grid justify-items-center gap-3 py-16 text-center">
              <p className="text-lg font-semibold">No borewells yet</p>
              <p className="max-w-md text-muted-foreground">Add your first borewell, or bring in existing drilling logs from an Excel file. The numbers and charts here fill in as you add borewells.</p>
            </div>
          </Panel>
        )}
      </Page>
    );
  }

  return (
    <Page className="max-w-[1464px] gap-12">
      <PageHeader title={`${plural(all.length, "borewell")} across ${text.app.city}`} actions={actions}>
        <div className="mt-3.5 flex flex-wrap items-baseline gap-x-5 gap-y-1.5 text-lg text-muted-foreground">
          <p>Newest borewells.{typicalWater != null && <> Blue is water, usually <strong className="num font-semibold text-foreground">{typicalWater} ft</strong> down.</>}</p>
          <Link to="/borewells" className="ml-auto py-2 text-base font-semibold text-foreground underline underline-offset-4">View all {all.length}</Link>
        </div>
        <NewestColumns items={recent} />
      </PageHeader>

      <div className="grid gap-x-11 gap-y-12 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <Section title="How deep the water is" actions={<><WaterPeriod /><Button variant="outline" render={<Link to="/map" />}><MapIcon />Open the map</Button></>}>
          {located === 0 ? <p className="text-base text-muted-foreground">No borewells have a location yet. Add one and it shows on a map here.</p> : <>
            <div className="isolate h-[480px] overflow-hidden rounded-lg">
              <BaseMap wheelZoom={false}>
                <BorewellPins borewells={borewells} levels onSelect={(b) => navigate(`/borewell/${b.id}`)} />
                <FitBorewells borewells={borewells} trigger={0} />
              </BaseMap>
            </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 pt-3 text-[15px] text-muted-foreground">
              <span className="inline-flex items-center gap-2">Shallow <span className="h-3.5 w-[140px] rounded-[3px]" style={{ background: `linear-gradient(90deg, ${WATER_RAMP.map(([, c]) => `rgb(${c.join(",")})`).join(", ")})` }} /> Deep</span>
              <span className="inline-flex items-center gap-2"><span className="size-[11px] rounded-full bg-water-old" />{cutoff ? `No reading since ${formatDate(cutoff)}` : "No water level"}</span>
              <span>Where borewells are close together, the number is their typical level.</span>
            </div>
          </>}
        </Section>

        <Section title={toFix ? `${plural(toFix, "thing")} to fix` : "Nothing to fix"}>
          <ul>
            {fixes.map((f) => (
              <li key={f.title} className="flex items-center gap-3.5 border-t border-border py-4">
                <div className="min-w-0 flex-1">
                  <div className="text-lg leading-snug font-semibold text-balance">{f.title}</div>
                  <div className="mt-0.5 text-[15px] text-muted-foreground">{f.sub}</div>
                </div>
                <Button variant="outline" className={BIG} render={<Link to={f.to} aria-label={`${f.action}: ${f.title}`} />}>{f.action}</Button>
              </li>
            ))}
          </ul>
          <div className={cn("flex flex-wrap items-center gap-3.5 rounded-lg p-5", backupOld ? "bg-warn-soft" : "bg-muted", fixes.length > 0 && "mt-3.5")}>
            <div className="min-w-0 flex-1 basis-[150px]">
              <div className="text-lg leading-snug font-semibold">{backupOld ? (lastBackup ? `No backup for ${Math.floor(backupAgeDays)} days` : "No backup yet") : "Backed up"}</div>
              <div className="text-[15px] text-muted-foreground">{backupOld ? "Make one now" : lastBackup ? formatWhen(lastBackup.createdAt).replace(/^./, (c) => c.toUpperCase()) : "…"}</div>
            </div>
            <Button variant="outline" className={BIG} onClick={backUpNow} disabled={backingUp || isPreview}>{backingUp ? "Backing up…" : "Back up now"}</Button>
          </div>
        </Section>
      </div>

      <div className={cn("grid gap-x-11 gap-y-12", zones.length > 1 && "lg:grid-cols-2")}>
        <Section title="Water found each year"><WaterOverYears years={byYear} /></Section>
        {zones.length > 1 && (
          <Section title="By zone" actions={<span className="text-[15px] text-muted-foreground">Typical values, in feet</span>}>
            <Table className="text-base">
              <TableHeader>
                <TableRow>
                  <TableHead>Zone</TableHead>
                  <TableHead className="text-right">Borewells</TableHead>
                  <TableHead className="text-right">Depth</TableHead>
                  <TableHead className="text-right">Water</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {zones.map((z) => (
                  <TableRow key={z.zone}>
                    <TableCell className="whitespace-normal"><Link to={`/borewells?zone=${encodeURIComponent(z.zone)}`} className="font-semibold hover:underline">{zoneName(z.zone)}</Link></TableCell>
                    <TableCell className="text-right">{z.count}</TableCell>
                    <TableCell className="text-right">{z.depth ?? "—"}</TableCell>
                    <TableCell className="text-right text-[26px] leading-none font-extrabold font-stretch-semi-condensed text-water-ink">{z.water ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
        )}
      </div>
    </Page>
  );
}

const BIG = "h-11.5 px-4 text-[15px]";

function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="flex min-h-11.5 flex-wrap items-center gap-x-4 gap-y-2 pb-3.5">
        <h2 className="text-[34px] leading-[1.1]">{title}</h2>
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2 [&_[data-slot=button]]:h-11.5 [&_[data-slot=button]]:px-4 [&_[data-slot=button]]:text-[15px] [&_[data-slot=select-trigger]]:h-11.5! [&_[data-slot=select-trigger]]:text-[15px]">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/**
 * The newest borewells drawn side by side from one ground line, all on the same depth scale: the soil
 * on the left, and the water standing in the ground on the right. One row: as many as fit.
 */
function NewestColumns({ items }: { items: BorewellListItem[] }) {
  const depthOf = ({ borewell: b, strata }: BorewellListItem) => b.totalDepth ?? Math.max(0, ...strata.map((l) => l.endDepth));
  const max = Math.max(1, ...items.map(depthOf));
  const H = Math.min(360, Math.max(max * 1.2, 160)), y = (ft: number) => (Math.min(ft, max) / max) * H;
  const FIGURE = 72; // the height the water level's number needs
  return (
    <ol className="-mx-1 grid auto-rows-[0px] grid-cols-[repeat(auto-fill,minmax(155px,1fr))] grid-rows-[auto] gap-x-3.5 overflow-hidden px-1">
      {items.map((item) => {
        const { borewell: b, strata } = item, depth = depthOf(item), bottom = Math.max(y(depth), 2);
        const water = b.waterLevel == null ? null : Math.min(y(b.waterLevel), bottom);
        return (
          <li key={b.id} className="min-w-0">
            <Link to={`/borewell/${b.id}`} title={b.borewellId} aria-label={`${b.borewellId}, ${shortArea(b)}, ${depth} ft deep, ${b.waterLevel != null ? `water at ${b.waterLevel} ft` : "no water level"}`} className="group block rounded-sm">
              <span className="flex h-[82px] flex-col justify-end pb-3">
                <span className="truncate text-2xl leading-tight font-extrabold tracking-[-0.015em] font-stretch-semi-condensed group-hover:underline">{shortArea(b)}</span>
                <span className="truncate text-[15px] text-muted-foreground">{b.ownerName || b.borewellId}</span>
              </span>
              <span className="relative block border-t-4 border-white" style={{ height: H + 4 }}>
                <svg className="absolute top-0 left-0 w-[52%]" height={bottom} aria-hidden="true">
                  <rect width="100%" height="100%" fill="rgba(255,255,255,.14)" />
                  {strata.flatMap((l) => [l.color, patternFill(l.pattern)].map((fill, i) => (
                    <rect key={`${l.id}${i}`} y={y(l.startDepth)} width="100%" height={Math.max(0, y(l.endDepth) - y(l.startDepth))} fill={fill} />
                  )))}
                </svg>
                <span className="absolute top-0 right-0 left-[52%] bg-white/8" style={{ height: bottom }}>
                  {water != null && <span className="absolute inset-x-0 bottom-0 bg-gauge" style={{ top: water }} />}
                  {water != null && (
                    // In the water, or just above it when there is too little water to hold the number.
                    <span className={cn("num absolute left-2 font-black font-stretch-semi-condensed", String(b.waterLevel).length > 3 ? "text-[30px]" : "text-[42px]", "leading-[0.95]")} style={{ top: bottom - water >= FIGURE ? water + 8 : Math.max(water - FIGURE, 4) }}>
                      {b.waterLevel}<span className="block font-sans text-[15px] leading-tight font-medium font-stretch-normal">ft</span>
                    </span>
                  )}
                </span>
                {strata.length === 0 && <span className="absolute top-2 left-2 w-[45%] text-sm leading-tight text-muted-foreground">No layers yet</span>}
              </span>
              <span className="block pt-2 text-[15px] leading-normal text-muted-foreground">
                <span className="num block font-semibold text-foreground">{depth > 0 ? `${depth} ft deep` : "No depth yet"}</span>
                {b.date ? formatDate(b.date) : "No date"}{b.waterLevel == null && " · no water level"}
              </span>
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

/** Each zone's borewells in one row: how many, how deep they go, and the water level in the chosen period. */
function byZone(borewells: Borewell[], cutoff: string) {
  const zones = new Map<string, Borewell[]>();
  for (const b of borewells) {
    const list = zones.get(b.project);
    if (list) list.push(b); else zones.set(b.project, [b]);
  }
  return [...zones].map(([zone, list]) => ({
    zone, count: list.length,
    depth: median(list.map((b) => b.totalDepth).filter((v): v is number => v != null)),
    water: median(list.filter((b) => isRecentWater(b, cutoff)).map((b) => b.waterLevel!)),
  })).sort((a, b) => b.count - a.count);
}

/**
 * The water levels found in each year, drawn downward from the ground like the borewell drawings:
 * a bar from the shallowest to the deepest, with a solid line at the typical level.
 */
function WaterOverYears({ years }: { years: YearWater[] }) {
  if (years.length < 2) {
    return (
      <p className="max-w-[62ch] text-base text-muted-foreground">
        {years.length === 1 ? `Every water level so far was measured in ${years[0].year}.` : "No water levels yet."} A chart appears here once there are water levels from more than one year.
      </p>
    );
  }
  const first = years[0].year, last = years[years.length - 1].year;
  const L = 36, W = 570, G = 14, BASE = 254; // left edge, width, ground line, deepest line
  const step = Math.max(...years.map((p) => p.deepest)) > 160 ? 80 : 40;
  const top = Math.max(...years.map((p) => p.deepest), step);
  const slot = (W - L) / (last - first + 1), bar = Math.min(34, slot * 0.64);
  const x = (year: number) => L + (year - first + 0.5) * slot, y = (ft: number) => G + (ft / top) * (BASE - G);
  const describe = (p: YearWater) => `${p.year}: typically ${p.typical} ft (${p.shallowest} to ${p.deepest} ft), from ${plural(p.count, "borewell")}`;

  return (
    <figure>
      <svg viewBox={`0 0 ${W} 300`} className="block w-full max-w-[760px]" role="img" aria-label={`Water level by year, in feet below ground. ${years.map(describe).join(". ")}.`}>
        {Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step).map((ft) => (
          <g key={ft}>
            <path d={`M${L} ${y(ft)}H${W}`} stroke="var(--border)" />
            <text x={L - 8} y={y(ft) + 5} textAnchor="end" fontSize="14" fill="var(--muted-foreground)" className="num">{ft}</text>
          </g>
        ))}
        <path d={`M${L} ${G}H${W}`} stroke="var(--foreground)" strokeWidth="4" />
        <text x={L - 8} y={G + 5} textAnchor="end" fontSize="14" fill="var(--muted-foreground)">ft</text>
        {years.map((p) => (
          <g key={p.year}>
            <path d={`M${x(p.year)} ${y(p.shallowest)}V${y(p.deepest)}`} stroke="var(--water)" strokeOpacity=".38" strokeWidth={bar} />
            <path d={`M${x(p.year) - bar / 2} ${y(p.typical)}h${bar}`} stroke="var(--gauge)" strokeWidth="6" />
            <text x={x(p.year)} y={y(p.deepest) + 21} textAnchor="middle" fontSize={slot < 34 ? 14 : 20} fill="var(--foreground)" className="num font-extrabold font-stretch-semi-condensed">{Math.round(p.typical)}</text>
            <text x={x(p.year)} y="294" textAnchor="middle" fontSize="14" fill="var(--muted-foreground)" className="num">{slot < 40 ? `’${String(p.year).slice(2)}` : p.year}</text>
            {/* A wide strip per year, so the details show wherever the pointer is in that year. */}
            <rect x={x(p.year) - slot / 2} y={G} width={slot} height={300 - G} fill="transparent"><title>{describe(p)}</title></rect>
          </g>
        ))}
      </svg>
      <figcaption className="mt-3.5 max-w-[70ch] text-[15px] text-pretty text-muted-foreground">
        The solid line is the typical level; the bar runs from the shallowest to the deepest. Each year is different borewells, so this does not prove the water is falling.
      </figcaption>
    </figure>
  );
}

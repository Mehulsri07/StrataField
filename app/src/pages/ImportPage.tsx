import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { Borewell, BorewellInput, ExcelParseResult, FieldRecord, LocationSource, Material, ParseAnomaly, StrataLayer } from "@strata/core";
import { checkLayers, fieldRecordToImport, parseCoordinatePair, parseFieldFile, parseNumber, rememberedPlace, searchTries, splitPump } from "@strata/core";
import { zoneWarning } from "@/lib/format";
import type { ColumnMapping } from "@strata/core/parser";
import { toast } from "sonner";
import { ChevronRight, CircleCheck, FileSpreadsheet, MapPin, Plus, Trash2, TriangleAlert, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Page, PageHeader } from "@/components/app/Page";
import { useConfirm } from "@/components/app/Confirm";
import { Field, NumberField } from "@/components/app/Field";
import { WellPreview } from "@/components/geology/WellPreview";
import { MapPicker } from "@/components/map/MapPicker";
import { saveFile } from "@/lib/exporting";
import { api, files, isPreview } from "@/lib/api";
import { useBorewells, useDataVersion, useLoad } from "@/lib/data";
import { text } from "@/text";
import { cn } from "cn";

interface Details { borewellId: string; ownerName: string; zone: string; area: string; city: string; date: string; totalDepth: string; waterLevel: string; boreDia: string; pipeDia: string; pumpMake: string; pumpModel: string; pumpHp: string; pumpLowering: string;
  /** Coordinates as typed or picked, "26.8930, 80.9420"; empty when the location is added later. */
  location: string; locationSource: LocationSource }

/** The Excel reader, loaded when the first file is chosen (it is large, and only this screen uses it). */
let parser: typeof import("@strata/core/parser") | null = null;

interface ImportFile {
  path: string;
  /** Which log on the sheet this is: 0 for the first, 1 for one written below it, and so on. */
  log: number;
  name: string;
  /** The start of the sheet, shown when the user has to say where the layers are. */
  rows: unknown[][];
  /** Set when the sheet is not in the standard layout: the columns in use (a guess until the user changes it). */
  mapping: ColumnMapping | null;
  result: ExcelParseResult | null;
  readError: string | null;
  include: boolean;
  details: Details;
  /** For each soil name the parser did not recognise: the soil type chosen, or "" to keep it for later. */
  resolutions: Record<string, string>;
  /** Set for a borewell recorded on the phone; `known` when it was imported before. */
  phone?: { record: FieldRecord; known: boolean };
  /** It came over Wi-Fi: it waits in StrataField's own folder until it is imported or removed. */
  received?: boolean;
}

const KEEP = "__keep__";
const NONE = "none";
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const stem = (p: string) => baseName(p).replace(/\.[^.]+$/, "");
const n = (v: number | null | undefined) => (v == null ? "" : String(v));

/** The parser's notes, as plain sentences. */
function describe(a: ParseAnomaly): string {
  const row = a.row != null ? ` (row ${a.row})` : "";
  switch (a.code) {
    case "MULTI_BOREWELL_SHEET": return "This sheet holds more than one log. Each is listed as its own row.";
    case "SAME_AS_FIRST_LOG": return "This log has the same layers as the first one on the sheet, so it looks like the same borewell drawn again. Tick it only if it is a different borewell.";
    case "UNIT_AMBIGUOUS": return "The file does not say feet or metres, so StrataField worked it out from the depths. Check the depths look right.";
    case "UNIT_MIXED": return "The file mentions one unit, but the depths look like the other. Check the depths look right.";
    case "MATERIAL_UNKNOWN": return `A soil name was not recognised${row}. Choose what it means below.`;
    case "DEPTH_NON_MONOTONIC": return `A row went back up in depth and was skipped${row}.`;
    case "DEPTH_GAP": return `There is a gap between layers${row}. It stays empty unless you fill it in later.`;
    case "DEPTH_OVERLAP": return `Two layers overlap${row}. Check them after importing.`;
    case "WATER_LEVEL_MISSING": return "No water level was found. Enter it below if you know it.";
    case "DATE_MISSING": return "No tubewell lowering date was found. Enter it below if you know it.";
    case "SITE_NAME_MISSING": return "No site or owner name was found. Enter it below.";
    case "NO_STRATA_FOUND": return "No soil layers were found in this file.";
    case "NON_STANDARD_FORMAT": return "This file is not laid out like a drilling log StrataField knows. Choose where the depths and soil names are.";
    case "PIPE_TYPE_UNKNOWN": return `A pipe type was not recognised and was set to plain pipe${row}.`;
    default: return a.message;
  }
}

function initialDetails(path: string, r: ExcelParseResult | null): Details {
  const m = r?.metadata;
  const pump = splitPump(m?.pumpModel ?? "");
  return {
    // The file's name, not the site's: the site name becomes the owner, and one owner can have several borewells.
    borewellId: stem(path),
    ownerName: m?.ownerName ?? "",
    zone: "",
    area: m?.address ?? "",
    city: m?.city ?? text.app.city,
    date: m?.date ?? "",
    totalDepth: n(m?.totalDepth),
    waterLevel: n(m?.waterLevel),
    boreDia: n(m?.boreDia),
    pipeDia: n(m?.pipeDia),
    pumpMake: pump.make,
    pumpModel: pump.model,
    pumpHp: n(m?.pumpHp),
    pumpLowering: n(m?.pumpLowering),
    // A "Location = …" line on the log (the template has one): the position as written there.
    location: m?.location ? `${m.location.latitude}, ${m.location.longitude}` : "", locationSource: "typed",
  };
}

/** A phone file's borewells as rows, put through the same checks as an Excel log. */
async function phoneRows(path: string, mats: Material[]): Promise<ImportFile[]> {
  const records = parseFieldFile(new TextDecoder().decode(await api.readSpreadsheet(path)));
  const known = new Set(await api.borewells.exists(records.map((r) => r.id)));
  return records.map((record, log) => {
    const b = record.borewell;
    const strata = record.strata.map((l) => {
      // The phone's soil types may be older than this computer's: one that is gone here has to be chosen again.
      const m = mats.find((x) => x.id === l.materialId) ?? mats.find((x) => x.name.toLowerCase() === (l.material ?? "").trim().toLowerCase());
      return { startDepth: l.startDepth ?? 0, endDepth: l.endDepth ?? 0, material: m?.name ?? l.material ?? "", materialId: m?.id ?? null, color: m?.color ?? l.color ?? "#9AA4AD", pattern: m?.pattern ?? l.pattern ?? "solid", remarks: l.remarks ?? "" };
    });
    const pipes = record.pipes.map((p) => ({ startDepth: p.startDepth ?? 0, endDepth: p.endDepth ?? 0, pipeType: p.pipeType ?? "plain" as const, pipeSubtype: p.pipeSubtype ?? null, originalLabel: "" }));
    const gaps = checkLayers(strata as unknown as StrataLayer[], b.totalDepth).filter((i) => i.gap);
    const result: ExcelParseResult = {
      success: true, requiresManualReview: false, strata, pipes,
      metadata: {
        siteName: null, ownerName: b.ownerName ?? null, address: b.area ?? null, city: b.city ?? null, date: b.date || null, boreDia: b.boreDia ?? null, pipeDia: b.pipeDia ?? null,
        totalDepth: b.totalDepth ?? null, waterLevel: b.waterLevel ?? null, pumpLowering: b.pumpLowering ?? null, pumpHp: b.pumpHp ?? null, pumpModel: null, detectedUnit: "ft",
        location: b.latitude != null && b.longitude != null ? { latitude: b.latitude, longitude: b.longitude } : null,
      },
      anomalies: [
        ...gaps.map((i) => ({ code: "DEPTH_GAP" as const, severity: "warning" as const, message: i.message })),
        ...(b.waterLevel == null ? [{ code: "WATER_LEVEL_MISSING" as const, severity: "warning" as const, message: "" }] : []),
      ],
    };
    return {
      path, log, name: b.borewellId, rows: [], mapping: null, result, readError: null, include: !known.has(record.id), resolutions: {},
      phone: { record, known: known.has(record.id) },
      details: { ...initialDetails(path, result), borewellId: b.borewellId, zone: b.project ?? "", pumpMake: b.pumpMake ?? "", pumpModel: b.pumpModel ?? "", locationSource: b.locationSource ?? "typed" },
    };
  });
}

/** What the screen says about a file, as sentences; saved with the borewell so it can be read later. */
function fileNotes(f: ImportFile): string[] {
  if (f.phone) return fieldRecordToImport(f.phone.record).notes ?? [];
  return [
    ...(f.mapping ? ["The file was not in the usual layout, so its columns were chosen on the Import screen."] : []),
    ...(f.result?.metadata.detectedUnit === "m" ? ["The depths were in metres and were converted to feet."] : []),
    // Without the "enter it below" endings, which only make sense on the Import screen.
    ...(f.result?.anomalies ?? []).filter((a) => a.code !== "MATERIAL_UNKNOWN").map((a) => describe(a).replace(/ (Enter it below|Check them after importing)[^.]*\.$/, "")),
  ];
}

/** Where to look on the map for a borewell not imported yet: what to search for, and borewells already placed at the same site. */
function whereToLook(d: Details, placed: Borewell[]) {
  const asBorewell = { id: "import", borewellId: d.borewellId, ownerName: d.ownerName, houseNo: "", address: "", area: d.area, city: d.city, latitude: null, longitude: null } as Borewell;
  return { tries: searchTries(d.area || d.ownerName || d.borewellId, d.city), hint: rememberedPlace(asBorewell, placed) };
}

const unknownNames = (r: ExcelParseResult | null) =>
  [...new Set((r?.strata ?? []).filter((l) => !l.materialId).map((l) => l.material.trim()).filter(Boolean))];

function readable(f: ImportFile) {
  // A borewell from the phone may have no layers yet; it can still be imported.
  return !!f.phone || !!f.result?.success && f.result.strata.length > 0;
}

/**
 * `more` added to the list. A phone borewell is listed once, though it can come both over Wi-Fi and
 * in a file. One sent again over Wi-Fi after a correction takes the place of its earlier version.
 */
function withRows(now: ImportFile[], more: ImportFile[]) {
  const list = [...now], replaced: string[] = [];
  for (const row of more) {
    const id = row.phone?.record.id;
    const at = list.findIndex((f) => (id ? f.phone?.record.id === id : f.path === row.path && f.log === row.log));
    if (at < 0) list.push(row);
    else if (row.received && list[at].received && JSON.stringify(list[at].phone?.record) !== JSON.stringify(row.phone?.record)) {
      list[at] = row;
      replaced.push(row.name);
    }
  }
  return { list, replaced };
}

export function ImportPage() {
  const { bump } = useDataVersion();
  const materials = useLoad("materials", () => api.materials.list());
  const existing = useBorewells();
  const zones = useLoad("projects", () => api.projects.list());
  const [list, setList] = useState<ImportFile[]>([]);
  const latest = useRef(list);
  useEffect(() => { latest.current = list; }, [list]);
  const [current, setCurrent] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; code: string; owner: string; area: string; located: boolean }[] | null>(null);
  const mats = useMemo(() => materials.data ?? [], [materials.data]);

  /** One row as it will be saved, with what was changed on this screen. */
  const toImported = (f: ImportFile) => {
    const d = f.details;
    const num = (s: string) => parseNumber(s) ?? null;
    const at = parseCoordinatePair(d.location);
    const phone = f.phone && fieldRecordToImport(f.phone.record);
    const borewell: BorewellInput = {
      ...phone?.borewell,
      borewellId: d.borewellId.trim(), ownerName: d.ownerName.trim(), project: d.zone.trim(), area: d.area, city: d.city, date: d.date,
      totalDepth: num(d.totalDepth), waterLevel: num(d.waterLevel), boreDia: num(d.boreDia), pipeDia: num(d.pipeDia),
      pumpMake: d.pumpMake.trim(), pumpModel: d.pumpModel.trim(), pumpHp: num(d.pumpHp), pumpLowering: num(d.pumpLowering),
      latitude: at?.latitude ?? null, longitude: at?.longitude ?? null, locationSource: at ? d.locationSource : "unknown", importSource: f.name,
      // A position corrected on this screen is no longer the phone's GPS fix.
      ...(phone && { locationAccuracyM: at && d.locationSource === "gps" ? phone.borewell.locationAccuracyM : null }),
    };
    return {
      borewell,
      strata: (f.result?.strata ?? []).map((l, i) => ({ ...resolveLayer(l, f.resolutions, mats), ...(phone && { waterBearing: phone.strata[i].waterBearing ?? false }) })),
      pipes: (f.result?.pipes ?? []).map((p, i) => ({ startDepth: p.startDepth, endDepth: p.endDepth, pipeType: p.pipeType, pipeSubtype: p.pipeSubtype, ...(phone && { diameter: phone.pipes[i].diameter ?? null }) })),
      notes: fileNotes(f), photos: phone?.photos,
    };
  };

  /** What the phone sent over Wi-Fi: on opening this screen, and as more arrives. */
  const addReceived = useCallback(async () => {
    try {
      const paths = await api.fromPhone.list();
      if (!paths.length) return;
      const soils = await api.materials.list();
      const read = (await Promise.all(paths.map((path) => phoneRows(path, soils).catch((e): ImportFile[] =>
        [{ path, log: 0, name: baseName(path), rows: [], mapping: null, result: null, readError: e instanceof Error ? e.message : String(e), include: false, details: initialDetails(path, null), resolutions: {} }])))).flat();
      const rows = read.map((r) => ({ ...r, received: true }));
      withRows(latest.current, rows).replaced.forEach((name) => toast.info(text.phone.replaced(name)));
      setList((now) => withRows(now, rows).list);
    } catch (e) {
      toast.error(String(e));
    }
  }, []);
  useEffect(() => {
    const first = setTimeout(() => void addReceived());
    const stop = api.fromPhone.onArrival(() => void addReceived());
    return () => { clearTimeout(first); stop(); };
  }, [addReceived]);
  const { ask, dialog } = useConfirm();
  const removeRow = async (i: number) => {
    const file = list[i];
    if (file.received) {
      if (!await ask({ title: text.phone.dropAsk(file.name), body: text.phone.dropBody, confirmLabel: text.phone.drop, danger: true })) return;
      try {
        await api.fromPhone.remove(stem(file.path));
      } catch (e) {
        toast.error(String(e));
        return;
      }
    }
    setList((now) => now.filter((f) => f !== file));
    setCurrent(0);
  };

  const choose = async () => {
    try {
      const paths = await files.choose({ title: "Choose Excel drilling logs", multiple: true, filters: files.importFilters });
      if (!paths.length) return;
      setBusy(true);
      const { readSheetRows, parseStrataRows, parseStrataLogs, guessMapping } = (parser ??= await import("@strata/core/parser"));
      const read = (await Promise.all(paths.filter((p) => !list.some((f) => f.path === p)).map(async (path): Promise<ImportFile[]> => {
        const one = (patch: Partial<ImportFile>): ImportFile => ({ path, log: 0, name: baseName(path), rows: [], mapping: null, result: null, readError: null, include: false, details: initialDetails(path, null), resolutions: {}, ...patch });
        try {
          if (/\.json$/i.test(path)) return await phoneRows(path, await api.materials.list());
          const rows = readSheetRows(new Uint8Array(await api.readSpreadsheet(path)));
          const logs = parseStrataLogs(rows);
          if (!logs[0].success) {
            // A sheet laid out differently: start from a guess at the columns, which the user then checks.
            const mapping = guessMapping(rows), result = mapping ? parseStrataRows(rows, mapping) : logs[0];
            return [one({ rows, mapping, result, details: initialDetails(path, result) })];
          }
          // A second log with the first one's layers is the same borewell drawn again: listed, not ticked.
          return logs.map((result, n) => one({
            log: n, name: n ? `${baseName(path)} (log ${n + 1})` : baseName(path), rows, result,
            include: result.strata.length > 0 && !result.anomalies.some((a) => a.code === "SAME_AS_FIRST_LOG"),
            details: { ...initialDetails(path, result), borewellId: n ? `${stem(path)} ${n + 1}` : stem(path) },
          }));
        } catch (e) {
          return [one({ readError: e instanceof Error ? e.message : String(e) })];
        }
      }))).flat();
      if (withRows(latest.current, read).list.length < latest.current.length + read.length) toast.info(text.phone.listed);
      setList((now) => withRows(now, read).list);
      setDone(null);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };

  const update = (i: number, patch: Partial<ImportFile>) => setList((now) => now.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const [zoneForAll, setZoneForAll] = useState("");
  const zoneNames = (zones.data ?? []).map((z) => z.name);
  const others = (existing.data ?? []).map((i) => i.borewell);
  const included = list.filter((f) => f.include && readable(f));
  const takenIds = new Set((existing.data ?? []).map((i) => i.borewell.borewellId.toLowerCase()));

  const runImport = async () => {
    setBusy(true);
    const created: NonNullable<typeof done> = [];
    try {
      // Each Excel log is an import of its own. The borewells of one phone file go in together, so
      // that file (it has their photos inside) is kept once.
      const batches = included.filter((f) => !f.phone).map((f) => [f]);
      for (const path of new Set(included.filter((f) => f.phone).map((f) => f.path))) batches.push(included.filter((f) => f.phone && f.path === path));
      for (const batch of batches) {
        const [first] = batch;
        const names = batch.flatMap((f) => unknownNames(f.result).map((nm) => [nm, f.resolutions[nm] && f.resolutions[nm] !== KEEP ? f.resolutions[nm] : ""] as const));
        const borewells = batch.map(toImported);
        const res = await api.importExcel({
          fileName: first.received ? `${first.name}.strata-field.json` : first.phone ? baseName(first.path) : first.name, sourcePath: first.path, unrecognisedNames: [...new Set(names.map(([nm]) => nm))],
          resolutions: Object.fromEntries(names), importMethod: first.phone ? "manual" : "excel", borewells,
        });
        borewells.forEach(({ borewell }, i) => created.push({ id: res.borewellIds[i], code: borewell.borewellId, owner: borewell.ownerName ?? "", area: borewell.area ?? "", located: borewell.latitude != null }));
        // At once, so that trying again after a later one fails does not repeat these.
        setList((now) => now.filter((f) => !batch.includes(f)));
      }
      bump();
      setDone(created);
      toast.success(created.length === 1 ? "1 borewell imported" : `${created.length} borewells imported`);
    } catch (e) {
      toast.error(`${String(e)}${created.length ? ` (${created.length} imported before this one)` : ""}`);
      if (created.length) bump();
    } finally {
      setBusy(false);
    }
  };

  const f = list[current];
  const received = list.filter((row) => row.received).length;

  /** A blank drilling log laid out the way StrataField reads it, with an example and instructions. */
  const saveTemplate = async () => {
    try {
      const { logTemplateBytes } = await import("@strata/core/log-template");
      const path = await saveFile("StrataField drilling log template.xlsx", "excel", logTemplateBytes());
      if (path) toast.success("Template saved. Make one copy for each borewell and fill in the Log sheet.");
    } catch (e) {
      toast.error(String(e));
    }
  };

  const borewells = (count: number) => `${count} borewell${count === 1 ? "" : "s"}`;
  const template = <Button variant="outline" onClick={saveTemplate} disabled={isPreview}><FileSpreadsheet />Save an Excel template</Button>;
  const finished = done && done.length > 0 && list.length === 0;

  return (
    <Page className="max-w-[1500px]">
      <PageHeader
        title={list.length ? `${borewells(list.length)} to check` : finished ? `${borewells(done.length)} imported` : text.pages.import.title}
        sub={list.length ? "Nothing is saved until you press Import. Only ticked ones are imported." : finished ? "The original files are kept with the borewells." : text.pages.import.sub}
        actions={list.length > 0 && <>
          {template}
          <Button variant="outline" onClick={choose} disabled={busy || isPreview}><Upload />Add more files</Button>
          {list.some(readable) && <Button disabled={busy || included.length === 0} onClick={runImport}>{busy ? "Importing…" : `Import ${borewells(included.length)}`}</Button>}
        </>}
      />

      {done && done.length > 0 && (
        <section role="status" aria-label="Imported">
          {!finished && <h2 className="pb-3 text-[30px] leading-tight">{borewells(done.length)} imported</h2>}
          <ul className="border-b border-border">
            {done.map((d) => (
              <li key={d.id} className="border-t border-border">
                <Link to={`/borewell/${d.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3.5 text-base hover:bg-muted">
                  <span className="min-w-0 flex-1 truncate text-2xl leading-tight font-extrabold font-stretch-semi-condensed">{d.owner || d.code}</span>
                  <span className="min-w-0 flex-[1.4] truncate text-muted-foreground">{[d.area, d.owner && d.code].filter(Boolean).join(", ")}</span>
                  <span className={d.located ? "text-muted-foreground" : "font-semibold text-primary"}>{d.located ? "On the map" : "No location yet"}</span>
                  <ChevronRight className="size-5" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <Button render={<Link to="/borewells" />}>See all borewells</Button>
            {done.some((d) => !d.located) && <Button variant="outline" render={<Link to="/locate" />}>Add their locations</Button>}
          </div>
        </section>
      )}

      {list.length === 0 ? (
        <div className="grid items-stretch gap-9 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
          <button type="button" onClick={choose} disabled={busy || isPreview} className="grid min-h-90 content-center justify-items-center gap-3.5 rounded-xl border-3 border-dashed border-edge bg-muted p-8 text-center text-lg enabled:hover:border-foreground">
            <Upload className="size-14 text-primary" aria-hidden="true" />
            <span className="text-[40px] leading-tight font-black font-stretch-semi-condensed">{busy ? "Reading…" : "Choose Excel files"}</span>
            <span className="max-w-110 text-muted-foreground">One or more drilling logs, or a file from the phone. Nothing is saved until you press Import.</span>
            {isPreview && <span className="text-base text-muted-foreground">Choosing files works in the StrataField app, not in the browser preview.</span>}
          </button>
          <div className="grid content-start gap-9 text-[17px]">
            <section className="grid justify-items-start gap-3.5">
              <h2 className="text-[28px] leading-tight">No Excel log yet?</h2>
              <p>Fill in the template, one copy for each borewell. It has an example and instructions inside.</p>
              {template}
            </section>
            <section className="grid gap-3.5">
              <h2 className="text-[28px] leading-tight">From the phone</h2>
              <p>Borewells recorded on the phone are listed here by themselves after it syncs.</p>
            </section>
          </div>
        </div>
      ) : (
        <div className="grid items-start gap-9 lg:grid-cols-[280px_minmax(0,1fr)] 2xl:grid-cols-[330px_minmax(0,1fr)]">
          <section aria-label="Files" className="min-w-0">
            {received > 0 && <h2 className="pb-3 text-[26px] leading-tight">{text.phone.received(received)}</h2>}
            <ul className="max-h-[62vh] overflow-y-auto border-b border-border">
              {list.map((file, i) => {
                const ok = readable(file), d = file.details;
                const notes = file.result?.anomalies.length ?? 0;
                const same = file.result?.anomalies.some((a) => a.code === "SAME_AS_FIRST_LOG");
                const [tone, status] = !ok ? ["text-destructive", file.rows.length ? "Choose the columns" : "Cannot be read"]
                  : file.phone?.known ? ["text-muted-foreground", text.phone.already]
                  : same ? ["text-warn", "Same as the first log"]
                  : takenIds.has(d.borewellId.trim().toLowerCase()) ? ["text-warn", "ID already used"]
                  : file.mapping ? (file.include ? ["text-ok", "Columns checked"] : ["text-warn", "Check the columns"])
                  : notes > 0 || unknownNames(file.result).length ? ["text-warn", "Needs a look"] : ["text-ok", "Ready"];
                return (
                  <li key={`${file.path}#${file.log}`} className={cn("flex border-t border-border", i === current && "bg-accent")}>
                    <label className="grid w-12 shrink-0 cursor-pointer place-items-center">
                      <Checkbox checked={file.include} disabled={!ok || file.phone?.known} onCheckedChange={(v) => update(i, { include: !!v })} aria-label={`Import ${file.name}`} />
                    </label>
                    <button type="button" title={file.name} aria-pressed={i === current} onClick={() => setCurrent(i)} className="min-w-0 flex-1 py-3.5 pr-3.5 text-left text-[15px]">
                      <span className="block truncate text-[21px] leading-tight font-extrabold font-stretch-semi-condensed">{d.ownerName || d.borewellId || file.name}</span>
                      <span className="mt-0.5 block truncate text-muted-foreground">{file.name}</span>
                      <span className="mt-0.5 block font-semibold"><span className={tone}>{status}</span>{file.phone && !file.phone.known && <span className="font-normal text-muted-foreground"> · {text.phone.fromPhone}</span>}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {list.some(readable) ? (
              <div className="grid gap-2.5 pt-5">
                <Field id="i-zone-all" label="One zone for every file">
                  <Input id="i-zone-all" list="i-zone-all-list" placeholder="Zone" value={zoneForAll} onChange={(e) => setZoneForAll(e.target.value)} />
                  <datalist id="i-zone-all-list">{zoneNames.map((z) => <option key={z} value={z} />)}</datalist>
                </Field>
                <div><Button variant="outline" disabled={!zoneForAll.trim()} onClick={() => setList(list.map((file) => ({ ...file, details: { ...file.details, zone: zoneForAll.trim() } })))}>Use for all</Button></div>
              </div>
            ) : <p className="pt-4 text-base text-muted-foreground">None of these files can be imported. Remove them, or add the borewells by hand with New borewell.</p>}
          </section>

          {f && <FileReview key={`${f.path}#${f.log}`} file={f} materials={mats} takenIds={takenIds} zones={zoneNames} others={others} onChange={(patch) => update(current, patch)} onRemove={() => void removeRow(current)} />}
        </div>
      )}
      {dialog}
    </Page>
  );
}

function resolveLayer(l: ExcelParseResult["strata"][number], resolutions: Record<string, string>, mats: Material[]) {
  const chosen = !l.materialId ? mats.find((m) => m.id === resolutions[l.material.trim()]) : undefined;
  return chosen
    ? { startDepth: l.startDepth, endDepth: l.endDepth, material: chosen.name, materialId: chosen.id, color: chosen.color, pattern: chosen.pattern, remarks: l.remarks ?? "" }
    : { startDepth: l.startDepth, endDepth: l.endDepth, material: l.material, materialId: l.materialId, color: l.color, pattern: l.pattern, remarks: l.remarks ?? "" };
}

function FileReview({ file: f, materials, takenIds, zones, others, onChange, onRemove }: {
  file: ImportFile; materials: Material[]; takenIds: Set<string>; zones: string[]; others: Borewell[]; onChange: (patch: Partial<ImportFile>) => void; onRemove: () => void;
}) {
  const [picking, setPicking] = useState(false);
  // Shown whenever the sheet is not in the standard layout, so the columns can always be changed.
  const picker = (f.mapping || (!readable(f) && f.rows.length > 0)) && <ColumnPicker file={f} onChange={onChange} />;
  const head = (
    <div className="flex items-start gap-4">
      <h2 className="min-w-0 flex-1 text-[40px] leading-[1.05] font-black wrap-anywhere">{f.details.ownerName || f.details.borewellId || f.name}</h2>
      <Button variant="outline" aria-label={`Remove ${f.name} from the list`} onClick={onRemove}><Trash2 />Remove</Button>
    </div>
  );
  if (!readable(f) && picker) {
    return (
      <div className="grid min-w-0 gap-9">
        {head}
        {picker}
        <Note strong>No soil layers were found with these choices. Change them above, or add this borewell by hand with New borewell and attach the file to it.</Note>
      </div>
    );
  }
  if (!readable(f)) {
    return (
      <div className="grid min-w-0 justify-items-start gap-4 text-lg [&>:first-child]:w-full">
        {head}
        <p className="font-bold text-destructive">This file cannot be imported automatically.</p>
        <p>{f.readError ?? (f.result?.anomalies.find((a) => a.severity === "critical") ? describe(f.result.anomalies.find((a) => a.severity === "critical")!) : f.result?.failureReason ?? "No soil layers were found.")}</p>
        <p className="text-muted-foreground">You can still add this borewell by hand, and attach the file to it.</p>
        <Button render={<Link to="/new" />}><Plus />New borewell</Button>
      </div>
    );
  }
  const d = f.details;
  const set = (patch: Partial<Details>) => onChange({ details: { ...d, ...patch } });
  const names = unknownNames(f.result);
  const soilItems = [{ value: KEEP, label: "Keep the name, choose later" }, ...materials.filter((m) => m.lithologyFamily !== "NONE").map((m) => ({ value: m.id, label: m.name }))];
  const notes = (f.result?.anomalies ?? []).filter((a) => a.code !== "MATERIAL_UNKNOWN");
  const idTaken = takenIds.has(d.borewellId.trim().toLowerCase());
  const at = parseCoordinatePair(d.location);
  const look = whereToLook(d, others);
  const strata: StrataLayer[] = (f.result?.strata ?? []).map((l, i) => ({ id: `${i}`, borewellId: "import", waterBearing: false, ...resolveLayer(l, f.resolutions, materials) }));
  const pipes = (f.result?.pipes ?? []).map((p, i) => ({ id: `p${i}`, borewellId: "import", startDepth: p.startDepth, endDepth: p.endDepth, pipeType: p.pipeType, pipeSubtype: p.pipeSubtype, diameter: null }));
  const preview = {
    id: "import", borewellId: d.borewellId, ownerName: d.ownerName, area: d.area, tubewellType: f.phone?.record.borewell.tubewellType ?? "pump", pumpLowering: parseNumber(d.pumpLowering) ?? null, totalDepth: parseNumber(d.totalDepth) ?? null, waterLevel: parseNumber(d.waterLevel) ?? null,
    boreDia: parseNumber(d.boreDia) ?? null, pipeDia: parseNumber(d.pipeDia) ?? null,
  } as Borewell;

  const box = (id: string, label: string, key: "ownerName" | "area" | "city" | "pumpMake" | "pumpModel", className?: string) => (
    <Field id={id} label={label} className={className}><Input id={id} value={d[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  );
  const number = (id: string, label: string, unit: string, key: "totalDepth" | "waterLevel" | "boreDia" | "pipeDia" | "pumpHp" | "pumpLowering") => (
    <NumberField id={id} label={label} unit={unit} value={d[key]} onChange={(v) => set({ [key]: v })} />
  );

  return (
    <div className="grid min-w-0 items-start gap-9 xl:grid-cols-[minmax(0,1fr)_320px]">
      <div className="grid min-w-0 gap-9">
        {head}
        {picker}
        {(notes.length > 0 || names.length > 0 || f.result?.metadata.detectedUnit === "m") && (
          <section>
            <h3 className="pb-3 text-[26px] leading-tight">Check these</h3>
            <div className="grid gap-2">
              {f.result?.metadata.detectedUnit === "m" && <Note>The depths in this file were in metres and have been converted to feet.</Note>}
              {notes.map((a, i) => <Note key={i} strong={a.severity === "critical"}>{describe(a)}</Note>)}
            </div>
            {names.map((nm) => (
              <div key={nm} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 text-[17px]">
                <span className="min-w-0 flex-[1_1_160px] wrap-anywhere">What soil is <strong className="text-[22px] font-extrabold font-stretch-semi-condensed">{nm}</strong>?</span>
                <div className="flex-[1_1_220px]">
                  <Select value={f.resolutions[nm] ?? KEEP} onValueChange={(v) => onChange({ resolutions: { ...f.resolutions, [nm]: v ?? KEEP } })} items={soilItems}>
                    <SelectTrigger className="w-full" aria-label={`Soil type for ${nm}`}><SelectValue /></SelectTrigger>
                    <SelectContent>{soilItems.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
            ))}
          </section>
        )}

        <section>
          <h3 className="pb-1 text-[26px] leading-tight">Details</h3>
          <p className="pb-4 text-base text-muted-foreground">Found {strata.length} soil layer{strata.length === 1 ? "" : "s"} and {pipes.length} pipe piece{pipes.length === 1 ? "" : "s"}.</p>
          <div className="grid gap-x-4 gap-y-4.5 sm:grid-cols-2 2xl:grid-cols-3">
            {box("i-owner", "Owner's name", "ownerName")}
            <Field id="i-id" label="Borewell ID" warning={idTaken ? "Another borewell already uses this ID. You can change it here." : undefined}>
              <Input id="i-id" className="num" value={d.borewellId} onChange={(e) => set({ borewellId: e.target.value })} />
            </Field>
            <Field id="i-date" label="Tubewell lowering date"><Input id="i-date" type="date" value={d.date} onChange={(e) => set({ date: e.target.value })} /></Field>
            {box("i-area", "Area or address", "area", "sm:col-span-2")}
            {box("i-city", "City", "city")}
            <Field id="i-zone" label="Zone" className="sm:col-span-2" warning={zoneWarning(d.zone, zones)} hint="Pick one you used before, or type a new one.">
              <Input id="i-zone" list="i-zone-list" value={d.zone} onChange={(e) => set({ zone: e.target.value })} />
              <datalist id="i-zone-list">{zones.map((z) => <option key={z} value={z} />)}</datalist>
            </Field>
            {number("i-depth", "Total depth", "ft", "totalDepth")}
            {number("i-water", "Water level", "ft", "waterLevel")}
            {number("i-hole", "Hole size", "inch", "boreDia")}
            {number("i-pipe", "Pipe size", "inch", "pipeDia")}
            {number("i-pump-lowering", "Pump lowered to", "ft", "pumpLowering")}
            {number("i-pump-hp", "Pump power", "HP", "pumpHp")}
            {box("i-pump-make", "Pump company", "pumpMake")}
            {box("i-pump", "Pump model", "pumpModel")}
            <Field id="i-location" label="Location" className="sm:col-span-2 2xl:col-span-3" hint={`Optional. Paste coordinates, for example "26.8930, 80.9420", or pick the spot on the map. You can also add it after importing.`}
              warning={d.location.trim() && !at ? "These are not coordinates StrataField can read, so the borewell would be imported without a location." : undefined}>
              <div className="flex flex-wrap gap-2.5">
                <Input id="i-location" className="num w-auto min-w-0 flex-[1_1_200px]" value={d.location} onChange={(e) => set({ location: e.target.value, locationSource: "typed" })} />
                <Button variant="outline" onClick={() => setPicking(true)}><MapPin />Pick on the map</Button>
              </div>
            </Field>
          </div>
          <MapPicker
            key={picking ? "open" : "closed"}
            open={picking}
            initial={at}
            search={at ? "" : [d.area, d.city].filter(Boolean).join(", ")}
            tries={look.tries}
            hint={look.hint}
            others={others}
            onClose={() => setPicking(false)}
            onPick={(p) => { set({ location: `${p.latitude.toFixed(6)}, ${p.longitude.toFixed(6)}`, locationSource: p.found ? "address" : "map" }); setPicking(false); }}
          />
        </section>
      </div>

      <WellPreview borewell={preview} strata={strata} pipes={pipes} className="xl:sticky xl:top-4" />
    </div>
  );
}

/** For a sheet that is not in the standard layout: which columns hold the depths, soil names and pipes. */
function ColumnPicker({ file: f, onChange }: { file: ImportFile; onChange: (patch: Partial<ImportFile>) => void }) {
  const m: ColumnMapping = f.mapping ?? { depthCol: 0, materialCol: 1, firstRow: 0, fromCol: null, pipeCol: null, unit: "ft" };
  const shown = f.rows.slice(0, 40);
  const width = Math.max(2, ...shown.map((r) => r?.length ?? 0));
  const letter = (c: number) => (c < 26 ? String.fromCharCode(65 + c) : String(c + 1));
  // "Column B · To (ft)": the heading written above the first layer, when there is one.
  const heading = (c: number) => { const h = String(f.rows[m.firstRow - 1]?.[c] ?? "").trim(); return h && !Number.isFinite(Number(h)) ? ` · ${h.slice(0, 24)}` : ""; };
  const columns = Array.from({ length: width }, (_, c) => ({ value: String(c), label: `Column ${letter(c)}${heading(c)}` }));
  const optional = [{ value: NONE, label: "Not in this file" }, ...columns];
  const rowItems = shown.map((_, i) => ({ value: String(i), label: `Row ${i + 1}` }));
  const col = (v: string | null) => (v == null || v === NONE ? null : Number(v));
  const used = new Set([m.depthCol, m.materialCol, m.fromCol, m.pipeCol]);

  const set = (patch: Partial<ColumnMapping>) => {
    const mapping = { ...m, ...patch };
    const result = parser!.parseStrataRows(f.rows, mapping);
    // What was typed on this screen is kept; what was read from the file is read again.
    const { borewellId, zone, location, locationSource } = f.details;
    onChange({ mapping, result, include: false, details: { ...initialDetails(f.path, result), borewellId, zone, location, locationSource }, resolutions: {} });
  };

  return (
    <section className="grid min-w-0 gap-4.5">
      <h3 className="text-[26px] leading-tight">Where the layers are in this file</h3>
      <p className="text-[17px] text-muted-foreground">
        This file is not laid out like the drilling logs StrataField knows, so it made a guess. Check each choice against the start of the file, shown below.
        The columns in use are shaded.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <Pick id="c-to" label="Depth where each layer ends" value={String(m.depthCol)} items={columns} onPick={(v) => set({ depthCol: Number(v) })} />
        <Pick id="c-soil" label="Soil name" value={String(m.materialCol)} items={columns} onPick={(v) => set({ materialCol: Number(v) })} />
        <Pick id="c-row" label="Row of the first layer" value={String(m.firstRow)} items={rowItems} onPick={(v) => set({ firstRow: Number(v) })} />
        <Pick id="c-from" label="Depth where each layer starts" value={m.fromCol == null ? NONE : String(m.fromCol)} items={optional} onPick={(v) => set({ fromCol: col(v) })} />
        <Pick id="c-pipe" label="Pipe type" value={m.pipeCol == null ? NONE : String(m.pipeCol)} items={optional} onPick={(v) => set({ pipeCol: col(v) })} />
        <Pick id="c-unit" label="Depths are in" value={m.unit} items={[{ value: "ft", label: "Feet" }, { value: "m", label: "Metres" }]} onPick={(v) => set({ unit: v === "m" ? "m" : "ft" })} />
      </div>
      <div className="max-h-80 overflow-auto rounded-md border border-border">
        <table className="w-full border-collapse text-[15px] whitespace-nowrap">
          <thead className="sticky top-0 bg-muted text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5 text-right font-medium">Row</th>
              {columns.map((c, i) => <th key={c.value} className={cn("px-2 py-1.5 text-left font-medium", used.has(i) && "text-foreground")}>{letter(i)}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className={cn("border-t border-border", i < m.firstRow && "text-muted-foreground")}>
                <td className="px-2 py-1 text-right text-muted-foreground">{i + 1}</td>
                {columns.map((c, j) => <td key={c.value} className={cn("max-w-40 truncate px-2 py-1", used.has(j) && i >= m.firstRow && "bg-accent")}>{String(r?.[j] ?? "")}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    {readable(f) && (f.include
        ? <p className="text-base font-semibold text-ok">This file will be imported with these columns.</p>
        : <div><Button onClick={() => onChange({ include: true })}><CircleCheck />These columns are right, import this file</Button></div>)}
    </section>
  );
}

function Pick({ id, label, value, items, onPick }: { id: string; label: string; value: string; items: { value: string; label: string }[]; onPick: (v: string) => void }) {
  return (
    <Field id={id} label={label}>
      <Select value={value} onValueChange={(v) => v != null && onPick(v)} items={items}>
        <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{items.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}</SelectContent>
      </Select>
    </Field>
  );
}

function Note({ children, strong }: { children: React.ReactNode; strong?: boolean }) {
  return (
    <p className={cn("flex items-start gap-2 rounded-lg px-4 py-3 text-[17px]", strong ? "bg-danger-soft text-destructive" : "bg-warn-soft text-warn")}>
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />{children}
    </p>
  );
}

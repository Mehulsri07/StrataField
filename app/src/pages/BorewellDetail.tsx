import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { BorewellRecord, StrataLayer, WaterReading } from "@strata/core";
import { toast } from "sonner";
import { ChevronLeft, Download, FileSpreadsheet, FileText, File as FileIcon, ImagePlus, Layers, Map as MapIcon, Paperclip, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BandTab, BandTabs, Page, PageHeader, Panel } from "@/components/app/Page";
import { Chip } from "@/components/app/Chip";
import { BorewellStatus, locationSourceText } from "@/components/app/BorewellStatus";
import { useConfirm } from "@/components/app/Confirm";
import { LIST_SEARCH_KEY } from "@/components/app/nav";
import { BaseMap } from "@/components/map/BaseMap";
import { BorewellPins } from "@/components/map/BorewellPins";
import { WellDrawing } from "@/components/geology/WellDrawing";
import { PipeSwatch } from "@/components/geology/patterns";
import { useLayerPopup } from "@/components/geology/useLayerPopup";
import { api, files, isPreview } from "@/lib/api";
import { useDataVersion, useLoad } from "@/lib/data";
import { columnPipeText, formatDate, formatWhen, pumpText, zoneName } from "@/lib/format";
import { parseNumber, TUBEWELL_TYPES } from "@strata/core";
import { saveReport } from "@/lib/saveReport";
import { cn } from "cn";
import { isPhone } from "@/lib/platform";

const METHOD: Record<string, string> = { ROTARY: "Rotary", DTH: "DTH (down-the-hole)", MANUAL: "Manual", UNKNOWN: "Not known" };

export function BorewellDetail() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const { bump } = useDataVersion();
  const record = useLoad(`borewell:${id}`, () => api.borewells.get(id));
  const { showLayer, selection, popup } = useLayerPopup({ canEdit: !isPhone });
  const { ask, dialog } = useConfirm();

  if (record.error && !record.data) {
    return (
      <Page>
        <PageHeader title="Borewell not found" sub={record.error} actions={<Button variant="outline" render={<Link to="/borewells" />}>Back to Borewells</Button>} />
      </Page>
    );
  }
  const r = record.data;
  if (!r) return <Page><p className="text-muted-foreground">Loading…</p></Page>;
  const b = r.borewell;

  const run = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      bump();
      toast.success(done);
    } catch (e) {
      toast.error(String(e));
    }
  };

  const moveToBin = async () => {
    if (await ask({ title: `Move ${b.borewellId} to the Recycle bin?`, body: "You can restore it from the Recycle bin later.", confirmLabel: "Move to Recycle bin", danger: true })) {
      await run(() => api.borewells.remove(b.id), `${b.borewellId} moved to the Recycle bin`);
    }
  };

  const open = (layer: StrataLayer) => showLayer(layer, r);

  /** Back to the list with the search and filters it had. */
  const backToList = () => {
    let kept = "";
    try { kept = sessionStorage.getItem(LIST_SEARCH_KEY) ?? ""; } catch { /* a plain list is fine */ }
    navigate(kept ? `/borewells?${kept}` : "/borewells");
  };

  const savePicture = async () => {
    try {
      const { drawingPng, fileName, saveFile } = await import("@/lib/exporting");
      const path = await saveFile(`${fileName(b.borewellId)} drawing.png`, "png", (await drawingPng(r, 3)).bytes);
      if (path) toast.success("Picture saved");
    } catch (e) {
      toast.error(String(e));
    }
  };

  const place = [b.area, zoneName(b.project), b.ownerName && b.borewellId].filter(Boolean).join(" · ");
  const drawn = r.strata.length > 0 || r.pipes.length > 0;
  const add = (label: string, step: string) => isPhone ? "—" : <Link to={`/borewell/${b.id}/edit?step=${step}`} className="text-primary underline underline-offset-4">{label}</Link>;

  return (
    <Page className="max-w-[1464px]">
      <Tabs defaultValue="overview" className="gap-0">
        <PageHeader
          back={<Button variant="link" className="-ml-1 h-8 px-1 text-base font-medium" onClick={backToList}><ChevronLeft />Back to Borewells</Button>}
          title={b.ownerName || b.borewellId}
          sub={<>
            {place}
            <span className="mt-1 block empty:hidden"><BorewellStatus borewell={b} strata={r.strata} /></span>
          </>}
          actions={<>
            <Level label="Water level" value={b.waterLevel} className="bg-gauge text-white" />
            <Level label="Total depth" value={b.totalDepth} className="bg-muted" />
          </>}
        >
          <div className={cn("flex flex-wrap-reverse items-end gap-x-6", isPhone ? "mt-5 -mb-5" : "mt-8 -mb-8")}>
            <BandTabs className="mb-0">
              <BandTab value="overview">Borewell</BandTab>
              <BandTab value="water">Water ({r.waterReadings.length})</BandTab>
              {!isPhone && <BandTab value="photos">Photos ({r.photos.length})</BandTab>}
              {!isPhone && <BandTab value="files">Files ({r.files.length})</BandTab>}
              <BandTab value="history">History</BandTab>
            </BandTabs>
            {!b.deletedAt && !isPhone && (
              <div className="ml-auto flex flex-wrap gap-2.5 pb-3.5">
                <Button variant="outline" render={<Link to={`/borewell/${b.id}/edit`} />}><Pencil />Edit details</Button>
                <Button variant="outline" render={<Link to={`/borewell/${b.id}/layers`} />}><Layers />Edit layers</Button>
                <Button disabled={isPreview} onClick={() => saveReport(r)}><FileText />Make PDF report</Button>
                <Button size="icon" variant="ghost" onClick={moveToBin} aria-label="Move to Recycle bin"><Trash2 /></Button>
              </div>
            )}
          </div>
        </PageHeader>

        {b.deletedAt && (
          <div className="mt-4 flex flex-wrap items-center gap-3 rounded-md bg-warn-soft px-4 py-3 text-base">
            <Trash2 className="size-4.5 text-warn" aria-hidden="true" />
            <span>This borewell is in the Recycle bin (moved {formatWhen(b.deletedAt)}).</span>
            <Button className="ml-auto" variant="outline" onClick={() => run(() => api.borewells.restore(b.id), `${b.borewellId} restored`)}><RotateCcw />Restore</Button>
          </div>
        )}

        <TabsContent value="overview" className="pt-6">
          <div className="flex flex-wrap items-start gap-9 2xl:gap-11">
            <Panel title="What is in the ground" className="flex-[3_1_640px]"
              actions={drawn && !isPreview && !isPhone && <Button variant="outline" onClick={savePicture}><Download />Save as picture</Button>}>
              {!drawn ? (
                <EmptyNote>
                  No layers or pipes yet.{!isPhone && <> <Link className="text-primary underline underline-offset-4" to={`/borewell/${b.id}/layers`}>Add them</Link> to see the drawing.</>}
                </EmptyNote>
              ) : (
                <>
                  <WellDrawing borewell={b} strata={r.strata} pipes={r.pipes} compact={isPhone} selectedId={selection?.kind === "measured" ? selection.layer.id : null} onLayerClick={open} />
                  <p className="mt-3 text-base text-muted-foreground">
                    {b.totalDepth != null && <strong className="font-semibold text-foreground">Total depth {b.totalDepth} ft. </strong>}
                    {r.pipes.some((p) => p.pipeType !== "plain") && "Water enters through the screen pipe. "}{isPhone ? "Tap" : "Click"} a layer to see its details.
                  </p>
                </>
              )}
            </Panel>

            <div className="grid min-w-0 flex-[1_1_280px] gap-11">
              <Panel title="Pipes">
                {r.pipes.length === 0 ? <EmptyNote>No pipes recorded yet.</EmptyNote> : <Pipes record={r} />}
              </Panel>

              <Panel title="Tubewell">
                <dl className={FACTS}>
                  <Fact label="Lowered">{b.date ? formatDate(b.date) : add("Add the date", "basics")}</Fact>
                  <Fact label="Type">{TUBEWELL_TYPES[b.tubewellType]}</Fact>
                  {b.tubewellType === "pump" && <Fact label="Pump">{pumpText(b) || add("Add pump details", "drilling")}</Fact>}
                  {b.pumpLowering != null && <Fact label="Pump lowered to">{b.pumpLowering} ft</Fact>}
                  {columnPipeText(b) && <Fact label="Column pipe">{columnPipeText(b)}</Fact>}
                  {b.dynamicWaterLevel != null && <Fact label="Water while pumping">{b.dynamicWaterLevel} ft</Fact>}
                  <Fact label="Hole size">{b.boreDia != null ? `${b.boreDia} inch` : "—"}</Fact>
                  <Fact label="Pipe size">{b.pipeDia != null ? `${b.pipeDia} inch` : "—"}</Fact>
                  <Fact label="Drilling method">{b.drillingMethod ? METHOD[b.drillingMethod] : "—"}</Fact>
                  <Fact label="Added by">{b.importMethod === "excel" ? `Excel file${b.importSource ? ` (${b.importSource})` : ""}` : b.importMethod === "legacy" ? "The older StrataField" : "Typed in"}</Fact>
                </dl>
                {b.remarks && <p className="border-t border-border pt-3 text-base wrap-break-word"><span className="text-muted-foreground">Notes: </span>{b.remarks}</p>}
              </Panel>

              <Panel title="Location" actions={b.latitude != null && <Button variant="outline" render={<Link to={`/map?select=${b.id}`} />}><MapIcon />Show on map</Button>}>
                {b.latitude != null && b.longitude != null && (
                  <div className="isolate mb-6 h-[220px] overflow-hidden rounded-lg">
                    <BaseMap center={[b.latitude, b.longitude]} zoom={14} interactive={false}><BorewellPins borewells={[b]} selectedId={b.id} /></BaseMap>
                  </div>
                )}
                <dl className={FACTS}>
                  <Fact label="Address">{[b.houseNo, b.address, b.area, b.city].filter(Boolean).join(", ") || "—"}</Fact>
                  <Fact label="Owner's phone">{!b.ownerPhone ? add("Add phone number", "basics") : isPhone ? <a href={`tel:${b.ownerPhone}`} className="text-primary underline underline-offset-4">{b.ownerPhone}</a> : b.ownerPhone}</Fact>
                  <Fact label="GPS">
                    {b.latitude != null && b.longitude != null ? (
                      <>
                        {b.latitude.toFixed(5)}° N, {b.longitude.toFixed(5)}° E
                        <span className="block text-sm font-normal text-muted-foreground">{locationSourceText(b.locationSource)}</span>
                      </>
                    ) : add("Add a location", "location")}
                  </Fact>
                  {b.groundElevationM != null && <Fact label="Height above sea level">{b.groundElevationM} m</Fact>}
                </dl>
              </Panel>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="water" className="pt-6">
          <WaterTab record={r} run={run} ask={ask} />
        </TabsContent>

        <TabsContent value="photos" className="pt-6">
          <PhotosTab record={r} run={run} ask={ask} />
        </TabsContent>

        <TabsContent value="files" className="pt-6">
          <FilesTab record={r} run={run} ask={ask} />
        </TabsContent>

        <TabsContent value="history" className="pt-6">
          <Panel title="Changes to this borewell">
            <ol className="divide-y divide-border">
              {r.history.map((h) => (
                <li key={h.id} className="flex items-baseline gap-4 py-3 text-base first:pt-0">
                  <span className={cn("shrink-0 text-muted-foreground", isPhone ? "w-24" : "w-44")}>{formatWhen(h.changedAt)}</span>
                  <span className="min-w-0 wrap-break-word">{h.summary}</span>
                </li>
              ))}
            </ol>
          </Panel>
        </TabsContent>
      </Tabs>

      {popup}
      {dialog}
    </Page>
  );
}

type Run = (work: () => Promise<unknown>, done: string) => Promise<void>;
type Ask = ReturnType<typeof useConfirm>["ask"];

const FACTS = "-mt-4 [&>div:first-child]:border-t-0";

/** How many 10 ft pipes of each kind, with every piece under it. */
function Pipes({ record: r }: { record: BorewellRecord }) {
  const kinds = (["plain", "slotted"] as const).map((kind) => ({ kind, feet: r.pipes.filter((p) => (p.pipeType === "plain") === (kind === "plain")).reduce((s, p) => s + p.endDepth - p.startDepth, 0) })).filter((k) => k.feet > 0);
  const round = (n: number) => Math.round(n * 10) / 10;
  return (
    <>
      {isPhone ? <>
        <div className="flex gap-2.5">
          {kinds.map(({ kind, feet }) => (
            <div key={kind} className="flex flex-1 items-center gap-3 rounded-lg bg-muted p-3.5 text-base">
              <PipeSwatch kind={kind} size={40} />
              <span>{kind === "plain" ? "Plain" : "Screen"}<strong className="num block text-[32px] leading-none font-extrabold font-stretch-semi-condensed">{round(feet / 10)}</strong></span>
            </div>
          ))}
        </div>
        <p className="mt-2.5 text-base text-muted-foreground">Counted in 10 ft pipes.</p>
      </> : <Table className="-mt-3 text-base">
        <TableHeader><TableRow><TableHead className="pl-0">Type</TableHead><TableHead className="text-right">Length</TableHead><TableHead className="pr-0 text-right">Pipes</TableHead></TableRow></TableHeader>
        <TableBody>
          {kinds.map(({ kind, feet }) => (
            <TableRow key={kind}>
              <TableCell className="pl-0 font-semibold"><span className="flex items-center gap-2.5"><PipeSwatch kind={kind} size={20} />{kind === "plain" ? "Plain" : "Screen"}</span></TableCell>
              <TableCell className="text-right">{round(feet)} ft</TableCell>
              <TableCell className="pr-0 text-right text-[26px] leading-none font-extrabold font-stretch-semi-condensed">{round(feet / 10)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>}
      <details className="mt-2 text-base">
        <summary className="flex min-h-10 w-fit cursor-pointer items-center font-semibold text-primary underline underline-offset-4">Every piece ({r.pipes.length})</summary>
        <ul className="divide-y divide-border">
          {r.pipes.map((p) => (
            <li key={p.id} className="num flex items-center gap-2.5 py-2">
              <PipeSwatch kind={p.pipeType} size={16} />{p.pipeType === "plain" ? "Plain" : "Screen"}
              <span className="ml-auto text-right">{p.startDepth} to {p.endDepth} ft{(p.diameter ?? r.borewell.pipeDia) != null && <span className="text-muted-foreground">, {p.diameter ?? r.borewell.pipeDia} inch</span>}</span>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

function WaterTab({ record: r, run, ask }: { record: BorewellRecord; run: Run; ask: Ask }) {
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ date: today, level: "", pumping: "", notes: "" });
  const level = parseNumber(form.level), pumping = parseNumber(form.pumping);
  const invalid = level === undefined || pumping === undefined || (level == null && pumping == null) || !form.date;

  const add = async () => {
    const reading: Partial<WaterReading> = { measuredOn: form.date, staticLevel: level ?? null, dynamicLevel: pumping ?? null, remarks: form.notes, source: "Typed in" };
    await run(() => api.water.add(r.borewell.id, reading), "Water reading added");
    setForm({ date: today, level: "", pumping: "", notes: "" });
  };

  return (
    <div className="grid items-start gap-x-10 gap-y-7 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Panel title="Water readings">
        {r.waterReadings.length === 0 ? <EmptyNote>No water readings yet.</EmptyNote> : isPhone ? (
          <ul className="-mt-3">
            {r.waterReadings.map((w) => (
              <li key={w.id} className="flex items-center gap-3 border-b border-border py-3 last:border-0">
                <span className="min-w-0 flex-1 text-[17px] font-semibold">{formatDate(w.measuredOn)}<span className="block text-[15px] font-normal text-muted-foreground">{w.remarks || w.source}</span></span>
                <span className="num text-right">
                  <span className="text-[28px] leading-none font-extrabold font-stretch-semi-condensed text-water-ink">{w.staticLevel ?? "—"} ft</span>
                  {w.dynamicLevel != null && <span className="block text-[15px] text-muted-foreground">{w.dynamicLevel} ft while pumping</span>}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <Table className="-mt-3 text-base">
            <TableHeader><TableRow><TableHead>Measured on</TableHead><TableHead className="text-right">Water level (ft)</TableHead><TableHead className="text-right">While pumping (ft)</TableHead><TableHead>Notes</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {r.waterReadings.map((w, i) => (
                <TableRow key={w.id}>
                  <TableCell>{formatDate(w.measuredOn)} {i === 0 && <Chip tone="accent" className="ml-1">Newest</Chip>}</TableCell>
                  <TableCell className="text-right text-2xl leading-none font-extrabold font-stretch-semi-condensed text-water-ink">{w.staticLevel ?? "—"}</TableCell>
                  <TableCell className="num text-right">{w.dynamicLevel ?? "—"}</TableCell>
                  <TableCell className="text-muted-foreground">{w.remarks || w.source}</TableCell>
                  <TableCell className="text-right">
                    {!isPhone && <Button variant="ghost" size="icon-sm" aria-label={`Remove the reading from ${formatDate(w.measuredOn)}`}
                      onClick={async () => { if (await ask({ title: "Remove this water reading?", confirmLabel: "Remove reading", danger: true })) await run(() => api.water.remove(w.id), "Water reading removed"); }}>
                      <Trash2 />
                    </Button>}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <p className="border-t border-border px-2 py-3 text-[15px] text-muted-foreground">The borewell's water level always shows the newest reading.</p>
      </Panel>
      {!isPhone && <Panel title="Add a reading">
        <div className="grid gap-3">
          <div className="grid gap-1.5"><Label htmlFor="w-date">Measured on</Label><Input id="w-date" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5"><Label htmlFor="w-level">Water level (ft)</Label><Input id="w-level" className="num" inputMode="decimal" value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })} aria-invalid={level === undefined || undefined} /></div>
            <div className="grid gap-1.5"><Label htmlFor="w-pump">While pumping (ft)</Label><Input id="w-pump" className="num" inputMode="decimal" value={form.pumping} onChange={(e) => setForm({ ...form, pumping: e.target.value })} aria-invalid={pumping === undefined || undefined} /></div>
          </div>
          <div className="grid gap-1.5"><Label htmlFor="w-notes">Notes</Label><Input id="w-notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Optional" /></div>
          <Button disabled={invalid} onClick={add}>Add reading</Button>
        </div>
      </Panel>}
    </div>
  );
}

function PhotosTab({ record: r, run, ask }: { record: BorewellRecord; run: Run; ask: Ask }) {
  const { bump } = useDataVersion();
  const add = async () => {
    try {
      const paths = await files.choose({ title: "Choose photos", multiple: true, filters: files.photoFilters });
      for (const path of paths) {
        const meta = await api.photoMetadata(path).catch(() => ({ captureDate: null, latitude: null, longitude: null }));
        await api.attachments.addPhoto(r.borewell.id, path, { captureDate: meta.captureDate ?? undefined, latitude: meta.latitude ?? undefined, longitude: meta.longitude ?? undefined });
      }
      if (paths.length) await run(async () => {}, paths.length === 1 ? "Photo added" : `${paths.length} photos added`);
    } catch (e) {
      toast.error(String(e));
      bump(); // some may have been added before the one that failed
    }
  };
  return (
    <Panel title="Field photos" actions={<Button variant="outline" onClick={add}><ImagePlus />Add photos</Button>}>
      {r.photos.length === 0 ? (
        <EmptyNote>No photos yet. Add rig, cuttings or site photos to keep the field evidence with this borewell. The date and GPS position are read from each photo when the camera saved them.</EmptyNote>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-3">
          {r.photos.map((p) => (
            <figure key={p.id} className="group relative grid gap-1">
              <button type="button" title="Open this photo" className="cursor-pointer rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                onClick={() => files.open(p.filePath).catch((e) => toast.error(String(e)))}>
                <img src={files.src(p.filePath)} alt={p.caption || "Field photo"} className="aspect-[4/3] w-full rounded-md border border-border bg-muted object-cover" loading="lazy" />
              </button>
              <figcaption className="text-[15px] text-muted-foreground">{p.caption || (p.captureDate ? formatDate(p.captureDate) : "Date not known")}</figcaption>
              <Button variant="secondary" size="icon-sm" className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label="Remove photo"
                onClick={async () => { if (await ask({ title: "Remove this photo?", body: "The copy stored in StrataField is deleted. Your original file is not touched.", confirmLabel: "Remove photo", danger: true })) await run(() => api.attachments.remove("photo", p.id), "Photo removed"); }}>
                <Trash2 />
              </Button>
            </figure>
          ))}
        </div>
      )}
    </Panel>
  );
}

function FilesTab({ record: r, run, ask }: { record: BorewellRecord; run: Run; ask: Ask }) {
  const { bump } = useDataVersion();
  const add = async () => {
    try {
      const paths = await files.choose({ title: "Choose files", multiple: true, filters: files.documentFilters });
      for (const path of paths) await api.attachments.addFile(r.borewell.id, path);
      if (paths.length) await run(async () => {}, paths.length === 1 ? "File added" : `${paths.length} files added`);
    } catch (e) {
      toast.error(String(e));
      bump(); // some may have been added before the one that failed
    }
  };
  const icon = (kind: string) => (kind === "excel" ? <FileSpreadsheet className="size-4" /> : kind === "pdf" ? <FileText className="size-4" /> : <FileIcon className="size-4" />);
  return (
    <Panel title="Files" actions={<Button variant="outline" onClick={add}><Paperclip />Add file</Button>}>
      {r.files.length === 0 ? <EmptyNote>No files yet. Add the drilling log, reports or permits for this borewell.</EmptyNote> : (
        <ul className="divide-y divide-border">
          {r.files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 py-2.5 text-base first:pt-0">
              {icon(f.kind)}
              <span className="min-w-0 flex-1 truncate">{f.originalName || f.filePath}</span>
              <span className="text-[15px] text-muted-foreground">Added {formatDate(f.createdAt)}</span>
              <Button variant="ghost" onClick={() => files.open(f.filePath).catch((e) => toast.error(String(e)))}>Open</Button>
              <Button variant="ghost" size="icon-sm" aria-label={`Remove ${f.originalName}`}
                onClick={async () => { if (await ask({ title: `Remove ${f.originalName}?`, body: "The copy stored in StrataField is deleted. Your original file is not touched.", confirmLabel: "Remove file", danger: true })) await run(() => api.attachments.remove("file", f.id), "File removed"); }}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-t border-border py-3 text-base">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="num min-w-0 text-right font-semibold wrap-break-word">{children}</dd>
    </div>
  );
}

/** The two figures that matter most, in the header. */
function Level({ label, value, className }: { label: string; value: number | null; className: string }) {
  return (
    <div className={cn("flex-auto rounded-lg text-base font-medium", isPhone ? "min-w-0 basis-0 px-3.5 pt-2.5 pb-3" : "min-w-[170px] px-5 pt-4 pb-4.5", className)}>
      {label}
      <div className="num mt-1 text-[clamp(48px,5vw,72px)] leading-[0.92] font-black tracking-tight whitespace-nowrap font-stretch-semi-condensed">{value ?? "—"}{value != null && <span className="text-2xl font-extrabold"> ft</span>}</div>
    </div>
  );
}

function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="px-4 py-8 text-center text-base text-muted-foreground">{children}</p>;
}

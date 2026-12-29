import { useMemo, useState } from "react";
import type { BorewellRecord } from "@strata/core";
import { toast } from "sonner";
import { Download, FolderOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadError, Page, PageHeader } from "@/components/app/Page";
import { Choice } from "@/components/geology/LayersEditor";
import { api, files, isPreview } from "@/lib/api";
import { useBorewells, useLoad } from "@/lib/data";
import { buildReport, drawingSvg, fileName, saveFile } from "@/lib/exporting";
import { formatDate, zoneName } from "@/lib/format";
import { text } from "@/text";

type Which = "all" | "zone" | "pick";
type Format = "pdf" | "excel";
/** How many borewells are fetched together while collecting them for a file. */
const FETCH_AT_ONCE = 20;

export function ExportPage() {
  const items = useBorewells();
  const [which, setWhich] = useState<Which>("all");
  const [zone, setZone] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [format, setFormat] = useState<Format>("pdf");
  const [busy, setBusy] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const all = useMemo(() => (items.data ?? []).map((i) => i.borewell), [items.data]);
  const zones = [...new Set(all.map((b) => b.project))].sort();
  const chosen = which === "all" ? all : which === "zone" ? all.filter((b) => b.project === zone) : all.filter((b) => picked.has(b.id));
  const shown = all.filter((b) => !query.trim() || `${b.borewellId} ${b.ownerName} ${b.area} ${b.project}`.toLowerCase().includes(query.trim().toLowerCase()));

  const run = async () => {
    setSaved(null);
    try {
      // Several at a time rather than one after another, with a count so a long export is seen to be moving.
      const records: BorewellRecord[] = [];
      for (let i = 0; i < chosen.length; i += FETCH_AT_ONCE) {
        setBusy(`Collecting the borewells: ${Math.min(i + FETCH_AT_ONCE, chosen.length)} of ${chosen.length}…`);
        records.push(...(await Promise.all(chosen.slice(i, i + FETCH_AT_ONCE).map((b) => api.borewells.get(b.id)))));
      }
      const stamp = new Date().toISOString().slice(0, 10);
      const base = chosen.length === 1 ? fileName(chosen[0].borewellId) : which === "zone" && zone ? fileName(`${zone} borewells ${stamp}`) : `StrataField borewells ${stamp}`;
      let bytes: Uint8Array;
      if (format === "pdf") {
        bytes = await buildReport(records, (n) => setBusy(`Making the report: borewell ${n} of ${records.length}…`));
      } else {
        setBusy("Making the Excel workbook…");
        const { buildWorkbook } = await import("@strata/core/export");
        bytes = buildWorkbook(records);
      }
      const path = await saveFile(`${base}.${format === "pdf" ? "pdf" : "xlsx"}`, format, bytes);
      if (path) {
        setSaved(path);
        toast.success("Saved");
      }
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(null);
    }
  };

  const zoneItems = zones.map((z) => ({ value: z, label: zoneName(z) }));

  const word = `${chosen.length} borewell${chosen.length === 1 ? "" : "s"}`;
  const first = chosen[0] ?? null;

  return (
    <Page className="max-w-[1320px]">
      <PageHeader title={chosen.length ? `${text.pages.export.title} ${word}` : text.pages.export.title} sub="Make a PDF report to print or share, or an Excel workbook with every detail." />
      <LoadError error={items.error} />

      <div className="flex items-start gap-11">
        <div className="grid min-w-0 flex-1 gap-11">
          <section>
            <h2 className="pb-4 text-[34px] leading-tight">Which borewells?</h2>
            <Choice label="Which borewells" value={which} onChange={setWhich} options={[
              { value: "all", label: "All of them", hint: `${all.length} borewells` },
              { value: "zone", label: "One zone", hint: "Everything in a zone" },
              { value: "pick", label: "I choose", hint: "Tick the ones you want" },
            ]} />
            {which === "zone" && (
              <Select value={zone} onValueChange={setZone} items={zoneItems}>
                <SelectTrigger className="mt-4 w-full sm:w-100" aria-label="Zone"><SelectValue placeholder="Choose a zone…" /></SelectTrigger>
                <SelectContent>{zoneItems.map((z) => <SelectItem key={z.value} value={z.value}>{z.label}</SelectItem>)}</SelectContent>
              </Select>
            )}
            {which === "pick" && (
              <div className="mt-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Input type="search" className="w-auto min-w-0 flex-[1_1_260px]" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Owner, area, zone or ID" aria-label="Search borewells" />
                  <Button variant="outline" onClick={() => setPicked(new Set([...picked, ...shown.map((b) => b.id)]))}>Tick all shown</Button>
                  <Button variant="outline" onClick={() => setPicked(new Set())}>Untick all</Button>
                </div>
                <ul className="mt-3.5 max-h-105 overflow-auto border-y border-border">
                  {shown.map((b) => (
                    <li key={b.id} className="border-b border-border last:border-0 [contain-intrinsic-size:auto_58px] [content-visibility:auto]">
                      <label className="flex min-h-14.5 cursor-pointer items-center gap-3.5 px-1.5 text-base hover:bg-muted">
                        <Checkbox checked={picked.has(b.id)} onCheckedChange={(v) => { const next = new Set(picked); if (v) next.add(b.id); else next.delete(b.id); setPicked(next); }} />
                        <span className="min-w-0 flex-1 truncate text-xl font-extrabold font-stretch-semi-condensed">{b.ownerName || b.borewellId}</span>
                        <span className="min-w-0 flex-[1.3] truncate text-muted-foreground">{b.area}</span>
                        <span className="max-w-[30%] truncate text-[15px] text-muted-foreground" title={b.borewellId}>{b.borewellId}</span>
                      </label>
                    </li>
                  ))}
                  {shown.length === 0 && <li className="py-8 text-2xl font-extrabold font-stretch-semi-condensed">No borewells match</li>}
                </ul>
                <p className="num pt-2.5 text-base text-muted-foreground">{picked.size} ticked</p>
              </div>
            )}
          </section>

          <section>
            <h2 className="pb-4 text-[34px] leading-tight">What kind of file?</h2>
            <Choice label="Kind of file" value={format} onChange={setFormat} options={[
              { value: "pdf", label: "PDF report", hint: "One page for each borewell, with the drawing, layers, pipes and water readings." },
              { value: "excel", label: "Excel workbook", hint: "Every detail in sheets: borewells, soil layers, pipes and water readings." },
            ]} />
          </section>

          <div>
            <Button className="h-17 gap-3 rounded-[10px] px-7 text-[26px] font-extrabold font-stretch-semi-condensed [&_svg]:size-6!" disabled={!!busy || chosen.length === 0 || isPreview} onClick={run}>
              <Download />{busy ? "Working…" : `Save ${format === "pdf" ? "PDF report" : "Excel workbook"}`}
            </Button>
            <div role="status" className="num mt-3.5 flex min-h-11.5 flex-wrap items-center gap-3 text-[17px] text-muted-foreground">
              {busy ?? (chosen.length === 0 ? "Choose at least one borewell."
                : saved ? <><span className="font-semibold wrap-anywhere text-ok">Saved to {saved}</span><Button variant="outline" onClick={() => files.open(saved).catch((e) => toast.error(String(e)))}><FolderOpen />Open it</Button></>
                : isPreview ? "Saving files works in the StrataField app, not in the browser preview." : `${word} will be in the file.`)}
            </div>
          </div>
        </div>

        {first && (
          <aside aria-label="Preview" className="deep sticky top-4 hidden w-[380px] shrink-0 rounded-[10px] bg-(--surface) p-6 xl:block">
            <h2 className="pb-4 text-[28px] leading-tight">{format === "pdf" ? "The first page" : "The first sheet"}</h2>
            {format === "pdf" ? <PagePreview key={first.id} id={first.id} /> : (
              <table className="num w-full table-fixed border-collapse bg-white text-[13px] text-[#16202a] [&_td]:truncate [&_td]:border [&_td]:border-[#d5dce2] [&_td]:px-2 [&_td]:py-1.5 [&_th]:border [&_th]:border-[#d5dce2] [&_th]:bg-[#eef1f4] [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left">
                <thead><tr><th>Owner</th><th>Area</th><th className="w-16">Depth</th><th className="w-16">Water</th></tr></thead>
                <tbody>{chosen.slice(0, 12).map((b) => <tr key={b.id}><td>{b.ownerName}</td><td>{b.area}</td><td>{b.totalDepth}</td><td>{b.waterLevel}</td></tr>)}</tbody>
              </table>
            )}
          </aside>
        )}
      </div>
    </Page>
  );
}

/** Roughly how a borewell's page looks: its name and figures, and the same drawing the report prints. */
function PagePreview({ id }: { id: string }) {
  const record = useLoad(`export-preview:${id}`, () => api.borewells.get(id));
  const r = record.data;
  if (!r) return <div className="h-[520px] bg-white" />;
  const b = r.borewell;
  return (
    <div className="bg-white p-5 text-sm text-[#16202a]">
      <p className="text-2xl leading-tight font-extrabold wrap-break-word font-stretch-semi-condensed">{b.ownerName || b.borewellId}</p>
      <p className="mt-1 text-[#5a6774]">{[b.area, zoneName(b.project)].filter(Boolean).join(" · ")}</p>
      <p className="num my-3 flex flex-wrap gap-x-4 border-t-2 border-[#07384a] pt-3">
        {b.waterLevel != null && <span>Water <b>{b.waterLevel} ft</b></span>}{b.totalDepth != null && <span>Depth <b>{b.totalDepth} ft</b></span>}{b.date && <span>Lowered <b>{formatDate(b.date)}</b></span>}
      </p>
      {r.strata.length + r.pipes.length > 0 && <img src={`data:image/svg+xml;utf8,${encodeURIComponent(drawingSvg(r))}`} alt="The drawing in the report" className="w-full" />}
    </div>
  );
}

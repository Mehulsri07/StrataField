import type { Material, PipeSegment, StrataLayer } from "@strata/core";
import { checkLayers, checkPipes, parseNumber, type Issue } from "@strata/core";
import { useState } from "react";
import { ChevronDown, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Panel } from "@/components/app/Page";
import { MaterialSwatch, patternFill } from "./patterns";
import { cn } from "cn";
import { isPhone } from "@/lib/platform";

// Rows keep numbers as the text the user typed, so half-typed values ("12.") are not lost.
export interface LayerRow { key: string; start: string; end: string; materialId: string; remarks: string; waterBearing: boolean }
export interface PipeRow { key: string; start: string; end: string; kind: "plain" | "slotted" }

export const newKey = () => Math.random().toString(36).slice(2);

export function toLayers(rows: LayerRow[], materials: Material[]): StrataLayer[] {
  return rows.map((r) => {
    const m = materials.find((x) => x.id === r.materialId);
    return {
      id: r.key, borewellId: "draft", startDepth: parseNumber(r.start) ?? NaN, endDepth: parseNumber(r.end) ?? NaN,
      material: m?.name ?? "", materialId: m?.id ?? null, color: m?.color ?? "#9AA4AD", pattern: m?.pattern ?? "solid",
      remarks: r.remarks, waterBearing: r.waterBearing, lithologyFamily: m?.lithologyFamily,
    };
  });
}

export function toPipes(rows: PipeRow[]): PipeSegment[] {
  return rows.map((r) => ({
    id: r.key, borewellId: "draft", startDepth: parseNumber(r.start) ?? NaN, endDepth: parseNumber(r.end) ?? NaN,
    pipeType: r.kind, pipeSubtype: r.kind === "plain" ? "PLAIN" : "RIBBED_SCREEN", diameter: null,
  }));
}

/** Rows for editing an existing borewell. Layers whose name matches no soil type keep an empty choice. */
export function rowsFrom(strata: StrataLayer[], pipes: PipeSegment[], materials: Material[]): { layers: LayerRow[]; pipes: PipeRow[] } {
  return {
    layers: strata.map((l) => ({
      key: l.id, start: String(l.startDepth), end: String(l.endDepth),
      materialId: l.materialId ?? materials.find((m) => m.name.toLowerCase() === l.material.toLowerCase())?.id ?? "",
      remarks: l.remarks, waterBearing: l.waterBearing,
    })),
    pipes: pipes.map((p) => ({ key: p.id, start: String(p.startDepth), end: String(p.endDepth), kind: p.pipeType })),
  };
}

/** Everything wrong with the rows, in plain language. Problems block saving; warnings do not. */
export function rowIssues(layers: LayerRow[], pipes: PipeRow[], materials: Material[], totalDepth: number | null | undefined) {
  const numberProblems = (rows: { start: string; end: string }[], what: string): Issue[] =>
    rows.flatMap((r, i) => (parseNumber(r.start) == null || parseNumber(r.end) == null
      ? [{ severity: "problem" as const, message: `${what} ${i + 1} needs both depths as numbers.` }] : []));
  const layerIssues: Issue[] = [
    ...numberProblems(layers, "Layer"),
    ...checkLayers(toLayers(layers, materials).filter((l) => Number.isFinite(l.startDepth) && Number.isFinite(l.endDepth)), totalDepth)
      .filter((i) => !i.message.startsWith("The layer from")),
    ...layers.flatMap((r, i) => (r.materialId ? [] : [{ severity: "problem" as const, message: `Choose a soil type for layer ${i + 1}.` }])),
  ];
  const pipeIssues: Issue[] = [
    ...numberProblems(pipes, "Pipe piece"),
    ...checkPipes(toPipes(pipes).filter((p) => Number.isFinite(p.startDepth) && Number.isFinite(p.endDepth)), totalDepth),
  ];
  return { layerIssues, pipeIssues };
}

/**
 * Editable soil layers and pipe pieces. Used by New borewell and by Edit layers & pipes.
 * Clicking a soil under the rows adds a layer of it, starting where the last one ends.
 */
export function LayersEditor({ layers, pipes, onChange, materials, totalDepth }: {
  layers: LayerRow[];
  pipes: PipeRow[];
  onChange: (next: { layers: LayerRow[]; pipes: PipeRow[] }) => void;
  materials: Material[];
  totalDepth: number | null | undefined;
}) {
  const soilItems = materials.map((m) => ({ value: m.id, label: m.name }));
  const { layerIssues, pipeIssues } = rowIssues(layers, pipes, materials, totalDepth);
  const setLayers = (next: LayerRow[]) => onChange({ layers: next, pipes });
  const setPipes = (next: PipeRow[]) => onChange({ layers, pipes: next });
  const setLayer = (i: number, patch: Partial<LayerRow>) => setLayers(layers.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setPipe = (i: number, patch: Partial<PipeRow>) => setPipes(pipes.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const lastEnd = (rows: { end: string }[]) => (rows.length ? rows[rows.length - 1].end : "0");
  /** On the phone only the layer being filled in is open; the others are one line each. */
  const [open, setOpen] = useState<string | null>(null);
  const addLayer = (materialId: string) => {
    const key = newKey();
    setOpen(key);
    setLayers([...layers, { key, start: lastEnd(layers), end: "", materialId, remarks: "", waterBearing: false }]);
  };
  const addPipe = (kind: PipeRow["kind"]) => setPipes([...pipes, { key: newKey(), start: lastEnd(pipes), end: "", kind }]);
  /** Pipes come 10 ft long. */
  const pieces = (rows: PipeRow[]) => Math.round(rows.reduce((sum, r) => sum + Math.max(0, (parseNumber(r.end) ?? 0) - (parseNumber(r.start) ?? 0)), 0)) / 10;
  const fillGap = (gap: [number, number]) => setLayers(
    [...layers, { key: newKey(), start: String(gap[0]), end: String(gap[1]), materialId: "not_recorded", remarks: "", waterBearing: false }]
      .sort((a, b) => (parseNumber(a.start) ?? 0) - (parseNumber(b.start) ?? 0)),
  );
  // Missing soil types show in the row itself ("Choose…"), so they are not repeated in the list.
  const visibleLayerIssues = layerIssues.filter((i) => !i.message.startsWith("Choose a soil type"));
  // Beside the drawing on a 1280-pixel-wide screen. On the phone each layer takes two lines:
  // depths and soil type, then notes, water and Remove.
  const cols = isPhone ? "grid-cols-[72px_72px_minmax(0,1fr)_auto]" : "grid-cols-[36px_76px_76px_minmax(150px,1.2fr)_minmax(80px,1fr)_60px_40px]";
  const depthBox = "num px-2.5 text-right";

  return (
    <div className="grid min-w-0 gap-11">
      <Panel title="Soil layers">
        {layers.length === 0 ? <p className="text-lg text-muted-foreground">No layers yet. Choose the first soil below, starting at the ground.</p> : (
          <div className={cn(!isPhone && "overflow-x-auto pb-1")}>
            <div className={cn(!isPhone && "min-w-[590px]")}>
              {!isPhone && (
                <div aria-hidden="true" className={cn("grid items-end gap-x-2 border-b-[5px] border-foreground pb-2 text-[15px] font-medium text-muted-foreground", cols)}>
                  <span /><span className="text-right">From (ft)</span><span className="text-right">To (ft)</span><span>Soil</span><span>Notes</span><span className="text-center leading-tight">Holds water</span><span />
                </div>
              )}
              {layers.map((r, i) => {
                const soil = materials.find((m) => m.id === r.materialId);
                if (isPhone && soil && r.start && r.end && open !== r.key) {
                  return (
                    <button key={r.key} type="button" aria-expanded="false" onClick={() => setOpen(r.key)} className="flex min-h-13.5 w-full items-center gap-3 border-b border-border py-1 text-left text-base">
                      <MaterialSwatch color={soil.color} pattern={soil.pattern} size={44} />
                      <span className="min-w-0 flex-1 text-[22px] leading-tight font-extrabold font-stretch-semi-condensed">{soil.name}</span>
                      <span className="num whitespace-nowrap">{r.start} to {r.end}</span>
                      <ChevronDown className="size-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  );
                }
                return (
                  <div key={r.key} onFocusCapture={() => setOpen(r.key)} className={cn("grid items-center border-b border-border", cols, isPhone ? "-mx-4 gap-2 bg-muted px-4 py-3" : "h-17 gap-x-2")}>
                    {!isPhone && (
                      <svg className="-mb-px h-[calc(100%+1px)] w-full self-stretch" aria-hidden="true">
                        <rect width="100%" height="100%" fill={soil?.color ?? "var(--muted)"} />
                        {soil && <rect width="100%" height="100%" fill={patternFill(soil.pattern)} />}
                      </svg>
                    )}
                    <Input className={depthBox} inputMode="decimal" value={r.start} onChange={(e) => setLayer(i, { start: e.target.value })} placeholder={isPhone ? "From" : undefined} aria-label={`Layer ${i + 1} from`} />
                    <Input className={depthBox} inputMode="decimal" value={r.end} onChange={(e) => setLayer(i, { end: e.target.value })} placeholder={isPhone ? "To" : undefined} aria-label={`Layer ${i + 1} to`} autoFocus={i === layers.length - 1 && !r.end} />
                    <Select value={r.materialId || null} onValueChange={(v) => setLayer(i, { materialId: v ?? "" })} items={soilItems}>
                      <SelectTrigger className={cn("w-full font-semibold", isPhone && "col-span-2", !r.materialId && "text-muted-foreground")} aria-label={`Layer ${i + 1} soil type`}><SelectValue placeholder="Choose…" /></SelectTrigger>
                      <SelectContent>{soilItems.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input value={r.remarks} onChange={(e) => setLayer(i, { remarks: e.target.value })} placeholder={isPhone ? "Notes" : "Optional"} aria-label={`Layer ${i + 1} notes`} className={cn(isPhone && "col-span-2")} />
                    <label className={cn(isPhone ? "flex min-h-11 items-center gap-2 pl-1 text-base" : "contents")}>
                      <Checkbox checked={r.waterBearing} onCheckedChange={(v) => setLayer(i, { waterBearing: !!v })} aria-label={`Layer ${i + 1} holds water`} className="size-11 justify-self-center rounded-lg border-2 border-edge data-checked:border-gauge data-checked:bg-gauge data-checked:text-white dark:data-checked:bg-gauge [&_svg]:size-6!" />
                      {isPhone && "Holds water"}
                    </label>
                    <Button variant="ghost" size="icon-sm" onClick={() => setLayers(layers.filter((_, j) => j !== i))} aria-label={`Remove layer ${i + 1}`}><Trash2 /></Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        <IssueList issues={visibleLayerIssues} onFillGap={fillGap} />
        <h3 className="mt-6 mb-3 text-[23px] leading-tight font-extrabold font-stretch-semi-condensed">{layers.length ? `Add a layer from ${lastEnd(layers) || "?"} ft` : "First layer, from 0 ft"}</h3>
        <div className={cn("gap-2.5", isPhone ? "grid grid-cols-2" : "flex flex-wrap")}>
          {materials.map((m) => (
            <button key={m.id} type="button" onClick={() => addLayer(m.id)} aria-label={`Add ${m.name}`}
              className="flex h-13 items-center gap-2.5 rounded-lg border-2 border-edge pr-2 pl-1.5 text-left text-base leading-tight font-bold hover:border-foreground md:pr-4">
              <MaterialSwatch color={m.color} pattern={m.pattern} size={36} />{m.name}
            </button>
          ))}
        </div>
      </Panel>

      <Panel title="Pipes">
        {pipes.length === 0 ? <p className="text-lg text-muted-foreground">No pipes yet.</p> : (
          <div className={cn(!isPhone && "overflow-x-auto pb-1")}>
            <div className={cn(!isPhone && "min-w-[560px] border-t-[5px] border-foreground")}>
              {pipes.map((r, i) => (
                <div key={r.key} className={cn("grid items-center gap-2 border-b border-border", isPhone ? "grid-cols-[72px_72px_1fr_auto] py-3" : "h-17 grid-cols-[36px_76px_76px_minmax(190px,1fr)_84px_40px]")}>
                  {!isPhone && (
                    <svg className="-mb-px h-[calc(100%+1px)] w-full self-stretch" aria-hidden="true">
                      <rect width="100%" height="100%" fill={r.kind === "plain" ? "var(--pipe-plain)" : "var(--pipe-screen)"} />
                      {r.kind === "slotted" && <rect x="20%" width="60%" height="100%" fill="url(#p-slots)" />}
                    </svg>
                  )}
                  <Input className={depthBox} inputMode="decimal" value={r.start} onChange={(e) => setPipe(i, { start: e.target.value })} aria-label={`Pipe ${i + 1} from (ft)`} placeholder="From" />
                  <Input className={depthBox} inputMode="decimal" value={r.end} onChange={(e) => setPipe(i, { end: e.target.value })} aria-label={`Pipe ${i + 1} to (ft)`} placeholder="To" autoFocus={i === pipes.length - 1 && !r.end} />
                  <Choice className={cn(isPhone && "order-last col-span-full")} label={`Pipe ${i + 1} type`} value={r.kind} onChange={(kind) => setPipe(i, { kind })} options={[{ value: "plain", label: "Plain" }, { value: "slotted", label: "Screen" }]} />
                  <span className="text-right text-[15px] whitespace-nowrap text-muted-foreground">{pieces([r]) > 0 && <><b className="num text-2xl leading-none font-extrabold text-foreground font-stretch-semi-condensed">{pieces([r])}</b> {pieces([r]) === 1 ? "pipe" : "pipes"}</>}</span>
                  <Button variant="ghost" size="icon-sm" onClick={() => setPipes(pipes.filter((_, j) => j !== i))} aria-label={`Remove pipe ${i + 1}`}><Trash2 /></Button>
                </div>
              ))}
            </div>
          </div>
        )}
        <IssueList issues={pipeIssues} />
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Button variant="outline" size="lg" className="border-2 border-edge" onClick={() => addPipe("plain")}><Plus />Add plain pipe</Button>
          <Button variant="outline" size="lg" className="border-2 border-edge" onClick={() => addPipe("slotted")}><Plus />Add screen pipe</Button>
          {pipes.length > 0 && (
            <span className="text-[17px]">
              {(["plain", "slotted"] as const).map((k) => <span key={k}>{k === "slotted" && " and "}<b className="num text-[28px] leading-none font-extrabold font-stretch-semi-condensed">{pieces(pipes.filter((p) => p.kind === k))}</b> {k === "plain" ? "plain" : "screen"}</span>)}, 10 ft each
            </span>
          )}
        </div>
      </Panel>
    </div>
  );
}

/** One of a few answers, each a button to press: the chosen one is filled. */
export function Choice<T extends string>({ label, value, options, onChange, className }: {
  label: string; value: T; options: { value: T; label: string; hint?: string }[]; onChange: (value: T) => void; className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cn("min-h-12 flex-1 rounded-lg border-2 px-4 py-2 font-bold", o.hint ? "min-h-19 text-left text-xl" : "text-base", o.value === value ? "border-gauge bg-gauge text-white" : "border-edge hover:border-foreground")}>
          {o.label}{o.hint && <span className="block text-[15px] font-normal">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function IssueList({ issues, onFillGap }: { issues: Issue[]; onFillGap?: (gap: [number, number]) => void }) {
  if (!issues.length) return null;
  return (
    <ul className="mt-4 grid gap-2">
      {issues.map((i) => (
        <li key={i.message} className={cn("flex flex-wrap items-center gap-2 rounded-lg px-4 py-2.5 text-base font-semibold", i.severity === "problem" ? "bg-danger-soft text-destructive" : "bg-warn-soft text-warn")}>
          <TriangleAlert className="size-5 shrink-0" aria-hidden="true" />
          <span className="flex-1">{i.message}</span>
          {i.gap && onFillGap && <Button variant="outline" size="sm" onClick={() => onFillGap(i.gap!)}>Mark {i.gap[0]}–{i.gap[1]} ft as not recorded</Button>}
        </li>
      ))}
    </ul>
  );
}

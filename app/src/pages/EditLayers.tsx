import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { BorewellRecord, Material, StrataLayer } from "@strata/core";
import { hasProblems } from "@strata/core";
import { toast } from "sonner";
import { Check, ChevronLeft, CircleAlert, LoaderCircle, Redo2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/app/Page";
import { LayersEditor, rowIssues, rowsFrom, toLayers, toPipes, type LayerRow, type PipeRow } from "@/components/geology/LayersEditor";
import { WellPreview } from "@/components/geology/WellPreview";
import { useLayerPopup } from "@/components/geology/useLayerPopup";
import { api } from "@/lib/api";
import { useDataVersion } from "@/lib/data";
import { text } from "@/text";

interface Rows { layers: LayerRow[]; pipes: PipeRow[] }
type SaveState = "saved" | "unsaved" | "saving" | "blocked" | "failed";

/** How long to wait after the last change before saving automatically. */
const AUTOSAVE_MS = 1200;

/** Changes that could not be saved because of a problem, by borewell, until the app closes. */
const unfinished = new Map<string, Rows>();

export function EditLayers() {
  const { id = "" } = useParams();
  const { bump } = useDataVersion();
  const [record, setRecord] = useState<BorewellRecord | null>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<Rows | null>(null);
  const [past, setPast] = useState<Rows[]>([]);
  const [future, setFuture] = useState<Rows[]>([]);
  const [state, setState] = useState<SaveState>("saved");
  const [savedJson, setSavedJson] = useState("");
  const { showSelection, popup } = useLayerPopup({ canEdit: false });

  useEffect(() => {
    Promise.all([api.borewells.get(id), api.materials.list()])
      .then(([r, m]) => {
        const initial = rowsFrom(r.strata, r.pipes, m);
        setRecord(r);
        setMaterials(m);
        setRows(unfinished.get(id) ?? initial);
        setSavedJson(JSON.stringify(initial));
      })
      .catch((e) => setError(String(e)));
  }, [id]);

  const totalDepth = record?.borewell.totalDepth;
  const issues = useMemo(() => (rows ? rowIssues(rows.layers, rows.pipes, materials, totalDepth) : null), [rows, materials, totalDepth]);
  const blocked = !!issues && hasProblems([...issues.layerIssues, ...issues.pipeIssues]);

  // The save that is still waiting for its moment, if any.
  const pending = useRef<(() => Promise<void>) | null>(null);

  // Save automatically a moment after the last change, as long as nothing is wrong.
  useEffect(() => {
    pending.current = null;
    if (!rows || !record) return;
    const json = JSON.stringify(rows);
    unfinished.delete(id);
    if (json === savedJson) return;
    if (blocked) {
      unfinished.set(id, rows);
      return;
    }
    const save = async () => {
      pending.current = null;
      setState("saving");
      try {
        const layers = toLayers(rows.layers, materials).map(({ id: _i, borewellId: _b, ...l }) => l);
        const pipes = toPipes(rows.pipes).map(({ id: _i, borewellId: _b, ...p }) => p);
        await api.strata.save(record.borewell.id, layers);
        await api.pipes.save(record.borewell.id, pipes);
        setSavedJson(json);
        setState("saved");
        bump();
      } catch (e) {
        setState("failed");
        toast.error(String(e));
        bump(); // the layers may have been saved before the pipes failed
      }
    };
    pending.current = save;
    const timer = window.setTimeout(save, AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [id, rows, record, materials, blocked, bump, savedJson]);

  // Leaving the screen before that moment is up: save now, so the last change is not lost.
  useEffect(() => () => {
    void pending.current?.();
    if (unfinished.has(id)) toast.warning("The last changes to the layers are not saved. Open Edit layers again to finish them.");
  }, [id]);

  if (error) return <Page><PageHeader title="Borewell not found" sub={error} actions={<Button variant="outline" render={<Link to="/borewells" />}>Back to Borewells</Button>} /></Page>;
  if (!record || !rows) return <Page><p className="text-muted-foreground">Loading…</p></Page>;
  const b = record.borewell;

  const change = (next: Rows) => {
    setPast((p) => [...p.slice(-49), rows]);
    setFuture([]);
    setRows(next);
    setState(JSON.stringify(next) === savedJson ? "saved" : "unsaved");
  };
  const undo = () => {
    const prev = past[past.length - 1];
    if (!prev) return;
    setPast(past.slice(0, -1));
    setFuture([rows, ...future]);
    setRows(prev);
    setState("unsaved");
  };
  const redo = () => {
    const [next, ...rest] = future;
    if (!next) return;
    setFuture(rest);
    setPast([...past, rows]);
    setRows(next);
    setState("unsaved");
  };

  const layers = toLayers(rows.layers, materials);
  const pipes = toPipes(rows.pipes);
  const openLayer = (l: StrataLayer) => showSelection({ kind: "measured", layer: l, borewell: b, strata: layers, pipes });

  const status = {
    saved: <><Check className="size-4 text-ok" />All changes saved</>,
    unsaved: <><LoaderCircle className="size-4 animate-spin text-muted-foreground" />Saving shortly…</>,
    saving: <><LoaderCircle className="size-4 animate-spin text-muted-foreground" />Saving…</>,
    failed: <><CircleAlert className="size-4 text-destructive" />Not saved. Try again.</>,
    blocked: null,
  }[blocked && state !== "saved" ? "blocked" : state];

  return (
    <Page>
      <PageHeader
        back={<Link to={`/borewell/${b.id}`} className="mb-2.5 flex min-h-8 w-fit items-center gap-1 text-base font-medium hover:underline"><ChevronLeft className="size-4.5" aria-hidden="true" />{b.ownerName || b.borewellId}</Link>}
        title={text.pages.editLayers.title}
        sub={<>All depths are in feet from the ground.{b.totalDepth != null && <> The borewell is {b.totalDepth} ft deep.</>}</>}
        actions={
          <>
            <span className="mr-2 flex items-center gap-2 text-base font-semibold" role="status">
              {blocked && JSON.stringify(rows) !== savedJson
                ? <><CircleAlert className="size-4.5" />Not saved. Fix the problems below.</>
                : status}
            </span>
            <Button variant="outline" onClick={undo} disabled={!past.length}><Undo2 />Undo</Button>
            <Button variant="outline" onClick={redo} disabled={!future.length}><Redo2 />Redo</Button>
            <Button render={<Link to={`/borewell/${b.id}`} />}>Done</Button>
          </>
        }
      />

      <div className="grid items-start gap-11 xl:grid-cols-[minmax(0,1fr)_340px]">
        <LayersEditor layers={rows.layers} pipes={rows.pipes} materials={materials} totalDepth={totalDepth} onChange={change} />
        <WellPreview className="xl:sticky xl:top-4" borewell={b} strata={layers} pipes={pipes} onLayerClick={openLayer} />
      </div>
      {popup}
    </Page>
  );
}

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { Borewell, BorewellInput, DrillingMethod, FieldPhoto, FieldRecord, LocationSource, Material, PipeSegment, StrataLayer, TubewellType } from "@strata/core";
import { checkBorewell, hasProblems, type Issue } from "@strata/core";
import { toast } from "sonner";
import { Camera, Check, ChevronLeft, ImagePlus, LocateFixed, MapPin, Paperclip, Search, Trash2, TriangleAlert, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Page, PageHeader, Panel } from "@/components/app/Page";
import { Field, NumberField } from "@/components/app/Field";
import { locationSourceText } from "@/components/app/BorewellStatus";
import { WellPreview } from "@/components/geology/WellPreview";
import { BaseMap } from "@/components/map/BaseMap";
import { BorewellPins } from "@/components/map/BorewellPins";
import { ClickToPlace, MapPicker, PlacedPin } from "@/components/map/MapPicker";
import { Choice, LayersEditor, newKey, rowIssues, rowsFrom, toLayers, toPipes, type LayerRow, type PipeRow } from "@/components/geology/LayersEditor";
import { api, files, isPreview } from "@/lib/api";
import { useConfirm } from "@/components/app/Confirm";
import { currentPosition, draftPhotos, fieldDraftKey, shrinkPhoto, type Position } from "@/lib/field";
import { isPhone } from "@/lib/platform";
import { useBorewells, useDataVersion, useLoad } from "@/lib/data";
import { columnPipeText, formatDate, pumpText, zoneName, zoneWarning } from "@/lib/format";
import { PickOrAdd } from "@/components/app/PickOrAdd";
import { areaOf, numberText, parseCoordinatePair, parseNumber, PUMP_MAKES, splitPump, TUBEWELL_TYPES } from "@strata/core";
import { text } from "@/text";
import { cn } from "cn";

// ── Form state ───────────────────────────────────────────────────────────
// Numbers are kept as the text the user typed, so half-typed values ("12.") are not lost.

interface FormState {
  borewellId: string;
  ownerName: string;
  ownerPhone: string;
  project: string;
  date: string;
  tubewellType: TubewellType;
  houseNo: string;
  address: string;
  area: string;
  city: string;
  latitude: string;
  longitude: string;
  locationSource: LocationSource;
  totalDepth: string;
  waterLevel: string;
  dynamicWaterLevel: string;
  boreDia: string;
  pipeDia: string;
  drillingMethod: DrillingMethod | "";
  remarks: string;
  pumpType: string;
  pumpMake: string;
  pumpModel: string;
  pumpHp: string;
  pumpLowering: string;
  pumpPhase: string;
  columnPipeDia: string;
  columnPipeMaterial: string;
}

// Kinds, makes and motor ratings as the makers' selection charts list them.
const PUMP_TYPES = [
  "Borewell submersible, 3 inch (80 mm)", "Borewell submersible, 4 inch (100 mm)", "Borewell submersible, 6 inch (150 mm)",
  "Openwell submersible", "Monobloc", "Self-priming monobloc", "Jet pump", "Hand pump",
];
const TUBEWELL_ITEMS = [
  { value: "pump", label: TUBEWELL_TYPES.pump, hint: "Water is pumped out" },
  { value: "rainwater", label: TUBEWELL_TYPES.rainwater, hint: "No pump, so its boxes are left out" },
] as const satisfies { value: TubewellType; label: string; hint: string }[];
/** The boxes a rainwater harvesting tubewell does not have, emptied. */
const NO_PUMP = { dynamicWaterLevel: "", pumpType: "", pumpMake: "", pumpModel: "", pumpHp: "", pumpLowering: "", pumpPhase: "", columnPipeDia: "", columnPipeMaterial: "" };
const PUMP_PHASES = ["Single phase", "Three phase"].map((v) => ({ value: v, label: v }));
const PIPE_MATERIALS = [{ value: "PVC", label: "PVC" }, { value: "MS", label: "MS (mild steel)" }];
const PUMP_HP = ["0.5", "0.75", "1", "1.5", "2", "3", "4", "5", "6", "7.5", "10", "12.5", "15", "17.5", "20", "25"];

interface StagedPhoto { path: string; captureDate: string | null; latitude: number | null; longitude: number | null }

/** What only a borewell recorded on the phone has. */
interface FieldPart { id: string; createdAt: string; accuracyM: number | null; photos: FieldPhoto[] }

interface Draft { form: FormState; layers: LayerRow[]; pipes: PipeRow[]; photos: StagedPhoto[]; files: string[]; field?: FieldPart }

const DRAFT_KEY = "strata-new-borewell-draft";
/** Changes typed into Edit details and not saved yet, kept so that leaving the screen does not lose them. */
const editDraftKey = (id: string) => `strata-edit-draft:${id}`;
/** The same, for a borewell on the phone that has not been sent yet. */
const LAST_ZONE_KEY = "strata-last-zone";
const today = () => new Date().toISOString().slice(0, 10);

const emptyForm = (): FormState => ({
  borewellId: "", ownerName: "", ownerPhone: "", project: safeGet(LAST_ZONE_KEY) ?? "", date: today(), tubewellType: "pump",
  houseNo: "", address: "", area: "", city: text.app.city,
  latitude: "", longitude: "", locationSource: "unknown",
  totalDepth: "", waterLevel: "", boreDia: "", pipeDia: "", drillingMethod: "", remarks: "",
  ...NO_PUMP,
});

const newField = (): FieldPart | undefined =>
  isPhone ? { id: crypto.randomUUID(), createdAt: new Date().toISOString(), accuracyM: null, photos: [] } : undefined;

const emptyDraft = (): Draft => ({ form: emptyForm(), layers: [], pipes: [], photos: [], files: [], field: newField() });

/** Nothing typed or added yet, so there is nothing to pick up later. */
const isBlank = (d: Draft) => JSON.stringify(d.form) === JSON.stringify(emptyForm())
  && [d.layers, d.pipes, d.photos, d.files, d.field?.photos ?? []].every((all) => all.length === 0);

/** The draft as kept in localStorage: photos taken on the phone are kept apart (see draftPhotos). */
const draftJson = (d: Draft) => JSON.stringify(d.field ? { ...d, field: { ...d.field, photos: [] } } : d);

function draftFromRecord(r: FieldRecord, materials: Material[]): Draft {
  const rows = rowsFrom(r.strata.map((l) => ({ ...l, id: newKey() }) as StrataLayer), r.pipes.map((p) => ({ ...p, id: newKey() }) as PipeSegment), materials);
  return {
    form: { ...emptyForm(), ...fromBorewell(r.borewell as Borewell) }, ...rows, photos: [], files: [],
    field: { id: r.id, createdAt: r.createdAt, accuracyM: r.accuracyM, photos: r.photos },
  };
}

function readDraft(): { draft: Draft; restored: boolean } {
  const saved = safeGet(DRAFT_KEY);
  if (saved) {
    try {
      // A draft kept by an older version has none of the boxes added since: they start empty.
      const kept = JSON.parse(saved) as Partial<Draft>;
      return { draft: { form: { ...emptyForm(), ...kept.form }, layers: kept.layers ?? [], pipes: kept.pipes ?? [], photos: kept.photos ?? [], files: kept.files ?? [], field: isPhone ? kept.field ?? newField() : undefined }, restored: true };
    } catch { /* ignore a damaged draft */ }
  }
  return { draft: emptyDraft(), restored: false };
}

/** The unsaved changes kept for this borewell, unless it has been changed since: then they are out of date. */
function readEditDraft(b: Borewell): FormState | null {
  try {
    const kept = JSON.parse(safeGet(editDraftKey(b.id)) ?? "null") as { updatedAt: string; form: Partial<FormState> } | null;
    return kept && kept.updatedAt === b.updatedAt ? { ...fromBorewell(b), ...kept.form } : null;
  } catch { return null; }
}

function safeGet(k: string): string | null {
  try { return localStorage.getItem(k); } catch { return null; }
}
function safeSet(k: string, v: string | null) {
  try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* not critical */ }
}

const METHODS = [
  { value: "ROTARY", label: "Rotary" },
  { value: "DTH", label: "DTH (down-the-hole)" },
  { value: "MANUAL", label: "Manual" },
  { value: "UNKNOWN", label: "Not known" },
];

type StepId = "basics" | "location" | "drilling" | "layers" | "photos" | "check";
const STEPS: { id: StepId; label: string; newOnly?: boolean }[] = [
  { id: "basics", label: "Basics" },
  { id: "location", label: "Location" },
  { id: "drilling", label: "Drilling & water" },
  { id: "layers", label: "Layers & pipes", newOnly: true },
  { id: "photos", label: isPhone ? text.phone.photos : "Photos & files", newOnly: true },
  { id: "check", label: "Check & save" },
];

function toInput(f: FormState): BorewellInput {
  const n = (s: string) => parseNumber(s) ?? null;
  const lat = n(f.latitude), lon = n(f.longitude);
  return {
    borewellId: f.borewellId.trim(), ownerName: f.ownerName.trim(), ownerPhone: f.ownerPhone.trim(), project: f.project.trim(), date: f.date, tubewellType: f.tubewellType,
    houseNo: f.houseNo, address: f.address, area: f.area, city: f.city,
    latitude: lat, longitude: lon,
    locationSource: lat != null && lon != null ? (f.locationSource === "unknown" ? "typed" : f.locationSource) : "unknown",
    totalDepth: n(f.totalDepth), waterLevel: n(f.waterLevel), dynamicWaterLevel: n(f.dynamicWaterLevel),
    boreDia: n(f.boreDia), pipeDia: n(f.pipeDia), drillingMethod: f.drillingMethod || null, remarks: f.remarks,
    pumpType: f.pumpType.trim(), pumpMake: f.pumpMake.trim(), pumpModel: f.pumpModel.trim(), pumpHp: n(f.pumpHp), pumpLowering: n(f.pumpLowering),
    pumpPhase: f.pumpPhase, columnPipeDia: n(f.columnPipeDia), columnPipeMaterial: f.columnPipeMaterial,
  };
}

function fromBorewell(b: Borewell): FormState {
  // A record from before the company had its own box has it written inside the model.
  const pump = b.pumpMake ? { make: b.pumpMake, model: b.pumpModel } : splitPump(b.pumpModel);
  return {
    borewellId: b.borewellId, ownerName: b.ownerName, ownerPhone: b.ownerPhone, project: b.project, date: b.date, tubewellType: b.tubewellType,
    houseNo: b.houseNo, address: b.address, area: b.area, city: b.city,
    latitude: numberText(b.latitude), longitude: numberText(b.longitude), locationSource: b.locationSource,
    totalDepth: numberText(b.totalDepth), waterLevel: numberText(b.waterLevel), dynamicWaterLevel: numberText(b.dynamicWaterLevel),
    boreDia: numberText(b.boreDia), pipeDia: numberText(b.pipeDia), drillingMethod: b.drillingMethod ?? "", remarks: b.remarks,
    pumpType: b.pumpType, pumpMake: pump.make, pumpModel: pump.model, pumpHp: numberText(b.pumpHp), pumpLowering: numberText(b.pumpLowering),
    pumpPhase: b.pumpPhase, columnPipeDia: numberText(b.columnPipeDia), columnPipeMaterial: b.columnPipeMaterial,
  };
}

const NUMBER_FIELDS = {
  totalDepth: "Total depth", waterLevel: "Water level", dynamicWaterLevel: "Water level while pumping", boreDia: "Hole size", pipeDia: "Pipe size",
  latitude: "Latitude", longitude: "Longitude", pumpHp: "Pump power", pumpLowering: "Pump lowering",
};

/** The step where an issue is put right: details by their field, layers and pipes otherwise. */
const stepOf = (i: Issue): StepId =>
  !i.field ? "layers" : ["borewellId", "ownerName"].includes(i.field) ? "basics" : ["latitude", "longitude"].includes(i.field) ? "location" : "drilling";

/** Next free ID in the BW-<year>-NNN pattern. */
function suggestId(existing: string[]): string {
  const year = new Date().getFullYear();
  const re = new RegExp(`^BW-${year}-(\\d+)$`, "i");
  const max = existing.reduce((m, id) => Math.max(m, Number(re.exec(id)?.[1] ?? 0)), 0);
  return `BW-${year}-${String(max + 1).padStart(3, "0")}`;
}

/** Boxes side by side, as many as fit. */
const GRID = "grid gap-x-5 gap-y-6 grid-cols-[repeat(auto-fill,minmax(min(240px,100%),1fr))]";

// ── Screen ───────────────────────────────────────────────────────────────

/** "field" opens a borewell recorded on this phone: to change it, or only to look once it is sent. */
export function BorewellForm({ mode }: { mode: "new" | "edit" | "field" }) {
  const { id = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { bump } = useDataVersion();
  const editing = mode === "edit";
  const { ask, dialog } = useConfirm();
  const steps = STEPS.filter((s) => !(editing && s.newOnly));

  const all = useBorewells();
  const recorded = useLoad("field-records", () => (isPhone ? api.field.list() : Promise.resolve([])));
  const zones = useLoad("projects", () => api.projects.list());
  const materials = useLoad("materials", () => api.materials.list());

  // A new borewell starts from the saved draft (if the app was closed mid-way) or a blank form;
  // an edit starts empty and fills in once the record loads.
  const [initial] = useState(() => (mode === "new" ? readDraft() : null));
  const [draft, setDraft] = useState<Draft | null>(initial?.draft ?? null);
  const [restored, setRestored] = useState(initial?.restored ?? false);
  const [step, setStep] = useState<StepId>((params.get("step") as StepId) || "basics");
  const [visited, setVisited] = useState<Set<StepId>>(new Set(editing ? steps.map((s) => s.id) : []));
  const [saving, setSaving] = useState(false);
  /** Photos still being made smaller: saving now would leave them out. */
  const [preparing, setPreparing] = useState(0);
  const [original, setOriginal] = useState<Borewell | null>(null);
  // On the phone: the key the unsaved form is kept under, the record it started from, and
  // whether kept photos have been read back (until then they must not be written over).
  const phoneKey = mode === "field" ? fieldDraftKey(id) : DRAFT_KEY;
  const photoKey = mode === "field" ? id : draft?.field?.id ?? "";
  const [record, setRecord] = useState<{ sent: boolean; draft: Draft } | null>(null);
  const [photosReady, setPhotosReady] = useState(false);
  const saved = useRef(false);
  const readOnly = record?.sent ?? false;

  const index = steps.findIndex((s) => s.id === step);
  const go = (s: StepId) => {
    setVisited(new Set([...visited, step, s]));
    setStep(s);
    document.querySelector("main")?.scrollTo({ top: 0 });
  };

  // The phone's own Back button: closes what is open over the form, else goes one step back, else leaves.
  const onPhoneBack = useEffectEvent((canGoBack: boolean) => {
    // A list that was opened once stays in the page, hidden: only what is showing counts.
    const open = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="listbox"]')].some((e) => e.getClientRects().length > 0);
    if (open) {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    } else if (index > 0 && !readOnly) go(steps[index - 1].id);
    else if (canGoBack) navigate(-1);
    else navigate("/borewells");
  });
  useEffect(() => {
    if (!isPhone || isPreview) return;
    const listening = import("@tauri-apps/api/app").then((m) => m.onBackButtonPress(({ canGoBack }) => onPhoneBack(canGoBack)));
    return () => { void listening.then((l) => l.unregister()); };
  }, []);

  useEffect(() => {
    if (!editing) return;
    api.borewells.get(id).then((r) => {
      const kept = readEditDraft(r.borewell);
      setOriginal(r.borewell);
      setDraft({ form: kept ?? fromBorewell(r.borewell), layers: [], pipes: [], photos: [], files: [] });
      setRestored(!!kept);
    }).catch((e) => toast.error(String(e)));
  }, [editing, id]);

  useEffect(() => {
    if (!isPhone) return;
    let live = true;
    (async () => {
      // Android can close the app before "draft cleared" reaches the disk: a borewell that is already
      // saved then comes back as unfinished, and filling it in as the next one would replace it.
      if (mode === "new" && initial?.restored && photoKey === initial.draft.field?.id) {
        const done = (await api.field.list()).some((r) => r.id === photoKey)
          || (await api.borewells.exists([photoKey]).catch(() => [])).length > 0;
        if (!live) return;
        if (done) {
          void draftPhotos.save(photoKey, null);
          setDraft(emptyDraft()); // its own new id: this effect runs again for it
          setRestored(false);
          return;
        }
      }
      const photos = await draftPhotos.load(photoKey);
      if (mode === "field") {
        const [r, mats] = await Promise.all([api.field.get(id), api.materials.list()]);
        const from = draftFromRecord(r, mats);
        const kept = r.status === "unsent" ? JSON.parse(safeGet(phoneKey) ?? "null") as Draft | null : null;
        if (!live) return;
        setRecord({ sent: r.status === "sent", draft: from });
        setDraft(kept ? { ...kept, field: { ...from.field!, ...kept.field, photos: photos ?? r.photos } } : from);
        setRestored(!!kept);
        setVisited(new Set(STEPS.map((s) => s.id)));
      } else if (live && photos?.length) {
        setDraft((d) => d && { ...d, field: { ...d.field!, photos: [...photos, ...d.field!.photos] } });
      }
      if (live) setPhotosReady(true);
    })().catch((e) => toast.error(String(e)));
    return () => { live = false; };
  }, [mode, id, phoneKey, photoKey, initial]);

  // The phone's photos are kept apart from the rest of the form, and only written when they change.
  const phonePhotos = draft?.field?.photos;
  useEffect(() => {
    if (!isPhone || !photosReady || readOnly || saved.current || !phonePhotos) return;
    void draftPhotos.save(photoKey, phonePhotos === record?.draft.field?.photos ? null : phonePhotos);
  }, [photosReady, readOnly, phonePhotos, photoKey, record]);

  // Keep a new borewell's progress, or unsaved changes to an existing one, if the screen is left before saving.
  useEffect(() => {
    if (!draft || saved.current) return;
    if (mode === "field") {
      if (record && !record.sent) {
        const changed = draftJson(draft) !== draftJson(record.draft) || draft.field?.photos !== record.draft.field?.photos;
        safeSet(phoneKey, changed ? draftJson(draft) : null);
      }
    } else if (!editing) safeSet(DRAFT_KEY, isBlank(draft) && (!isPhone || photosReady) ? null : draftJson(draft));
    else if (original) {
      const changed = JSON.stringify(draft.form) !== JSON.stringify(fromBorewell(original));
      safeSet(editDraftKey(original.id), changed ? JSON.stringify({ updatedAt: original.updatedAt, form: draft.form }) : null);
    }
  }, [mode, editing, draft, original, record, phoneKey, photosReady]);

  const mats = useMemo(() => materials.data ?? [], [materials.data]);
  if (!draft) return <Page><p className="text-muted-foreground">Loading…</p></Page>;

  // Until the user types their own, the ID field shows the next free BW-<year>-NNN.
  const suggestedId = editing ? "" : suggestId([...(all.data ?? []).map((i) => i.borewell), ...(recorded.data ?? []).map((r) => r.borewell)].map((b) => b.borewellId));
  // Pump details typed before choosing rainwater harvesting stay in the draft, in case the choice was a slip.
  const rainwater = draft.form.tubewellType === "rainwater";
  const f = { ...draft.form, ...(rainwater && NO_PUMP), borewellId: draft.form.borewellId || suggestedId };
  const set = (patch: Partial<FormState>) => setDraft({ ...draft, form: { ...draft.form, ...patch } });
  const input = toInput(f);
  const layers = toLayers(draft.layers, mats);
  const pipes = toPipes(draft.pipes);

  /** What other borewells have in a box, for the dropdowns: each value once, in A to Z order. */
  const used = (pick: (b: Borewell) => string) => [...new Set((all.data ?? []).map((i) => pick(i.borewell)).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const duplicate = (all.data ?? []).some((i) => i.borewell.borewellId.toLowerCase() === f.borewellId.trim().toLowerCase() && i.borewell.id !== id)
    || (recorded.data ?? []).some((r) => r.borewell.borewellId.toLowerCase() === f.borewellId.trim().toLowerCase() && r.id !== draft.field?.id);
  const numberIssues: Issue[] = (["totalDepth", "waterLevel", "dynamicWaterLevel", "boreDia", "pipeDia", "latitude", "longitude", "pumpHp", "pumpLowering"] as const)
    .filter((k) => parseNumber(f[k]) === undefined)
    .map((k) => ({ severity: "problem", field: k, message: `${NUMBER_FIELDS[k]}: type a number here.` }));
  const borewellIssues: Issue[] = [
    ...numberIssues,
    ...checkBorewell(input).filter((i) => !numberIssues.some((n) => n.field === i.field)),
    ...(duplicate ? [{ severity: "warning" as const, field: "borewellId", message: "Another borewell already uses this ID." }] : []),
  ];
  const { layerIssues, pipeIssues } = editing ? { layerIssues: [], pipeIssues: [] } : rowIssues(draft.layers, draft.pipes, mats, input.totalDepth);
  const allIssues = [...borewellIssues, ...layerIssues, ...pipeIssues];
  const fieldMsg = (field: string) => (visited.has(step) ? borewellIssues.find((i) => i.field === field) : undefined);
  const err = (field: string) => { const i = fieldMsg(field); return i?.severity === "problem" || i?.red ? i.message : undefined; };
  const warn = (field: string) => { const i = fieldMsg(field); return i?.severity === "warning" && !i.red ? i.message : undefined; };

  const startOver = () => {
    safeSet(DRAFT_KEY, null);
    if (isPhone) void draftPhotos.save(photoKey, null);
    setDraft(emptyDraft());
    setRestored(false);
    setStep("basics");
    setVisited(new Set(["basics"]));
  };

  /** Back to the borewell as it is saved; the kept changes go with it. */
  const discardChanges = () => {
    if (original) setDraft({ ...draft, form: fromBorewell(original) });
    if (record) setDraft(record.draft);
    setRestored(false);
  };

  // Only a position from the phone's GPS says how close it is.
  const accuracyM = input.locationSource === "gps" ? draft.field?.accuracyM ?? null : null;

  /** Leaves the phone's form for good: nothing half-done is kept. */
  const leavePhoneForm = () => {
    saved.current = true;
    safeSet(phoneKey, null);
    void draftPhotos.save(photoKey, null);
    bump();
    navigate("/borewells");
  };

  const saveOnPhone = async (field: FieldPart) => {
    await api.field.save({
      id: field.id, createdAt: field.createdAt, status: "unsent", borewell: { ...input, locationAccuracyM: accuracyM }, accuracyM,
      strata: layers.map(({ id: _id, borewellId: _b, ...l }) => l), pipes: pipes.map(({ id: _id, borewellId: _b, ...p }) => p), photos: field.photos,
    });
    if (input.project) safeSet(LAST_ZONE_KEY, input.project);
    toast.success(text.phone.savedOnPhone(input.borewellId));
    leavePhoneForm();
  };

  const removeFromPhone = async () => {
    const name = record!.draft.form.borewellId;
    if (!await ask({ title: text.phone.removeAsk(name), body: text.phone.removeBody, confirmLabel: text.phone.remove, danger: true })) return;
    try {
      await api.field.remove(id);
      toast.success(text.phone.removed(name));
      leavePhoneForm();
    } catch (e) {
      toast.error(String(e));
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      if (draft.field) return await saveOnPhone(draft.field);
      if (editing) {
        await api.borewells.update(id, input);
        safeSet(editDraftKey(id), null);
        bump();
        toast.success("Changes saved");
        navigate(`/borewell/${id}`);
        return;
      }
      const b = await api.borewells.create(input, layers.map(({ id: _id, borewellId: _b, ...l }) => l), pipes.map(({ id: _id, borewellId: _b, ...p }) => p));
      // The borewell is saved from here on. A photo or file that cannot be copied is named, but the
      // form must not stay open for it: pressing Save again would add the borewell a second time.
      const missed: string[] = [];
      for (const p of draft.photos) {
        await api.attachments.addPhoto(b.id, p.path, { captureDate: p.captureDate ?? undefined, latitude: p.latitude ?? undefined, longitude: p.longitude ?? undefined }).catch(() => missed.push(p.path));
      }
      for (const path of draft.files) await api.attachments.addFile(b.id, path).catch(() => missed.push(path));
      safeSet(DRAFT_KEY, null);
      if (input.project) safeSet(LAST_ZONE_KEY, input.project);
      bump();
      toast.success(`${b.borewellId} saved`);
      if (missed.length) toast.error(`${missed.map((p) => p.split(/[\\/]/).pop()).join(", ")} could not be added. The borewell is saved; add ${missed.length === 1 ? "it" : "them"} again from its Photos or Files.`);
      navigate(`/borewell/${b.id}`);
    } catch (e) {
      bump(); // the borewell itself may have been saved before the step that failed
      toast.error(String(e));
    } finally {
      setSaving(false);
    }
  };

  const preview = { ...input, id: "draft", projectId: null, project: input.project ?? "", createdAt: "", updatedAt: "", deletedAt: null, importBatchId: null, importSource: null, importMethod: "manual", locationAccuracyM: null, groundElevationM: null, elevationSource: null, depthUnit: "ft", recordQuality: "unknown" } as Borewell;

  const drawing = <WellPreview borewell={preview} strata={layers} pipes={pipes} low={borewellIssues.some((i) => i.field === "waterLevel" && i.red)} className="xl:sticky xl:top-4" />;

  const stepTabs = isPhone ? (
    <div className="mt-4">
      <p className="text-[17px] font-semibold">{index + 1} of {steps.length}: {steps[index].label}</p>
      <ol aria-label="Steps" className="-mb-3 flex gap-1.5">
        {steps.map((s, i) => (
          <li key={s.id} className="flex-1">
            <button type="button" aria-label={s.label} aria-current={s.id === step ? "step" : undefined} onClick={() => go(s.id)} className="grid h-11 w-full items-center">
              <span className={cn("h-1.5 rounded-full", i <= index ? "bg-foreground" : "bg-input")} />
            </button>
          </li>
        ))}
      </ol>
    </div>
  ) : (
    <ol aria-label="Steps" className="mt-7 -mb-8 -ml-1 flex flex-wrap">
      {steps.map((s, i) => {
        const current = s.id === step;
        return (
          <li key={s.id}>
            <button type="button" aria-current={current ? "step" : undefined} onClick={() => go(s.id)}
              className={cn("h-13.5 rounded-t-lg px-2.5 text-[15px] font-bold whitespace-nowrap xl:px-4 xl:text-[17px]", current ? "bg-(--page) text-(--page-foreground)" : cn("hover:bg-accent", i < index ? "text-foreground" : "text-muted-foreground"))}
            >
              <span className="num">{i + 1}</span>&nbsp; {s.label}
            </button>
          </li>
        );
      })}
    </ol>
  );

  if (readOnly) {
    return (
      <Page>
        <PageHeader title={text.phone.sentTitle} sub={text.phone.sentSub} />
        <CheckStep form={f} input={input} accuracyM={accuracyM} layers={layers} pipes={pipes} draft={draft} editing={false} issues={[]} />
        {layers.length + pipes.length > 0 && drawing}
        <PhonePhotos photos={draft.field!.photos} />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        back={editing && <Link to={`/borewell/${id}`} className="mb-2.5 flex min-h-8 w-fit items-center gap-1 text-base font-medium hover:underline"><ChevronLeft className="size-4.5" aria-hidden="true" />{original?.ownerName || original?.borewellId}</Link>}
        title={mode === "field" ? text.phone.editTitle : editing ? "Edit details" : text.pages.newBorewell.title}
        sub={mode === "field" ? text.phone.editSub : isPhone ? (index === 0 ? text.phone.newSub : undefined) : editing ? "Change the borewell's details. Layers and pipes have their own screen." : text.pages.newBorewell.sub}
        actions={mode === "field"
          ? <>
            {restored && <Button variant="ghost" onClick={discardChanges}><X />Discard changes</Button>}
            <Button variant="outline" onClick={removeFromPhone}><Trash2 />{text.phone.remove}</Button>
          </>
          : editing
          ? <>
            {restored && <Button variant="outline" onClick={discardChanges}><X />Discard changes</Button>}
            <Button variant="outline" onClick={() => safeSet(editDraftKey(id), null)} render={<Link to={`/borewell/${id}`} />}>{text.actions.cancel}</Button>
          </>
          : restored && (!isPhone || index === 0) && <Button variant="outline" onClick={startOver}><X />Start over</Button>}
      >
        {stepTabs}
      </PageHeader>
      {restored && (!isPhone || index === 0) && (
        <p className="text-base text-muted-foreground">{mode !== "new" ? "Picking up the changes you made earlier. They have not been saved yet." : "Picking up where you left off. Nothing has been saved yet."}</p>
      )}

      <div className={cn("grid items-start gap-11", !isPhone && "xl:grid-cols-[minmax(0,1fr)_340px]")}>
      <div className="grid min-w-0 gap-11">
      {step === "basics" && (<>
        <Panel title="Whose borewell is it?" bodyClassName={GRID}>
          <Field id="f-owner" label="Owner's name" warning={warn("ownerName")}>
            <Input id="f-owner" value={f.ownerName} onChange={(e) => set({ ownerName: e.target.value })} />
          </Field>
          <Field id="f-phone" label="Owner's phone" hint="Optional. You can search by it later.">
            <Input id="f-phone" className="num" type="tel" inputMode="tel" value={f.ownerPhone} onChange={(e) => set({ ownerPhone: e.target.value })} placeholder="e.g. 98390 12345" />
          </Field>
          <Field id="f-zone" label="Zone" warning={zoneWarning(f.project, (zones.data ?? []).map((z) => z.name))} hint={!editing && f.project && f.project === safeGet(LAST_ZONE_KEY) ? "Same as the last borewell you added." : "A part of the city. Pick one you used before, or type a new one."}>
            <Input id="f-zone" list="f-zone-list" value={f.project} onChange={(e) => set({ project: e.target.value })} placeholder="e.g. Zone 3 · Trans-Gomti" />
            <datalist id="f-zone-list">{(zones.data ?? []).map((z) => <option key={z.id} value={z.name} />)}</datalist>
          </Field>
          <Field id="f-id" label="Borewell ID" hint={editing ? undefined : "Suggested for you. You can change it."} error={err("borewellId")} warning={warn("borewellId")}>
            <Input id="f-id" className="num" value={f.borewellId} onChange={(e) => set({ borewellId: e.target.value })} aria-invalid={!!err("borewellId") || undefined} />
          </Field>
          <Field id="f-date" label="Tubewell lowering date">
            <Input id="f-date" type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
        </Panel>
        <Panel title="Tubewell type">
          <Choice label="Tubewell type" value={f.tubewellType} options={[...TUBEWELL_ITEMS]} onChange={(tubewellType) => set({ tubewellType })} className="gap-3.5 [&>button]:basis-60" />
        </Panel>
      </>)}

      {step === "location" && (
        <LocationStep
          form={f} set={set} err={err} others={(all.data ?? []).map((i) => i.borewell).filter((b) => b.id !== id)}
          onPhotoUsed={(p) => setDraft({ ...draft, form: { ...draft.form, latitude: String(p.latitude), longitude: String(p.longitude), locationSource: "photo", date: f.date || p.captureDate || today() }, photos: editing || draft.photos.some((x) => x.path === p.path) ? draft.photos : [...draft.photos, p] })}
          addsPhoto={!editing}
          accuracyM={accuracyM}
          onPosition={(p) => setDraft((d) => d && {
            ...d, field: { ...d.field!, accuracyM: p.accuracyM },
            form: { ...d.form, latitude: p.latitude.toFixed(6), longitude: p.longitude.toFixed(6), locationSource: "gps" },
          })}
        />
      )}

      {step === "drilling" && (<>
        <Panel title="Depth and water" bodyClassName={GRID}>
            <NumberField id="f-depth" label="Total depth" unit="ft" value={f.totalDepth} onChange={(v) => set({ totalDepth: v })} error={err("totalDepth")} />
            <NumberField id="f-water" label="Water level" unit="ft" hint="From the ground down to the water." value={f.waterLevel} onChange={(v) => set({ waterLevel: v })} error={err("waterLevel")} />
            {!rainwater && <NumberField id="f-pumping" label="Water level while pumping" unit="ft" hint="Optional" value={f.dynamicWaterLevel} onChange={(v) => set({ dynamicWaterLevel: v })} error={err("dynamicWaterLevel")} />}
            <NumberField id="f-hole" label="Hole size" unit="inch" value={f.boreDia} onChange={(v) => set({ boreDia: v })} error={err("boreDia")} />
            <NumberField id="f-pipe" label="Pipe size" unit="inch" value={f.pipeDia} onChange={(v) => set({ pipeDia: v })} error={err("pipeDia")} warning={warn("pipeDia")} />
            <Field id="f-method" label="Drilling method">
              <Select value={f.drillingMethod || null} onValueChange={(v) => set({ drillingMethod: (v ?? "") as DrillingMethod | "" })} items={METHODS}>
                <SelectTrigger id="f-method" className="w-full"><SelectValue placeholder="Choose…" /></SelectTrigger>
                <SelectContent>{METHODS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
        </Panel>
        {!rainwater && <Panel title="Pump" bodyClassName={GRID}>
            <Field id="f-pump-type" label="Pump type">
              <PickOrAdd id="f-pump-type" value={f.pumpType} options={[...PUMP_TYPES, ...used((b) => b.pumpType)]} addLabel="Add a new type…" onChange={(v) => set({ pumpType: v })} />
            </Field>
            <Field id="f-pump-make" label="Pump company">
              <PickOrAdd id="f-pump-make" value={f.pumpMake} options={[...PUMP_MAKES, ...used((b) => b.pumpMake)]} addLabel="Add a new company…" onChange={(v) => set({ pumpMake: v, pumpModel: "" })} />
            </Field>
            <Field id="f-pump-model" label="Pump model" hint={f.pumpMake ? `Models you have used from ${f.pumpMake}, or add a new one.` : "Choose the company first to see its models."}>
              <PickOrAdd key={f.pumpMake} id="f-pump-model" value={f.pumpModel} options={used((b) => (b.pumpMake === f.pumpMake ? b.pumpModel : ""))} addLabel="Add a new model…" onChange={(v) => set({ pumpModel: v })} />
            </Field>
            <Field id="f-pump-hp" label="Power, in HP" error={err("pumpHp")}>
              <Input id="f-pump-hp" className="num" inputMode="decimal" list="f-pump-hps" value={f.pumpHp} onChange={(e) => set({ pumpHp: e.target.value })} aria-invalid={!!err("pumpHp") || undefined} />
              <datalist id="f-pump-hps">{PUMP_HP.map((h) => <option key={h} value={h} />)}</datalist>
            </Field>
            <Field id="f-pump-phase" label="Power supply">
              <Select value={f.pumpPhase || null} onValueChange={(v) => set({ pumpPhase: v ?? "" })} items={PUMP_PHASES}>
                <SelectTrigger id="f-pump-phase" className="w-full"><SelectValue placeholder="Single or three phase" /></SelectTrigger>
                <SelectContent>{PUMP_PHASES.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <NumberField id="f-pump-lowering" label="Pump lowered to" unit="ft" hint="How deep the pump hangs, from the ground." value={f.pumpLowering} onChange={(v) => set({ pumpLowering: v })} error={err("pumpLowering")} warning={warn("pumpLowering")} />
            <NumberField id="f-column-dia" label="Column pipe size" unit="mm" hint="The pipe the pump hangs on, for example 32, 40 or 50." value={f.columnPipeDia} onChange={(v) => set({ columnPipeDia: v })} error={err("columnPipeDia")} />
            <Field id="f-column-material" label="Column pipe material">
              <Select value={f.columnPipeMaterial || null} onValueChange={(v) => set({ columnPipeMaterial: v ?? "" })} items={PIPE_MATERIALS}>
                <SelectTrigger id="f-column-material" className="w-full"><SelectValue placeholder="PVC or MS" /></SelectTrigger>
                <SelectContent>{PIPE_MATERIALS.map((m) => <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
        </Panel>}
        <Panel title="Notes">
          <Field id="f-notes" label="Anything the driller noticed">
            <Textarea id="f-notes" value={f.remarks} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
        </Panel>
      </>)}

      {step === "layers" && !editing && (
        <LayersEditor layers={draft.layers} pipes={draft.pipes} materials={mats} totalDepth={input.totalDepth} onChange={(next) => setDraft({ ...draft, ...next })} />
      )}

      {step === "photos" && !editing && !isPhone && <PhotosStep draft={draft} setDraft={setDraft} />}
      {step === "photos" && draft.field && (
        <PhonePhotos photos={draft.field.photos} onChange={(change) => setDraft((d) => d && { ...d, field: { ...d.field!, photos: change(d.field!.photos) } })} onPreparing={(n) => setPreparing((all) => all + n)} />
      )}

      {step === "check" && (
        <CheckStep form={f} input={input} accuracyM={accuracyM} layers={layers} pipes={pipes} draft={draft} editing={editing} issues={allIssues} onEdit={go} />
      )}

      {isPhone && step === "layers" && drawing}

      {/* On the phone it stays at the bottom of the screen, over the page; at the end of the page while the keyboard is open. */}
      <div className={cn("flex items-center gap-3 border-t border-border", isPhone ? "sticky bottom-0 z-20 -mx-4 -mb-8 bg-background px-4 py-3 [[data-keyboard]_&]:static" : "flex-wrap pt-6")}>
        {index > 0 && <Button size="lg" variant="outline" className="border-2 border-edge" onClick={() => go(steps[index - 1].id)}>{text.actions.back}</Button>}
        <div className={cn("ml-auto flex gap-3", isPhone ? "flex-1 *:flex-1" : "flex-wrap")}>
          {editing && step !== "check" && (
            <Button size="lg" variant="outline" className="border-2 border-edge" disabled={saving || hasProblems(borewellIssues)} onClick={save}>Save changes</Button>
          )}
          {/* A borewell opened again on the phone, often to change one box. What is wrong is listed on the last step. */}
          {mode === "field" && step !== "check" && (
            <Button size="lg" variant="outline" className="border-2 border-edge" disabled={saving || preparing > 0} onClick={() => (hasProblems(allIssues) ? go("check") : save())}>Save</Button>
          )}
          {step !== "check" ? (
            <Button size="lg" onClick={() => go(steps[index + 1].id)}>{isPhone ? "Next" : `Next: ${steps[index + 1].label}`}</Button>
          ) : (
            <Button size="lg" disabled={saving || preparing > 0 || hasProblems(allIssues)} onClick={save}>
              <Check />{preparing > 0 ? text.phone.preparing(preparing) : saving ? "Saving…" : editing ? "Save changes" : "Save borewell"}
            </Button>
          )}
        </div>
      </div>
      </div>
      {!isPhone && drawing}
      </div>
      {dialog}
    </Page>
  );
}

// ── Location ─────────────────────────────────────────────────────────────

function LocationStep({ form: f, set, err, onPhotoUsed, addsPhoto, others, accuracyM, onPosition }: {
  others: Borewell[];
  form: FormState;
  set: (p: Partial<FormState>) => void;
  err: (field: string) => string | undefined;
  onPhotoUsed: (p: StagedPhoto) => void;
  addsPhoto: boolean;
  /** How close the phone's GPS said the position is; null when it is not from GPS. */
  accuracyM: number | null;
  onPosition: (p: Position) => void;
}) {
  const [paste, setPaste] = useState("");
  const [busy, setBusy] = useState<"photo" | "position" | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** The map picker is open when this is a string: what to search for straight away ("" for nothing). */
  const [picking, setPicking] = useState<string | null>(null);
  const latitude = parseNumber(f.latitude), longitude = parseNumber(f.longitude);
  /** Left out while a half-typed number is not a place on the map. */
  const point = latitude != null && longitude != null && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;

  const fromPhoto = async () => {
    setBusy("photo"); setNote(null);
    try {
      const [path] = await files.choose({ title: "Choose a photo taken at the borewell", filters: files.photoFilters });
      if (!path) return;
      const m = await api.photoMetadata(path);
      if (m.latitude == null || m.longitude == null) {
        setNote("That photo has no GPS position saved in it. Try another photo, or type the coordinates.");
        return;
      }
      onPhotoUsed({ path, captureDate: m.captureDate, latitude: m.latitude, longitude: m.longitude });
      setNote(addsPhoto ? "Location taken from the photo. The photo will also be saved with the borewell." : "Location taken from the photo.");
    } catch (e) {
      setNote(String(e));
    } finally {
      setBusy(null);
    }
  };

  const fromGps = async () => {
    setBusy("position"); setNote(null);
    try {
      const p = await currentPosition();
      onPosition(p);
      setNote(p.accuracyM > WEAK_FIX_M ? text.phone.positionWeak(p.accuracyM) : text.phone.positionDone(p.accuracyM));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const applyPaste = (value: string) => {
    setPaste(value);
    const pair = parseCoordinatePair(value);
    if (pair) set({ latitude: String(pair.latitude), longitude: String(pair.longitude), locationSource: "typed" });
  };

  return (
    <>
      <Panel title="Address" bodyClassName={GRID}>
        <Field id="f-house" label="House or plot no."><Input id="f-house" value={f.houseNo} onChange={(e) => set({ houseNo: e.target.value })} /></Field>
        <Field id="f-address" label="Street or colony"><Input id="f-address" value={f.address} onChange={(e) => set({ address: e.target.value })} /></Field>
        <Field id="f-area" label="Area"><Input id="f-area" value={f.area} onChange={(e) => set({ area: e.target.value })} placeholder="e.g. Sector H, Aliganj" /></Field>
        <Field id="f-city" label="City"><Input id="f-city" value={f.city} onChange={(e) => set({ city: e.target.value })} /></Field>
      </Panel>

      <Panel title="Where is it on the map?" className={isPhone ? "order-first" : undefined} bodyClassName="grid gap-5">
        {isPhone && <p className="text-[17px] text-muted-foreground">{text.phone.positionIntro}</p>}
        <div className="grid gap-3 md:grid-cols-2">
          {isPhone
            ? <WayButton primary icon={<LocateFixed />} title={accuracyM != null ? text.phone.positionAgain : text.phone.position} body={text.phone.positionHint} onClick={fromGps} busy={busy === "position"} />
            : <WayButton icon={<ImagePlus />} title="Use a photo's GPS" body="Most accurate" onClick={fromPhoto} busy={busy === "photo"} disabled={isPreview} />}
          <WayButton icon={<Search />} title="Search for the address" body={f.area || f.address ? "Approximate, needs internet" : "Type the area or street first"}
            onClick={() => (f.area || f.address ? setPicking([f.address, f.area, f.city].filter(Boolean).join(", ")) : document.getElementById("f-area")?.focus())} />
          {isPhone && <WayButton icon={<MapPin />} title="Pick on the map" body="Search for a place, then pick the spot" onClick={() => setPicking("")} />}
        </div>
        {!isPhone && <>
          <p className="-mb-2.5 text-base">Or zoom in on the map and click the spot.</p>
          <div className="isolate h-[340px] overflow-hidden rounded-lg">
            <BaseMap center={point ? [point.latitude, point.longitude] : undefined} zoom={point ? 15 : 12} wheelZoom={false}>
              <BorewellPins borewells={others} faint />
              <ClickToPlace onPick={(p) => { set({ latitude: p.latitude.toFixed(6), longitude: p.longitude.toFixed(6), locationSource: "map" }); setNote(null); }} />
              {point && <PlacedPin point={point} follow />}
            </BaseMap>
          </div>
        </>}
        {point ? (
          <div className="-my-2 flex flex-wrap items-center gap-x-4">
            <span className="flex items-center gap-1.5 text-base font-semibold text-ok"><MapPin className="size-4.5" aria-hidden="true" />{locationSourceText(f.locationSource === "unknown" ? "typed" : f.locationSource)}{accuracyM != null && ` ± ${accuracyM} m`}</span>
            <Button variant="link" className="px-0 underline" onClick={() => { set({ latitude: "", longitude: "", locationSource: "unknown" }); setPaste(""); setNote(null); }}>Clear location</Button>
          </div>
        ) : <p className="text-base text-muted-foreground">You can save without a location and add it later. The borewell is not on the map until it has one.</p>}
        {note && <p role="status" className="rounded-lg bg-muted px-4 py-3 text-base">{note}</p>}
        <div className={GRID}>
          <Field id="f-lat" label="Latitude" error={err("latitude")}>
            <Input id="f-lat" className="num" inputMode="decimal" placeholder="26.8930" value={f.latitude} onChange={(e) => set({ latitude: e.target.value, locationSource: "typed" })} aria-invalid={!!err("latitude") || undefined} />
          </Field>
          <Field id="f-lon" label="Longitude" error={err("longitude")}>
            <Input id="f-lon" className="num" inputMode="decimal" placeholder="80.9420" value={f.longitude} onChange={(e) => set({ longitude: e.target.value, locationSource: "typed" })} aria-invalid={!!err("longitude") || undefined} />
          </Field>
          <Field id="f-paste" label="Or paste both together" hint='Such as "26.8930, 80.9420"'>
            <Input id="f-paste" className="num" value={paste} onChange={(e) => applyPaste(e.target.value)} />
          </Field>
        </div>
      </Panel>
      <MapPicker
        key={picking ?? "closed"}
        open={picking != null}
        search={picking ?? ""}
        initial={point}
        others={others}
        onClose={() => setPicking(null)}
        onPick={(p) => {
          const area = f.area || f.address ? "" : areaOf(p.near ?? "", f.city);
          set({ latitude: p.latitude.toFixed(6), longitude: p.longitude.toFixed(6), locationSource: p.found ? "address" : "map", ...(area && { area }) });
          setNote(p.found ? `Found: ${p.found}. This is approximate, so a photo's GPS or typed coordinates are better when you have them.` : area ? `Location picked on the map. The area was filled in as “${area}”. Change it if it is not right.` : "Location picked on the map.");
          setPicking(null);
        }}
      />
    </>
  );
}

/** A GPS fix further off than this many metres is worth another try. */
const WEAK_FIX_M = 30;

function WayButton({ icon, title, body, onClick, busy, disabled, primary }: { primary?: boolean; icon: React.ReactNode; title: string; body: string; onClick?: () => void; busy?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled || busy}
      className={cn("grid min-h-19 grid-cols-[auto_1fr] content-center items-center gap-x-3.5 rounded-lg border-2 px-4 py-3 text-left disabled:opacity-50 [&_svg]:size-6", primary ? "border-primary bg-primary text-primary-foreground" : "border-edge hover:border-foreground disabled:hover:border-edge")}>
      <span className="row-span-2">{icon}</span>
      <b className="text-[17px] leading-snug">{busy ? "Working…" : title}</b>
      <span className={cn("text-[15px]", !primary && "text-muted-foreground")}>{body}</span>
    </button>
  );
}

// ── Photos & files ───────────────────────────────────────────────────────

function PhotosStep({ draft, setDraft }: { draft: Draft; setDraft: (d: Draft) => void }) {
  const addPhotos = async () => {
    try {
      const paths = await files.choose({ title: "Choose photos", multiple: true, filters: files.photoFilters });
      const fresh = paths.filter((p) => !draft.photos.some((x) => x.path === p));
      const withMeta = await Promise.all(fresh.map(async (path) => ({ path, ...(await api.photoMetadata(path).catch(() => ({ captureDate: null, latitude: null, longitude: null }))) })));
      setDraft({ ...draft, photos: [...draft.photos, ...withMeta] });
    } catch (e) { toast.error(String(e)); }
  };
  const addFiles = async () => {
    try {
      const paths = await files.choose({ title: "Choose files", multiple: true, filters: files.documentFilters });
      setDraft({ ...draft, files: [...draft.files, ...paths.filter((p) => !draft.files.includes(p))] });
    } catch (e) { toast.error(String(e)); }
  };
  const name = (p: string) => p.split(/[\\/]/).pop();
  return (
    <Panel title="Photos and files">
      <div className="flex flex-wrap gap-3">
        <Button size="lg" onClick={addPhotos} disabled={isPreview}><ImagePlus />Add photos</Button>
        <Button size="lg" variant="outline" className="border-2 border-edge" onClick={addFiles} disabled={isPreview}><Paperclip />Add files</Button>
      </div>
      {draft.photos.length + draft.files.length > 0 && (
        <ul className="mt-6 divide-y divide-border border-y border-border">
          {draft.photos.map((p) => (
            <li key={p.path} className="flex items-center gap-3 py-2 text-base">
              <ImagePlus className="size-5 shrink-0 text-muted-foreground" aria-label="Photo" />
              <span className="min-w-0 flex-1 truncate font-semibold">{name(p.path)}</span>
              <span className="text-muted-foreground">{p.captureDate ? formatDate(p.captureDate) : "No date"}{p.latitude != null && ", has GPS"}</span>
              <Button variant="ghost" size="icon-sm" onClick={() => setDraft({ ...draft, photos: draft.photos.filter((x) => x.path !== p.path) })} aria-label={`Remove ${name(p.path)}`}><X /></Button>
            </li>
          ))}
          {draft.files.map((p) => (
            <li key={p} className="flex items-center gap-3 py-2 text-base">
              <Paperclip className="size-5 shrink-0 text-muted-foreground" aria-label="File" />
              <span className="min-w-0 flex-1 truncate font-semibold">{name(p)}</span>
              <Button variant="ghost" size="icon-sm" onClick={() => setDraft({ ...draft, files: draft.files.filter((x) => x !== p) })} aria-label={`Remove ${name(p)}`}><X /></Button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-5 max-w-[65ch] text-base text-muted-foreground">Photos of the rig, the soil or the site, and papers such as bills. You can add them later too. Copies are kept with the borewell; your own files are not moved or changed.</p>
    </Panel>
  );
}

/** Photos taken on the phone. Without `onChange` they are only shown. */
function PhonePhotos({ photos, onChange, onPreparing }: {
  photos: FieldPhoto[]; onChange?: (change: (photos: FieldPhoto[]) => FieldPhoto[]) => void;
  /** How many more (or fewer) photos are being prepared. */
  onPreparing?: (change: number) => void;
}) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const add = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(e.target.files ?? [])];
    e.target.value = ""; // so the same photo can be chosen again after removing it
    setBusy(true);
    onPreparing?.(chosen.length);
    for (const file of chosen) {
      try {
        const photo = await shrinkPhoto(file);
        onChange?.((all) => [...all, photo]);
      } catch {
        toast.error(text.phone.photoFailed(file.name));
      }
      onPreparing?.(-1);
    }
    setBusy(false);
  };
  // Android refuses without a word once the camera was not allowed: the pick just counts as cancelled.
  useEffect(() => {
    const input = camera.current;
    if (!input || isPreview) return;
    const explain = async () => {
      const { checkPermissions } = await import("@tauri-apps/plugin-barcode-scanner");
      if (await checkPermissions() !== "granted") toast.error(text.phone.cameraDenied);
    };
    input.addEventListener("cancel", explain);
    return () => input.removeEventListener("cancel", explain);
  }, []);
  return (
    <Panel title={text.phone.photos} bodyClassName="grid gap-4">
      {onChange && (
        <div className="grid gap-2.5">
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={add} aria-label={text.phone.takePhoto} />
          <input ref={gallery} type="file" accept="image/*" multiple className="hidden" onChange={add} aria-label={text.phone.choosePhotos} />
          <Button size="lg" disabled={busy} onClick={() => camera.current?.click()}><Camera />{text.phone.takePhoto}</Button>
          <Button size="lg" variant="outline" className="border-2 border-edge" disabled={busy} onClick={() => gallery.current?.click()}><ImagePlus />{text.phone.choosePhotos}</Button>
        </div>
      )}
      {photos.length === 0 ? <p className="py-4 text-center text-[17px] text-muted-foreground">{onChange ? text.phone.photosEmpty : "None"}</p> : (
        <ul className="grid grid-cols-2 gap-2">
          {photos.map((p, i) => (
            <li key={`${i}-${p.name}`} className="relative">
              <img src={`data:image/jpeg;base64,${p.dataBase64}`} alt={p.name} className="aspect-square w-full rounded-md object-cover" />
              {onChange && <Button variant="secondary" size="icon" className="absolute top-1 right-1" onClick={() => onChange((all) => all.filter((x) => x !== p))} aria-label={text.phone.removePhoto(i + 1)}><X /></Button>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ── Check & save ─────────────────────────────────────────────────────────

const count = (n: number, noun: string, none: string) => (n === 0 ? none : `${n} ${noun}${n === 1 ? "" : "s"}`);

/** Without `onEdit` it only shows the details. */
function CheckStep({ form: f, input, accuracyM, layers, pipes, draft, editing, issues, onEdit }: {
  form: FormState; input: BorewellInput; accuracyM: number | null; layers: StrataLayer[]; pipes: PipeSegment[]; draft: Draft; editing: boolean; issues: Issue[]; onEdit?: (s: StepId) => void;
}) {
  const problems = issues.filter((i) => i.severity === "problem");
  const warnings = issues.filter((i) => i.severity === "warning");
  const row = (label: string, value: React.ReactNode) => (
    <div className={"flex justify-between gap-4 py-3 text-base"}><dt className="shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0 text-right font-semibold wrap-break-word">{value || <span className="text-muted-foreground">—</span>}</dd></div>
  );
  const section = (title: string, step: StepId, children: React.ReactNode) => (
    <Panel title={title} actions={onEdit && <Button variant="link" className="px-1 underline" onClick={() => onEdit(step)}>Change</Button>}><dl className="-mt-4 divide-y divide-border">{children}</dl></Panel>
  );
  const inch = (v: number | null | undefined) => (v == null ? "—" : `${v}"`);
  const ft = (v: number | null | undefined) => (v == null ? null : <span className="num">{v} ft</span>);

  return (
    <div className="grid gap-7">
      {problems.length > 0 ? (
        <div className="rounded-lg bg-danger-soft px-4 py-3 text-base text-destructive">
          <b>Fix these before saving:</b>
          <ul className="mt-1 list-disc pl-5">{problems.map((i) => <li key={i.message}><button type="button" className="text-left underline underline-offset-2" onClick={() => onEdit?.(stepOf(i))}>{i.message}</button></li>)}</ul>
        </div>
      ) : onEdit && (
        <div className="rounded-lg bg-ok-soft px-4 py-3 text-base text-ok"><b>Ready to save.</b>{warnings.length > 0 && " Have a look at the notes below first."}</div>
      )}
      {warnings.length > 0 && (
        <ul className="grid gap-1.5">{warnings.map((i) => <li key={i.message} className={cn("flex items-center gap-2.5 rounded-lg px-4 py-2.5 text-base font-semibold", i.red ? "bg-danger-soft text-destructive" : "bg-warn-soft text-warn")}><TriangleAlert className="size-5 shrink-0" /><button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => onEdit?.(stepOf(i))}>{i.message}</button></li>)}</ul>
      )}
      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-2">
        {section("Basics", "basics", <>
          {row("Borewell ID", <span className="num">{f.borewellId}</span>)}
          {row("Owner", f.ownerName)}
          {row("Owner's phone", f.ownerPhone && <span className="num">{f.ownerPhone}</span>)}
          {row("Zone", zoneName(f.project))}
          {row("Tubewell type", TUBEWELL_TYPES[f.tubewellType])}
          {row("Tubewell lowering date", f.date && formatDate(f.date))}
        </>)}
        {section("Location", "location", <>
          {row("Address", [f.houseNo, f.address, f.area, f.city].filter(Boolean).join(", "))}
          {row("GPS location", input.latitude != null && input.longitude != null
            ? <><span className="num">{input.latitude}, {input.longitude}</span><span className="block text-sm font-normal text-muted-foreground">{locationSourceText(input.locationSource ?? "typed")}{accuracyM != null && ` ± ${accuracyM} m`}</span></>
            : "Not added yet")}
        </>)}
        {section("Drilling & water", "drilling", <>
          {row("Total depth", ft(input.totalDepth))}
          {row("Water level", ft(input.waterLevel))}
          {row("Hole / pipe size", (input.boreDia != null || input.pipeDia != null) && <span className="num">{inch(input.boreDia)} / {inch(input.pipeDia)}</span>)}
          {row("Drilling method", METHODS.find((m) => m.value === f.drillingMethod)?.label)}
          {f.tubewellType !== "rainwater" && <>
            {row("Pump", pumpText(input))}
            {row("Column pipe", columnPipeText(input))}
            {row("Pump lowered to", ft(input.pumpLowering))}
          </>}
          {row("Notes", f.remarks)}
        </>)}
        {!editing && section("Layers & photos", "layers", <>
          {row("Soil layers", count(layers.length, "layer", "None yet"))}
          {row("Pipes", count(pipes.length, "piece", "None yet"))}
          {row("Photos", count((draft.field?.photos ?? draft.photos).length, "photo", "None"))}
          {!isPhone && row("Files", count(draft.files.length, "file", "None"))}
        </>)}
      </div>
    </div>
  );
}

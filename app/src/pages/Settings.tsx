import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { BackupInfo, LegacyImportReport, LithologyFamily, Material, Project } from "@strata/core";
import { DEFAULT_PROJECT } from "@strata/core";
import { BookOpen, Check, FileText, FolderOpen, LifeBuoy, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { BandTab, BandTabs, Page, PageHeader } from "@/components/app/Page";
import { Chip } from "@/components/app/Chip";
import { Field } from "@/components/app/Field";
import { useConfirm } from "@/components/app/Confirm";
import { BrandMark } from "@/components/app/AppShell";
import { Choice } from "@/components/geology/LayersEditor";
import { MaterialSwatch, PATTERNS } from "@/components/geology/patterns";
import { api, files, isPreview, type SecondCopy } from "@/lib/api";
import { useDataVersion, useLoad } from "@/lib/data";
import { useStartup } from "@/lib/hooks";
import { formatWhen } from "@/lib/format";
import { DEFAULT_LETTERHEAD, LETTERHEAD_KEY, letterheadFrom, type Letterhead } from "@/lib/exporting";
import logoUrl from "@/assets/letterhead-logo.jpg";
import { Checkbox } from "@/components/ui/checkbox";
import { useTheme } from "@/lib/theme";
import { checkForUpdate, type AvailableUpdate } from "@/lib/updates";
import { text } from "@/text";
import { cn } from "cn";

const FAMILY_ITEMS: { value: LithologyFamily; label: string }[] = [
  { value: "CLAY", label: "Clay (holds water back)" },
  { value: "SAND", label: "Sand or gravel (water flows)" },
  { value: "ROCK", label: "Rock or boulder" },
  { value: "OTHER", label: "Something else" },
];
const FAMILY_NAME: Record<LithologyFamily, string> = { CLAY: "Clay", SAND: "Sand", ROCK: "Rock", OTHER: "Other", NONE: "Not recorded" };
const PATTERN_NAME: Record<(typeof PATTERNS)[number], string> = {
  lines: "Lines", dots: "Dots", diagonal: "Slanted lines", circles: "Circles", crosses: "Crosses", unrecorded: "Hatched", solid: "Plain",
};
const sizeText = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const TABS = [
  { value: "backup", label: "Backups" }, { value: "phone", label: "Phone" }, { value: "zones", label: "Zones" },
  { value: "soils", label: "Soil types" }, { value: "letterhead", label: "Report letterhead" }, { value: "app", label: "Map & app" },
];
/** Which tab a section is on, for links like /settings#soil-names (from Home). */
const TAB_OF: Record<string, string> = { "second-copy": "backup", "older-data": "backup", "soil-names": "soils", "soil-types": "soils", "offline-map": "app", about: "app" };

export function Settings() {
  const { hash } = useLocation();
  const navigate = useNavigate();
  const section = hash.slice(1);
  const tab = TAB_OF[section] ?? (TABS.some((t) => t.value === section) ? section : "backup");
  const backups = useLoad("settings-backups", () => api.backups.list());
  const names = useLoad("settings-unlinked", () => api.soilNames.unlinked()).data?.length ?? 0;
  useEffect(() => {
    if (!TAB_OF[section]) return;
    const id = window.setTimeout(() => document.getElementById(section)?.scrollIntoView(), 150);
    return () => window.clearTimeout(id);
  }, [section]);
  const last = backups.data?.[0];

  // Every tab stays in the page, so what was typed on one is still there after looking at another.
  const page = (value: string, children: ReactNode) => <TabsContent keepMounted value={value} className="grid gap-13 pt-4 text-base">{children}</TabsContent>;
  return (
    <Tabs value={tab} onValueChange={(v) => navigate(`#${v}`, { replace: true })}>
      <Page className="max-w-[1320px]">
        <PageHeader title={text.pages.settings.title} sub={last ? `Last backup ${formatWhen(last.createdAt)}.` : backups.data && "No backup yet."} actions={<BackUpNow />}>
          <BandTabs className="mt-7">
            {TABS.map((t) => <BandTab key={t.value} value={t.value}>{t.label}{t.value === "soils" && names > 0 && <span className="num grid h-6 min-w-6 place-items-center rounded-full bg-[#ffc857] px-1.5 text-[15px] text-[#16202a]" title={`${names} soil names not recognised`}>{names}</span>}</BandTab>)}
          </BandTabs>
        </PageHeader>
        <div>
          {page("backup", <>
            <div className="grid items-start gap-11 xl:grid-cols-[minmax(0,1fr)_380px]"><Backups /><SecondCopyPanel /></div>
            <OlderApp />
          </>)}
          {page("phone", <PhonePanel />)}
          {page("zones", <Zones />)}
          {page("soils", <><UnlinkedNames /><SoilTypes /></>)}
          {page("letterhead", <LetterheadPanel />)}
          {page("app", <><OfflineMap /><Appearance /><About /></>)}
        </div>
      </Page>
    </Tabs>
  );
}

function BackUpNow() {
  const { bump } = useDataVersion();
  const [busy, setBusy] = useState(false);
  const backUp = async () => {
    setBusy(true);
    try {
      const b = await api.backups.create();
      toast.success(`Backup made${b.borewellCount != null ? ` with ${b.borewellCount} borewells` : ""}.`);
      bump();
    } catch (e) { toast.error(String(e)); } finally { setBusy(false); }
  };
  return <Button onClick={backUp} disabled={busy || isPreview}>{busy ? "Backing up…" : "Back up now"}</Button>;
}

/** One part of a tab: a heading, a line saying what it is for, and its controls. */
function Section({ id, title, intro, actions, children }: { id?: string; title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="grid min-w-0 scroll-mt-6 gap-4.5">
      <div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5"><h2 className="flex-1 text-[34px] leading-tight">{title}</h2>{actions}</div>
        {intro && <p className="mt-2.5 max-w-[68ch] text-[17px] text-muted-foreground">{intro}</p>}
      </div>
      {children}
    </section>
  );
}

// ── Backups ─────────────────────────────────────────────────────────────

function Backups() {
  const { bump } = useDataVersion();
  const { ask, dialog } = useConfirm();
  const backups = useLoad("settings-backups", () => api.backups.list());
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, work: () => Promise<void>) => {
    setBusy(key);
    try { await work(); } catch (e) { toast.error(String(e)); } finally { setBusy(null); }
  };
  const restore = (path: string, what: string) => run(path, async () => {
    const ok = await ask({
      title: "Restore this backup?",
      body: `Everything will go back to how it was ${what}. Changes made since then will be replaced. A copy of how things are now is saved first, so you can undo this by restoring that copy.`,
      confirmLabel: "Restore backup",
      danger: true,
    });
    if (!ok) return;
    const safety = await api.backups.restore(path);
    toast.success(`Backup restored. The data from before is kept as “${safety.label}”, ${formatWhen(safety.createdAt)}.`);
    bump();
  });
  const restoreFromFile = async () => {
    const [path] = await files.choose({ title: "Choose a StrataField backup", filters: [{ name: "StrataField backups", extensions: ["db"] }] }).catch((e) => { toast.error(String(e)); return []; });
    if (path) restore(path, "when that backup was made");
  };

  return (
    <Section title="Backups on this computer" intro="Made every day by itself. The last 10 are kept.">
      <ul className="border-b border-border">
        {(backups.data ?? []).map((b: BackupInfo) => (
          <li key={b.path || b.fileName} className="flex min-h-17 flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-border py-2.5">
            <span className="flex-[1.4_1_200px]"><strong className="block text-[22px] leading-tight font-extrabold font-stretch-semi-condensed first-letter:uppercase">{formatWhen(b.createdAt)}</strong><span className="text-[15px] text-muted-foreground">{b.label}</span></span>
            <span className="num flex-[1_1_130px]">{b.borewellCount != null ? `${b.borewellCount} borewells` : !b.readable && <span className="font-semibold text-destructive">Damaged</span>}<span className="block text-[15px] text-muted-foreground">{sizeText(b.sizeBytes)}</span></span>
            <Button variant="outline" disabled={!b.readable || busy != null || isPreview} onClick={() => restore(b.path, formatWhen(b.createdAt))}>{busy === b.path ? "Restoring…" : "Restore"}</Button>
          </li>
        ))}
        {backups.data?.length === 0 && <li className="border-t border-border py-6 text-muted-foreground">No backups yet. Choose Back up now to make the first one.</li>}
      </ul>
      <div className="mt-1 flex flex-wrap gap-2.5">
        <Button variant="outline" onClick={restoreFromFile} disabled={busy != null || isPreview}>Restore from a file…</Button>
        <Button variant="outline" onClick={() => api.backups.openFolder("backups").catch((e) => toast.error(String(e)))} disabled={isPreview}><FolderOpen />Open backup folder</Button>
      </div>
      {dialog}
    </Section>
  );
}

// ── A second copy of the backups ────────────────────────────────────────

function SecondCopyPanel() {
  const { bump } = useDataVersion();
  const status = useLoad("second-copy", () => api.backups.secondCopy.get());
  const [busy, setBusy] = useState(false);
  const s = status.data;

  const run = async (work: () => Promise<SecondCopy>, done: (s: SecondCopy) => string | null) => {
    setBusy(true);
    try {
      const result = await work();
      if (result.lastError) toast.error(result.lastError);
      else { const msg = done(result); if (msg) toast.success(msg); }
      bump();
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    const folder = await files.chooseFolder("Choose where to keep a second copy of your backups").catch((e) => { toast.error(String(e)); return null; });
    if (folder) run(() => api.backups.secondCopy.set(folder), (r) => `Backups will also be copied to ${r.folder}. The newest one is there now.`);
  };
  const stop = () => run(() => api.backups.secondCopy.set(null), () => "Backups are no longer copied to a second folder.");
  const copyNow = () => run(() => api.backups.secondCopy.now(), () => "The newest backup was copied.");

  return (
    <aside id="second-copy" className="deep scroll-mt-6 rounded-[10px] bg-(--surface) p-6 text-[17px]">
      <h2 className="pb-3 text-[30px] leading-tight">A second copy</h2>
      {s?.folder ? (
        <div className="grid gap-2">
          <p>Every backup is also copied to</p>
          <p className="text-2xl leading-tight font-extrabold wrap-anywhere font-stretch-semi-condensed">{s.folder}</p>
          {s.lastError
            ? <p className="font-semibold text-destructive" role="status">{s.lastError}</p>
            : <p className="text-muted-foreground">{s.lastCopiedAt ? `Last copied ${formatWhen(s.lastCopiedAt)}.` : "Nothing copied yet."} The newest 10 are kept.</p>}
        </div>
      ) : (
        <div className="grid gap-3.5">
          <p>Your backups are only on this computer. If it breaks or is stolen, they are lost too.</p>
          <p>Choose a folder on a USB drive, OneDrive or Google Drive, and every backup is copied there as well.</p>
        </div>
      )}
      <div className="mt-5 flex flex-wrap gap-2.5">
        {s?.folder && <Button onClick={copyNow} disabled={busy}>{busy ? "Copying…" : "Copy now"}</Button>}
        <Button variant={s?.folder ? "outline" : "default"} onClick={choose} disabled={busy || isPreview}>{s?.folder ? "Choose another folder…" : "Choose a folder…"}</Button>
        {s?.folder && <Button variant="ghost" onClick={stop} disabled={busy}>Stop copying</Button>}
      </div>
    </aside>
  );
}

// ── Map without internet ────────────────────────────────────────────────

export function OfflineMap() {
  const { bump } = useDataVersion();
  const { ask, dialog } = useConfirm();
  const status = useLoad("offline-map-status", () => api.offlineMap.status());
  const [progress, setProgress] = useState<{ received: number; total: number | null } | null>(null);
  const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(bytes < 10_485_760 ? 1 : 0)} MB`;

  const download = async () => {
    setProgress({ received: 0, total: null });
    const { listen } = await import("@tauri-apps/api/event");
    const stop = await listen<{ received: number; total: number | null }>("offline-map-progress", (e) => setProgress(e.payload));
    try {
      const s = await api.offlineMap.download();
      toast.success(`The Lucknow map is ready to use without internet (${mb(s.sizeBytes)}).`);
      bump();
    } catch (e) {
      toast.error(String(e));
    } finally {
      stop();
      setProgress(null);
    }
  };
  const remove = async () => {
    if (!(await ask({ title: "Remove the downloaded map?", body: "The map will need internet again. You can download it again at any time.", confirmLabel: "Remove map" }))) return;
    try { await api.offlineMap.remove(); bump(); } catch (e) { toast.error(String(e)); }
  };

  const s = status.data;
  const pct = progress?.total ? Math.round((progress.received / progress.total) * 100) : null;
  return (
    <Section id="offline-map" title="Map without internet" intro={<>Download the map of Lucknow once, and the Map, Home and Cross-section screens show streets and places even without internet, for example at a drilling site. The map comes from OpenStreetMap data and is shown in place of the online map.</>}>
      {s?.installed && !progress && (
        <p className="text-base">
          <Chip tone="ok" className="mr-2">Downloaded</Chip>
          {mb(s.sizeBytes)}{s.downloadedAt ? `, ${formatWhen(s.downloadedAt)}` : ""}
        </p>
      )}
      {progress && (
        <div className="grid gap-1.5" role="status">
          <div className="h-2 overflow-hidden rounded-sm bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${pct ?? 5}%` }} />
          </div>
          <span className="text-[15px] text-muted-foreground">
            Downloading… {mb(progress.received)}{progress.total ? ` of ${mb(progress.total)}` : ""}
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant={s?.installed ? "outline" : "default"} onClick={download} disabled={!!progress || isPreview}>
          {s?.installed ? "Download again (newer map)" : "Download the Lucknow map"}
        </Button>
        {s?.installed && <Button variant="ghost" onClick={remove} disabled={!!progress}>Remove</Button>}
      </div>
      {dialog}
    </Section>
  );
}

// ── Older StrataField ───────────────────────────────────────────────────

function PhonePanel() {
  const [busy, setBusy] = useState(false);
  const { bump } = useDataVersion();
  const { ask, dialog } = useConfirm();
  const paired = useLoad("pairing", () => api.phone.pairing());
  const [code, setCode] = useState<string | null>(null);
  const pair = async () => {
    if (paired.data && !await ask({ title: text.phone.pairAsk, body: text.phone.pairAskBody, confirmLabel: text.phone.pairAnother })) return;
    try {
      setCode(await api.phone.pairNew());
      bump();
    } catch (e) {
      toast.error(String(e));
    }
  };
  const saveCopy = async () => {
    try {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const path = await save({ title: text.phone.saveCopy, defaultPath: "StrataField for the phone.db", filters: [{ name: "StrataField copy", extensions: ["db"] }] });
      if (!path) return;
      setBusy(true);
      toast.success(text.phone.saved(await api.phone.saveCopy(path)));
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid items-start gap-11 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div className="grid gap-13">
        <Section title="Your phone" intro={text.phone.pairIntro}>
          {paired.data && <p className="flex items-center gap-2 font-semibold text-ok"><Check className="size-5" aria-hidden="true" />{text.phone.pairedPc}</p>}
          <p className="max-w-[68ch] text-[17px] text-muted-foreground">{text.phone.copyIntro}</p>
          <div className="flex flex-wrap gap-2.5">
            <Button variant={paired.data ? "outline" : "default"} onClick={pair} disabled={isPreview || !!code}>{paired.data ? text.phone.pairAnother : text.phone.pairNew}</Button>
            <Button variant="outline" render={<Link to="/import" />}>Go to Import Excel</Button>
          </div>
        </Section>
        <Section title="Without Wi-Fi" intro={text.phone.copyByFile}>
          <div><Button variant="outline" onClick={saveCopy} disabled={busy || isPreview}>{busy ? text.phone.saving : text.phone.saveCopy}</Button></div>
        </Section>
      </div>
      {code && (
        <aside className="deep grid gap-4 rounded-[10px] bg-(--surface) p-6 text-[17px]">
          <h2 className="text-[30px] leading-tight">Scan this with the phone</h2>
          {/* White on every theme, so the phone's camera can read it. */}
          <img src={`data:image/svg+xml;utf8,${encodeURIComponent(code)}`} alt={text.phone.pairScan} className="size-65 rounded-lg bg-white p-2" />
          <p>{text.phone.pairScan}</p>
          <p className="text-base text-muted-foreground">{text.phone.pairFirewall}</p>
          <p className="text-base text-muted-foreground">{text.phone.pairPrivate}</p>
          <div><Button variant="outline" onClick={() => setCode(null)}>{text.phone.pairDone}</Button></div>
        </aside>
      )}
      {dialog}
    </div>
  );
}

function OlderApp() {
  const { bump } = useDataVersion();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<LegacyImportReport | null>(null);

  const bringIn = async () => {
    try {
      const [path] = await files.choose({ title: "Choose the older StrataField's data file", filters: [{ name: "StrataField data", extensions: ["db"] }] });
      if (!path) return;
      setBusy(true);
      const r = await api.backups.importFromOlderVersion(path);
      setReport(r);
      bump();
      toast.success(`Brought in ${r.borewells} borewells.`);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="older-data" title="Data from the older StrataField" intro={<>The first time it opened, this StrataField brought in everything from the older version on this computer. To bring in data from another computer, copy its <span className="num">stratafield.db</span> file here and choose it below. Borewells already here are skipped, and a backup is made first.</>}>
      <div><Button variant="outline" onClick={bringIn} disabled={busy || isPreview}>{busy ? "Bringing in…" : "Bring in an older data file…"}</Button></div>
      {report && (
        <div role="status" className="grid gap-1 rounded-md border border-ok/30 bg-ok-soft p-3 text-base">
          <b>{text.startup.broughtOver(report.borewells, report.strataLayers, report.pipeSegments)}</b>
          {report.alreadyPresent > 0 && <span>{report.alreadyPresent} borewells were already here and were skipped.</span>}
          {(report.orphanedLayers > 0 || report.orphanedPipes > 0) && <span className="text-muted-foreground">{text.startup.leftBehind(report.orphanedLayers, report.orphanedPipes)}</span>}
          {report.unmatchedMaterialNames.length > 0 && <span className="text-muted-foreground">{text.startup.unmatched(report.unmatchedMaterialNames)}</span>}
        </div>
      )}
    </Section>
  );
}

// ── Soil names not recognised ───────────────────────────────────────────

function UnlinkedNames() {
  const { bump } = useDataVersion();
  const names = useLoad("settings-unlinked", () => api.soilNames.unlinked());
  const materials = useLoad("materials", () => api.materials.list());
  const [choice, setChoice] = useState<Record<string, string>>({});

  if (!names.data?.length) return null;
  const items = (materials.data ?? []).map((m) => ({ value: m.id, label: m.name }));
  const link = async (name: string) => {
    try {
      const n = await api.soilNames.link(name, choice[name]);
      toast.success(`${n} layer${n === 1 ? "" : "s"} called “${name}” now use ${items.find((i) => i.value === choice[name])?.label}.`);
      bump();
    } catch (e) {
      toast.error(String(e));
    }
  };

  return (
    <Section id="soil-names" title="Soil names not recognised" intro={<>These names came from Excel files or the older app and do not match a soil type, so they have no colour or pattern and are left out of cross-sections. Choose what each one means. If it is a new soil type, add it under Soil types first.</>}>
      <div className="grid gap-2">
        {names.data.map(([name, count]) => (
          <div key={name} className="grid grid-cols-[minmax(140px,1fr)_minmax(180px,280px)_auto] items-center gap-3 rounded-lg bg-warn-soft px-4 py-3">
            <span><b className="font-medium">“{name}”</b> <span className="text-[15px] text-muted-foreground">in {count} layer{count === 1 ? "" : "s"}</span></span>
            <Select value={choice[name] ?? null} onValueChange={(v) => setChoice({ ...choice, [name]: v ?? "" })} items={items}>
              <SelectTrigger aria-label={`Soil type for ${name}`}><SelectValue placeholder="Choose a soil type" /></SelectTrigger>
              <SelectContent>{items.map((i) => <SelectItem key={i.value} value={i.value}>{i.label}</SelectItem>)}</SelectContent>
            </Select>
            <Button disabled={!choice[name] || isPreview} onClick={() => link(name)}>Use this</Button>
          </div>
        ))}
      </div>
    </Section>
  );
}

// ── Zones ───────────────────────────────────────────────────────────────

function Zones() {
  const { bump } = useDataVersion();
  const { ask, dialog } = useConfirm();
  const zones = useLoad("settings-zones", () => api.projects.list());
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  // Borewells without a zone are kept under a built-in one, which is not a zone to rename.
  const list = (zones.data ?? []).filter((z) => z.name !== DEFAULT_PROJECT);
  const count = (z: Project) => `${z.borewellCount} borewell${z.borewellCount === 1 ? "" : "s"}`;

  const save = async (zone: Project) => {
    const name = editing?.name.trim() ?? "";
    if (!name || name === zone.name) return setEditing(null);
    const other = list.find((z) => z.id !== zone.id && z.name.toLowerCase() === name.toLowerCase());
    if (other && !(await ask({
      title: `Merge “${zone.name}” into “${other.name}”?`,
      body: `The ${count(zone)} in “${zone.name}” will move to “${other.name}”, and “${zone.name}” will be removed from the list. This cannot be undone here, but a backup from before can be restored.`,
      confirmLabel: "Merge zones",
    }))) return;
    try {
      await api.projects.rename(zone.id, name);
      toast.success(other ? `“${zone.name}” merged into “${other.name}”.` : `Zone renamed to “${name}”.`);
      setEditing(null);
      bump();
    } catch (e) {
      toast.error(String(e));
    }
  };

  return (
    <Section id="zones" title="Zones" intro={<>Rename a zone to fix its spelling. To merge two zones that are the same place, rename one to the other&apos;s name.</>}>
      <ul className="max-w-[860px] border-b border-border">
        {list.length === 0 && zones.data && <li className="border-t border-border py-6 text-muted-foreground">No zones yet. A zone is added by typing it on a borewell.</li>}
        {list.map((z) => (
          <li key={z.id} className="flex min-h-17 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-2">
            {editing?.id === z.id ? (
              <form className="flex flex-1 items-center gap-2" onSubmit={(e) => { e.preventDefault(); save(z); }}>
                <Input autoFocus className="max-w-sm" value={editing.name} aria-label={`New name for ${z.name}`}
                  onChange={(e) => setEditing({ id: z.id, name: e.target.value })}
                  onKeyDown={(e) => e.key === "Escape" && setEditing(null)} />
                <Button type="submit">{text.actions.save}</Button>
                <Button type="button" variant="ghost" onClick={() => setEditing(null)}>{text.actions.cancel}</Button>
              </form>
            ) : (
              <>
                <span className="min-w-0 flex-[2_1_240px] text-[23px] leading-tight font-extrabold wrap-anywhere font-stretch-semi-condensed">{z.name}</span>
                <span className="num flex-[1_1_110px] text-muted-foreground">{count(z)}</span>
                <Button variant="outline" disabled={isPreview} onClick={() => setEditing({ id: z.id, name: z.name })}><Pencil />Rename</Button>
              </>
            )}
          </li>
        ))}
      </ul>
      {dialog}
    </Section>
  );
}

// ── Soil types ──────────────────────────────────────────────────────────

const blank: Material = { id: "", name: "", color: "#A0785A", pattern: "dots", isCustom: true, lithologyClass: null, lithologyFamily: "CLAY" };

function SoilTypes() {
  const { bump } = useDataVersion();
  const { ask, dialog } = useConfirm();
  const materials = useLoad("materials", () => api.materials.list());
  const [editing, setEditing] = useState<Material | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!editing) return;
    try {
      if (editing.id) await api.materials.update(editing);
      else await api.materials.create(editing);
      toast.success(`Soil type “${editing.name.trim()}” saved.`);
      setEditing(null);
      bump();
    } catch (e) {
      setError(String(e));
    }
  };
  const remove = async (m: Material) => {
    if (!(await ask({ title: `Delete “${m.name}”?`, body: "Only soil types that no layer uses can be deleted.", confirmLabel: "Delete soil type", danger: true }))) return;
    try {
      await api.materials.remove(m.id);
      toast.success(`Soil type “${m.name}” deleted.`);
      setEditing(null);
      bump();
    } catch (e) {
      toast.error(String(e));
    }
  };
  const open = (m: Material) => { setError(null); setEditing({ ...m }); };

  return (
    <Section id="soil-types" title="Soil types" intro="The soil types you can choose for a layer. Click one to change how it looks."
      actions={<Button variant="outline" onClick={() => open(blank)} disabled={isPreview}><Plus />Add soil type</Button>}>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
        {(materials.data ?? []).filter((m) => m.lithologyFamily !== "NONE").map((m) => (
          <li key={m.id}>
            <button type="button" aria-label={`Change ${m.name}`} disabled={isPreview} onClick={() => open(m)} className="flex h-full w-full items-center gap-3.5 rounded-lg border-2 border-edge p-2.5 text-left text-[15px] enabled:hover:border-foreground">
              <MaterialSwatch color={m.color} pattern={m.pattern} size={60} />
              <span className="min-w-0"><strong className="block text-[21px] leading-tight font-extrabold wrap-break-word font-stretch-semi-condensed">{m.name}</strong><span className="text-muted-foreground">{[m.lithologyFamily && FAMILY_NAME[m.lithologyFamily], m.isCustom && "added by you"].filter(Boolean).join(", ")}</span></span>
            </button>
          </li>
        ))}
      </ul>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing?.id ? `Change “${editing.name}”` : "Add a soil type"}</DialogTitle>
            <DialogDescription>How this soil type looks in borewell drawings and cross-sections.</DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="grid gap-4">
              <Field id="m-name" label="Name">
                <Input id="m-name" value={editing.name} disabled={!editing.isCustom && !!editing.id} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="For example, Murrum" />
              </Field>
              <Field id="m-family" label="Which group is it in?" hint="Used to match layers between borewells in a cross-section.">
                <Select value={editing.lithologyFamily} onValueChange={(v) => setEditing({ ...editing, lithologyFamily: v as LithologyFamily })} items={FAMILY_ITEMS}>
                  <SelectTrigger id="m-family"><SelectValue /></SelectTrigger>
                  <SelectContent>{FAMILY_ITEMS.map((f) => <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <div className="grid grid-cols-[auto_1fr] gap-4">
                <Field id="m-colour" label="Colour">
                  <input id="m-colour" type="color" value={editing.color} onChange={(e) => setEditing({ ...editing, color: e.target.value })} className="h-13.5 w-19 cursor-pointer rounded-lg border border-input bg-transparent p-1" />
                </Field>
                <Field id="m-pattern" label="Pattern">
                  <div id="m-pattern" role="radiogroup" aria-label="Pattern" className="flex flex-wrap gap-1.5">
                    {PATTERNS.filter((p) => p !== "unrecorded").map((p) => (
                      <button key={p} type="button" role="radio" aria-checked={editing.pattern === p} title={PATTERN_NAME[p]}
                        onClick={() => setEditing({ ...editing, pattern: p })}
                        className={cn("grid place-items-center rounded-md border p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50", editing.pattern === p ? "border-primary ring-2 ring-primary/30" : "border-border")}>
                        <MaterialSwatch color={editing.color} pattern={p} size={36} />
                        <span className="sr-only">{PATTERN_NAME[p]}</span>
                      </button>
                    ))}
                  </div>
                </Field>
              </div>
              {error && <p className="text-base text-destructive">{error}</p>}
            </div>
          )}
          <DialogFooter>
            {editing?.id && editing.isCustom && <Button variant="ghost" className="mr-auto text-destructive hover:text-destructive" onClick={() => remove(editing)}><Trash2 />Delete</Button>}
            <Button variant="outline" onClick={() => setEditing(null)}>{text.actions.cancel}</Button>
            <Button onClick={save} disabled={!editing?.name.trim()}>Save soil type</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {dialog}
    </Section>
  );
}

// ── Appearance and about ────────────────────────────────────────────────

/** Who the reports are from: the letterhead printed on each borewell's PDF report. */
function LetterheadPanel() {
  const { bump } = useDataVersion();
  const saved = useLoad("settings-letterhead", async () => letterheadFrom(await api.settings.get<Partial<Letterhead>>(LETTERHEAD_KEY)));
  const [draft, setDraft] = useState<Letterhead | null>(null);
  const v = draft ?? saved.data ?? DEFAULT_LETTERHEAD;
  const set = (patch: Partial<Letterhead>) => setDraft({ ...v, ...patch });
  const store = async (value: Letterhead, done: string) => {
    try {
      await api.settings.set(LETTERHEAD_KEY, value);
      setDraft(null);
      bump();
      toast.success(done);
    } catch (e) { toast.error(String(e)); }
  };
  const box = (id: string, label: string, key: "name" | "address" | "contact" | "taxId" | "tagline", className?: string) => (
    <Field id={id} label={label} className={className}><Input id={id} value={v[key]} onChange={(e) => set({ [key]: e.target.value })} /></Field>
  );
  return (
    <Section id="letterhead" title="Report letterhead" intro={<>Printed on each borewell's PDF report: the logo and address across the top, and the line at the foot of the page. Empty every box and untick the logo for a plain report.</>}>
      <div className="grid items-start gap-11 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="grid gap-4.5">
          <label className="flex min-h-12 items-center gap-3 text-[17px] font-medium"><Checkbox checked={v.logo} onCheckedChange={(on) => set({ logo: !!on })} />Print the logo</label>
          <div className="grid gap-4.5 sm:grid-cols-2">
            {box("lh-name", "Company name", "name", "sm:col-span-2")}
            {box("lh-address", "Address", "address", "sm:col-span-2")}
            {box("lh-contact", "Phone and email", "contact")}
            {box("lh-tax", "Registration number", "taxId")}
            {box("lh-tagline", "Line at the foot of the page", "tagline", "sm:col-span-2")}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => store({ ...v, name: v.name.trim(), address: v.address.trim(), contact: v.contact.trim(), taxId: v.taxId.trim(), tagline: v.tagline.trim() }, "Letterhead saved. New PDF reports will use it.")} disabled={!draft || isPreview}>Save letterhead</Button>
            <Button variant="outline" onClick={() => store(DEFAULT_LETTERHEAD, "Letterhead put back to the usual one.")} disabled={isPreview || JSON.stringify(v) === JSON.stringify(DEFAULT_LETTERHEAD)}>Put back the usual letterhead</Button>
          </div>
        </div>
        <aside aria-label="Preview" className="deep rounded-[10px] bg-(--surface) p-6">
          <h2 className="pb-4 text-[28px] leading-tight">How it prints</h2>
          <div className="flex min-h-[440px] flex-col bg-white p-5.5 text-sm text-[#16202a]">
            <div className="flex items-center gap-3.5 border-b-2 border-[#07384a] pb-3.5">
              {v.logo && <img src={logoUrl} alt="Drinking Water Organisation logo" className="h-14 w-auto shrink-0" />}
              <div className="min-w-0 wrap-break-word"><p className="text-[22px] leading-tight font-extrabold font-stretch-semi-condensed">{v.name}</p><p>{v.address}</p><p>{v.contact}</p><p>{v.taxId}</p></div>
            </div>
            <p className="mt-4.5 flex-1 text-[#5a6774]">The borewell's details, drawing, layers and pipes.</p>
            <p className="border-t border-[#c2cbd3] pt-3 text-center">{v.tagline}</p>
          </div>
        </aside>
      </div>
    </Section>
  );
}

function Appearance() {
  const { theme, setTheme } = useTheme();
  return (
    <Section title="Colours">
      <Choice label="Appearance" className="max-w-[640px]" value={theme} onChange={setTheme} options={[
        { value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "Same as Windows" },
      ]} />
    </Section>
  );
}

function About() {
  const status = useStartup();
  const info = useLoad("app-info", () => api.appInfo());
  const [support, setSupport] = useState<string | null>(null);
  const showSupport = () => api.supportDetails().then(setSupport).catch((e) => toast.error(String(e)));
  const copySupport = async () => {
    try {
      await navigator.clipboard.writeText(support ?? "");
      toast.success(text.support.copied);
      setSupport(null);
    } catch {
      toast.error(text.support.copyFailed);
    }
  };
  const [update, setUpdate] = useState<{ state: "idle" | "checking" | "none" | "failed" } | { state: "found"; found: AvailableUpdate; progress?: number | null }>({ state: "idle" });
  const check = async () => {
    setUpdate({ state: "checking" });
    try {
      const found = await checkForUpdate();
      setUpdate(found ? { state: "found", found } : { state: "none" });
    } catch {
      setUpdate({ state: "failed" });
    }
  };
  const install = async (found: AvailableUpdate) => {
    setUpdate({ state: "found", found, progress: null });
    try {
      await found.install((p) => setUpdate({ state: "found", found, progress: p }));
    } catch (e) {
      setUpdate({ state: "found", found });
      toast.error(`The update could not be installed. ${String(e)}`);
    }
  };
  return (
    <Section id="about" title="About">
      <div className="flex items-center gap-4">
        <BrandMark size={56} />
        <div>
          <p className="text-base font-semibold">{text.app.name}{info.data && <span className="ml-2 text-base font-normal text-muted-foreground">{text.status.version(info.data.version)}</span>}</p>
          <p className="max-w-[62ch] text-base text-muted-foreground">{text.app.about}</p>
        </div>
      </div>
      <dl className="grid grid-cols-[160px_1fr] gap-x-4 gap-y-2 text-base">
        <dt className="text-muted-foreground">Your data is kept in</dt><dd className="num break-all">{status?.dataFolder ?? "…"}</dd>
        <dt className="text-muted-foreground">Shared with</dt><dd>StrataVision, when it is installed, uses the same data. Anything added in one shows up in the other.</dd>
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={check} disabled={isPreview || update.state === "checking" || (update.state === "found" && update.progress !== undefined)}>
          {update.state === "checking" ? text.updates.checking : text.updates.check}
        </Button>
        {update.state === "found" && (
          <Button onClick={() => install(update.found)} disabled={update.progress !== undefined}>
            {update.progress === undefined ? `${text.updates.install} (${update.found.version})`
              : update.progress === null ? text.updates.downloading : text.updates.downloadingPct(Math.round(update.progress * 100))}
          </Button>
        )}
        <Button variant="outline" onClick={() => api.openManual().catch((e) => toast.error(String(e)))} disabled={isPreview}><BookOpen />{text.guide.openManual}</Button>
        <Button variant="outline" onClick={() => api.openGuide().catch((e) => toast.error(String(e)))} disabled={isPreview}><BookOpen />{text.guide.open}</Button>
        <Button variant="outline" onClick={showSupport}><LifeBuoy />{text.support.button}</Button>
        <Button variant="outline" onClick={() => api.openLog().catch((e) => toast.info(String(e)))} disabled={isPreview}><FileText />{text.support.openLog}</Button>
        <Button variant="outline" onClick={() => api.backups.openFolder("data").catch((e) => toast.error(String(e)))} disabled={isPreview}><FolderOpen />Open data folder</Button>
      </div>
      {update.state === "none" && info.data && <p className="text-base text-muted-foreground" role="status">{text.updates.upToDate(info.data.version)}</p>}
      {update.state === "failed" && <p className="text-base text-destructive" role="status">{text.updates.offline}</p>}
      {update.state === "found" && update.progress === undefined && <p className="text-base text-muted-foreground">{text.updates.howItWorks}</p>}

      <Dialog open={support != null} onOpenChange={(o) => !o && setSupport(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{text.support.title}</DialogTitle>
            <DialogDescription>{text.support.explain}</DialogDescription>
          </DialogHeader>
          <pre className="num max-h-[50vh] overflow-auto rounded-md border border-border bg-muted p-3 text-[15px] whitespace-pre-wrap">{support}</pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSupport(null)}>{text.actions.close}</Button>
            <Button onClick={copySupport}>{text.support.copy}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Section>
  );
}

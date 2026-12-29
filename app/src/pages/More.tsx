import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toFieldFile } from "@strata/core";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Page, PageHeader, Panel } from "@/components/app/Page";
import { UpdateCheck } from "@/components/app/UpdateNotice";
import { OfflineMap } from "@/pages/Settings";
import { api, files, isPreview } from "@/lib/api";
import { useDataVersion, useLoad } from "@/lib/data";
import { unsavedChange } from "@/lib/field";
import { formatWhen } from "@/lib/format";
import { text } from "@/text";
import { cn } from "cn";

/** The phone's last tab: syncing with the computer, and what the phone needs of the computer's Settings. */
export function More() {
  return (
    <Page>
      <Sync />
      <Panel title="Without Wi-Fi" bodyClassName="grid gap-6">
        <ShareRecorded />
        <LoadCopy />
      </Panel>
      <OfflineMap />
      <Panel title="About" bodyClassName="flex flex-wrap items-center gap-3">
        <p className="basis-full text-[17px]">{text.app.name}, {text.status.version(__APP_VERSION__).toLowerCase()}</p>
        <UpdateCheck />
      </Panel>
    </Page>
  );
}

const LAST_SYNC_KEY = "strata-last-sync";

/** Pairing with the computer (once), then one button for both directions. */
function Sync() {
  const { bump } = useDataVersion();
  const paired = useLoad("pairing", () => api.phone.pairing());
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Stays on screen, unlike a message: it says what to do next. */
  const [result, setResult] = useState<{ ok: boolean; message: string; problems?: string[] } | null>(null);
  const [last, setLast] = useState(() => localStorage.getItem(LAST_SYNC_KEY));

  const pair = async () => {
    setResult(null);
    try {
      const { scan, checkPermissions, requestPermissions, Format } = await import("@tauri-apps/plugin-barcode-scanner");
      if (await checkPermissions() !== "granted" && await requestPermissions() !== "granted") throw text.phone.cameraDenied;
      setScanning(true);
      const { content } = await scan({ windowed: true, formats: [Format.QRCode] });
      await api.phone.pairWith(content);
      bump();
      toast.success(text.phone.pairedPhone);
    } catch (e) {
      const why = (e as { message?: string }).message ?? String(e); // the scanner's own errors are objects
      if (!/cancel/i.test(why)) setResult({ ok: false, message: why });
    } finally {
      setScanning(false);
    }
  };

  const sync = async () => {
    setBusy(true);
    setResult(null);
    try {
      const unsaved = unsavedChange(await api.field.list());
      if (unsaved) throw text.phone.unsavedFirst(unsaved);
      const { sent, problems, borewellsInCopy } = await api.phone.sync();
      const now = new Date().toISOString();
      localStorage.setItem(LAST_SYNC_KEY, now);
      setLast(now);
      setResult({ ok: true, message: text.phone.synced(sent, borewellsInCopy), problems });
    } catch (e) {
      setResult({ ok: false, message: String(e) });
    } finally {
      setBusy(false);
      bump(); // some may have been sent even when the rest failed
    }
  };

  return (
    <PageHeader title={text.phone.syncTitle} sub={paired.data ? text.phone.syncIntro : text.phone.notPaired}>
      <div className="mt-5 grid gap-3">
        {paired.data && <Button size="lg" className="h-16 text-xl" onClick={sync} disabled={busy}>{busy ? text.phone.syncing : text.phone.syncNow}</Button>}
        {result && <p role="status" className={cn("text-[17px] font-semibold", result.ok ? "text-ok" : "text-destructive")}>{result.message}</p>}
        {result?.problems?.map((p) => <p key={p} className="text-base text-destructive">{p}</p>)}
        {last && <p className="text-base text-muted-foreground">{text.phone.lastSynced(formatWhen(last))}</p>}
        <Button size="lg" variant={paired.data ? "outline" : "default"} onClick={pair} disabled={busy || isPreview}>{paired.data ? text.phone.pairAnother : text.phone.pairWith}</Button>
      </div>
      {scanning && <ScanOverlay />}
    </PageHeader>
  );
}

/** Over the camera while it looks for the code. Leaving the screen, or Android's Back, stops it. */
function ScanOverlay() {
  useEffect(() => {
    document.documentElement.classList.add("scanning");
    return () => {
      document.documentElement.classList.remove("scanning");
      void import("@tauri-apps/plugin-barcode-scanner").then((m) => m.cancel()).catch(() => {});
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-between px-6 pt-[calc(env(safe-area-inset-top)+24px)] pb-[calc(env(safe-area-inset-bottom)+32px)]">
      <p className="rounded-md bg-black/70 px-4 py-3 text-center text-white">{text.phone.scanHint}</p>
      <div className="size-64 rounded-xl border-4 border-white/90" aria-hidden="true" />
      <Button className="min-h-12 px-8" onClick={() => void import("@tauri-apps/plugin-barcode-scanner").then((m) => m.cancel())}>{text.phone.scanCancel}</Button>
    </div>,
    document.body,
  );
}

/**
 * Everything recorded here that the computer's copy does not have yet, as one file. Borewells sent
 * before are included again, in case that file never arrived: the computer spots repeats.
 */
function ShareRecorded() {
  const { bump } = useDataVersion();
  const [busy, setBusy] = useState(false);
  const recorded = useLoad("field-records", () => api.field.list());
  const ids = (recorded.data ?? []).map((r) => r.id);
  const share = async () => {
    const unsaved = unsavedChange(recorded.data ?? []);
    if (unsaved) {
      toast.error(text.phone.unsavedFirst(unsaved));
      return;
    }
    setBusy(true);
    try {
      const records = await Promise.all(ids.map((id) => api.field.get(id)));
      const { saveFile } = await import("@/lib/exporting");
      const name = `strata-field-${new Date().toISOString().slice(0, 10)}.strata-field.json`;
      if (!await saveFile(name, "phone", new TextEncoder().encode(toFieldFile(records)))) return;
      await api.field.markSent(ids);
      bump();
      toast.success(text.phone.shared);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-3">
      <p className="text-[17px] text-muted-foreground">{ids.length ? text.phone.shareIntro : text.phone.shareNone}</p>
      {ids.length > 0 && <Button size="lg" variant="outline" className="border-2 border-edge" onClick={share} disabled={busy}>{busy ? text.phone.saving : text.phone.share(ids.length)}</Button>}
    </div>
  );
}

function LoadCopy() {
  const { bump } = useDataVersion();
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      // No file-type filter: Android's picker does not know ".db" and would hide the file.
      const [path] = await files.choose({ title: text.phone.loadCopy });
      if (!path) return;
      setBusy(true);
      await api.phone.loadCopy(path);
      bump();
      toast.success(text.phone.loaded);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-3">
      <p className="text-[17px] text-muted-foreground">{text.phone.loadIntro}</p>
      <Button size="lg" variant="outline" className="border-2 border-edge" onClick={load} disabled={busy || isPreview}>{busy ? text.phone.loading : text.phone.loadCopy}</Button>
    </div>
  );
}

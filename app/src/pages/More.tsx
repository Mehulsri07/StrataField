import { useState } from "react";
import { toFieldFile } from "@strata/core";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Page, PageHeader, Panel } from "@/components/app/Page";
import { OfflineMap } from "@/pages/Settings";
import { api, files, isPreview } from "@/lib/api";
import { useDataVersion, useLoad } from "@/lib/data";
import { text } from "@/text";

/** The phone's last tab: what the computer keeps under Settings, cut down to what the phone needs. */
export function More() {
  return (
    <Page>
      <PageHeader title={text.nav.more} />
      <ShareRecorded />
      <LoadCopy />
      <OfflineMap />
      <p className="text-sm text-muted-foreground">{text.status.version(__APP_VERSION__)}</p>
    </Page>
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
    <Panel title={text.phone.shareTitle} bodyClassName="grid gap-3">
      <p className="text-sm text-muted-foreground">{ids.length ? text.phone.shareIntro : text.phone.shareNone}</p>
      {ids.length > 0 && <div><Button className="min-h-12" onClick={share} disabled={busy}>{busy ? text.phone.saving : text.phone.share(ids.length)}</Button></div>}
    </Panel>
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
    <Panel title={text.phone.copyTitle} bodyClassName="grid gap-3">
      <p className="text-sm text-muted-foreground">{text.phone.loadIntro}</p>
      <div><Button variant="outline" className="min-h-12" onClick={load} disabled={busy || isPreview}>{busy ? text.phone.loading : text.phone.loadCopy}</Button></div>
    </Panel>
  );
}

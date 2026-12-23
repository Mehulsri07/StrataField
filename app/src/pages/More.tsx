import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Page, PageHeader, Panel } from "@/components/app/Page";
import { OfflineMap } from "@/pages/Settings";
import { api, files, isPreview } from "@/lib/api";
import { useDataVersion } from "@/lib/data";
import { text } from "@/text";

/** The phone's last tab: what the computer keeps under Settings, cut down to what the phone needs. */
export function More() {
  return (
    <Page>
      <PageHeader title={text.nav.more} />
      <LoadCopy />
      <OfflineMap />
      <p className="text-sm text-muted-foreground">{text.status.version(__APP_VERSION__)}</p>
    </Page>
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

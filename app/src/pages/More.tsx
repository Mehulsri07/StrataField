import { Page, PageHeader } from "@/components/app/Page";
import { OfflineMap } from "@/pages/Settings";
import { text } from "@/text";

/** The phone's last tab: what the computer keeps under Settings, cut down to what the phone needs. */
export function More() {
  return (
    <Page className="px-4">
      <PageHeader title={text.nav.more} />
      <OfflineMap />
      <p className="text-sm text-muted-foreground">{text.status.version(__APP_VERSION__)}</p>
    </Page>
  );
}

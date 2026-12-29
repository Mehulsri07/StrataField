import { useState } from "react";
import { Link } from "react-router-dom";
import { RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Borewell } from "@strata/core";
import { Button } from "@/components/ui/button";
import { Page, PageHeader } from "@/components/app/Page";
import { useConfirm } from "@/components/app/Confirm";
import { StrataStrip } from "@/components/geology/patterns";
import { WellPreview } from "@/components/geology/WellPreview";
import { api, isPreview } from "@/lib/api";
import { useDataVersion, useLoad } from "@/lib/data";
import { formatWhen } from "@/lib/format";
import { text } from "@/text";
import { cn } from "cn";

export function RecycleBin() {
  const { bump } = useDataVersion();
  const { ask, dialog } = useConfirm();
  const items = useLoad("recycle-bin", () => api.borewells.search({ showDeleted: true }));
  const [busy, setBusy] = useState<string | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);

  const rows = [...(items.data ?? [])].sort((a, b) => (b.borewell.deletedAt ?? "").localeCompare(a.borewell.deletedAt ?? ""));
  const run = async (b: Borewell, work: () => Promise<void>) => {
    setBusy(b.id);
    try { await work(); bump(); } catch (e) { toast.error(String(e)); } finally { setBusy(null); }
  };
  const restore = (b: Borewell) => run(b, async () => {
    await api.borewells.restore(b.id);
    toast.success(`${b.borewellId} is back in the Borewells list.`);
  });
  const deleteForGood = (b: Borewell) => run(b, async () => {
    const ok = await ask({
      title: `Delete ${b.borewellId} for good?`,
      body: "Its layers, pipes, water readings, photos and files are deleted too. This cannot be undone, except by restoring an older backup.",
      confirmLabel: "Delete for good",
      danger: true,
    });
    if (!ok) return;
    await api.borewells.deletePermanently(b.id);
    toast.success(`${b.borewellId} was deleted for good.`);
  });

  const chosen = rows.find((r) => r.borewell.id === chosenId) ?? rows[0];

  return (
    <Page className="max-w-[1320px]">
      <PageHeader title={items.data ? (rows.length ? `${rows.length} in the Recycle bin` : "The Recycle bin is empty") : text.pages.recycleBin.title} sub={text.pages.recycleBin.sub} />
      {items.error && <p role="alert" className="text-base text-destructive">{items.error}</p>}
      {items.data && rows.length === 0 && (
        <div className="grid justify-items-start gap-5 py-6">
          <p className="max-w-[48ch] text-lg text-muted-foreground">When you delete a borewell it comes here first, so you can bring it back if it was a mistake.</p>
          <Button variant="outline" render={<Link to="/borewells" />}>Go to Borewells</Button>
        </div>
      )}
      {chosen && (
        <div className="flex items-start gap-9">
          <ul aria-label="Deleted borewells" className="min-w-0 flex-1 border-b border-border">
            {rows.map(({ borewell: b, strata }) => (
              <li key={b.id} className={cn("flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-border px-3.5 py-4", b.id === chosen.borewell.id && "xl:bg-muted")}>
                <button type="button" aria-pressed={b.id === chosen.borewell.id} onClick={() => setChosenId(b.id)} className="flex min-w-0 flex-[1_1_380px] flex-wrap items-center gap-x-5 gap-y-2 text-left text-base">
                  <span className="min-w-0 flex-[1_1_190px]">
                    <span className="block truncate text-[23px] leading-tight font-extrabold font-stretch-semi-condensed">{b.ownerName || "No owner entered"}</span>
                    <span className="block text-muted-foreground wrap-anywhere">{[b.area, b.borewellId].filter(Boolean).join(", ")}</span>
                  </span>
                  <span className="flex-[0_1_120px]"><span className="block text-muted-foreground">Deleted</span>{b.deletedAt ? formatWhen(b.deletedAt) : "—"}</span>
                  <span className="w-[132px]">{strata.length > 0 && <StrataStrip strata={strata} totalDepth={b.totalDepth} waterLevel={b.waterLevel} height={26} />}</span>
                </button>
                <span className="flex flex-wrap gap-2">
                  <Button variant="outline" disabled={busy != null || isPreview} onClick={() => restore(b)}><RotateCcw />Restore</Button>
                  <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={busy != null || isPreview} onClick={() => deleteForGood(b)}><Trash2 />Delete for good</Button>
                </span>
              </li>
            ))}
          </ul>
          <WellPreview borewell={chosen.borewell} strata={chosen.strata} pipes={[]} className="sticky top-4 hidden w-[340px] shrink-0 xl:block 2xl:w-[400px]" />
        </div>
      )}
      {dialog}
    </Page>
  );
}

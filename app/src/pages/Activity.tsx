import { useState } from "react";
import { Link } from "react-router-dom";
import { Pencil, Plus, RotateCcw, Trash2, Upload, X } from "lucide-react";
import type { HistoryEntry } from "@strata/core";
import { Tabs } from "@/components/ui/tabs";
import { BandSearch, BandTab, BandTabs, Page, PageHeader } from "@/components/app/Page";
import { api } from "@/lib/api";
import { useLoad } from "@/lib/data";
import { formatDate, formatWhen } from "@/lib/format";
import { text } from "@/text";

/** How many changes are loaded; older ones stay in each borewell's own History. */
const LIMIT = 500;
type Action = HistoryEntry["action"];
const ICON: Record<Action, typeof Plus> = { create: Plus, import: Upload, update: Pencil, delete: Trash2, purge: X, restore: RotateCcw };
const KINDS: { value: string; label: string; actions: Action[] | null }[] = [
  { value: "all", label: "All", actions: null },
  { value: "added", label: "Added", actions: ["create", "import"] },
  { value: "changed", label: "Changed", actions: ["update"] },
  { value: "deleted", label: "Deleted or restored", actions: ["delete", "purge", "restore"] },
];

/** "Today", "Yesterday" or the date, for the heading over a day's changes. */
const dayOf = (when: string) => formatWhen(when).match(/^(Today|Yesterday)/i)?.[0] ?? formatDate(new Date(when).toLocaleDateString("en-CA"));

/** Every change across all borewells, newest first: what to look at after a batch of imports or edits. */
export function Activity() {
  const history = useLoad("activity", () => api.recentHistory(LIMIT));
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("all");
  const all = history.data ?? [];
  const q = query.trim().toLowerCase();
  const found = q ? all.filter((h) => h.summary.toLowerCase().includes(q)) : all;
  const of = (k: (typeof KINDS)[number]) => found.filter((h) => !k.actions || k.actions.includes(h.action));
  const days = new Map<string, HistoryEntry[]>();
  for (const h of of(KINDS.find((k) => k.value === kind)!)) days.set(dayOf(h.changedAt), [...(days.get(dayOf(h.changedAt)) ?? []), h]);

  return (
    <Tabs value={kind} onValueChange={(v) => setKind(v as string)}>
      <Page className="max-w-[1100px]">
        <PageHeader title={text.pages.activity.title} sub={text.pages.activity.sub}
          actions={<div className="w-105 max-w-full"><BandSearch label="Search the activity" placeholder="Borewell, file name or words" value={query} onChange={(e) => setQuery(e.target.value)} /></div>}>
          <BandTabs className="mt-7">{KINDS.map((k) => <BandTab key={k.value} value={k.value}>{k.label} <span className="num font-normal">{of(k).length}</span></BandTab>)}</BandTabs>
        </PageHeader>
        {history.error && <p role="alert" className="text-base text-destructive">{history.error}</p>}
        {[...days].map(([day, rows]) => (
          <section key={day}>
            <h2 className="pb-3 text-[30px] leading-tight first-letter:uppercase">{day}</h2>
            <ol className="border-b border-border">
              {rows.map((h) => {
                const Icon = ICON[h.action] ?? Pencil;
                return (
                  <li key={h.id} className="flex min-h-15 items-center gap-4 border-t border-border py-2.5 text-base [contain-intrinsic-size:auto_60px] [content-visibility:auto]">
                    <span className="num w-12 shrink-0 text-muted-foreground">{new Date(h.changedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
                    <Icon className={h.action === "delete" || h.action === "purge" ? "size-5 shrink-0 text-destructive" : "size-5 shrink-0 text-primary"} aria-hidden="true" />
                    <span className="min-w-0 flex-1 font-medium wrap-anywhere">{h.summary}</span>
                    {h.entity === "borewell" && h.action !== "purge" && <Link to={`/borewell/${h.entityId}`} className="shrink-0 py-2 font-semibold text-primary underline-offset-4 hover:underline">{text.actions.openBorewell}</Link>}
                  </li>
                );
              })}
            </ol>
          </section>
        ))}
        {!history.loading && days.size === 0 && <p className="py-10 text-[28px] leading-tight font-extrabold font-stretch-semi-condensed">{all.length === 0 ? "Nothing has been added or changed yet" : "Nothing matches"}</p>}
        {all.length > 0 && (
          <p className="text-base text-muted-foreground">
            {all.length === LIMIT ? `These are the newest ${LIMIT} changes.` : `${all.length} change${all.length === 1 ? "" : "s"}.`} Each borewell's own History tab has all of its changes.
          </p>
        )}
      </Page>
    </Tabs>
  );
}

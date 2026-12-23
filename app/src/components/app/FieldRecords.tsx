import { useEffect } from "react";
import { Link } from "react-router-dom";
import type { FieldRecord } from "@strata/core";
import { api } from "@/lib/api";
import { useBorewells, useDataVersion, useLoad } from "@/lib/data";
import { text } from "@/text";

/** On the phone, above the computer's borewells: those recorded here that are not in its copy yet. */
export function FieldRecords() {
  const { bump } = useDataVersion();
  const recorded = useLoad("field-records", () => api.field.list());
  const copy = useBorewells();

  // A sent borewell is dropped from the phone only once the computer's copy has it.
  useEffect(() => {
    const inCopy = new Set((copy.data ?? []).map((i) => i.borewell.id));
    const arrived = (recorded.data ?? []).filter((r) => r.status === "sent" && inCopy.has(r.id)).map((r) => r.id);
    if (arrived.length) api.field.clearImported(arrived).then((gone) => { if (gone.length) bump(); }).catch(() => {});
  }, [recorded.data, copy.data, bump]);

  const records = recorded.data ?? [];
  return (
    <>
      {recorded.error && <p className="text-sm text-destructive">{recorded.error}</p>}
      <Records title={text.phone.unsent} records={records.filter((r) => r.status === "unsent")} />
      <Records title={text.phone.sent} records={records.filter((r) => r.status === "sent")} />
    </>
  );
}

function Records({ title, records }: { title: (n: number) => string; records: FieldRecord[] }) {
  if (!records.length) return null;
  return (
    <section className="min-w-0 rounded-md border border-border">
      <h2 className="border-b border-border px-4 py-3 text-sm font-medium">{title(records.length)}</h2>
      <ul className="divide-y divide-border">
        {records.map(({ id, borewell: b }) => (
          <li key={id}>
            <Link to={`/field/${id}`} className="grid gap-1.5 px-4 py-3 active:bg-muted">
              <span className="flex items-baseline gap-2">
                <span className="num truncate font-medium text-primary">{b.borewellId}</span>
                <span className="num ml-auto shrink-0 text-xs text-muted-foreground">{text.pages.borewells.depths(b.totalDepth ?? null, b.waterLevel ?? null)}</span>
              </span>
              <span className="truncate text-sm">{[b.ownerName, b.area].filter(Boolean).join(" · ") || "—"}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

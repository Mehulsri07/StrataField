import { useEffect, type ReactNode } from "react";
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
  const unsent = records.filter((r) => r.status === "unsent"), sent = records.filter((r) => r.status === "sent");
  if (recorded.error) return <p className="py-4 text-base text-destructive">{recorded.error}</p>;
  return (
    <div className="-mx-4 bg-water-ink/10 empty:hidden">
      {unsent.length > 0 && <Records title={text.phone.unsent(unsent.length)} records={unsent} action={<Link to="/more" className="py-2 text-[17px] font-semibold text-primary underline underline-offset-4">Sync</Link>} />}
      {sent.length > 0 && <Records title={text.phone.sent(sent.length)} records={sent} />}
    </div>
  );
}

function Records({ title, records, action }: { title: string; records: FieldRecord[]; action?: ReactNode }) {
  return (
    <section className="border-b border-border px-4 py-2">
      <div className="flex min-h-11 items-center gap-3"><h2 className="min-w-0 flex-1 text-[17px] font-semibold font-stretch-normal">{title}</h2>{action}</div>
      <ul>
        {records.map(({ id, borewell: b }) => (
          <li key={id} className="border-t border-border">
            <Link to={`/field/${id}`} className="block py-3 active:opacity-70">
              <PhoneRow name={b.ownerName || b.borewellId} place={b.area || b.borewellId} water={b.waterLevel} depth={b.totalDepth} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A borewell in the phone's list: whose it is and where, with the water level large on the right. */
export function PhoneRow({ name, place, water, depth }: { name: string; place: string; water?: number | null; depth?: number | null }) {
  return (
    <span className="flex gap-3">
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-[25px] leading-[1.1] font-extrabold wrap-anywhere font-stretch-semi-condensed">{name}</span>
        <span className="mt-0.5 block truncate text-base text-muted-foreground">{place}</span>
      </span>
      <span className="num text-right whitespace-nowrap">
        <span className="text-[34px] leading-[0.9] font-extrabold font-stretch-semi-condensed text-water-ink">{water ?? "—"}{water != null && <span className="text-[17px]"> ft</span>}</span>
        {depth != null && <span className="mt-0.5 block text-[15px] text-muted-foreground">of {depth} ft</span>}
      </span>
    </span>
  );
}

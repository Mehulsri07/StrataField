import type { ReactNode } from "react";
import type { Borewell, PipeSegment, StrataLayer } from "@strata/core";
import { cn } from "cn";
import { WellDrawing } from "./WellDrawing";

const drawable = (r: { startDepth: number; endDepth: number }) => r.endDepth > r.startDepth; // false for a depth not typed yet

/** The dark panel beside a form: the borewell so far, drawn from what is typed, with its depths under it. */
export function WellPreview({ borewell: b, strata, pipes, low, onLayerClick, className }: {
  borewell: Borewell; strata: StrataLayer[]; pipes: PipeSegment[];
  /** The water level cannot be right: it is shown in red. */
  low?: boolean;
  onLayerClick?: (layer: StrataLayer) => void;
  className?: string;
}) {
  const layers = strata.filter(drawable), pieces = pipes.filter(drawable);
  return (
    <aside aria-label="Drawing of this borewell" className={cn("deep min-w-0 rounded-[10px] bg-(--surface) p-6", className)}>
      <h2 className="text-[32px] leading-[1.05] wrap-break-word">{b.ownerName || "New borewell"}</h2>
      <p className="mt-2 mb-5 text-base wrap-break-word text-muted-foreground">{b.area && <>{b.area}<br /></>}<span className="num">{b.borewellId}</span></p>
      {b.totalDepth || layers.length || pieces.length ? (
        <WellDrawing compact borewell={b} strata={layers} pipes={pieces} height={400} onLayerClick={onLayerClick} />
      ) : (
        <div className="flex h-[300px] gap-5 border-t-4 border-foreground">
          <div className="ml-14 w-11 shrink-0 border-2 border-t-0 border-dashed border-input" />
          <p className="pt-9 text-base text-muted-foreground">The borewell is drawn here as you fill in its depth, water, layers and pipes.</p>
        </div>
      )}
      <div className="mt-5 flex gap-2.5">
        <Depth label="Water" value={b.waterLevel} className={low ? "bg-[#b3261e]" : "bg-gauge"} />
        {b.tubewellType === "pump" && <Depth label="Pump" value={b.pumpLowering} />}
        <Depth label="Depth" value={b.totalDepth} />
      </div>
    </aside>
  );
}

function Depth({ label, value, className = "bg-muted" }: { label: ReactNode; value: number | null | undefined; className?: string }) {
  return (
    <div className={cn("min-w-0 flex-1 rounded-lg px-3 pt-2.5 pb-3 text-[15px] font-medium", className)}>
      {label}
      <div className="num text-[28px] leading-tight font-extrabold whitespace-nowrap font-stretch-semi-condensed">{value ?? "–"}{value != null && <span className="text-base"> ft</span>}</div>
    </div>
  );
}

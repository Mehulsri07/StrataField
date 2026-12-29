import { useState } from "react";
import type { Borewell, PipeSegment, StrataLayer } from "@strata/core";
import { layerRows } from "@strata/core";
import { Droplet } from "lucide-react";
import { cn } from "cn";
import { text } from "@/text";
import { patternFill } from "./patterns";

/**
 * The borewell on the screen: the soil at its true depths, the hole with its pipe and the water in it,
 * and a row for every layer that opens its details. Where layers are too thin for a row at their own
 * depth, the rows spread out and lines lead back to the layer. (Printed drawings: BorewellProfile.)
 */
export function WellDrawing({ borewell: b, strata, pipes, height, compact = false, selectedId, onLayerClick }: {
  borewell: Pick<Borewell, "totalDepth" | "waterLevel" | "pumpLowering">;
  strata: StrataLayer[];
  pipes: PipeSegment[];
  height?: number;
  /** The narrow drawing: the hole beside the soil, no ruler, and the pipe, pump and water not written out. */
  compact?: boolean;
  selectedId?: string | null;
  onLayerClick?: (layer: StrataLayer) => void;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const min = compact ? 22 : 30;
  const depth = b.totalDepth || Math.max(1, ...strata.map((l) => l.endDepth), ...pipes.map((p) => p.endDepth));
  const H = Math.max(height ?? Math.min(960, Math.max(520, depth * 3)), strata.length * min);
  const y = (d: number) => (Math.min(d, depth) / depth) * H;
  const rows = layerRows(strata, depth, H, min);
  /** Every row lies at its layer's own depth, so a line across the rows is true. */
  const straight = rows.every((r) => Math.abs(r.top - y(r.layer.startDepth)) < 1 && Math.abs(r.top + r.height - y(r.layer.endDepth)) < 1);

  const wl = b.waterLevel;
  const pumpAt = b.pumpLowering != null && b.pumpLowering > 0 && b.pumpLowering <= depth ? b.pumpLowering : null;
  const [soilW, joinW, holeW, pipeW] = compact ? [72, 12, 36, 18] : [98, 18, 88, 44];
  const px = (holeW - pipeW) / 2;
  const lastPipe = Math.max(0, ...pipes.map((p) => p.endDepth));

  // The water, then the pump, then as many pipes as there is room for are written beside the hole.
  const taken: [number, number][] = [];
  const place = (centre: number, h: number, from = 0, to = H) => {
    const at = [centre, ...taken.flatMap(([a, z]) => [a - h / 2 - 2, z + h / 2 + 2])]
      .filter((c) => c - h / 2 >= from - 1 && c + h / 2 <= to + 1 && taken.every(([a, z]) => c + h / 2 <= a || c - h / 2 >= z))
      .sort((p, q) => Math.abs(p - centre) - Math.abs(q - centre))[0];
    if (at !== undefined) taken.push([at - h / 2, at + h / 2]);
    return at;
  };
  const waterLabel = wl != null ? place(y(wl) >= 60 ? y(wl) - 31 : y(wl) + 31, 56) : undefined;
  const pumpLabel = pumpAt != null ? place(y(pumpAt) - 12, 44) : undefined;
  const pipeLabels = pipes.map((p) => {
    const y1 = y(p.startDepth), y2 = y(p.endDepth), tall = y2 - y1 >= 42;
    return { p, tall, at: y2 - y1 >= 18 ? place((y1 + y2) / 2, tall ? 40 : 18, y1, y2) : undefined };
  });

  const soil = (
    <svg width={soilW} height={H} className="block" aria-hidden="true">
      {strata.map((l) => {
        const box = { x: 0, y: y(l.startDepth), width: soilW, height: Math.max(0, y(l.endDepth) - y(l.startDepth)) };
        return (
          <g key={l.id} className={onLayerClick && "cursor-pointer"} onClick={onLayerClick && (() => onLayerClick(l))} onMouseEnter={() => setHovered(l.id)} onMouseLeave={() => setHovered(null)}>
            <title>{l.material}, {l.startDepth} to {l.endDepth} ft</title>
            <rect {...box} fill={l.color} />
            <rect {...box} fill={patternFill(l.pattern)} />
            {onLayerClick && (l.id === selectedId || l.id === hovered) && <rect x={1.5} y={box.y + 1.5} width={soilW - 3} height={Math.max(0, box.height - 3)} fill="none" stroke="var(--foreground)" strokeWidth="3" />}
          </g>
        );
      })}
    </svg>
  );

  const hole = (
    <svg width={holeW} height={H} className="block" role="img" aria-label={`${pipes.length} pipe pieces${wl != null ? `, water at ${wl} ft` : ""}${pumpAt != null ? `, pump at ${pumpAt} ft` : ""}`}>
      <rect width={holeW} height={H} fill="var(--muted)" />
      {wl != null && <rect y={y(wl)} width={holeW} height={H - y(wl)} fill="var(--gauge)" />}
      {pipes.map((p) => {
        const box = { x: px, y: y(p.startDepth), width: pipeW, height: Math.max(0, y(p.endDepth) - y(p.startDepth)) };
        return (
          <g key={p.id}>
            <title>{p.pipeType === "plain" ? text.geology.plainPipe : text.geology.screenPipe}, {p.startDepth} to {p.endDepth} ft{p.diameter ? `, ${p.diameter} inch` : ""}</title>
            <rect {...box} fill={p.pipeType === "plain" ? "var(--pipe-plain)" : "var(--pipe-screen)"} />
            {p.pipeType !== "plain" && <rect {...box} x={px + 3} width={pipeW - 6} fill="url(#p-slots)" />}
          </g>
        );
      })}
      {lastPipe > 0 && <path d={`M${px} 0V${y(lastPipe)}M${px + pipeW} 0V${y(lastPipe)}`} stroke="var(--surface)" strokeWidth={compact ? 1.5 : 3} />}
      {lastPipe > 0 && <path d={`M${px - 1} ${y(lastPipe) - 2}h${pipeW + 2}`} stroke="var(--foreground)" strokeWidth="4" />}
      {pumpAt != null && (
        <g>
          <title>Pump lowered to {pumpAt} ft</title>
          <path d={`M${holeW / 2} 0V${y(pumpAt) - 20}`} stroke="#b45309" strokeWidth="1.5" />
          <rect x={holeW / 2 - pipeW * 0.3} y={y(pumpAt) - 22} width={pipeW * 0.6} height="22" rx="3" fill="#b45309" stroke="#ffffff" strokeWidth="1.5" />
        </g>
      )}
    </svg>
  );

  const names = (
    <div className="relative min-w-0">
      {rows.map(({ layer: l, top, height: h }) => {
        const Row = onLayerClick ? "button" : "div";
        return (
          <Row
            key={l.id}
            {...(onLayerClick && { type: "button", onClick: () => onLayerClick(l), "aria-label": `${l.material}, ${l.startDepth} to ${l.endDepth} ft${l.waterBearing ? ", holds water" : ""}. Show details` })}
            onMouseEnter={() => setHovered(l.id)}
            onMouseLeave={() => setHovered(null)}
            className={cn(
              "absolute inset-x-0 flex items-center text-left whitespace-nowrap",
              compact ? "text-sm" : "gap-2 border-b border-border px-1 text-base",
              onLayerClick && "cursor-pointer hover:bg-accent",
              l.id === selectedId && "bg-accent",
            )}
            style={{ top, height: h }}
          >
            <span className="z-1 min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className={cn("truncate bg-(--surface) px-1", compact ? "font-medium" : "text-xl leading-7 font-extrabold 2xl:text-[22px] font-stretch-semi-condensed")}>{l.material}</span>
                {l.waterBearing && !compact && <span title="Holds water" className="bg-(--surface)"><Droplet className="size-4 fill-current text-water-ink" aria-hidden="true" /></span>}
              </span>
              {!compact && l.remarks && h >= 56 && <span className="block w-fit max-w-full truncate bg-(--surface) px-1 text-sm text-muted-foreground" title={l.remarks}>{l.remarks}</span>}
            </span>
            <span className={cn("num z-1 bg-(--surface) pl-1 text-right", compact ? "text-muted-foreground" : "font-medium")}>{l.startDepth} to {l.endDepth}</span>
            {!compact && <span className="num z-1 w-10 bg-(--surface) text-right text-muted-foreground">{Math.round((l.endDepth - l.startDepth) * 10) / 10}</span>}
          </Row>
        );
      })}
    </div>
  );

  /** From each layer's true edges to its row's. */
  const joins = (
    <svg width={joinW} height={H} className="block overflow-visible" aria-hidden="true">
      {rows.map((r) => <path key={r.layer.id} d={`M0 ${y(r.layer.endDepth)}L${joinW} ${r.top + r.height - 0.5}`} stroke={compact && straight ? "none" : "var(--border)"} fill="none" />)}
    </svg>
  );

  if (compact) {
    return (
      <div className="relative grid border-y-4 border-foreground" style={{ gridTemplateColumns: `${soilW}px ${holeW}px ${joinW}px minmax(0,1fr)`, height: H + 8 }}>
        {soil}{hole}{joins}{names}
        {wl != null && <div className="pointer-events-none absolute left-0 h-[3px] bg-gauge" style={{ top: Math.max(0, y(wl) - 1.5), width: straight ? "100%" : soilW + holeW }} />}
      </div>
    );
  }

  const columns = { gridTemplateColumns: `34px ${soilW}px ${joinW}px minmax(0,1fr) 12px ${holeW}px 114px` };
  const every = [10, 20, 25, 50, 100, 200, 500].find((s) => (s / depth) * H >= 90) ?? 1000;
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        <div aria-hidden="true" className="grid pb-2 text-[15px] text-muted-foreground" style={columns}>
          <span className="pr-2 text-right">ft</span><span>Soil</span><span />
          <span className="flex px-1"><span className="flex-1 px-1">Layer</span><span className="px-1">Depth</span><span className="ml-2 w-10 text-right">Thick</span></span>
          <span /><span className="whitespace-nowrap">Hole and pipe</span><span />
        </div>
        <div className="relative grid border-y-[5px] border-foreground" style={{ ...columns, height: H + 10 }}>
          <div aria-hidden="true" className="relative">
            {Array.from({ length: Math.floor(depth / every) }, (_, i) => (i + 1) * every).filter((d) => y(d) <= H - 11).map((d) => (
              <span key={d} className="num absolute right-2 -translate-y-1/2 text-[15px] text-muted-foreground" style={{ top: y(d) }}>{d}</span>
            ))}
          </div>
          {soil}{joins}{names}<span />{hole}
          <div className="relative text-[15px] leading-tight">
            {pipeLabels.map(({ p, tall, at }) => at !== undefined && (
              <div key={p.id} className="num absolute left-2.5 -translate-y-1/2 whitespace-nowrap" style={{ top: at }}>
                <span className="font-semibold">{p.pipeType === "plain" ? "Plain" : "Screen"}</span>{tall ? <br /> : " "}
                <span className="text-muted-foreground">{p.startDepth}{tall ? " to " : "–"}{p.endDepth}</span>
              </div>
            ))}
            {waterLabel !== undefined && <Mark className="text-water-ink" label="Water" value={wl!} top={waterLabel} big />}
            {pumpLabel !== undefined && <Mark className="text-[#b45309] dark:text-[#f0a35c]" label="Pump" value={pumpAt!} top={pumpLabel} />}
          </div>
          {wl != null && (straight
            ? <div className="pointer-events-none absolute right-0 left-[34px] h-1 bg-gauge" style={{ top: y(wl) - 2 }} />
            : <>
              <div className="pointer-events-none absolute left-[34px] h-1 bg-gauge" style={{ top: y(wl) - 2, width: soilW }} />
              <div className="pointer-events-none absolute right-0 h-1 bg-gauge" style={{ top: y(wl) - 2, width: holeW + 114 }} />
            </>)}
        </div>
      </div>
    </div>
  );
}

function Mark({ label, value, top, big, className }: { label: string; value: number; top: number; big?: boolean; className: string }) {
  return (
    <div className={cn("absolute left-2.5 -translate-y-1/2 text-base leading-tight font-semibold whitespace-nowrap", className)} style={{ top }}>
      {label}
      <span className={cn("num block font-extrabold font-stretch-semi-condensed", big ? cn("leading-none", String(value).length > 3 ? "text-[28px]" : "text-[34px]") : "text-[22px] leading-none")}>{value} ft</span>
    </div>
  );
}

import type { Borewell, LithologyFamily, StrataLayer } from "@strata/core";
import { coverageFor, familyRuns, matchRuns, type Placed } from "@strata/core";
import { activateOnKey } from "./BorewellProfile";
import { FAMILY_COLOURS, type LayerSelection } from "./LayerDialog";
import { patternFill } from "./patterns";

export interface SectionWell {
  borewell: Borewell;
  strata: StrataLayer[];
}

/** Heights above sea level, for drawing borewells at their ground height (feet). */
export interface SectionGround {
  /** Ground height at each borewell, or null when not known. */
  heightFt: (well: SectionWell) => number | null;
  /** Ground height along the line, for drawing the ground's shape. */
  profile: { km: number; ft: number | null }[];
}

const W = 1100, LEFT = 62, RIGHT = 34, TOP = 66, H = 360, GAP = 4;

/**
 * The cross-section: measured layers at each borewell, estimates between neighbours, and "not enough
 * borewells" where they are too far apart. Every layer and estimate can be clicked for its details.
 */
export function SectionDrawing({
  placed, lengthKm, showEstimates = true, showWater = true, selectedKey, onLayer, onEstimate, forPrint, ground,
}: {
  placed: Placed<SectionWell>[];
  lengthKm: number;
  showEstimates?: boolean;
  showWater?: boolean;
  selectedKey?: string | null;
  onLayer?: (layer: StrataLayer, well: SectionWell) => void;
  onEstimate?: (selection: Extract<LayerSelection, { kind: "estimated" }>, key: string) => void;
  forPrint?: boolean;
  /** When given, borewells stand at their ground height and the scale shows height above sea level. */
  ground?: SectionGround;
}) {
  const depthOf = (p: Placed<SectionWell>) => p.item.borewell.totalDepth ?? Math.max(0, ...p.item.strata.map((l) => l.endDepth));
  // With heights: everything is measured down from the highest ground on the line (topFt).
  const heights = new Map(placed.map((p) => [p, ground?.heightFt(p.item) ?? null]));
  const topFt = ground ? Math.max(...[...heights.values(), ...ground.profile.map((g) => g.ft)].filter((v): v is number => v != null), -Infinity) : 0;
  const hasHeights = ground != null && Number.isFinite(topFt);
  const off = (p: Placed<SectionWell>) => (hasHeights && heights.get(p) != null ? topFt - heights.get(p)! : 0);
  const maxDepth = Math.max(100, Math.ceil(Math.max(0, ...placed.map((p) => off(p) + depthOf(p))) / 50) * 50);
  const X = (km: number) => LEFT + (km / Math.max(lengthKm, 0.01)) * (W - LEFT - RIGHT);
  // Borewells at (almost) the same distance along the line would draw on top of each other, so
  // their columns are nudged apart just enough to see both. Distances in the table stay exact.
  // With many borewells the columns get narrower, so they always fit and the estimates between them still show.
  const COL = Math.min(32, ((W - LEFT - RIGHT) / Math.max(1, placed.length)) * 0.5);
  const colX: number[] = [];
  placed.forEach((p, i) => colX.push(i === 0 ? X(p.alongKm) : Math.max(X(p.alongKm), colX[i - 1] + COL + GAP)));
  for (let i = placed.length - 1, last = W - RIGHT; i >= 0 && colX[i] > last; i--, last -= COL + GAP) colX[i] = last;
  const at = (p: Placed<SectionWell>) => colX[placed.indexOf(p)];
  const Y = (d: number) => TOP + (d / maxDepth) * H;
  /** Position of a depth below a borewell's ground. */
  const Yp = (p: Placed<SectionWell>, d: number) => Y(off(p) + d);
  const mark = maxDepth > 300 ? 100 : 50;
  const step = lengthKm > 12 ? 2 : lengthKm > 4 ? 1 : 0.5;
  const ticks = Array.from({ length: Math.floor(lengthKm / step) + 1 }, (_, i) => i * step);
  const clickable = !forPrint;
  const button = (label: string, action?: () => void) =>
    clickable && action ? { role: "button", tabIndex: 0, "aria-label": `${label}. Show details`, onClick: action, onKeyDown: activateOnKey(action), className: "cursor-pointer outline-none [&:hover>.hl]:opacity-100 [&:focus-visible>.hl]:opacity-100" } : {};

  const noData = (x1: number, x2: number, label: string, key: string) => (x2 - x1 < 2 ? null : (
    <g key={key}>
      <rect x={x1} y={TOP} width={x2 - x1} height={H} fill="url(#p-nodata)" opacity="0.8" />
      {x2 - x1 > label.length * 7.5 && (
        <text x={(x1 + x2) / 2} y={TOP + H / 2} textAnchor="middle" fontSize="14" fill="var(--muted-foreground)" paintOrder="stroke" stroke="var(--card)" strokeWidth="5">{label}</text>
      )}
    </g>
  ));

  // The water level and area over each column, left out where they would run into the one before.
  let taken = 0;
  const heads = placed.flatMap((p) => {
    const b = p.item.borewell, area = (b.area.includes(",") ? b.area.split(",").pop()!.trim() : b.area) || b.borewellId;
    const label = area.length > 24 ? `${area.slice(0, 23)}…` : area, half = Math.max(34, label.length * 3.7);
    const x = Math.min(W - half, Math.max(half, at(p)));
    if (x - half < taken) return [];
    taken = x + half + 8;
    return [{ p, x, label, water: b.waterLevel }];
  });

  const between = [];
  // On the dark screen an estimate is mixed with a dark brown, not with the blue behind it, so sand still looks like sand.
  const under = (d: string) => !forPrint && <path d={d} fill="#2e2a24" />;
  for (let i = 0; i < placed.length - 1; i++) {
    const A = placed[i], B = placed[i + 1], gap = B.alongKm - A.alongKm, cover = coverageFor(gap);
    const xa = at(A) + COL / 2, xb = at(B) - COL / 2, xm = (xa + xb) / 2;
    if (xb - xa < 1) continue;
    if (cover === "none") {
      between.push(noData(xa, xb, `Not enough borewells (${gap.toFixed(1)} km apart)`, `gap${i}`));
      continue;
    }
    const RA = familyRuns(A.item.strata), RB = familyRuns(B.item.strata), pairs = matchRuns(RA, RB);
    const opacity = cover === "estimate" ? 0.5 : forPrint ? 0.22 : 0.28, dash = cover === "estimate" ? "6 4" : "1.5 4";
    const confidence = cover === "estimate" ? "estimate" : "rough";
    const usedA = new Set(pairs.map((p) => p[0])), usedB = new Set(pairs.map((p) => p[1]));
    if (showEstimates) {
      pairs.forEach(([ia, ib]) => {
        const ra = RA[ia], rb = RB[ib], key = `u${i}-${ia}-${ib}`;
        const open = onEstimate && (() => onEstimate({ kind: "estimated", family: ra.family, confidence, distanceKm: gap, sides: [{ borewell: A.item.borewell, top: ra.top, bottom: ra.bottom }, { borewell: B.item.borewell, top: rb.top, bottom: rb.bottom }] }, key));
        const [at1, ab1, bt1, bb1] = [Yp(A, ra.top), Yp(A, ra.bottom), Yp(B, rb.top), Yp(B, rb.bottom)];
        between.push(
          <g key={key} {...button(`Estimated ${ra.family.toLowerCase()} layer between ${A.item.borewell.borewellId} and ${B.item.borewell.borewellId}`, open)}>
            {under(`M${xa} ${at1}L${xb} ${bt1}L${xb} ${bb1}L${xa} ${ab1}Z`)}
            <path d={`M${xa} ${at1}L${xb} ${bt1}L${xb} ${bb1}L${xa} ${ab1}Z`} fill={FAMILY_COLOURS[ra.family]} fillOpacity={selectedKey === key ? Math.min(0.85, opacity + 0.3) : opacity} />
            <path d={`M${xa} ${ab1}L${xb} ${bb1}`} stroke="var(--foreground)" strokeOpacity="0.55" strokeDasharray={dash} fill="none" />
            {!forPrint && <path className="hl opacity-0" d={`M${xa} ${at1}L${xb} ${bt1}L${xb} ${bb1}L${xa} ${ab1}Z`} fill="none" stroke="var(--primary)" strokeWidth="2" />}
          </g>,
        );
      });
      // A run found in only one borewell thins out halfway to the next one.
      const pinch = (runs: typeof RA, used: Set<number>, xs: number, self: typeof A, other: typeof A, first: boolean) =>
        runs.forEach((r, k) => {
          if (used.has(k) || r.family === "NONE") return;
          const key = `p${i}-${first ? "a" : "b"}${k}`;
          const sides: [{ borewell: Borewell; top: number | null; bottom: number | null }, { borewell: Borewell; top: number | null; bottom: number | null }] = first
            ? [{ borewell: self.item.borewell, top: r.top, bottom: r.bottom }, { borewell: other.item.borewell, top: null, bottom: null }]
            : [{ borewell: other.item.borewell, top: null, bottom: null }, { borewell: self.item.borewell, top: r.top, bottom: r.bottom }];
          const open = onEstimate && (() => onEstimate({ kind: "estimated", family: r.family as LithologyFamily, confidence, distanceKm: gap, sides }, key));
          between.push(
            <g key={key} {...button(`${r.family.toLowerCase()} layer only at ${self.item.borewell.borewellId}`, open)}>
              {under(`M${xs} ${Yp(self, r.top)}L${xm} ${Yp(self, (r.top + r.bottom) / 2)}L${xs} ${Yp(self, r.bottom)}Z`)}
              <path d={`M${xs} ${Yp(self, r.top)}L${xm} ${Yp(self, (r.top + r.bottom) / 2)}L${xs} ${Yp(self, r.bottom)}Z`} fill={FAMILY_COLOURS[r.family]} fillOpacity={selectedKey === key ? Math.min(0.85, opacity + 0.3) : opacity} stroke="var(--foreground)" strokeOpacity="0.45" strokeDasharray={dash} />
            </g>,
          );
        });
      pinch(RA, usedA, xa, A, B, true);
      pinch(RB, usedB, xb, B, A, false);
    }
    const wa = A.item.borewell.waterLevel, wb = B.item.borewell.waterLevel;
    if (showWater && wa != null && wb != null) {
      between.push(<path key={`w${i}`} d={`M${xa} ${Yp(A, wa)}L${xb} ${Yp(B, wb)}`} stroke="var(--water)" strokeWidth="2.5" strokeDasharray={dash} fill="none" pointerEvents="none" />);
    }
  }

  return (
    <svg viewBox={`0 0 ${W} ${TOP + H + 44}`} className="block h-auto w-full min-w-[760px]" role="group" aria-label={`Cross-section with ${placed.length} borewells`}>
      <defs>
        <pattern id="p-nodata" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path d="M0 0V8" stroke="var(--input)" strokeWidth="1.2" />
        </pattern>
      </defs>
      {Array.from({ length: Math.floor(maxDepth / mark) + 1 }, (_, i) => i * mark).map((d) => (
        <g key={d}>
          <path d={`M${LEFT} ${Y(d)}H${W - RIGHT}`} stroke={d ? "var(--border)" : "var(--foreground)"} strokeWidth={d ? 1 : 2} />
          <text x={LEFT - 8} y={Y(d) + 4.5} textAnchor="end" fontSize="13" fill="var(--muted-foreground)">{hasHeights ? Math.round(topFt - d) : d} ft</text>
        </g>
      ))}
      {hasHeights && ground && (
        // The ground's shape along the line (approximate heights from elevation data).
        <path d={ground.profile.filter((g) => g.ft != null).map((g, i) => `${i ? "L" : "M"}${X(g.km).toFixed(1)} ${Y(topFt - g.ft!).toFixed(1)}`).join("")}
          fill="none" stroke="#6b8e23" strokeWidth="2" strokeLinejoin="round" pointerEvents="none" />
      )}
      {ticks.map((k) => <text key={k} x={X(k)} y={TOP + H + 20} textAnchor="middle" fontSize="13" fill="var(--muted-foreground)">{k}</text>)}
      <text x={W / 2} y={TOP + H + 40} textAnchor="middle" fontSize="13" fill="var(--muted-foreground)">{hasHeights ? "km from A, and height above sea level" : "km from A, and depth below ground"}</text>
      <text x={LEFT} y={TOP + H + 41} textAnchor="middle" fontSize="18" fontWeight="800" fill="var(--foreground)">A</text>
      <text x={W - RIGHT} y={TOP + H + 41} textAnchor="middle" fontSize="18" fontWeight="800" fill="var(--foreground)">A′</text>

      {placed.length === 0 ? noData(LEFT, W - RIGHT, "No borewells near this line", "empty") : (
        <>
          {noData(LEFT, at(placed[0]) - COL / 2, "No borewells here", "start")}
          {noData(at(placed[placed.length - 1]) + COL / 2, W - RIGHT, "No borewells here", "end")}
        </>
      )}
      {between}

      {placed.map((p) => {
        const x = at(p) - COL / 2, b = p.item.borewell;
        const depth = b.totalDepth ?? Math.max(0, ...p.item.strata.map((l) => l.endDepth));
        return (
          <g key={b.id}>
            {p.item.strata.map((l) => {
              const key = `l${l.id}`;
              return (
                <g key={l.id} {...button(`${l.material}, ${l.startDepth} to ${l.endDepth} ft, at ${b.borewellId}`, onLayer && (() => onLayer(l, p.item)))}>
                  <title>{`${b.borewellId}: ${l.material}, ${l.startDepth} to ${l.endDepth} ft`}</title>
                  <rect x={x} y={Yp(p, l.startDepth)} width={COL} height={Math.max(0, Yp(p, l.endDepth) - Yp(p, l.startDepth))} fill={l.color} />
                  <rect x={x} y={Yp(p, l.startDepth)} width={COL} height={Math.max(0, Yp(p, l.endDepth) - Yp(p, l.startDepth))} fill={patternFill(l.pattern)} />
                  {!forPrint && <rect className={selectedKey === key ? "hl" : "hl opacity-0"} x={x - 1.5} y={Yp(p, l.startDepth) - 1} width={COL + 3} height={Math.max(0, Yp(p, l.endDepth) - Yp(p, l.startDepth)) + 2} fill="none" stroke="var(--primary)" strokeWidth="2" />}
                </g>
              );
            })}
            <rect x={x} y={Yp(p, 0)} width={COL} height={Math.max(0, Yp(p, depth) - Yp(p, 0))} fill="none" stroke="var(--foreground)" strokeWidth="1.4" pointerEvents="none" />
            {showWater && b.waterLevel != null && <path d={`M${x - 5} ${Yp(p, b.waterLevel)}H${x + COL + 5}`} stroke="var(--water)" strokeWidth="4" pointerEvents="none" />}
          </g>
        );
      })}
      {heads.map(({ p, x, label, water }) => (
        <g key={p.item.borewell.id} textAnchor="middle" pointerEvents="none">
          {hasHeights && <path d={`M${at(p)} ${TOP - 4}V${Yp(p, 0) - 2}`} stroke="var(--input)" />}
          <text x={x} y="28" className="font-stretch-semi-condensed" fontSize="26" fontWeight="800" fill="var(--foreground)">{water ?? "–"}{water != null && <tspan fontSize="15"> ft</tspan>}</text>
          <text x={x} y="48" fontSize="13" fill="var(--muted-foreground)">{label}</text>
        </g>
      ))}
    </svg>
  );
}

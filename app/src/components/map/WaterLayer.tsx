import { useEffect } from "react";
import { useMap } from "react-leaflet";
import L from "leaflet";
import type { WaterPoint } from "@strata/core";
import { WaterIndex, waterColour } from "@strata/core";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useWaterYears } from "@/lib/hooks";
import { formatDate } from "@/lib/format";

const MARGIN_DEG = 0.006; // about 600 m around the borewells, just past where the colours end
const CELLS = 420; // grid resolution across the longer side: about 70 m a cell across Lucknow

/**
 * Water-depth colours drawn as one image over the area around the borewells. Colours fade where
 * the nearest borewell is far away, so the map never suggests a value where there is no data.
 */
export function WaterLayer({ points, opacity = 0.75 }: { points: WaterPoint[]; opacity?: number }) {
  const map = useMap();

  useEffect(() => {
    if (points.length === 0) return;
    const lats = points.map((p) => p.latitude), lons = points.map((p) => p.longitude);
    const south = Math.min(...lats) - MARGIN_DEG, north = Math.max(...lats) + MARGIN_DEG;
    const west = Math.min(...lons) - MARGIN_DEG, east = Math.max(...lons) + MARGIN_DEG;
    const wide = east - west >= north - south;
    const cols = wide ? CELLS : Math.round((CELLS * (east - west)) / (north - south));
    const rows = wide ? Math.round((CELLS * (north - south)) / (east - west)) : CELLS;

    const grid = document.createElement("canvas");
    grid.width = cols;
    grid.height = rows;
    const g = grid.getContext("2d")!;
    const img = g.createImageData(cols, rows);
    const index = new WaterIndex(points); // each cell looks only at nearby borewells
    for (let y = 0; y < rows; y++) {
      const lat = north - ((y + 0.5) / rows) * (north - south);
      for (let x = 0; x < cols; x++) {
        const lon = west + ((x + 0.5) / cols) * (east - west);
        const e = index.estimate(lat, lon);
        if (!e || e.strength <= 0) continue;
        const [r, gr, b] = waterColour(e.value);
        const i = (y * cols + x) * 4;
        img.data[i] = r; img.data[i + 1] = gr; img.data[i + 2] = b; img.data[i + 3] = Math.round(255 * e.strength);
      }
    }
    g.putImageData(img, 0, 0);

    // Scale up with a soft blur so the colours read as a smooth surface, not squares.
    const out = document.createElement("canvas");
    out.width = cols * 4;
    out.height = rows * 4;
    const o = out.getContext("2d")!;
    o.filter = "blur(6px)";
    o.imageSmoothingEnabled = true;
    o.drawImage(grid, 0, 0, out.width, out.height);

    // Packed into a picture in the background, so a large grid does not hold up the screen.
    let layer: L.ImageOverlay | null = null, url = "", left = false;
    out.toBlob((picture) => {
      if (!picture || left) return;
      url = URL.createObjectURL(picture);
      layer = L.imageOverlay(url, [[south, west], [north, east]], { opacity, interactive: false, className: "strata-water" }).addTo(map);
    });
    return () => {
      left = true;
      layer?.remove();
      if (url) URL.revokeObjectURL(url);
    };
  }, [map, points, opacity]);

  return null;
}

const PERIODS = [
  { value: "1", label: "Readings from the last year" },
  { value: "3", label: "Readings from the last 3 years" },
  { value: "5", label: "Readings from the last 5 years" },
  { value: "0", label: "All readings" },
];

/** Chooses which water readings count, on every screen: the last 1, 3 or 5 years, or all of them. */
export function WaterPeriod({ className, size = "default" }: { className?: string; size?: "sm" | "default" }) {
  const [years, setYears] = useWaterYears();
  return (
    <Select value={String(years)} onValueChange={(v) => v != null && setYears(Number(v))} items={PERIODS}>
      <SelectTrigger size={size} className={className} aria-label="Which water readings to use"><SelectValue /></SelectTrigger>
      <SelectContent>{PERIODS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
    </Select>
  );
}

/** What the water colours mean, in feet below ground. `older`: readings from before this date are grey. */
export function WaterLegend({ older }: { older?: string | null }) {
  return (
    <div className="rounded-lg bg-card px-4 py-3.5 text-sm shadow-panel">
      <div className="text-[15px] font-semibold">Water level, ft below ground</div>
      <div className="num mt-2 flex">
        {[40, 60, 80, 100, 120].map((v) => <div key={v} className="w-11.5 text-center"><div className="mb-1 h-3" style={{ background: `rgb(${waterColour(v).join(",")})` }} />{v}</div>)}
      </div>
      {older && <div className="mt-2 flex items-center gap-2"><span className="size-3.5 rounded-full bg-water-old" />Reading from before {formatDate(older)}</div>}
      <div className="mt-1.5 text-muted-foreground">Estimated up to 500 m around each.</div>
    </div>
  );
}

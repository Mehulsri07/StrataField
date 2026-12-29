/**
 * Estimated water depth between borewells, for the water-depth colours on Home and the Map.
 *
 * Inverse-distance weighting: nearer borewells count more. The estimate fades out with distance
 * from the nearest borewell, so the map never shows a value where there is no data.
 */
import { median } from './numbers';

export interface WaterPoint {
  latitude: number;
  longitude: number;
  /** Depth to water in feet. */
  waterLevel: number;
}

export interface WaterEstimate {
  /** Estimated depth to water in feet. */
  value: number;
  /** Distance to the nearest borewell in km. */
  nearestKm: number;
  /** 1 near a borewell, falling to 0 where there is too little data to say anything. */
  strength: number;
}

/** Full strength within `fullKm` of a borewell, nothing beyond `goneKm`. */
export const FADE = { fullKm: 0.3, goneKm: 0.5 };

/** This close to a borewell, its own level is the answer. */
const AT_KM = 0.02;

const strengthAt = (nearestKm: number) => Math.max(0, Math.min(1, 1 - (nearestKm - FADE.fullKm) / (FADE.goneKm - FADE.fullKm)));

/** Distance in km (flat-earth approximation, accurate to well under 1% across a city). */
export function kmBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const kx = 111.32 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  return Math.hypot((lat1 - lat2) * 110.57, (lon1 - lon2) * kx);
}

export function estimateWater(latitude: number, longitude: number, points: WaterPoint[], power = 2): WaterEstimate | null {
  if (points.length === 0) return null;
  let num = 0, den = 0, nearestKm = Infinity;
  for (const p of points) {
    const d = kmBetween(latitude, longitude, p.latitude, p.longitude);
    nearestKm = Math.min(nearestKm, d);
    if (d < AT_KM) return { value: p.waterLevel, nearestKm: d, strength: 1 };
    const w = 1 / d ** power;
    num += w * p.waterLevel;
    den += w;
  }
  return { value: num / den, nearestKm, strength: strengthAt(nearestKm) };
}

/**
 * Only borewells within this distance count towards an estimate. Nearby borewells say most about the
 * water at a place, and colours are only shown within `FADE.goneKm` of a borewell anyway.
 */
export const NEIGHBOURHOOD_KM = 1;

/**
 * The estimates for a whole map, as `rows` x `cols` squares from the north-west corner. The same as
 * `estimateWater` with the borewells within `NEIGHBOURHOOD_KM` of each square's middle, but worked
 * out from each borewell to the squares around it, so the empty parts of the map cost nothing.
 */
export function waterGrid(points: WaterPoint[], area: { north: number; south: number; west: number; east: number }, cols: number, rows: number) {
  const n = cols * rows, dLat = (area.north - area.south) / rows, dLon = (area.east - area.west) / cols;
  const value = new Float64Array(n), weight = new Float64Array(n), nearestKm = new Float64Array(n).fill(Infinity), exact = new Uint8Array(n);
  for (const p of points) {
    const y0 = (area.north - p.latitude) / dLat - 0.5, x0 = (p.longitude - area.west) / dLon - 0.5;
    // One square more each way than needed; the distance decides.
    const ry = NEIGHBOURHOOD_KM / 110.57 / dLat + 1, rx = NEIGHBOURHOOD_KM / (111.32 * Math.cos((p.latitude * Math.PI) / 180)) / dLon + 1;
    for (let y = Math.max(0, Math.ceil(y0 - ry)); y <= Math.min(rows - 1, y0 + ry); y++) {
      const lat = area.north - (y + 0.5) * dLat;
      for (let x = Math.max(0, Math.ceil(x0 - rx)); x <= Math.min(cols - 1, x0 + rx); x++) {
        const i = y * cols + x;
        const d = kmBetween(lat, area.west + (x + 0.5) * dLon, p.latitude, p.longitude);
        if (exact[i] || d > NEIGHBOURHOOD_KM) continue;
        if (d < AT_KM) { exact[i] = 1; value[i] = p.waterLevel; weight[i] = 1; nearestKm[i] = d; continue; }
        const w = 1 / d ** 2;
        value[i] += w * p.waterLevel;
        weight[i] += w;
        if (d < nearestKm[i]) nearestKm[i] = d;
      }
    }
  }
  const strength = nearestKm.map(strengthAt); // 0 where no borewell is near
  for (let i = 0; i < n; i++) if (weight[i] > 0) value[i] /= weight[i];
  return { value, strength };
}

/** Colour stops for depth to water: pale aqua (shallow) to deep indigo (deep). */
export const WATER_RAMP: [number, [number, number, number]][] = [
  [40, [207, 238, 240]],
  [60, [143, 208, 222]],
  [80, [74, 163, 207]],
  [100, [46, 102, 179]],
  [125, [61, 44, 141]],
];

export function waterColour(feet: number): [number, number, number] {
  const r = WATER_RAMP;
  if (feet <= r[0][0]) return r[0][1];
  for (let i = 1; i < r.length; i++) {
    const [v1, c1] = r[i], [v0, c0] = r[i - 1];
    if (feet <= v1) {
      const t = (feet - v0) / (v1 - v0);
      return [0, 1, 2].map(k => Math.round(c0[k] + (c1[k] - c0[k]) * t)) as [number, number, number];
    }
  }
  return r[r.length - 1][1];
}

/**
 * Water levels measured years apart cannot be compared: the water moves. Only levels from the last
 * few years before the newest one count as "the water level now". The user can change how many
 * years, or use the whole record (0).
 */
export const RECENT_YEARS = 3;

type Measured = { waterLevel: number | null; waterLevelOn?: string | null };

/**
 * The earliest date (ISO) a water level may have to count as recent: `years` before the newest one.
 * '' (everything counts) when `years` is 0 or no level has a date.
 */
export function recentCutoff(items: Measured[], years = RECENT_YEARS): string {
  if (!years) return '';
  const newest = items.reduce((m, b) => (b.waterLevel != null && b.waterLevelOn && b.waterLevelOn > m ? b.waterLevelOn : m), '');
  return newest && `${Number(newest.slice(0, 4)) - years}${newest.slice(4, 10)}`;
}

export interface YearWater {
  year: number;
  /** The typical (middle) water level among borewells measured that year, feet below ground. */
  typical: number;
  shallowest: number;
  deepest: number;
  count: number;
}

/** Water levels grouped by the year they were measured, oldest first. Years with none are left out. */
export function waterByYear(items: Measured[]): YearWater[] {
  const byYear = new Map<number, number[]>();
  for (const b of items) {
    if (b.waterLevel == null || !b.waterLevelOn) continue;
    const year = Number(b.waterLevelOn.slice(0, 4));
    if (Number.isFinite(year)) byYear.set(year, [...(byYear.get(year) ?? []), b.waterLevel]);
  }
  return [...byYear].sort(([a], [b]) => a - b).map(([year, levels]) => ({
    year, typical: median(levels)!, shallowest: Math.min(...levels), deepest: Math.max(...levels), count: levels.length,
  }));
}

/** True when this water level is recent enough to stand for today's (levels without a date count). */
export const isRecentWater = (b: Measured, cutoff: string) => b.waterLevel != null && (!b.waterLevelOn || b.waterLevelOn >= cutoff);

/** Borewells usable for the water map: located, with a recent water level. */
export function waterPoints<T extends Measured & { latitude: number | null; longitude: number | null }>(items: T[], years = RECENT_YEARS): WaterPoint[] {
  const cutoff = recentCutoff(items, years);
  return items
    .filter(b => b.latitude != null && b.longitude != null && isRecentWater(b, cutoff))
    .map(b => ({ latitude: b.latitude!, longitude: b.longitude!, waterLevel: b.waterLevel! }));
}

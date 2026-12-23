/** What the phone's New borewell form needs from the phone: its position, and photos small enough to send. */
import type { FieldPhoto, FieldRecord } from "@strata/core";
import { isPreview } from "./api";
import { text } from "@/text";

export interface Position { latitude: number; longitude: number; accuracyM: number }

/** Where the phone is now. Asks for permission the first time; rejects with a message to show as-is. */
export async function currentPosition(): Promise<Position> {
  if (isPreview) throw new Error(text.phone.gpsPreview);
  const geo = await import("@tauri-apps/plugin-geolocation");
  // "Approximate" location is enough to go on: the form shows how far off it may be.
  const allowed = (p: Awaited<ReturnType<typeof geo.checkPermissions>>) => p.location === "granted" || p.coarseLocation === "granted";
  let permission;
  try {
    permission = await geo.checkPermissions();
    if (!allowed(permission)) permission = await geo.requestPermissions(["location"]);
  } catch {
    throw new Error(text.phone.gpsOff); // the plugin refuses to answer while location is turned off
  }
  if (!allowed(permission)) throw new Error(text.phone.gpsDenied);
  try {
    const { coords } = await geo.getCurrentPosition({ enableHighAccuracy: true, timeout: 30_000, maximumAge: 0 });
    return { latitude: coords.latitude, longitude: coords.longitude, accuracyM: Math.max(1, Math.round(coords.accuracy)) };
  } catch {
    throw new Error(text.phone.gpsFailed);
  }
}

const LONGEST_SIDE = 2000;

/** The photo as a JPEG no larger than 2000 pixels a side, turned the right way up. */
export async function shrinkPhoto(file: File): Promise<FieldPhoto> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const dataBase64 = canvas.toDataURL("image/jpeg", 0.8).split(",")[1];
  if (!dataBase64) throw new Error("empty photo");
  return { name: `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, dataBase64 };
}

export const fieldDraftKey = (id: string) => `strata-field-draft:${id}`;

/** The name of a recorded borewell with changes left in its form: they would not go with it. */
export function unsavedChange(records: FieldRecord[]): string | null {
  return records.find((r) => r.status === "unsent" && localStorage.getItem(fieldDraftKey(r.id)))?.borewell.borewellId ?? null;
}

/**
 * Photos of a borewell that is not saved yet. Android may close the app while its camera is open,
 * and photos are too large for localStorage, where the rest of the draft is kept.
 */
const DRAFTS = "field-draft-photos";
const address = (key: string) => `/${encodeURIComponent(key)}`;
export const draftPhotos = {
  async load(key: string): Promise<FieldPhoto[] | null> {
    try {
      const kept = await (await caches.open(DRAFTS)).match(address(key));
      return kept ? ((await kept.json()) as FieldPhoto[]) : null;
    } catch { return null; }
  },
  async save(key: string, photos: FieldPhoto[] | null) {
    try {
      const cache = await caches.open(DRAFTS);
      if (photos) await cache.put(address(key), new Response(JSON.stringify(photos)));
      else await cache.delete(address(key));
    } catch { /* the photos are still in the form */ }
  },
};

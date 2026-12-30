/**
 * Borewells recorded on the phone, before they reach the computer. The phone keeps one record per
 * borewell outside its read-only copy, and sends them to the computer as one "phone file".
 */
import type { Borewell, BorewellInput, BorewellListItem, FieldPhoto, ImportedBorewell, PipeSegment, StrataLayer } from '../types';

export interface FieldRecord {
  /** Permanent, made when recording starts; becomes the borewell's own id on the computer. */
  id: string;
  createdAt: string; // ISO datetime
  status: 'unsent' | 'sent';
  /** Sent only by being saved as a file, which may not have reached the computer. */
  by?: 'file';
  borewell: BorewellInput;
  /** How close the phone's GPS said the position is, in metres; null when it is not from GPS. */
  accuracyM: number | null;
  strata: Partial<StrataLayer>[];
  pipes: Partial<PipeSegment>[];
  photos: FieldPhoto[];
}

/** Borewells recorded on the phone that its copy does not have yet, in the shape of the borewell list. */
export function recordedItems(records: FieldRecord[], copy: BorewellListItem[]): BorewellListItem[] {
  const inCopy = new Set(copy.map(i => i.borewell.id));
  return records.filter(r => !inCopy.has(r.id)).map(r => ({
    borewell: { ...r.borewell, id: r.id, waterLevelOn: r.borewell.date || null } as Borewell,
    strata: r.strata.map((l, i) => ({ ...l, id: `${r.id}-${i}`, borewellId: r.id }) as StrataLayer),
  }));
}

export interface FieldFile {
  format: 'strata-field';
  version: 1;
  records: FieldRecord[];
}

const NOT_A_PHONE_FILE = 'This is not a StrataField phone file.';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function toFieldFile(records: FieldRecord[]): string {
  const file: FieldFile = { format: 'strata-field', version: 1, records };
  return JSON.stringify(file);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function isRecord(r: unknown): r is FieldRecord {
  return isObject(r)
    && typeof r.id === 'string' && UUID.test(r.id)
    && typeof r.createdAt === 'string'
    && (r.status === 'unsent' || r.status === 'sent')
    && (r.accuracyM === null || typeof r.accuracyM === 'number')
    && isObject(r.borewell) && typeof r.borewell.borewellId === 'string'
    && Array.isArray(r.strata) && r.strata.every(isObject)
    && Array.isArray(r.pipes) && r.pipes.every(isObject)
    && Array.isArray(r.photos) && r.photos.every((p) => isObject(p) && typeof p.name === 'string' && typeof p.dataBase64 === 'string');
}

/** Reads a phone file. Throws a message that can be shown as-is when it is not one. */
export function parseFieldFile(text: string): FieldRecord[] {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error(NOT_A_PHONE_FILE);
  }
  if (!isObject(file) || file.format !== 'strata-field') throw new Error(NOT_A_PHONE_FILE);
  if (typeof file.version === 'number' && file.version > 1) {
    throw new Error('This file comes from a newer StrataField. Update the app on this computer.');
  }
  if (!Array.isArray(file.records) || !file.records.every(isRecord)) throw new Error(NOT_A_PHONE_FILE);
  return file.records;
}

export function fieldRecordToImport(r: FieldRecord): ImportedBorewell {
  return {
    borewell: { ...r.borewell, id: r.id },
    strata: r.strata,
    pipes: r.pipes,
    photos: r.photos,
    notes: [r.accuracyM === null ? 'Recorded on the phone' : `Recorded on the phone (GPS ± ${Math.round(r.accuracyM)} m)`],
  };
}

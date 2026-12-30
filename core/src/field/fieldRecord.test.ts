import { describe, expect, it } from 'vitest';
import { fieldRecordToImport, parseFieldFile, recordedItems, toFieldFile, type FieldRecord } from './fieldRecord';

const record: FieldRecord = {
  id: '3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b',
  createdAt: '2026-12-22T10:00:00.000Z',
  status: 'unsent',
  borewell: {
    borewellId: 'Ram Singh - Aliganj', ownerName: 'Ram Singh', latitude: 26.89, longitude: 80.94,
    locationSource: 'gps', locationAccuracyM: 12, totalDepth: 120,
  },
  accuracyM: 12,
  strata: [{ startDepth: 0, endDepth: 120, material: 'Clay' }],
  pipes: [{ startDepth: 0, endDepth: 100, pipeType: 'plain' }],
  photos: [{ name: 'site.jpg', dataBase64: '/9j/4AAQ' }],
};

const NOT_A_FILE = 'This is not a StrataField phone file.';

describe('field records', () => {
  it('round_trips_a_record_with_photos', () => {
    expect(parseFieldFile(toFieldFile([record]))).toEqual([record]);
  });

  it('rejects_other_files', () => {
    for (const text of ['{}', 'null', '[]', 'PK\u0003\u0004\u0000xl/workbook.xml', '']) {
      expect(() => parseFieldFile(text)).toThrow(NOT_A_FILE);
    }
  });

  it('rejects_damaged_records', () => {
    const file = JSON.parse(toFieldFile([record]));
    for (const broken of [null, { ...record, id: '../x' }, { ...record, strata: null }, { ...record, borewell: {} }, { ...record, photos: [{}] }]) {
      expect(() => parseFieldFile(JSON.stringify({ ...file, records: [broken] }))).toThrow(NOT_A_FILE);
    }
  });

  it('rejects_newer_versions', () => {
    const file = JSON.stringify({ format: 'strata-field', version: 2, records: [] });
    expect(() => parseFieldFile(file)).toThrow('This file comes from a newer StrataField. Update the app on this computer.');
  });

  it('recorded_items_leave_out_those_already_in_the_copy', () => {
    const dated = { ...record, borewell: { ...record.borewell, date: '2015-03-01', waterLevel: 40 } };
    const [item, ...rest] = recordedItems([dated], []);
    expect(rest).toEqual([]);
    expect(item.borewell).toMatchObject({ id: record.id, latitude: 26.89, longitude: 80.94, waterLevel: 40, waterLevelOn: '2015-03-01' });
    expect(item.strata).toMatchObject([{ startDepth: 0, endDepth: 120, borewellId: record.id }]);
    expect(recordedItems([dated], [item])).toEqual([]);
  });

  it('import_keeps_the_id_and_layers', () => {
    const row = fieldRecordToImport(record);
    expect(row.borewell.id).toBe(record.id);
    expect(row.strata).toEqual(record.strata);
    expect(row.pipes).toEqual(record.pipes);
    expect(row.notes).toContain('Recorded on the phone (GPS ± 12 m)');
    expect(fieldRecordToImport({ ...record, accuracyM: null }).notes).toEqual(['Recorded on the phone']);
  });
});

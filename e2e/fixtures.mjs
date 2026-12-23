// Made-up test files, built fresh for every run. No real client data is used.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as xlsx from "xlsx";
import { repo } from "./harness.mjs";

/** What the made-up older-app database contains; the tests check it all arrives. */
export const LEGACY = {
  borewellId: "BW-OLD-001",
  owner: "Asha Verma",
  layers: 12,
  pipes: 4,
  inRecycleBin: 1,
  orphanLayers: 2,
  orphanPipes: 2,
  unmatchedName: "Murrum",
};

/**
 * An older StrataField (Electron) database, in the format the owner's real one uses: one borewell
 * with 12 layers, 4 pipe pieces and a water level; one in the Recycle bin; layers and pipes left over
 * from borewells deleted long ago; and a soil name ("Murrum") that matches no soil type.
 */
function legacyDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    CREATE TABLE borewells (id TEXT PRIMARY KEY, borewell_id TEXT NOT NULL, project TEXT NOT NULL, owner_name TEXT NOT NULL,
      house_no TEXT, area TEXT, city TEXT NOT NULL, address TEXT, latitude REAL, longitude REAL, bore_dia REAL, pipe_dia REAL,
      total_depth REAL, water_level REAL, remarks TEXT, date TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      import_source TEXT, import_method TEXT, deleted_at TEXT);
    CREATE TABLE strata_layers (id TEXT PRIMARY KEY, borewell_id TEXT NOT NULL, start_depth REAL NOT NULL, end_depth REAL NOT NULL,
      material TEXT NOT NULL, color TEXT NOT NULL, pattern TEXT NOT NULL, remarks TEXT);
    CREATE TABLE pipe_assemblies (id TEXT PRIMARY KEY, borewell_id TEXT NOT NULL, start_depth REAL NOT NULL, end_depth REAL NOT NULL,
      pipe_type TEXT NOT NULL);
    CREATE TABLE photos (id TEXT PRIMARY KEY, borewell_id TEXT NOT NULL, file_path TEXT NOT NULL, capture_date TEXT);
    CREATE TABLE files (id TEXT PRIMARY KEY, borewell_id TEXT NOT NULL, excel_path TEXT, pdf_path TEXT);
    CREATE TABLE materials (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL, pattern TEXT NOT NULL, is_custom INTEGER NOT NULL DEFAULT 0);
  `);
  const bw = db.prepare(`INSERT INTO borewells (id, borewell_id, project, owner_name, area, city, latitude, longitude, bore_dia, pipe_dia,
    total_depth, water_level, remarks, date, created_at, updated_at, import_method, deleted_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  bw.run("b1", LEGACY.borewellId, "Default Project", LEGACY.owner, "Chowk", "Lucknow", null, null, 10, 6, 240, 116, "", "2025-02-01", "2025-02-01T00:00:00Z", "2025-02-01T00:00:00Z", "manual", null);
  bw.run("b2", "BW-OLD-002", "Zone 5", "Ravi Kumar", "Alambagh", "Lucknow", null, null, 8, 5, 200, 102, "", "2025-03-01", "2025-03-01T00:00:00Z", "2025-03-01T00:00:00Z", "manual", "2025-04-01T00:00:00Z");

  const layer = db.prepare("INSERT INTO strata_layers VALUES (?,?,?,?,?,?,?,?)");
  const names = ["Clay", "Kankar", "Clay", "Fine Sand", "medium sand", "Clay", LEGACY.unmatchedName, "Coarse Sand", "Clay", "Gravel", "Clay", "Coarse Sand"];
  names.forEach((name, i) => layer.run(`s${i}`, "b1", i * 20, i * 20 + 20, name, "#999999", "dots", ""));
  layer.run("s-bin", "b2", 0, 50, "Clay", "#8B6914", "lines", "");
  for (let i = 0; i < LEGACY.orphanLayers; i++) layer.run(`s-gone${i}`, "gone", 0, 10, "Clay", "#8B6914", "lines", "");

  const pipe = db.prepare("INSERT INTO pipe_assemblies VALUES (?,?,?,?,?)");
  [[0, 80, "plain"], [80, 140, "slotted"], [140, 200, "plain"], [200, 240, "slotted"]].forEach(([a, b, t], i) => pipe.run(`p${i}`, "b1", a, b, t));
  for (let i = 0; i < LEGACY.orphanPipes; i++) pipe.run(`p-gone${i}`, "gone", 0, 10, "plain");

  db.prepare("INSERT INTO materials VALUES (?,?,?,?,?)").run("m_clay", "Clay", "#8B6914", "lines", 0);
  db.close();
}

/**
 * An Excel drilling log written the way the field logs are: details down the first column beside
 * the layer rows, the soil repeated on every row of a thick layer, screens in one pipe column and
 * plain pipe in the next. Only known soil names.
 */
function drillingLog(file) {
  const rows = [["Example Drilling Co"], [null, null, "Streta Chart", null, null, "Lowering Assambly"], ["Site:"]];
  const side = ["Aliganj Test Site", "Sector H, Aliganj", "Lucknow.", null, "Water Level = 45 ft", 'Bore Dia = 10" / 200 ft', 'Tube Well = 6"/200 ft', "Pump Lowering = 120 ft", "Pump =  KSB 3C/20 , 2 HP"];
  const soil = ["Clay", "Clay", "Kankar", "Fine Sand", "Fine Sand", "Coarse Sand", "Clay", "Gravel", "Coarse Sand", "Coarse Sand"];
  soil.forEach((m, i) => rows.push([side[i] ?? null, (i + 1) * 20, null, m, i < 5 ? null : "Ribbed Screen", i < 5 ? "Plain pipe" : null, null, (i + 1) * 20]));
  rows.push([], ["Date : 5/9/2026"]);
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet(rows), "Sheet1");
  fs.writeFileSync(file, xlsx.write(wb, { type: "buffer", bookType: "xlsx" }));
}

/** Builds every test file in `work` and returns their paths (forward slashes, for page scripts). */
export function buildFixtures(work) {
  const fwd = (p) => p.split(path.sep).join("/");
  const legacyRoot = path.join(work, "roaming");
  fs.mkdirSync(path.join(legacyRoot, "StrataField"), { recursive: true });
  legacyDatabase(path.join(legacyRoot, "StrataField", "stratafield.db"));

  const files = path.join(work, "files");
  fs.mkdirSync(files, { recursive: true });
  const log = path.join(files, "Aliganj site log.xlsx");
  drillingLog(log);
  // A log laid out differently (From / To / Soil columns), which needs its columns chosen.
  const otherLog = path.join(files, "Chinhat other layout.xlsx");
  const wb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(wb, xlsx.utils.aoa_to_sheet([["Borewell at Chinhat"], ["From (ft)", "To (ft)", "Soil type"], [0, 30, "Clay"], [30, 90, "Fine Sand"], [90, 150, "Coarse Sand"]]), "Sheet1");
  fs.writeFileSync(otherLog, xlsx.write(wb, { type: "buffer", bookType: "xlsx" }));
  // One sheet with two borewells, one under the other, the first with a note beside a soil.
  const twoLogs = path.join(files, "Two wells.xlsx");
  const block = (site, area, rows) => [[null, null, "Streta Chart", null, null, "Lowering Assambly"], [`Site: ${site}`, "G. L.", '10"', "G. L.", null, '6"'], [area, ...rows[0]], ["Lucknow.", ...rows[1]], [null, ...rows[2]], [], []];
  const both = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(both, xlsx.utils.aoa_to_sheet([
    ...block("North Gate", "Station Road", [[40, "Clay", null, null, "Plain pipe", null, 40], [120, "Sand", "Good", "Ribbed Screen", null, null, 120], [150, "Clay", null, null, "Plain pipe", null, 150]]),
    ...block("South Gate", "Station Road", [[60, "Clay", null, null, "Plain pipe", null, 60], [180, "Gravel", null, "Ribbed Screen", null, null, 180], [220, "Clay", null, null, "Plain pipe", null, 220]]),
  ]), "Sheet1");
  fs.writeFileSync(twoLogs, xlsx.write(both, { type: "buffer", bookType: "xlsx" }));
  // A photo taken at 26.8947 N, 80.9450 E (the GPS position is saved inside the picture).
  const photo = path.join(files, "site-photo.jpg");
  fs.copyFileSync(path.join(repo, "e2e", "fixtures", "site-photo.jpg"), photo);
  const pdf = path.join(files, "site-notes.pdf");
  fs.writeFileSync(pdf, "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");

  // Two borewells recorded on the phone: one with GPS, a photo and a soil name this computer does not know.
  const phoneFile = path.join(files, "strata-field-2026-12-22.strata-field.json");
  const recorded = (id, borewell, more = {}) => ({ id, createdAt: "2026-12-22T10:00:00.000Z", status: "sent", borewell, accuracyM: null, strata: [], pipes: [], photos: [], ...more });
  fs.writeFileSync(phoneFile, JSON.stringify({ format: "strata-field", version: 1, records: [
    recorded("3f2b8c1e-5a4d-4e6f-8a7b-9c0d1e2f3a4b",
      { borewellId: "PHONE-1", ownerName: "Phone Owner", ownerPhone: "98390 12345", area: "Jankipuram", city: "Lucknow", date: "2026-12-20", latitude: 26.92, longitude: 80.94, locationSource: "gps", locationAccuracyM: 12, totalDepth: 90, waterLevel: 40, drillingMethod: "ROTARY" },
      { accuracyM: 12,
        strata: [{ startDepth: 0, endDepth: 30, material: "Clay", materialId: "clay" }, { startDepth: 30, endDepth: 90, material: "Site Sand", materialId: "custom-gone", waterBearing: true }],
        pipes: [{ startDepth: 0, endDepth: 90, pipeType: "plain", pipeSubtype: "PLAIN" }],
        photos: [{ name: "site.jpg", dataBase64: fs.readFileSync(photo).toString("base64") }] }),
    recorded("0b9d6c52-1c1f-4a55-9d0e-6a1f5b7c8d9e", { borewellId: "PHONE-2", ownerName: "No Layers Yet", city: "Lucknow", date: "2026-12-21" }),
  ] }));

  // Two the phone sent over Wi-Fi: they wait in the app's data folder, as the app itself writes them.
  // Made near the end of the test, as they show up on the Import screen by themselves.
  const waiting = path.join(work, "Strata", "from-phone");
  const arrive = (owner = "Wi-Fi Owner") => { fs.mkdirSync(waiting, { recursive: true }); for (const [id, borewellId] of [["7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d", "WIFI-1"], ["1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d", "WIFI-2"]]) {
    fs.writeFileSync(path.join(waiting, `${id}.json`), JSON.stringify({ format: "strata-field", version: 1, records: [
      recorded(id, { borewellId, ownerName: owner, city: "Lucknow", date: "2026-12-22", totalDepth: 50 }, { strata: [{ startDepth: 0, endDepth: 50, material: "Clay", materialId: "clay" }] }),
    ] }));
  } };

  return {
    waiting, arrive,
    dataDir: path.join(work, "Strata"),
    legacyRoot,
    log: fwd(log),
    otherLog: fwd(otherLog),
    twoLogs: fwd(twoLogs),
    phoneFile: fwd(phoneFile),
    photo: fwd(photo),
    pdf: fwd(pdf),
    saved: path.join(work, "saved"),
  };
}

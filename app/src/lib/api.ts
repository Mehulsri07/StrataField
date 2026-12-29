/**
 * Typed wrappers around the Rust commands in `app/src-tauri/src/commands.rs`.
 * Screens call these instead of `invoke` directly. Errors reject with a plain-language
 * message that can be shown to the user as-is.
 */
import { convertFileSrc, invoke as tauriInvoke, isTauri } from "@tauri-apps/api/core";
import type {
  Attachment, BackupInfo, Borewell, BorewellInput, BorewellListItem, BorewellRecord, ImportRequest,
  ImportResult, LegacyImportReport, Material, Photo, PipeSegment, Project, SearchFilters, Section,
  FieldRecord, StartupStatus, StrataLayer, WaterReading, Place, HistoryEntry,
} from "@strata/core";

export interface SecondCopy {
  /** The folder the user chose; null when backups are only on this computer. */
  folder: string | null;
  /** Local time, "YYYY-MM-DD HH:MM:SS". */
  lastCopiedAt: string | null;
  /** Why the last copy failed; null after a success. */
  lastError: string | null;
}

export interface OfflineMapStatus {
  installed: boolean;
  sizeBytes: number;
  /** Local time, "YYYY-MM-DD HH:MM:SS". */
  downloadedAt: string | null;
}

export interface AppInfo {
  name: string;
  version: string;
}

/** True when the screens run in a normal browser (design preview) instead of inside the app. */
export const isPreview = !isTauri();

/**
 * Calls a Rust command. In the browser preview, answers from sample data instead, so screens can be
 * reviewed without the app; commands the preview does not support reject with a clear message.
 */
async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isPreview) {
    try {
      return await tauriInvoke<T>(command, args);
    } catch (e) {
      // Kept in the log on this computer, for "Copy details for support".
      if (command !== "log_error") logError(command, e);
      throw e;
    }
  }
  const { previewCommand } = await import("./preview");
  return previewCommand<T>(command, args);
}

/** Writes a problem to the log on this computer (never fails, never sends anything anywhere). */
export function logError(source: string, error: unknown) {
  if (isPreview) return;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  tauriInvoke("log_error", { source, message }).catch(() => {});
}

export const api = {
  appInfo: () => invoke<AppInfo>("app_info"),
  startupStatus: () => invoke<StartupStatus>("startup_status"),
  /** Changes when another Strata app writes to the shared database. */
  dataVersion: () => invoke<number>("data_version"),

  borewells: {
    search: (filters: SearchFilters = {}) => invoke<BorewellListItem[]>("borewells_search", { filters }),
    get: (id: string) => invoke<BorewellRecord>("borewell_get", { id }),
    /** Saves the borewell with its layers and pipes in one go: all of it, or nothing. */
    create: (input: BorewellInput, strata: Partial<StrataLayer>[] = [], pipes: Partial<PipeSegment>[] = []) =>
      invoke<Borewell>("borewell_create", { input, strata, pipes }),
    /** Which of these ids are already here, the Recycle bin included. */
    exists: (ids: string[]) => invoke<string[]>("borewells_existing", { ids }),
    update: (id: string, input: BorewellInput) => invoke<Borewell>("borewell_update", { id, input }),
    /** Moves to the Recycle bin. */
    remove: (id: string) => invoke<void>("borewell_delete", { id }),
    restore: (id: string) => invoke<void>("borewell_restore", { id }),
    deletePermanently: (id: string) => invoke<void>("borewell_delete_permanently", { id }),
  },

  strata: {
    save: (borewellId: string, layers: Partial<StrataLayer>[]) => invoke<StrataLayer[]>("strata_save", { borewellId, layers }),
  },
  pipes: {
    save: (borewellId: string, pipes: Partial<PipeSegment>[]) => invoke<PipeSegment[]>("pipes_save", { borewellId, pipes }),
  },
  water: {
    add: (borewellId: string, reading: Partial<WaterReading>) => invoke<WaterReading>("water_reading_add", { borewellId, reading }),
    remove: (id: string) => invoke<void>("water_reading_delete", { id }),
  },

  materials: {
    list: () => invoke<Material[]>("materials_list"),
    create: (material: Material) => invoke<Material>("material_create", { material }),
    update: (material: Material) => invoke<Material>("material_update", { material }),
    remove: (id: string) => invoke<void>("material_delete", { id }),
  },
  projects: {
    list: () => invoke<Project[]>("projects_list"),
    /** Renames a zone; a name another zone already has merges the two. */
    rename: (id: string, name: string) => invoke<void>("project_rename", { id, name }),
  },

  attachments: {
    addPhoto: (borewellId: string, sourcePath: string, extra: { captureDate?: string; latitude?: number; longitude?: number; caption?: string } = {}) =>
      invoke<Photo>("photo_add", { borewellId, sourcePath, ...extra }),
    addFile: (borewellId: string, sourcePath: string) => invoke<Attachment>("file_add", { borewellId, sourcePath }),
    remove: (kind: "photo" | "file", id: string) => invoke<void>("attachment_remove", { kind, id }),
  },

  importExcel: (request: ImportRequest) => invoke<ImportResult>("import_save", { request }),

  soilNames: {
    /** Soil names on layers that are not linked to a soil type: [name, number of layers]. */
    unlinked: () => invoke<[string, number][]>("soil_names_unlinked"),
    link: (name: string, materialId: string) => invoke<number>("soil_name_link", { name, materialId }),
  },

  sections: {
    list: () => invoke<Section[]>("sections_list"),
    save: (section: Section) => invoke<Section>("section_save", { section }),
    remove: (id: string) => invoke<void>("section_delete", { id }),
  },

  backups: {
    list: () => invoke<BackupInfo[]>("backups_list"),
    create: () => invoke<BackupInfo>("backup_create"),
    /** Resolves with the safety backup taken before restoring. */
    restore: (path: string) => invoke<BackupInfo>("backup_restore", { path }),
    importFromOlderVersion: (path: string) => invoke<LegacyImportReport>("legacy_import", { path }),
    /** A second copy of every backup in a folder the user chose (USB drive, cloud folder). */
    secondCopy: {
      get: () => invoke<SecondCopy>("backup_second_copy_get"),
      /** `null` stops copying. Copies the newest backup straight away. */
      set: (folder: string | null) => invoke<SecondCopy>("backup_second_copy_set", { folder }),
      now: () => invoke<SecondCopy>("backup_second_copy_now"),
    },
    /** Opens the backups folder or the whole data folder in File Explorer. */
    openFolder: (which: "backups" | "data") => invoke<void>("open_folder", { which }),
  },

  settings: {
    get: <T>(key: string) => invoke<T | null>("setting_get", { key }),
    set: (key: string, value: unknown) => invoke<void>("setting_set", { key, value }),
  },

  /** Places matching what was typed, nearest Lucknow first. Needs internet; empty when nothing is found. */
  searchPlaces: (query: string) => invoke<Place[]>("place_search", { query }),

  /** The bytes of an Excel, CSV or phone file the user chose. */
  readSpreadsheet: (path: string) => invoke<ArrayBuffer>("read_spreadsheet", { path }),

  /** Versions, counts, backup status and recent errors, for "Copy details for support". */
  supportDetails: () => invoke<string>("support_details"),
  /** Opens the error log kept on this computer in Notepad. */
  openLog: () => invoke<void>("open_log"),
  /** The newest changes across all borewells, newest first. */
  recentHistory: (limit: number) => invoke<HistoryEntry[]>("history_recent", { limit }),

  /** Opens the getting-started guide installed with the app, in the web browser. */
  openGuide: () => invoke<void>("open_guide"),
  /** Opens the user manual (a PDF with pictures) installed with the app. */
  openManual: () => invoke<void>("open_guide", { manual: true }),

  /** The Lucknow map file for use without internet (downloaded from Settings). */
  offlineMap: {
    status: () => invoke<OfflineMapStatus>("offline_map_status"),
    /** Progress arrives as "offline-map-progress" events ({ received, total }). */
    download: () => invoke<OfflineMapStatus>("offline_map_download"),
    remove: () => invoke<void>("offline_map_remove"),
    read: (offset: number, length: number) => invoke<ArrayBuffer>("offline_map_read", { offset, length }),
  },

  /** The phone's read-only copy of every borewell. */
  phone: {
    /** On the computer: writes the copy to `path` (from a save dialog). */
    saveCopy: (path: string) => invoke<string>("phone_copy_save", { path }),
    /** On the phone: replaces this phone's copy with the file at `path`. */
    loadCopy: (path: string) => invoke<void>("phone_copy_load", { path }),
    /** On the phone: the version of a newer app, or null when this one is the newest. */
    updateCheck: () => invoke<string | null>("phone_update_check"),
    /** On the phone: downloads it ("phone-update-progress" events) and opens Android's installer. */
    updateInstall: () => invoke<void>("phone_update_install"),
    /** Whether this device is paired with the other one. */
    pairing: () => invoke<boolean>("pairing_status"),
    /** On the computer: makes a new code and resolves to its QR picture (SVG). The phone paired before stops working. */
    pairNew: () => invoke<string>("phone_pair_new"),
    /** On the phone: keeps the code scanned from the computer's screen. */
    pairWith: (code: string) => invoke<void>("phone_pair_with", { code }),
    /** On the phone: sends what was recorded here, then fetches the copy. */
    sync: () => invoke<{ sent: number; problems: string[]; borewellsInCopy: number; cleared: number }>("phone_sync"),
  },

  /** On the computer: borewells the phone sent over Wi-Fi that are not imported yet. */
  fromPhone: {
    /** One phone file for each borewell, oldest first. */
    list: () => invoke<string[]>("from_phone_list"),
    remove: (id: string) => invoke<void>("from_phone_remove", { id }),
    /** Runs `then` whenever the phone has sent something. Returns how to stop. */
    onArrival: (then: () => void) => {
      if (isPreview) return () => {};
      const stop = import("@tauri-apps/api/event").then((m) => m.listen("from-phone", then));
      return () => { void stop.then((off) => off()); };
    },
  },

  /** Borewells recorded on this phone that are not in its copy yet. */
  field: {
    /** Newest first. Photo contents are left out (""); `get` has them. */
    list: () => invoke<FieldRecord[]>("field_list"),
    get: (id: string) => invoke<FieldRecord>("field_get", { id }),
    save: (record: FieldRecord) => invoke<void>("field_save", { record }),
    /** Only for borewells that have not been sent. */
    remove: (id: string) => invoke<void>("field_delete", { id }),
    /** After saving them in a file for the computer. */
    markSent: (ids: string[]) => invoke<void>("field_mark_sent", { ids }),
    /** Deletes sent borewells that are now in the copy; resolves to their ids. */
    clearImported: (idsInCopy: string[]) => invoke<string[]>("field_clear_imported", { idsInCopy }),
  },

  /** Date and GPS position saved inside a photo (empty when the camera saved none). */
  photoMetadata: (path: string) =>
    invoke<{ captureDate: string | null; latitude: number | null; longitude: number | null }>("photo_metadata", { path }),
};

/** The end-to-end test stands in for the file and folder pickers, only in builds made for it. */
const testChooser = () =>
  import.meta.env.VITE_E2E === "1" ? (window as { __STRATA_TEST_CHOOSE__?: (title: string) => string[] }).__STRATA_TEST_CHOOSE__ : undefined;

/** Files on this computer: choosing, opening and showing them. */
export const files = {
  /** Asks the user to choose files. Resolves to their paths ([] if they cancel). */
  async choose(options: { title: string; multiple?: boolean; filters?: { name: string; extensions: string[] }[] }): Promise<string[]> {
    const testPick = testChooser();
    if (testPick) return testPick(options.title);
    if (isPreview) throw new Error("Choosing files works in the StrataField app, not in the browser preview.");
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ title: options.title, multiple: options.multiple ?? false, filters: options.filters, directory: false });
    if (!picked) return [];
    return Array.isArray(picked) ? picked : [picked];
  },
  /** Asks the user to choose a folder. Resolves to its path, or null if they cancel. */
  async chooseFolder(title: string): Promise<string | null> {
    const testPick = testChooser();
    if (testPick) return testPick(title)[0] ?? null;
    if (isPreview) throw new Error("Choosing folders works in the StrataField app, not in the browser preview.");
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ title, directory: true, multiple: false });
    return typeof picked === "string" ? picked : null;
  },
  /** Opens a stored file (PDF, Excel…) in its usual program. */
  async open(path: string): Promise<void> {
    if (isPreview) throw new Error("Opening files works in the StrataField app, not in the browser preview.");
    const { openPath } = await import("@tauri-apps/plugin-opener");
    await openPath(path);
  },
  /** URL for showing a stored photo in the app. */
  src: (path: string) => (isPreview ? "" : convertFileSrc(path)),
  photoFilters: [{ name: "Photos", extensions: ["jpg", "jpeg", "png", "heic", "webp"] }],
  documentFilters: [{ name: "Documents", extensions: ["pdf", "xlsx", "xls", "xlsm", "csv", "doc", "docx"] }],
  importFilters: [{ name: "Drilling logs and phone files", extensions: ["xlsx", "xls", "xlsm", "csv", "json"] }],
};

# StrataField on the phone — design

Date: 2026-12-21 · Status: approved by the user, ready for planning

## Why

StrataField's one user (the DWO owner, the user's father) records borewells on paper while he is at the
drilling site, and the records are typed or photographed into the PC version later. Around 500 paper
logs exist and none of them has a GPS position, which is why most borewells in the app have no location.

He wants the app on his Android phone so that **on site** he can:

1. record the new borewell straight into the app as it is drilled: strata chart, pipe, owner, address,
   and the exact position from the phone's GPS;
2. look up any borewell already in the app, for example when a customer calls or to see what nearby
   wells hit before drilling.

Back **at home** the new borewells go to the PC, which stays the main record (history, backups,
reports, cross-sections). The phone is a field notebook with a read-only reference copy.

Success: a borewell recorded on site reaches the PC with its layers, pipe and exact location without
being typed twice, and on site he can find any older borewell in seconds without internet.

## Goals

- An Android build of StrataField (the same app, not a separate product).
- On the phone, **read-only lookup** of every borewell on the PC: search (owner, area, phone number,
  ID), the map, and each borewell's page with its drawing, layers, pipe and water readings.
- On the phone, **New borewell**: the same details as the PC form, a one-tap GPS position, layers and
  pipe entered row by row, and photos from the camera. Saved borewells wait in a **"Not sent yet"**
  list, where they can still be edited or deleted.
- Works fully **offline on site** (lookup, map, recording).
- At home, one button, **Sync with PC**, that (1) sends the phone's new borewells to the PC and
  (2) brings back a fresh read-only copy of everything.

## Non-goals

- Editing or deleting borewells that came from the PC on the phone. Corrections are made on the PC.
- Sync over the internet, or when the phone and PC are on different networks. The user confirmed
  that the transfer happens at home.
- iPhone. The phone is Android.
- Cross-sections, Import, Export, PDF reports, backups, the Recycle bin, Activity and Settings beyond
  pairing and the offline map: these stay on the PC.
- Several users or several phones.

## Anti-goals (a failure even if it works)

- A borewell recorded on the phone is lost: deleted from the phone before the PC has it, or overwritten.
- Something on the home network other than his paired phone can put borewells into the PC.
- New borewells enter the PC's records without the checks an Excel import gets (unknown soil
  names, gaps and overlaps in layers, duplicates).
- The PC version gets worse or harder to use because of the phone work.
- He has to manage accounts, servers or subscriptions.

## Constraints

- **Framework:** the app is Tauri 2 with a React UI (`app/`) and a Rust database layer on SQLite
  (`core/db`, rusqlite with `bundled`). Tauri 2 and bundled SQLite both build for Android; there is
  no Android project in the repo yet.
- **Screens are built for a laptop** (sidebar, wide tables, two-column forms). Phone layouts are the
  largest single piece of work.
- **Desktop-only plugins:** the updater and process plugins don't apply on Android. The phone app is
  installed and updated from an APK, see "Left to the builder".
- **File guard** (`app/src-tauri/src/guard.rs`): commands only read files the user chose in the app's
  own dialogs. Whatever receives files from the phone must keep this guarantee: it accepts only
  what comes from the paired phone, and only the expected kinds of file.
- **Offline map:** the city map is a PMTiles file downloaded once from the project's releases
  (`app/src-tauri/src/offline_map.rs`). The phone needs the same file to show the map offline.
- **Shared database:** StrataVision reads the PC database read-only and pins StrataField releases.
  Any schema change needs the usual migration and release handling (see README, Roadmap).
- **Repo rules:** each step is its own branch and PR into `main`. Commits carry no Claude
  attribution lines. Releases are batched, so this work doesn't trigger a release per merge.

## Approaches considered

1. **Two-way sync through his Google Drive.** Both devices edit everything, and changes travel
   through a folder in his Google account, from anywhere. Rejected: he doesn't edit old borewells on
   the phone, and the transfer happens at home. Two-way merging, Google sign-in and app registration
   would be cost with no benefit.
2. **Private network app (Tailscale) + Wi-Fi sync.** Rejected for the same reason, plus a third app
   on both devices and the PC having to be on.
3. **Own server / hosted database.** Rejected: running costs, data off his devices, far beyond one
   user with two devices.
4. **Chosen: one-way at home.** New borewells go phone → PC through the PC's existing Import review.
   A read-only copy of everything goes PC → phone. Over the home Wi-Fi, with a file fallback
   (WhatsApp / USB). Nothing can clash, because no record is edited on both sides.

## The design

### Phone screens

- Bottom bar instead of the sidebar: **Borewells**, **Map**, **New**, **More**.
- **Borewells:** search box (owner, area, phone, ID) and a list of cards (ID, owner, area, depth,
  water level, a small layer strip). A **"Not sent yet (N)"** section sits at the top when there are any.
- **Borewell page (read-only):** the same content as the PC page, stacked into one column: details,
  owner (phone number taps to call), the drawing, layers, pipe and water readings. No edit buttons.
- **Map:** the PC map with the offline city map. Tapping a pin opens its card.
- **New borewell:** a stepped form like the PC's, one column. The **Location** step offers
  **Use my position** (phone GPS, with the accuracy shown) as well as picking on the map. Layers and
  pipe are added one row at a time with the existing soil and pipe names. Photos come from the camera
  or the gallery. **Save** puts it in "Not sent yet".
- **More:** Sync with PC, pairing, offline map download, app version.
- Copy follows the app's plain-language style (see `CHANGELOG.md` and the existing screens).

### Sync with PC

- **Pairing (once):** on the PC, **Settings → Phone** shows a QR code. The phone scans it and stores
  the PC's address and a secret. From then on the PC accepts transfers only from that phone. Pairing
  again replaces the old phone.
- **Sync with PC** (phone, More tab), while StrataField is open on the PC and both are on the same Wi-Fi:
  1. The phone sends every borewell in "Not sent yet", photos included.
  2. The PC adds them to its **Import** screen as rows to check, the same review as Excel files:
     the anomaly notes, unknown soil names, the location already filled in. A duplicate warning is
     added if it exists by then; the Import screen is where it belongs. Nothing enters the records
     until he presses Import.
  3. The PC sends back a fresh read-only copy of all borewells, which replaces the phone's copy.
  4. Nothing is lost between sending and importing (anti-goal: never lose a field record). Two
     guards, both my calls, and neither needs a database change:
     - **On the PC:** every borewell received from the phone is saved as a file in a "From the phone"
       folder in the app's data folder **before** the PC confirms it. The Import screen lists these
       whenever it opens, so they survive closing the app. A received borewell can only leave that
       list by being imported, or by being removed deliberately with a confirmation.
     - **On the phone:** a sent borewell moves from "Not sent yet" to **"Sent, waiting for import"**,
       stays on the phone, and is cleared only when it appears in the read-only copy from the PC
       (matched by its permanent ID, below).
- **Permanent ID:** every borewell made on the phone gets a permanent unique ID when it's created,
  which travels with it. The PC uses it to recognise a borewell it has already received or imported
  (from Wi-Fi sync or a shared file). It **flags** it on the Import screen as already received or
  imported, the same way as other duplicates, and never imports it silently a second time (my call).
- **How it's labelled on the PC** (my call, no schema change): phone borewells are imported with
  `import_method = 'manual'`, since he entered them by hand. The received file is kept under the
  borewell's **Files**, the way an Excel workbook is now, and the history notes "Recorded on the
  phone".
- If the PC isn't reachable, the phone says so plainly ("Open StrataField on the computer and make
  sure both are on the same Wi-Fi") and offers the fallback.
- **Fallback:** **Share as file** sends the unsent borewells as one file (WhatsApp, USB, email).
  The PC's Import screen opens that file like an Excel log, with the same review. Shared borewells
  move to "Sent, waiting for import" like synced ones and clear the same way: when they appear in
  the read-only copy. Sharing or syncing the same borewell twice is caught by its permanent ID.
- **The read-only copy** holds borewells, layers, pipe, water readings, owners and locations, but
  **no photos or attached files** (my call, to keep it small; photos stay on the PC). It replaces the
  previous copy completely, and borewells moved to the Recycle bin on the PC drop out of it.

## Decided by the user

- Android, the full app on phone and PC, one user.
- The phone is used on site to record new strata charts. They go to the PC at home.
- The phone also holds a read-only copy of everything, for lookup.
- Transfer at home over Wi-Fi is fine. Sync from anywhere isn't needed.
- No app lock of its own: the phone's screen lock is enough.
- Still to confirm before testing step 1: the phone's model, Android version and free storage. The
  app needs Android 8 or later (Tauri 2 does not start on Android 7), and room for the offline map and the read-only copy.

## Calls I made (the user can override)

- Copy excludes photos and attached files.
- Cross-sections, import, export, reports and backups are PC only.
- New borewells from the phone go through the PC's Import review rather than straight into the records.
- Sync works only while StrataField is open on the PC.
- One-time QR pairing, so only his phone can send to the PC.
- WhatsApp / USB file fallback.
- Received borewells kept as files in a "From the phone" folder on the PC until imported; the phone
  keeps sent borewells until they appear in its copy.
- A permanent ID on each phone borewell; repeats are flagged, never imported twice.
- Phone borewells imported as `manual`, with the received file under Files. No schema change.

## Order of work

Each step is its own branch and PR into `main`:

1. **Android build:** the app builds and runs on Android with its current screens. Desktop-only
   plugins are disabled there. The phone opens its own local database.
2. **Phone read-only screens:** layouts for the list, borewell page and map, the offline map
   download, and lookup working from a copy put on the phone by hand for testing.
3. **New borewell on the phone:** form, GPS, camera, the "Not sent yet" list, and Share as file.
   The PC's Import screen accepts that file.
4. **Pairing and Sync with PC:** QR pairing, the transfer both ways, and the confirm-before-clear rule.

## Left to the builder

- How the read-only copy is made and stored (for example a snapshot of the PC database through the
  existing backup code, with photo and file rows stripped) and how the phone switches to a new one safely.
- The file format for phone → PC, as long as it carries everything the form holds (photos and GPS
  included) and the Import screen can review it.
- How the PC listens on the home network while it's open (port, discovery, encryption over the
  pairing secret), within the file-guard and pairing rules above.
- How the phone gets the offline map (its own download from Settings, or from the PC at sync).
- How the APK is built, signed and installed/updated on the phone (sideloaded; Play Store not needed).
- Exact phone layouts, following the existing design language.

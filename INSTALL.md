# Installing StrataField

For people who will use StrataField on their computer or phone.

## What you need

- A Windows 10 or Windows 11 computer.
- Internet for the first install only if the computer has never had Microsoft Edge updates
  (almost every Windows 10 and 11 computer already has what StrataField needs).

## Install

1. Download **StrataField_x.y.z_x64-setup.exe** (your administrator or the project's GitHub
   Releases page gives you this file).
2. Double-click it.
3. If Windows shows **"Windows protected your PC"**, choose **More info**, then **Run anyway**.
   Windows shows this for new programs that are not yet signed. It is expected.
4. Follow the installer. It does not ask for an administrator password; StrataField is installed
   just for you.
5. Open **StrataField** from the Start menu. **Getting started with StrataField**, a short guide
   you can print, and the **StrataField User Manual**, a PDF with pictures of every screen, are in
   the Start menu too, and in the app under Settings & backup → Map & app.

## The first time it opens

If this computer had the older StrataField, your borewells are brought over automatically and a
message says how many. The older app's file is only read, never changed.

## Where your data is

Your borewells, photos and files are kept in `%APPDATA%\Strata` (Settings & backup shows the exact
folder and has a button to open it). StrataField makes a backup every day by itself and keeps the
last 10. To protect against the computer failing, choose a USB drive or cloud folder under
**Settings & backup → Backups → A second copy**: every backup is then copied there too.

## Updating

StrataField checks for a newer version once a day. When there is one, choose **Install and
restart**; you can also use **Settings & backup → Map & app → Check for updates**. Your data stays as it
is, and a backup is made before anything is upgraded. (Copies from version 1.0.0 need the newer
installer run once by hand; after that, updates are automatic.)

## On the phone

1. On the phone, open the project's GitHub Releases page and download **StrataField_x.y.z.apk**
   (a 64-bit phone with Android 8 or later).
2. Open the downloaded file. If the phone says it may not install apps from there, choose
   **Settings**, allow it, and go back.
3. Choose **Install**. If Google Play Protect wants to scan the app first, choose **Scan app**, then
   install it. It asks this for apps that are not from the Play Store, sometimes for an update too.

After that the phone app updates itself: when it says a newer version is available, choose
**Update**, then **Update** again when Android asks. You can also look under **More → Check for
updates**. The borewells on the phone stay.

If the phone has a StrataField from before 1.1.0, Android may refuse the new one. Then **sync with
the computer first**, uninstall the old app, install the new one and pair it again. Uninstalling
removes borewells that were not sent to the computer.

## Using it without internet

Everything works without internet except looking up an address. To see streets on the map without
internet, download the map once: **Settings & backup → Map & app → Download the Lucknow map** (about 6 MB).

## Uninstalling

Use **Settings → Apps → StrataField → Uninstall**. The app is removed but **your data is kept** in
`%APPDATA%\Strata`, so reinstalling brings everything back. To remove the data too, delete that
folder yourself after making a copy you are sure you do not need.

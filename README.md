# Cestovník

A personal travel diary on **Mapy.com** maps: mark the places you've been,
add notes and full-size photos, and keep a list of places you want to visit.
Czech and English.

It's a web app (PWA). Open it in Safari on the iPhone, tap **Share › Add to Home
Screen**, and it runs full screen like a normal app. There's no server and no
account: everything is stored on the phone.

## Setup

1. Get a free API key at [developer.mapy.com](https://developer.mapy.com)
   (My Account › Projects and API keys). Restrict it to this site's address.
2. Open the app, tap the gear button, and paste the key. It's stored only on
   the phone, never in this repository.

## Offline map

`.github/workflows/pages.yml` deploys the site to GitHub Pages together with
an OpenStreetMap vector map of Czechia (Protomaps basemap, zoom 0–13, about
500 MB) in 8 MB pieces under `offline/`. The map is rebuilt monthly and
cached between deploys. Settings › Offline map downloads it to the phone; the
app switches to it automatically without signal. Repository setting needed
once: **Settings › Pages › Source: GitHub Actions**.

## iOS app

The same code also ships as an iOS app built with [Capacitor](https://capacitorjs.com)
(project in `ios/`, config in `capacitor.config.json`). No Mac is needed:
`.github/workflows/ios.yml` builds it on a GitHub-hosted Mac.

- Every push or pull request that touches the app builds it for the iOS
  Simulator, launches it, and saves a screenshot as a workflow artifact.
- A tag `ios-vX.Y.Z` (or *Run workflow › Upload to TestFlight*) runs the same
  test and, if it passes, uploads a signed release to TestFlight, all on one Mac.
  The secrets it needs are listed at the top of the workflow.

Locally (Node 24+): `npm ci`, then `npm run sync` copies the web files into
`www/` and the Xcode project. Code that differs between the web app and the
iOS app lives in `js/native.js`.

## Develop

No build step. Serve the folder and open it:

```bash
python3 -m http.server 8000
```

Bump `VERSION` in `sw.js` whenever a cached file changes, so phones pick up
the new version.

## Layout

| Path | What |
|---|---|
| `index.html`, `manifest.webmanifest` | App entry and home-screen metadata |
| `js/app.js` | Startup, buttons, sheets |
| `js/map.js` | Leaflet map, Mapy.com layers, my location |
| `js/diary.js` | Pins, place detail and editor, photo viewer, list, search |
| `js/store.js` | IndexedDB: places and photos (the only storage module); in the installed app original photos are files |
| `js/files.js` | Installed app only: photo files, photo picker, share sheet, map file (native `DiaryFiles` plugin) |
| `js/photos.js` | Photo import: original kept, thumbnail, EXIF date and GPS |
| `js/album.js` | Installed app only: import of a whole album (asks for access to the photo library) |
| `js/shared.js` | Installed app only: what to do with photos sent from the share menu |
| `js/backup.js`, `js/zip.js` | Backup to .zip (one file in the app, parts in the browser) and restore |
| `js/stats.js` | Travel stats |
| `js/geo.js` | Mapy.com search and reverse geocoding; places Mapy.com doesn't know are looked up in OpenStreetMap through [Photon](https://photon.komoot.io) (only the search text and a rough map position are sent) |
| `js/settings.js` | Settings in localStorage |
| `js/guide.js`, `guide.html` | User guide: in the app (Settings) and as a page to send to people, with how to install |
| `js/i18n.js` | Czech and English strings |
| `js/offline.js` | Offline map download (IndexedDB, or a file in the installed app) and PMTiles layer |
| `js/native.js` | What differs in the iOS app (site URLs, native plugins) |
| `js/debuglog.js` | Error log shown in Settings › Diagnostics |
| `ios/`, `capacitor.config.json` | iOS app (Capacitor); `ios/App/App/DiaryFilesPlugin.swift` is the app's own plugin |
| `ios/App/Share/`, `ios/App/Shared/` | "Cestovník" in the iPhone's share menu, and the inbox it shares with the app |
| `ios/ci/selftest.js` | Test run inside the app in the simulator by CI |
| `sw.js` | Offline copy of the app itself (map tiles are not cached: Mapy.com terms forbid it) |
| `icons/` | `logo.svg` is the logo's master; the PNGs here, the iOS `AppIcon` and the iOS `Splash` images are drawn from it |
| `vendor/` | Leaflet 1.9.4, pmtiles, protomaps-leaflet |

Map data © Seznam.cz a.s. and others, © OpenStreetMap contributors.

## License

Cestovník is free software, released under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0).
You may use, study, change and share it. If you distribute a changed version, or run one as a
network service, you must publish its source code under the same licence.

The name "Cestovník" and its logo are not covered by this licence. Forks must use a different name and icon.

Third-party code in `vendor/` keeps its own licence: Leaflet (BSD-2-Clause), pmtiles and protomaps-leaflet (BSD-3-Clause).

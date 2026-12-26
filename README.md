# Glucose Notes

A small, private app for parents who check their baby's blood glucose at home: log a reading in seconds, see the trend, and show the doctor a clear report.

**Open the app:** https://githubdev99.github.io/glucose-notes/

<p align="center">
  <img src="docs/demo.gif" width="320" alt="Demo: logging a reading, charts, growth, report preview and languages">
  <br><sub>Made-up demo data</sub>
</p>

## What it does
- Log glucose readings (mg/dL) with feed context and notes
- Charts with your own target range, averages by time of day
- Weight and length against the WHO Child Growth Standards (birth to 2 years, boys and girls, corrected age for preterm babies)
- Doctor report with a preview before you save it as PDF, Excel (CSV) or text
- English, Bahasa Indonesia, Bahasa Melayu, Español, Português
- Works offline. No tracking. Data stays on your device unless you turn on [family sync](#family-sync) with your own server (the desktop app only contacts GitHub to look for a new version)

## Install
| Device | How |
| --- | --- |
| iPhone / iPad | Open the link in Safari, tap Share, then **Add to Home Screen** |
| Android | Open the link in Chrome, open the menu, then **Install app** |
| Mac / Windows | Download the installer from [Releases](https://github.com/githubdev99/glucose-notes/releases/latest), or open the link in Chrome or Edge and use **Install** |

Updates: the web version updates itself when opened online. The desktop app checks GitHub Releases at start and offers an **Update** button. The Mac and Windows installers are not signed with an Apple or Microsoft certificate, so the first install asks for confirmation (Mac: System Settings > Privacy & Security > Open Anyway; Windows: More info > Run anyway).

Moving to another device: **Settings > Save backup**, send the file, then **Import backup**. Records are merged without duplicates. There is no automatic sync, so keep a backup.

## Family sync
Optional. Phones in one family share records automatically through **your own** free Cloudflare account. Data is encrypted on the device with the family code, so the server cannot read it.

Set up the server once (needs Node.js and a free [Cloudflare account](https://dash.cloudflare.com/sign-up)):
```bash
git clone https://github.com/githubdev99/glucose-notes && cd glucose-notes/server
npx wrangler login
npx wrangler d1 create glucose-notes-sync        # copy the database_id it prints into wrangler.toml
npx wrangler d1 execute glucose-notes-sync --remote --file schema.sql
npx wrangler deploy                              # prints your https://….workers.dev address
```
In the app: **Settings > Family sync**, enter that address and turn sync on. Send the family message to the second phone and paste it there.

Keep the family code. Without it the online copy cannot be opened; anyone who has it can read and change the records. If you host the web app on your own domain, add it to `ORIGINS` in `server/worker.js`.

## Important
This is a record keeper, not a medical device. Home meters are for screening only. Always follow your doctor's plan, and in an emergency call your local emergency number.

Growth z-scores use WHO standards; category names follow Indonesian Ministry of Health Regulation No. 2 of 2020. Translations other than English and Indonesian have not been reviewed by a native speaker: corrections are welcome.

## Development
```bash
npm install
npm test
npm run web          # http://localhost:4173
npx tauri build      # desktop app (updater signing needs TAURI_SIGNING_PRIVATE_KEY, or set createUpdaterArtifacts to false)
```
Release: raise the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push a `v*` tag.
```bash
git tag v1.2.0 && git push origin v1.2.0
```
Plain HTML, CSS and JavaScript in `src/`, wrapped with [Tauri](https://tauri.app). All text is in `src/i18n.js`.

## License
MIT

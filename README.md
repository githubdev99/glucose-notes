# Glucose Notes

A small, private app for parents who check their baby's blood glucose at home: log a reading in seconds, see the trend, and show the doctor a clear report.

**Open the app:** https://githubdev99.github.io/glucose-notes/

## What it does
- Log glucose readings (mg/dL) with feed context and notes
- Charts with your own target range, averages by time of day
- Weight and length against the WHO Child Growth Standards (birth to 2 years, boys and girls, corrected age for preterm babies)
- Doctor report with a preview before you save it as PDF, Excel (CSV) or text
- English, Bahasa Indonesia, Bahasa Melayu, Español, Português
- Works offline. No account, no server, no tracking: data stays on your device

## Install
| Device | How |
| --- | --- |
| iPhone / iPad | Open the link in Safari, tap Share, then **Add to Home Screen** |
| Android | Open the link in Chrome, open the menu, then **Install app** |
| Mac / Windows | Open the link in Chrome or Edge and use **Install**, or build the desktop app below |

Moving to another device: **Settings > Save backup**, send the file, then **Import backup**. Records are merged without duplicates. There is no automatic sync, so keep a backup.

## Important
This is a record keeper, not a medical device. Home meters are for screening only. Always follow your doctor's plan, and in an emergency call your local emergency number.

Growth z-scores use WHO standards; category names follow Indonesian Ministry of Health Regulation No. 2 of 2020. Translations other than English and Indonesian have not been reviewed by a native speaker: corrections are welcome.

## Development
```bash
npm install
npm test
npm run web          # http://localhost:4173
npx tauri build      # desktop app
```
Plain HTML, CSS and JavaScript in `src/`, wrapped with [Tauri](https://tauri.app). All text is in `src/i18n.js`.

## License
MIT

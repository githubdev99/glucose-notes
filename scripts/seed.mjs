// Turns hand-written notes in data/notes.txt (first line: profile JSON) into a backup file the app can import.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseNotes, DEFAULT_SETTINGS } from '../src/logic.js';

const [profile, ...lines] = readFileSync('data/notes.txt', 'utf8').split('\n');
const { entries, failed } = parseNotes(lines.join('\n'));
if (failed.length) throw new Error(`Could not read: ${failed.join(' | ')}`);
const doc = { version: 1, profile: JSON.parse(profile), settings: DEFAULT_SETTINGS, entries };
writeFileSync('data/backup.json', JSON.stringify(doc, null, 1));
console.log(`${entries.length} readings`);

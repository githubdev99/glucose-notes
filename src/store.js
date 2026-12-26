// Where the data lives: a JSON file in the installed app, localStorage in the browser.
import { DEFAULT_SETTINGS, readBackup } from './logic.js';
import { t } from './i18n.js';

const KEY = 'glucose-notes';
export const tauri = window.__TAURI__?.core;

export const emptyDoc = () => ({
  version: 1,
  profile: { name: '', dob: '', sex: '' },
  settings: { ...DEFAULT_SETTINGS },
  entries: [],
  measures: [],
});

const complete = (doc) => ({
  ...doc,
  measures: doc.measures ?? [],
  profile: { ...emptyDoc().profile, ...doc.profile },
  settings: { ...DEFAULT_SETTINGS, ...doc.settings },
});

export async function load() {
  const text = tauri ? await tauri.invoke('load_data') : localStorage.getItem(KEY);
  // A damaged file must never be replaced by an empty one, so let the error surface.
  return text ? complete(readBackup(text)) : emptyDoc();
}

export async function save(doc) {
  const text = JSON.stringify(doc);
  if (tauri) await tauri.invoke('save_data', { text });
  else localStorage.setItem(KEY, text);
}

export async function exportFile(name, text, type) {
  if (tauri) return t('savedAt', { path: await tauri.invoke('export_file', { name, text }) });
  const file = new File([text], name, { type });
  const touch = matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return t('shared');
    } catch (e) {
      if (e.name === 'AbortError') return t('cancelled');
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return t('downloaded', { name });
}

// Desktop app only: the web version updates itself when it is opened.
export const checkUpdate = async () => (tauri ? tauri.invoke('check_update') : null);
export const installUpdate = () => tauri.invoke('install_update');

export async function printPage() {
  if (tauri) await tauri.invoke('print_window');
  else window.print();
}

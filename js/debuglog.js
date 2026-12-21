// Keeps the last errors and warnings so they can be read inside the app.
// The iOS app has no developer console without a Mac, so Settings shows this
// log and can copy it. Nothing is sent anywhere.

const KEY = 'debugLog';
const MAX = 200;

let entries = [];
try { entries = JSON.parse(localStorage.getItem(KEY)) || []; } catch { entries = []; }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(entries)); } catch { /* storage full: keep in memory */ }
  }, 500);
}

function text(v) {
  if (v instanceof Error) return `${v.name}: ${v.message}${v.stack ? `\n${v.stack}` : ''}`;
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function add(level, args) {
  const msg = args.map(text).join(' ').slice(0, 2000);
  entries.push(`${new Date().toISOString()} ${level} ${msg}`);
  if (entries.length > MAX) entries = entries.slice(-MAX);
  save();
}

for (const level of ['error', 'warn']) {
  const orig = console[level].bind(console);
  console[level] = (...args) => { add(level.toUpperCase(), args); orig(...args); };
}
window.addEventListener('error', (e) => add('ERROR', [e.error || `${e.message} (${e.filename}:${e.lineno})`]));
window.addEventListener('unhandledrejection', (e) => add('REJECT', [e.reason]));

add('START', [navigator.userAgent]);

export function debugLog() { return entries.join('\n'); }
export function clearDebugLog() { entries = []; save(); }

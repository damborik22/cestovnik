// Keeps the last errors and warnings so they can be read inside the app.
// The iOS app has no developer console without a Mac, so Settings shows this
// log and can copy it. Nothing is sent anywhere.

const KEY = 'debugLog';
const MAX = 200;

let entries = [];
try { entries = JSON.parse(localStorage.getItem(KEY)) || []; } catch { entries = []; }

let saveTimer = null;
function flush() {
  try { localStorage.setItem(KEY, JSON.stringify(entries)); } catch { /* storage full: keep in memory */ }
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 500);
}
window.addEventListener('pagehide', flush);
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

function text(v) {
  if (v instanceof Error) return `${v.name}: ${v.message}${v.stack ? `\n${v.stack}` : ''}`;
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

// Never keep the Mapy.com key, even if a URL with it ends up in a message.
function redact(msg) {
  let out = msg.replace(/apikey=[^&\s"']+/gi, 'apikey=***');
  try {
    const key = JSON.parse(localStorage.getItem('settings') || '{}').mapyKey;
    if (key && key.length > 8) out = out.split(key).join('***');
  } catch { /* no settings yet */ }
  return out;
}

function add(level, args) {
  const msg = redact(args.map(text).join(' ')).slice(0, 2000);
  entries.push(`${new Date().toISOString()} ${level} ${msg}`);
  if (entries.length > MAX) entries = entries.slice(-MAX);
  // errors are written at once: the one just before a crash matters most
  if (level === 'ERROR' || level === 'REJECT') { clearTimeout(saveTimer); saveTimer = null; flush(); } else save();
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

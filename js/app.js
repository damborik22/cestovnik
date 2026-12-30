// Cestovník entry point: wires up the map, buttons, sheets and the service worker.
import { debugLog, clearDebugLog } from './debuglog.js'; // first, so it sees every error
import { isNative } from './native.js';
import { applyI18n, getLang, setLang, t } from './i18n.js';
import { settings, saveSettings } from './settings.js';
import { initMap, applyTiles, locate, MAPSETS, layerLabel, currentMapset } from './map.js';
import { hasFiles, usedBytes, pickBackups } from './files.js';
import { moveOriginalsToFiles, saveCopy, allPlaces } from './store.js';
import { CATEGORIES, isCatOn, switchCat, catLabel, catStyle, catIcon } from './categories.js';
import { initDiary, categorySwitched, rerender, reload, checkPhotos } from './diary.js';
import { initBulk } from './bulk.js';
import { initUnplaced } from './unplaced.js';
import { initAlbum } from './album.js';
import { initShared } from './shared.js';
import { renderGuide } from './guide.js';
import { offlineReady, status as offlineStatus, download as downloadMap, cancelDownload, downloading, deleteOfflineMap, moveMapToFile } from './offline.js';
import { prepareBackup, restoreBackup, shareFile, dropPart, lastBackup, markBackedUp, backupOverdue } from './backup.js';

export const APP_VERSION = '0.19.0';

const $ = (sel) => document.querySelector(sel);

const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

// In the home-screen app iOS reports a viewport that is short by the status
// bar height, leaving a black strip at the bottom. The screen height is right.
function fitScreen() {
  if (!standalone || isNative) return; // the iOS app gets the right height
  const h = window.matchMedia('(orientation: portrait)').matches
    ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  document.documentElement.style.setProperty('--app-h', `${h}px`);
}
fitScreen();
window.addEventListener('resize', fitScreen);

/* ---------------- banner ---------------- */

let bannerTimer = null;
function banner(text, ms = 0) {
  const el = $('#banner');
  clearTimeout(bannerTimer);
  if (!text) { el.classList.add('hidden'); return; }
  el.textContent = text;
  el.classList.remove('hidden');
  if (ms) bannerTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

/* ---------------- sheets ---------------- */

function openSheet(id) { $(id).classList.remove('hidden'); }
function closeSheets() { document.querySelectorAll('.sheet').forEach((s) => s.classList.add('hidden')); }

document.querySelectorAll('.sheet').forEach((sheet) => {
  // tap on the dimmed background closes the sheet
  // the editor only closes with its buttons, so a stray tap can't lose a draft
  // (or stop a backup)
  sheet.addEventListener('click', (e) => { if (e.target === sheet && !['sheet-edit', 'sheet-bulk', 'sheet-unplaced', 'sheet-album', 'sheet-shared', 'sheet-near', 'sheet-backup'].includes(sheet.id)) closeSheets(); });
  sheet.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheets));
});

/* ---------------- map style ---------------- */

function renderLayerOptions() {
  const box = $('#layer-options');
  box.innerHTML = '';
  const sets = [...(settings.mapyKey ? MAPSETS : ['osm']), ...(offlineReady() ? ['offline'] : [])];
  for (const m of sets) {
    const b = document.createElement('button');
    b.className = 'option' + (currentMapset() === m ? ' active' : '');
    b.textContent = layerLabel(m);
    b.addEventListener('click', () => {
      if (m !== 'osm') saveSettings({ mapset: m });
      applyTiles();
      closeSheets();
    });
    box.appendChild(b);
  }
  if (!settings.mapyKey) {
    const p = document.createElement('p');
    p.className = 'hint';
    p.textContent = t('no_key');
    box.appendChild(p);
  }
}

/* ---------------- settings ---------------- */

function formatBytes(n) {
  if (!n && n !== 0) return '?';
  const u = ['B', 'kB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

async function renderStorageInfo() {
  const el = $('#storage-info');
  const lines = [];
  try {
    if (isNative) {
      lines.push(t('storage_app'));
    } else {
      const persisted = await navigator.storage?.persisted?.();
      lines.push(persisted ? t('storage_persistent') : t('storage_best_effort'));
    }
    if (hasFiles) {
      lines.push(t('storage_files', formatBytes(await usedBytes())));
      el.textContent = lines.join(' · ');
      return;
    }
    const est = await navigator.storage?.estimate?.();
    if (est) lines.push(t('storage_used', formatBytes(est.usage), formatBytes(est.quota)));
  } catch { /* not supported */ }
  el.textContent = lines.join(' · ');
}

function renderLangSeg() {
  document.querySelectorAll('#seg-lang button').forEach((b) => {
    b.classList.toggle('active', b.dataset.lang === getLang());
  });
}

function renderBackupInfo() {
  const last = lastBackup();
  $('#backup-info').textContent = last
    ? t('backup_last', new Date(last).toLocaleString(getLang() === 'cs' ? 'cs-CZ' : 'en-GB',
      { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }))
    : t('backup_never');
}

/* ---------------- backup ---------------- */

let backupJob = null;

// "File 1 of 3" texts; the usual single file isn't numbered.
const tFile = (key, n, total, ...rest) => (total === 1 ? t(`${key}_one`, ...rest) : t(key, n, total, ...rest));

function backupUi({ status, progress = null, primary = null, again = false }) {
  $('#backup-status').textContent = status;
  const bar = $('#backup-progress');
  bar.classList.toggle('hidden', progress === null);
  if (progress !== null) bar.value = progress;
  const btn = $('#btn-backup-share');
  btn.classList.toggle('hidden', !primary);
  if (primary) btn.textContent = primary;
  $('#btn-backup-again').classList.toggle('hidden', !again);
}

async function buildPart(i) {
  const job = backupJob;
  backupUi({ status: tFile('backup_building', i + 1, job.plan.parts, 0, '…'), progress: 0 });
  job.file = await job.plan.build(i, (n, total) => {
    backupUi({ status: tFile('backup_building', i + 1, job.plan.parts, n, total), progress: total ? n / total : 1 });
  });
  if (backupJob !== job) { dropPart(job.file); return; } // closed meanwhile
  job.index = i;
  job.saved = false;
  backupUi({
    status: tFile('backup_ready', i + 1, job.plan.parts, formatBytes(job.file.size)),
    primary: tFile('backup_save', i + 1, job.plan.parts),
  });
}

async function startBackup() {
  openSheet('#sheet-backup');
  try {
    let plan = await prepareBackup();
    if (!plan.placeCount) { backupUi({ status: t('backup_empty') }); return; }
    let job = backupJob = { plan, index: 0, file: null, saved: false };
    try {
      await buildPart(0);
    } catch (e) {
      // no room to prepare one big file: smaller ones, saved one by one
      if (backupJob !== job || !/^quota/.test(e.message || '')) throw e;
      plan = await prepareBackup({ split: true });
      if (plan.parts < 2 || backupJob !== job) throw e;
      job = backupJob = { plan, index: 0, file: null, saved: false };
      await buildPart(0);
    }
    if (backupJob !== job) return;
    $('#backup-status').textContent = t('backup_summary', plan.placeCount, plan.photoCount,
      formatBytes(plan.bytes), plan.parts, plan.parts === 1 ? t('backup_parts_1') : t('backup_parts_n'))
      + ' ' + $('#backup-status').textContent;
  } catch (e) {
    backupFailed(e);
  }
}

function backupFailed(e) {
  if (e.message === 'cancelled') return; // its sheet was closed
  console.error(e);
  backupUi({ status: t('save_failed', e.message || e) });
}

async function saveCurrentPart() {
  const job = backupJob;
  if (!job?.file) return;
  const n = job.index + 1;
  const total = job.plan.parts;
  const outcome = await shareFile(job.file);
  if (outcome === 'cancelled' || outcome === 'failed') {
    backupUi({ status: t(outcome === 'failed' ? 'backup_share_failed' : 'backup_cancelled'), primary: tFile('backup_save', n, total) });
    return;
  }
  // The share sheet can't tell us whether the file really landed in Files,
  // so let the user save it again before moving on.
  job.saved = true;
  const last = n === total;
  backupUi({
    status: tFile('backup_part_saved', n, total),
    primary: last ? t('backup_finish') : t('backup_next', n + 1, total),
    again: true,
  });
}

async function nextOrFinish() {
  const job = backupJob;
  dropPart(job.file);
  job.file = null;
  if (job.index + 1 < job.plan.parts) {
    await buildPart(job.index + 1);
    return;
  }
  backupJob = null;
  if (job.plan.failed.length) {
    // never claim a complete backup when photos are missing from it
    backupUi({ status: t('backup_incomplete', job.plan.failed.length, job.plan.failed.slice(0, 5).join(', ')) });
  } else {
    markBackedUp(job.plan.exportedAt);
    backupUi({ status: t('backup_done') });
  }
  renderBackupInfo();
}

// The share sheet needs a fresh tap, so each part is saved by its own tap.
$('#btn-backup-share').addEventListener('click', () => {
  if (!backupJob) return;
  if (!backupJob.saved) { saveCurrentPart(); return; }
  nextOrFinish().catch(backupFailed);
});
$('#btn-backup-again').addEventListener('click', () => {
  if (backupJob) { backupJob.saved = false; saveCurrentPart(); }
});

$('#btn-backup-close').addEventListener('click', () => {
  if (backupJob) {
    backupJob.plan.cancelled = true;
    dropPart(backupJob.file);
    backupJob = null;
  }
  // stop waiting for iCloud; a restore that is already copying finishes
  if (restoring?.waiting) restoring.chosen.forEach((f) => f.close?.());
  closeSheets();
});
$('#btn-backup').addEventListener('click', startBackup);

$('#btn-check-photos').addEventListener('click', async () => {
  const out = $('#check-result');
  const btn = $('#btn-check-photos');
  btn.disabled = true;
  try {
    const r = await checkPhotos((n, total) => { out.textContent = t('checking', n, total); });
    let msg = t('check_summary', r.total, r.ok, r.noOriginal.length, r.failed.length);
    const types = [...r.types].sort((a, b) => b[1].bytes - a[1].bytes);
    if (types.length) msg += '\n' + t('check_types', types.map(([type, x]) => `${type} ${x.count}× (${formatBytes(x.bytes)})`).join(', '));
    if (r.copies) msg += '\n' + t('check_copies', r.copies);
    if (r.noOriginal.length) msg += '\n' + t('check_no_original', r.noOriginal.slice(0, 5).join(', '));
    if (r.failed.length) msg += '\n' + t('check_failed', r.failed.slice(0, 3).join('; '));
    out.textContent = msg;
  } catch (e) {
    out.textContent = String(e.message || e);
  } finally {
    btn.disabled = false;
  }
});

$('#restore-input').addEventListener('change', (e) => {
  const chosen = [...e.target.files];
  e.target.value = '';
  restore(chosen);
});

// The installed app opens the Files app itself: the web view's own file field
// doesn't wait for files that are still in iCloud.
$('#restore-input').closest('label').addEventListener('click', (e) => {
  if (!hasFiles) return;
  e.preventDefault();
  pickBackups().then(restore).catch((err) => console.warn('choosing a backup', err));
});

let restoring = null; // { chosen, done, waiting }

async function restore(chosen) {
  if (!chosen.length) return;
  // one at a time; an earlier one may be waiting for iCloud for ever
  while (restoring) {
    restoring.chosen.forEach((f) => f.close?.());
    await restoring.done;
  }
  restoring = { chosen, waiting: false };
  restoring.done = runRestore(chosen);
  await restoring.done;
  restoring = null;
}

async function runRestore(chosen) {
  openSheet('#sheet-backup');
  backupUi({ status: t('restoring', 0, '…'), progress: 0 });
  try {
    const r = await restoreBackup(chosen,
      (n, total) => {
        restoring.waiting = false;
        backupUi({ status: t('restoring', n, total), progress: n / total });
      },
      (name) => {
        restoring.waiting = true;
        backupUi({ status: t('restore_waiting', name) });
      });
    let msg = t('restore_done', r.places, r.photos, r.skipped);
    if (r.missingParts.length) msg += '\n' + t('restore_missing_parts', r.missingParts.join(', '));
    if (r.errors.length) {
      msg += '\n' + t('restore_errors', r.errors.length, r.errors.slice(0, 3).map(errText).join('; '));
    }
    backupUi({ status: msg });
    await reload();
  } catch (err) {
    console.error(err);
    backupUi({ status: t('save_failed', err.message || err) });
  } finally {
    chosen.forEach((f) => f.close?.());
  }
}

function errText(e) {
  return e.replace(/: (not-a-backup|damaged|recompressed|newer-version|unavailable)$/, (m, k) => `: ${t(`err_${k.replace(/-/g, '_')}`)}`);
}

/* ---------------- offline map ---------------- */

async function renderOfflineInfo() {
  const info = $('#offline-info');
  const btn = $('#btn-offline-dl');
  const del = $('#btn-offline-del');
  const { meta, have, remote } = await offlineStatus();
  const mb = (n) => Math.round(n / 1e6);
  let text;
  if (meta?.complete) text = t('off_ready', mb(meta.size), meta.builtAt);
  else if (meta && have) text = t('off_partial', Math.round((have / meta.chunks) * 100));
  else if (remote) text = t('off_none', mb(remote.size));
  else text = t('off_unavailable');
  if (meta?.complete && remote && remote.version !== meta.version) text += ' ' + t('off_newer', remote.builtAt);
  info.textContent = text;
  const canGet = remote && (!meta?.complete || remote.version !== meta.version);
  btn.classList.toggle('hidden', !canGet && !downloading());
  if (!downloading()) btn.textContent = meta && have && !meta.complete ? t('off_resume') : t('off_download', remote ? mb(remote.size) : '?');
  del.classList.toggle('hidden', !(meta || have) || downloading());
}

$('#btn-offline-dl').addEventListener('click', async () => {
  if (downloading()) { cancelDownload(); return; }
  const btn = $('#btn-offline-dl');
  btn.textContent = t('off_pause');
  try {
    const r = await downloadMap((n, total) => {
      $('#offline-info').textContent = t('off_progress', Math.round((n / total) * 100));
    });
    if (r === 'done') { banner(t('off_done'), 4000); applyTiles(); }
  } catch (e) {
    banner(t('off_failed', e.message === 'not-available' ? t('off_unavailable') : e.message), 6000);
  }
  renderOfflineInfo();
});

$('#btn-offline-del').addEventListener('click', async () => {
  if (!window.confirm(t('off_confirm_delete'))) return;
  await deleteOfflineMap();
  if (settings.mapset === 'offline') saveSettings({ mapset: 'outdoor' });
  applyTiles();
  renderOfflineInfo();
});

// The number says how many places carry the category, also when it is off.
async function renderCatSettings() {
  const places = await allPlaces();
  $('#cats-summary').textContent = t('cats_on', CATEGORIES.filter(isCatOn).length, CATEGORIES.length);
  $('#cats-list').innerHTML = CATEGORIES.map((c) => `
    <button type="button" class="filter-row${isCatOn(c) ? ' on' : ''}" role="switch" aria-checked="${isCatOn(c)}" data-id="${c.id}" style="${catStyle(c)}">
      <i class="f-dot"></i><span class="f-label">${catIcon(c)} ${catLabel(c)}</span>
      <small>${places.filter((p) => p.categories?.includes(c.id)).length || ''}</small><span class="switch"></span>
    </button>`).join('');
}

$('#cats-list').addEventListener('click', async (e) => {
  const id = e.target.closest('.filter-row')?.dataset.id;
  const c = CATEGORIES.find((x) => x.id === id);
  if (!c) return;
  switchCat(c, !isCatOn(c));
  await categorySwitched(id);
  await renderCatSettings();
});

function openSettings() {
  $('#cats-more').open = false;
  renderCatSettings().catch((e) => console.warn('categories', e));
  renderBackupInfo();
  renderOfflineInfo();
  $('#input-key').value = settings.mapyKey;
  renderLangSeg();
  renderStorageInfo();
  $('#debug-log').classList.add('hidden');
  openSheet('#sheet-settings');
}

document.querySelectorAll('#seg-lang button').forEach((b) => {
  b.addEventListener('click', () => { setLang(b.dataset.lang); renderLangSeg(); renderCatSettings(); rerender(); });
});

$('#btn-save-settings').addEventListener('click', () => {
  const key = $('#input-key').value.trim();
  const changed = key !== settings.mapyKey;
  saveSettings({ mapyKey: key });
  if (changed) applyTiles();
  closeSheets();
  banner(t('saved'), 1500);
});

$('#btn-guide').addEventListener('click', () => {
  renderGuide($('#guide-body'));
  closeSheets();
  openSheet('#sheet-guide');
  $('#sheet-guide .sheet-card').scrollTop = 0;
});

$('#btn-debug-log').addEventListener('click', () => {
  const el = $('#debug-log');
  el.textContent = debugLog() || '—';
  el.classList.toggle('hidden');
});
$('#btn-debug-copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(debugLog());
    banner(t('copied'), 1500);
  } catch (e) {
    console.warn('copy failed', e);
  }
});
$('#btn-debug-clear').addEventListener('click', () => {
  clearDebugLog();
  $('#debug-log').textContent = '—';
});

/* ---------------- start ---------------- */

applyI18n();
$('#app-version').textContent = APP_VERSION;
const map = initMap();

$('#btn-locate').addEventListener('click', () => locate(banner));
$('#btn-layers').addEventListener('click', () => { renderLayerOptions(); openSheet('#sheet-layers'); });
$('#btn-settings').addEventListener('click', openSettings);
initBulk(banner, reload);
initUnplaced(banner);
initAlbum(banner);
initDiary(map, banner)
  .then(async () => {
    if (!hasFiles) return;
    initShared(banner);
    // older versions kept photos and the map in the web view's database
    await saveCopy();
    await moveOriginalsToFiles();
    if (await moveMapToFile()) applyTiles();
  })
  .catch((e) => { console.error(e); banner(String(e), 8000); });

if (!settings.mapyKey) {
  banner(t('no_key'), 6000);
} else if (!standalone && !isNative && /iPhone|iPad/.test(navigator.userAgent)) {
  banner(t('install_hint'), 6000);
}
// more important than the hints above, so it takes their place
backupOverdue().then((due) => { if (due) banner(t('backup_reminder'), 6000); }).catch(() => {});

// Ask the browser to keep our data (places, photos) even when space is low.
// Safari grants this to home-screen apps.
navigator.storage?.persist?.().then((ok) => {
  if (!ok && standalone && !isNative && !localStorage.getItem('warnedPersist')) {
    localStorage.setItem('warnedPersist', '1');
    banner(t('not_persistent'), 8000);
  }
}).catch(() => {});

// The iOS app has its files built in and needs no service worker.
if (!isNative && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW failed', e));
}

// Cestovník entry point: wires up the map, buttons, sheets and the service worker.
import { applyI18n, getLang, setLang, t } from './i18n.js';
import { settings, saveSettings } from './settings.js';
import { initMap, applyTiles, locate, MAPSETS, layerLabel, currentMapset } from './map.js';
import { initDiary, rerender, reload } from './diary.js';
import { prepareBackup, restoreBackup, shareFile, lastBackup, markBackedUp, backupOverdue } from './backup.js';

export const APP_VERSION = '0.3.0';

const $ = (sel) => document.querySelector(sel);

const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;

// In the home-screen app iOS reports a viewport that is short by the status
// bar height, leaving a black strip at the bottom. The screen height is right.
function fitScreen() {
  if (!standalone) return;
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
  sheet.addEventListener('click', (e) => { if (e.target === sheet && sheet.id !== 'sheet-edit') closeSheets(); });
  sheet.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheets));
});

/* ---------------- map style ---------------- */

function renderLayerOptions() {
  const box = $('#layer-options');
  box.innerHTML = '';
  const sets = settings.mapyKey ? MAPSETS : ['osm'];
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
    const persisted = await navigator.storage?.persisted?.();
    lines.push(persisted ? t('storage_persistent') : t('storage_best_effort'));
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

function backupUi({ status, progress = null, share = null }) {
  $('#backup-status').textContent = status;
  const bar = $('#backup-progress');
  bar.classList.toggle('hidden', progress === null);
  if (progress !== null) bar.value = progress;
  const btn = $('#btn-backup-share');
  btn.classList.toggle('hidden', !share);
  if (share) btn.textContent = share;
}

async function buildPart(i) {
  const job = backupJob;
  backupUi({ status: t('backup_building', i + 1, job.plan.parts, 0, '…'), progress: 0 });
  job.file = await job.plan.build(i, (n, total) => {
    backupUi({ status: t('backup_building', i + 1, job.plan.parts, n, total), progress: total ? n / total : 1 });
  });
  job.index = i;
  backupUi({
    status: t('backup_ready', i + 1, job.plan.parts, formatBytes(job.file.size)),
    share: t('backup_save', i + 1, job.plan.parts),
  });
}

async function startBackup() {
  openSheet('#sheet-backup');
  try {
    const plan = await prepareBackup();
    if (!plan.placeCount) { backupUi({ status: t('backup_empty') }); return; }
    backupJob = { plan, index: 0, file: null };
    await buildPart(0);
    $('#backup-status').textContent = t('backup_summary', plan.placeCount, plan.photoCount,
      formatBytes(plan.bytes), plan.parts, plan.parts === 1 ? t('backup_parts_1') : t('backup_parts_n'))
      + ' ' + $('#backup-status').textContent;
  } catch (e) {
    console.error(e);
    backupUi({ status: t('save_failed', e.message || e) });
  }
}

// The share sheet needs a fresh tap, so each part is saved by its own tap.
$('#btn-backup-share').addEventListener('click', async () => {
  const job = backupJob;
  if (!job?.file) return;
  const outcome = await shareFile(job.file);
  if (outcome === 'cancelled') { backupUi({ status: t('backup_cancelled'), share: t('backup_save', job.index + 1, job.plan.parts) }); return; }
  job.file = null;
  if (job.index + 1 < job.plan.parts) {
    await buildPart(job.index + 1);
  } else {
    markBackedUp(job.plan.exportedAt);
    backupJob = null;
    backupUi({ status: t('backup_done') });
    renderBackupInfo();
  }
});

$('#btn-backup-close').addEventListener('click', () => { backupJob = null; closeSheets(); });
$('#btn-backup').addEventListener('click', startBackup);

$('#restore-input').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  openSheet('#sheet-backup');
  backupUi({ status: t('restoring', 0, '…'), progress: 0 });
  try {
    const r = await restoreBackup(files, (n, total) => backupUi({ status: t('restoring', n, total), progress: n / total }));
    let msg = t('restore_done', r.places, r.photos, r.skipped);
    if (r.errors.length) msg += '\n' + t('restore_errors', r.errors.slice(0, 3).join('; '));
    backupUi({ status: msg });
    await reload();
  } catch (err) {
    console.error(err);
    backupUi({ status: t('save_failed', err.message || err) });
  }
});

function openSettings() {
  renderBackupInfo();
  $('#input-key').value = settings.mapyKey;
  renderLangSeg();
  renderStorageInfo();
  openSheet('#sheet-settings');
}

document.querySelectorAll('#seg-lang button').forEach((b) => {
  b.addEventListener('click', () => { setLang(b.dataset.lang); renderLangSeg(); rerender(); });
});

$('#btn-save-settings').addEventListener('click', () => {
  const key = $('#input-key').value.trim();
  const changed = key !== settings.mapyKey;
  saveSettings({ mapyKey: key });
  if (changed) applyTiles();
  closeSheets();
  banner(t('saved'), 1500);
});

/* ---------------- start ---------------- */

applyI18n();
$('#app-version').textContent = APP_VERSION;
const map = initMap();

$('#btn-locate').addEventListener('click', () => locate(banner));
$('#btn-layers').addEventListener('click', () => { renderLayerOptions(); openSheet('#sheet-layers'); });
$('#btn-settings').addEventListener('click', openSettings);
initDiary(map, banner).catch((e) => { console.error(e); banner(String(e), 8000); });

backupOverdue().then((due) => { if (due && settings.mapyKey) banner(t('backup_reminder'), 6000); }).catch(() => {});

if (!settings.mapyKey) {
  banner(t('no_key'), 6000);
} else if (!standalone && /iPhone|iPad/.test(navigator.userAgent)) {
  banner(t('install_hint'), 6000);
}

// Ask the browser to keep our data (places, photos) even when space is low.
// Safari grants this to home-screen apps.
navigator.storage?.persist?.().then((ok) => {
  if (!ok && standalone && !localStorage.getItem('warnedPersist')) {
    localStorage.setItem('warnedPersist', '1');
    banner(t('not_persistent'), 8000);
  }
}).catch(() => {});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW failed', e));
}

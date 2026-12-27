// Import of a whole album at once (installed app only): the user picks one of
// the phone's albums, all its photos are copied and go to the bulk import,
// where the list is checked before saving.
import { t } from './i18n.js';
import { hasAlbums, albums, importAlbum, cancelAlbum, openPhoneSettings } from './files.js';
import { startBulk } from './bulk.js';

const $ = (sel) => document.querySelector(sel);

let banner;
let run = 0;           // closing the sheet makes a running step outdated
let importing = false;

function progress(n, total) {
  $('#album-progress progress').value = total ? n / total : 0;
  $('#album-progress span').textContent = total ? t('picking_photos', n, total) : t('album_starting');
}

function say(text) {
  $('#album-info').textContent = text;
}

async function open() {
  const mine = ++run;
  document.querySelectorAll('.sheet').forEach((s) => s.classList.add('hidden'));
  $('#album-list').replaceChildren();
  $('#album-progress').classList.add('hidden');
  $('#btn-album-settings').classList.add('hidden');
  say(t('album_loading'));
  $('#sheet-album').classList.remove('hidden');
  try {
    const { access, albums: list } = await albums();
    if (mine !== run) return;
    if (access !== 'all') {
      say(t(access === 'limited' ? 'album_limited' : 'album_denied'));
      $('#btn-album-settings').classList.remove('hidden');
      return;
    }
    say(t(list.length ? 'album_info' : 'album_none'));
    $('#album-list').replaceChildren(...list.map((a) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'option';
      const count = document.createElement('small');
      count.textContent = a.count;
      b.append(a.title || t('unnamed'), count);
      b.addEventListener('click', () => take(a));
      return b;
    }));
  } catch (e) {
    console.error('albums', e);
    if (mine === run) say(t('album_failed'));
  }
}

async function take(album) {
  if (importing) return;
  importing = true;
  const mine = ++run;
  $('#album-list').replaceChildren();
  say(album.title);
  progress(0, 0);
  $('#album-progress').classList.remove('hidden');
  try {
    const { photos, failed } = await importAlbum(album.id, (n, total) => { if (mine === run) progress(n, total); });
    if (mine !== run) { photos.forEach((p) => p.release()); return; } // cancelled
    $('#sheet-album').classList.add('hidden');
    if (failed) banner(t('pick_failed', failed), 6000);
    if (photos.length) await startBulk(photos);
  } catch (e) {
    console.error('album import', e);
    if (mine !== run) return;
    $('#album-progress').classList.add('hidden');
    say(/quota/i.test(e.message || '') ? t('storage_full') : t('album_failed'));
  } finally {
    importing = false;
  }
}

function close() {
  run++;
  $('#sheet-album').classList.add('hidden');
  if (importing) cancelAlbum().catch((e) => console.warn('album not cancelled', e));
}

export function initAlbum(theBanner) {
  banner = theBanner;
  $('#btn-album').addEventListener('click', open);
  $('#btn-album-close').addEventListener('click', close);
  $('#btn-album-settings').addEventListener('click', () => openPhoneSettings());
  hasAlbums().then((yes) => $('#btn-album').classList.toggle('hidden', !yes), (e) => console.warn('albums', e));
}

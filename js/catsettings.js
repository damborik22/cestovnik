// Categories in the settings: a switch for each, and the user's own ones.
import { t } from './i18n.js';
import * as store from './store.js';
import { NAME_MAX, allCats, isCatOn, switchCat, saveOwnCat, deleteOwnCat, hasCat, catLabel, catStyle, catIcon } from './categories.js';
import { categorySwitched } from './diary.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const ICONS = ['📍', '🍄', '🎣', '⛺', '🚲', '🥾', '⛷️', '🧗', '🛶', '🏕️', '🌸', '🌳', '🐴', '🐶', '☕', '🍦', '🍺', '🛍️', '🎭', '🎵', '📷', '🌅', '⭐', '❤️', '👵', '🏠', '🚂', '✈️', '🗿', '🪦', '🧩', '🎨'];
const COLORS = ['#e03131', '#f76707', '#fcc419', '#74b816', '#2f9e44', '#12b886', '#15aabf', '#228be6', '#4263eb', '#7048e8', '#be4bdb', '#e64980', '#a0522d', '#868e96', '#495057', '#212529'];

let banner;
let editing = null; // { id, icon, color }

// The number says how many places have the category, also when it is off.
export async function renderCatSettings() {
  const places = await store.allPlaces();
  const cats = allCats();
  $('#cats-summary').textContent = t('cats_on', cats.filter(isCatOn).length, cats.length);
  $('#cats-list').innerHTML = cats.map((c) => `<div class="cat-row">
    <button type="button" class="filter-row${isCatOn(c) ? ' on' : ''}" role="switch" aria-checked="${isCatOn(c)}" data-id="${c.id}" style="${catStyle(c)}">
      <i class="f-dot"></i><span class="f-label">${catIcon(c)} ${esc(catLabel(c))}</span>
      <small>${places.filter((p) => hasCat(p, c)).length || ''}</small><span class="switch"></span>
    </button>${c.own ? `<button type="button" class="cat-pen" data-edit="${c.id}" aria-label="${esc(`${t('cat_edit')}: ${catLabel(c)}`)}">✏️</button>` : ''}</div>`).join('');
}

async function changed(id) {
  store.changed();
  await categorySwitched(id);
  await renderCatSettings();
}

// The first whole emoji of a text; letters and digits are no icon.
function emojiIn(text) {
  const parts = Intl.Segmenter ? [...new Intl.Segmenter().segment(text)].map((x) => x.segment) : [...text];
  return parts.find((x) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(x) && x.length <= 24) || null;
}

function preview() {
  const el = $('#cat-preview');
  el.style.cssText = catStyle(editing);
  el.textContent = `${editing.icon} ${$('#cat-name').value.trim() || t('cat_new_title')}`;
  document.querySelectorAll('#cat-icons button').forEach((b) => b.classList.toggle('on', b.textContent === editing.icon));
  document.querySelectorAll('#cat-colors button').forEach((b) => b.classList.toggle('on', b.dataset.color === editing.color));
  const any = $('#cat-colors .cat-any'); // a colour of the user's own, picked with the phone's colour picker
  any.classList.toggle('on', !COLORS.includes(editing.color));
  any.style.setProperty('--c', editing.color);
  any.firstElementChild.value = editing.color;
}

function openCat(c = null) {
  editing = c ? { id: c.id, name: catLabel(c), icon: c.icon, color: c.color } : { id: null, icon: ICONS[0], color: COLORS[allCats().length % COLORS.length] };
  $('#cat-title').textContent = c ? t('cat_edit') : t('cat_new_title');
  $('#cat-name').value = c ? catLabel(c) : '';
  $('#cat-icon').value = '';
  $('#cat-icons').innerHTML = ICONS.map((i) => `<button type="button">${i}</button>`).join('');
  $('#cat-colors').innerHTML = COLORS.map((x) => `<button type="button" data-color="${x}" style="--c:${x}" aria-label="${x}"></button>`).join('')
    + `<label class="cat-any"><input type="color" value="${editing.color}" aria-label="${esc(t('cat_color_any'))}"></label>`;
  $('#btn-cat-delete').classList.toggle('hidden', !c);
  preview();
  $('#sheet-settings').classList.add('hidden');
  $('#sheet-cat').classList.remove('hidden');
  $('#sheet-cat .sheet-card').scrollTop = 0;
}

function closeCat() {
  $('#sheet-cat').classList.add('hidden');
  $('#sheet-settings').classList.remove('hidden');
}

async function save() {
  const name = $('#cat-name').value.trim();
  if (!name) { banner(t('cat_no_name'), 3000); return; }
  const { cat, existed } = saveOwnCat({ ...editing, name });
  if (existed) {
    if (editing.id || isCatOn(cat)) { banner(t('cat_exists', catLabel(cat)), 4000); return; }
    switchCat(cat, true);
    banner(t('cat_exists_on', catLabel(cat)), 4000);
  }
  closeCat();
  await changed(cat.id);
}

async function remove() {
  if (!window.confirm(t('cat_confirm_delete', editing.name))) return;
  const { id } = editing;
  deleteOwnCat(id);
  closeCat();
  await changed(id);
}

export function initCatSettings(theBanner) {
  banner = theBanner;
  $('#cat-name').maxLength = NAME_MAX;
  $('#cats-list').addEventListener('click', async (e) => {
    const pen = e.target.closest('[data-edit]');
    const id = pen ? pen.dataset.edit : e.target.closest('.filter-row')?.dataset.id;
    const c = allCats().find((x) => x.id === id);
    if (!c) return;
    if (pen) { openCat(c); return; }
    switchCat(c, !isCatOn(c));
    await changed(id);
  });
  $('#btn-cat-new').addEventListener('click', () => openCat());
  $('#cat-name').addEventListener('input', preview);
  $('#cat-icon').addEventListener('input', (e) => {
    const icon = emojiIn(e.target.value);
    if (icon) { editing.icon = icon; preview(); }
  });
  $('#cat-icons').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { editing.icon = b.textContent; $('#cat-icon').value = ''; preview(); }
  });
  $('#cat-colors').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b) { editing.color = b.dataset.color; preview(); }
  });
  $('#cat-colors').addEventListener('input', (e) => { editing.color = e.target.value; preview(); });
  $('#btn-cat-cancel').addEventListener('click', closeCat);
  $('#btn-cat-save').addEventListener('click', save);
  $('#btn-cat-delete').addEventListener('click', remove);
}

// Place categories. A place can have several; the first one chosen is the
// main one and gives the pin its colour. Ids are stored, so never rename them.
// Each can be switched on and off in the settings; the optional ones start off.
// One that is off stays stored with its places but is not seen anywhere, as if
// they didn't have it, until it is switched on again.
import { getLang } from './i18n.js';
import { settings, saveSettings } from './settings.js';

// There is no yellow duck emoji. Plain-text menus show the chick instead.
const DUCK = '<svg class="cat-svg" viewBox="0 0 24 24" aria-hidden="true">'
  + '<path d="M2.6 12.2c1.6 1.5 3.6 1.9 5.8 1.3 1-.3 1.7-.8 2.1-1.5A5.2 5.2 0 1 1 18.6 11c1.9 1.2 3 2.9 3 5 0 3.5-3.4 5.5-9 5.5-6.2 0-10.2-3.3-10-9.3z" fill="#ffd43b" stroke="#8a5a00" stroke-width="1" stroke-linejoin="round"/>'
  + '<path d="M19.3 6.3c1.5-.4 2.9-.2 3.9.6-.8 1.3-2.3 1.9-4 1.7z" fill="#f76707" stroke="#8a3a00" stroke-width=".7" stroke-linejoin="round"/>'
  + '<path d="M9.5 15.8c1.2 2 4.6 2.3 6.7.2" fill="none" stroke="#b97a00" stroke-width="1.3" stroke-linecap="round"/>'
  + '<circle cx="16" cy="6.2" r="1.1" fill="#1b1b1f"/></svg>';

export const CATEGORIES = [
  { id: 'gastro', icon: '🍽️', color: '#b88fc1', cs: 'Gastro', en: 'Food & drink' },
  { id: 'nature', icon: '🌲', color: '#99d058', cs: 'Příroda', en: 'Nature' },
  { id: 'view', icon: '🔭', color: '#d9a000', cs: 'Výhledy', en: 'Views' },
  { id: 'castle', icon: '🏰', color: '#64b6db', cs: 'Hrady a zámky', en: 'Castles & chateaux' },
  { id: 'town', icon: '⛪', color: '#d0578a', ink: '#fff', cs: 'Města a památky', en: 'Towns & sights' },
  { id: 'museum', icon: '🏛️', color: '#ff8432', cs: 'Muzea a divadla', en: 'Museums & theatres' },
  { id: 'water', icon: '💧', color: '#0c8599', cs: 'Voda a koupání', en: 'Water & swimming' },
  { id: 'kids', icon: '🐤', svg: DUCK, color: '#d05353', cs: 'Pro děti', en: 'For kids' },
  { id: 'stay', icon: '🛏️', color: '#9b9b9b', cs: 'Ubytování', en: 'Accommodation' },
  { id: 'sport', icon: '⚽', color: '#2f4b9c', cs: 'Sport', en: 'Sport', optional: true },
  { id: 'experience', icon: '🎡', color: '#7b2cbf', cs: 'Zážitky', en: 'Experiences', optional: true },
  { id: 'church', icon: '✝️', color: '#8a5a3c', cs: 'Kostely', en: 'Churches', optional: true },
  { id: 'military', icon: '🪖', color: '#5c6b2f', cs: 'Vojenská historie', en: 'Military history', optional: true },
  { id: 'zoo', icon: '🦁', color: '#f4d35e', cs: 'Zoo', en: 'Zoos', optional: true },
  { id: 'cave', icon: '🦇', color: '#5b6470', cs: 'Jeskyně a skály', en: 'Caves & rocks', optional: true },
  { id: 'drinks', icon: '🍷', color: '#7a1f3d', cs: 'Víno a pivo', en: 'Wine & beer', optional: true },
  { id: 'spa', icon: '🧖', color: '#7fd8c4', cs: 'Lázně a wellness', en: 'Spas & wellness', optional: true },
  { id: 'abandoned', icon: '👻', color: '#343a46', cs: 'Opuštěná místa', en: 'Abandoned places', optional: true },
  { id: 'event', icon: '🎪', color: '#e64fd0', cs: 'Akce a festivaly', en: 'Events & festivals', optional: true },
];

export const NO_CATEGORY = { id: '_none', icon: '●', color: '#4c9775' };

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

// settings.categories holds only what the user has switched: { id: true/false }
export const isCatOn = (c) => settings.categories?.[c.id] ?? !c.optional;
export function switchCat(c, on) { saveSettings({ categories: { ...settings.categories, [c.id]: on } }); }
export const activeCats = () => CATEGORIES.filter(isCatOn);

// null for one that is unknown or switched off
export function category(id) {
  const c = BY_ID.get(id);
  return c && isCatOn(c) ? c : null;
}

// for HTML; in plain text use c.icon
export const catIcon = (c) => c.svg || c.icon;

export function catLabel(c, lang = getLang()) { return lang === 'cs' ? c.cs : c.en; }

// the place's known categories, main one first
export function placeCats(p) {
  return (Array.isArray(p.categories) ? p.categories : []).map(category).filter(Boolean);
}

// relative luminance of #rrggbb, 0 (black) to 1 (white)
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// The colour for a style attribute: --c itself, --ink for text on top of it
// (dark or white, whichever reads better) and for light colours also --ring, a
// grey outline that keeps them visible on white, and --knob for the switches.
export function catStyle({ color, ink }) {
  const l = luminance(color);
  const dark = l > 0.205;
  return `--c:${color};--ink:${ink || (dark ? '#1b1b1f' : '#fff')}${l > 0.6 ? ';--ring:#85858f;--knob:#4a4a52' : ''}`;
}

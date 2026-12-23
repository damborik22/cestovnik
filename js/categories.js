// Place categories. A place can have several; the first one chosen is the
// main one and gives the pin its colour. Ids are stored, so never rename them.
import { getLang } from './i18n.js';

export const CATEGORIES = [
  { id: 'gastro', icon: '🍽️', color: '#b88fc1', cs: 'Gastro', en: 'Food & drink' },
  { id: 'nature', icon: '🌲', color: '#5c940d', cs: 'Příroda', en: 'Nature' },
  { id: 'view', icon: '🔭', color: '#ffe100', cs: 'Výhledy', en: 'Views' },
  { id: 'castle', icon: '🏰', color: '#ffffff', cs: 'Hrady a zámky', en: 'Castles & chateaux' },
  { id: 'experience', icon: '🎡', color: '#973a3a', cs: 'Zážitky', en: 'Experiences' },
  { id: 'town', icon: '⛪', color: '#ff8432', cs: 'Města a památky', en: 'Towns & sights' },
  { id: 'museum', icon: '🏛️', color: '#64b6db', cs: 'Muzea a galerie', en: 'Museums & galleries' },
  { id: 'water', icon: '💧', color: '#3a8c97', cs: 'Voda a koupání', en: 'Water & swimming' },
  { id: 'kids', icon: '🧸', color: '#d05353', cs: 'Pro děti', en: 'For kids' },
  { id: 'stay', icon: '🛏️', color: '#4c9775', cs: 'Ubytování', en: 'Accommodation' },
];

export const NO_CATEGORY = { id: '_none', icon: '●', color: '#d0578a' };

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function category(id) { return BY_ID.get(id) || null; }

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
export function catStyle({ color }) {
  const l = luminance(color);
  const dark = l > 0.205;
  return `--c:${color};--ink:${dark ? '#1b1b1f' : '#fff'}${l > 0.6 ? ';--ring:#85858f;--knob:#4a4a52' : ''}`;
}

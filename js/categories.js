// Place categories. A place can have several; the first one chosen is the
// main one and gives the pin its colour. Ids are stored, so never rename them.
import { getLang } from './i18n.js';

export const CATEGORIES = [
  { id: 'gastro', icon: '🍽️', color: '#f08c00', cs: 'Gastro', en: 'Food & drink' },
  { id: 'nature', icon: '🌲', color: '#5c940d', cs: 'Příroda', en: 'Nature' },
  { id: 'view', icon: '🔭', color: '#7048e8', cs: 'Výhledy', en: 'Views' },
  { id: 'castle', icon: '🏰', color: '#c92a2a', cs: 'Hrady a zámky', en: 'Castles & chateaux' },
  { id: 'experience', icon: '🎡', color: '#e64980', cs: 'Zážitky', en: 'Experiences' },
  { id: 'town', icon: '⛪', color: '#8d5a2b', cs: 'Města a památky', en: 'Towns & sights' },
  { id: 'museum', icon: '🏛️', color: '#5f6b7a', cs: 'Muzea a galerie', en: 'Museums & galleries' },
  { id: 'water', icon: '💧', color: '#0c8599', cs: 'Voda a koupání', en: 'Water & swimming' },
  { id: 'kids', icon: '🧸', color: '#d9a000', cs: 'Pro děti', en: 'For kids' },
  { id: 'stay', icon: '🛏️', color: '#868e96', cs: 'Ubytování', en: 'Accommodation' },
];

const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));

export function category(id) { return BY_ID.get(id) || null; }

export function catLabel(c, lang = getLang()) { return lang === 'cs' ? c.cs : c.en; }

// the place's known categories, main one first
export function placeCats(p) {
  return (Array.isArray(p.categories) ? p.categories : []).map(category).filter(Boolean);
}

// trip-idea (OSM) kind -> category
export const POI_TO_CAT = { castle: 'castle', ruins: 'castle', view: 'view', museum: 'museum', peak: 'nature' };

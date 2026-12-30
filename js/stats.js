// Travel statistics shown at the top of the "My places" list.
import { visitsOf, yearsOf } from './visits.js';
import { t } from './i18n.js';
import { activeCats, catStyle, catIcon, catLabel, hasCat } from './categories.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The 14 Czech regions (kraje). Mapy.com may give either the kraj or the
// okres (district), so both are recognised; districts map to their kraj.
export const CZ_REGIONS = [
  { key: 'praha', cs: 'Praha', en: 'Prague', stems: ['praha', 'prague'] },
  { key: 'stc', cs: 'Středočeský', en: 'Central Bohemian', stems: ['středočes', 'central boh'] },
  { key: 'jhc', cs: 'Jihočeský', en: 'South Bohemian', stems: ['jihočes', 'south boh'] },
  { key: 'plk', cs: 'Plzeňský', en: 'Plzeň', stems: ['plzeň', 'plzen', 'pilsen'] },
  { key: 'kvk', cs: 'Karlovarský', en: 'Karlovy Vary', stems: ['karlovarsk', 'karlovy vary'] },
  { key: 'ulk', cs: 'Ústecký', en: 'Ústí nad Labem', stems: ['ústeck', 'ustecky', 'ústí nad labem'] },
  { key: 'lbk', cs: 'Liberecký', en: 'Liberec', stems: ['liberec'] },
  { key: 'hkk', cs: 'Královéhradecký', en: 'Hradec Králové', stems: ['královéhrad', 'kralovehrad', 'hradec král'] },
  { key: 'pak', cs: 'Pardubický', en: 'Pardubice', stems: ['pardubic'] },
  { key: 'vys', cs: 'Vysočina', en: 'Vysočina', stems: ['vysočin', 'vysocin'] },
  { key: 'jhm', cs: 'Jihomoravský', en: 'South Moravian', stems: ['jihomorav', 'south morav'] },
  { key: 'olk', cs: 'Olomoucký', en: 'Olomouc', stems: ['olomouc'] },
  { key: 'zlk', cs: 'Zlínský', en: 'Zlín', stems: ['zlín', 'zlinsk'] },
  { key: 'msk', cs: 'Moravskoslezský', en: 'Moravian-Silesian', stems: ['moravskoslez', 'moravian-sil', 'moravian sil'] },
];

const DISTRICTS = {
  praha: ['Praha', 'Hlavní město Praha'],
  stc: ['Benešov', 'Beroun', 'Kladno', 'Kolín', 'Kutná Hora', 'Mělník', 'Mladá Boleslav', 'Nymburk',
    'Praha-východ', 'Praha-západ', 'Příbram', 'Rakovník'],
  jhc: ['České Budějovice', 'Český Krumlov', 'Jindřichův Hradec', 'Písek', 'Prachatice', 'Strakonice', 'Tábor'],
  plk: ['Domažlice', 'Klatovy', 'Plzeň-město', 'Plzeň-jih', 'Plzeň-sever', 'Rokycany', 'Tachov'],
  kvk: ['Cheb', 'Karlovy Vary', 'Sokolov'],
  ulk: ['Děčín', 'Chomutov', 'Litoměřice', 'Louny', 'Most', 'Teplice', 'Ústí nad Labem'],
  lbk: ['Česká Lípa', 'Jablonec nad Nisou', 'Liberec', 'Semily'],
  hkk: ['Hradec Králové', 'Jičín', 'Náchod', 'Rychnov nad Kněžnou', 'Trutnov'],
  pak: ['Chrudim', 'Pardubice', 'Svitavy', 'Ústí nad Orlicí'],
  vys: ['Havlíčkův Brod', 'Jihlava', 'Pelhřimov', 'Třebíč', 'Žďár nad Sázavou'],
  jhm: ['Blansko', 'Brno-město', 'Brno-venkov', 'Břeclav', 'Hodonín', 'Vyškov', 'Znojmo'],
  olk: ['Jeseník', 'Olomouc', 'Prostějov', 'Přerov', 'Šumperk'],
  zlk: ['Kroměříž', 'Uherské Hradiště', 'Vsetín', 'Zlín'],
  msk: ['Bruntál', 'Frýdek-Místek', 'Karviná', 'Nový Jičín', 'Opava', 'Ostrava-město'],
};
const DISTRICT_TO_REGION = new Map();
for (const [key, names] of Object.entries(DISTRICTS)) {
  for (const n of names) DISTRICT_TO_REGION.set(n.toLowerCase(), key);
}

function regionFromName(name) {
  const n = (name || '').trim().toLowerCase();
  if (!n) return null;
  const okres = /^okres\s+(.+)$/.exec(n) || /^(.+)\s+district$/.exec(n);
  const key = DISTRICT_TO_REGION.get(okres ? okres[1] : n);
  if (key) return CZ_REGIONS.find((r) => r.key === key);
  if (okres) return null;
  return CZ_REGIONS.find((reg) => reg.stems.some((st) => n.includes(st))) || null;
}

export function czRegionOf(place) {
  if (place.countryCode && place.countryCode.toUpperCase() !== 'CZ') return null;
  for (const name of [place.region, place.district, ...(place.regions || [])]) {
    const r = regionFromName(name);
    if (r) return r;
  }
  return null;
}

// Which part of the region filter a place belongs to: a kraj key, 'abroad',
// or 'unknown' (added offline or without a Mapy.com key, not looked up yet).
export function regionGroup(place) {
  const code = (place.countryCode || '').toUpperCase();
  if (code ? code !== 'CZ' : (place.country && !/^(česk|czech)/i.test(place.country))) return 'abroad';
  return czRegionOf(place)?.key || 'unknown';
}

// "Jihomoravský kraj" / "Praha", for display
export function czRegionLabel(place, lang) {
  const r = czRegionOf(place);
  if (!r) return null;
  if (r.key === 'praha' || r.key === 'vys') return lang === 'cs' ? r.cs : r.en;
  return lang === 'cs' ? `${r.cs} kraj` : `${r.en} Region`;
}

export function computeStats(places, summary) {
  const visited = places.filter((p) => p.status === 'visited');
  const regions = new Set();
  const countries = new Map();
  const years = new Map();
  let photos = 0;
  for (const p of places) photos += summary.get(p.id)?.count || 0;
  for (const p of visited) {
    const reg = czRegionOf(p);
    if (reg) regions.add(reg.key);
    if (p.country) countries.set(p.countryCode || p.country, p.country);
    yearsOf(p).filter((y) => y !== 'none').forEach((y) => years.set(y, (years.get(y) || 0) + 1));
  }
  const dates = visited.flatMap((p) => visitsOf(p).map((v) => v.date)).filter(Boolean).sort();
  return {
    visited: visited.length,
    wish: places.length - visited.length,
    photos,
    regions,
    countries: [...countries.values()],
    years: [...years.entries()].sort((a, b) => b[0].localeCompare(a[0])),
    first: dates[0] || null,
  };
}

export function renderStats(el, places, summary, lang) {
  const s = computeStats(places, summary);
  const chip = (reg) => `<span class="reg ${s.regions.has(reg.key) ? 'on' : ''}">${lang === 'cs' ? reg.cs : reg.en}</span>`;
  const maxYear = Math.max(1, ...s.years.map(([, n]) => n));
  const cats = activeCats().map((c) => [c, places.filter((p) => hasCat(p, c)).length])
    .filter(([, n]) => n);
  el.innerHTML = `
    <div class="stat-tiles">
      <div class="tile"><b>${s.visited}</b><span>${t('st_visited')}</span></div>
      <div class="tile"><b>${s.wish}</b><span>${t('st_wish')}</span></div>
      <div class="tile"><b>${s.photos}</b><span>${t('st_photos')}</span></div>
      <div class="tile"><b>${s.regions.size}<small>/14</small></b><span>${t('st_regions')}</span></div>
    </div>
    <details class="stat-more">
      <summary>${t('st_more')}</summary>
      ${cats.length ? `<h3>${t('st_categories')}</h3>
        <div class="regs">${cats.map(([c, n]) => `<span class="reg on reg-cat" style="${catStyle(c)}">${catIcon(c)} ${esc(catLabel(c, lang))} ${n}</span>`).join('')}</div>` : ''}
      <h3>${t('st_regions_cz')}</h3>
      <div class="regs">${CZ_REGIONS.map(chip).join('')}</div>
      ${s.countries.length ? `<h3>${t('st_countries')}</h3><p>${s.countries.join(', ')}</p>` : ''}
      ${s.years.length ? `<h3>${t('st_years')}</h3>
        <div class="years">${s.years.map(([y, n]) => `
          <div class="yr"><span>${y}</span><i style="width:${Math.round((n / maxYear) * 100)}%"></i><b>${n}</b></div>`).join('')}
        </div>` : ''}
    </details>
  `;
}

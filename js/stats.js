// Travel statistics shown at the top of the "My places" list.
import { t } from './i18n.js';

// The 14 Czech regions, matched by a stem so "Jihomoravský kraj",
// "Jihomoravský" or "South Moravian Region" style names all count.
const CZ_REGIONS = [
  { key: 'praha', cs: 'Praha', en: 'Prague', stems: ['praha', 'prague'] },
  { key: 'stc', cs: 'Středočeský', en: 'Central Bohemian', stems: ['středočes', 'central boh'] },
  { key: 'jhc', cs: 'Jihočeský', en: 'South Bohemian', stems: ['jihočes', 'south boh'] },
  { key: 'plk', cs: 'Plzeňský', en: 'Plzeň', stems: ['plzeň', 'plzen', 'pilsen'] },
  { key: 'kvk', cs: 'Karlovarský', en: 'Karlovy Vary', stems: ['karlovar', 'karlovy vary'] },
  { key: 'ulk', cs: 'Ústecký', en: 'Ústí nad Labem', stems: ['ústeck', 'ustecky', 'ústí'] },
  { key: 'lbk', cs: 'Liberecký', en: 'Liberec', stems: ['libereck', 'liberec'] },
  { key: 'hkk', cs: 'Královéhradecký', en: 'Hradec Králové', stems: ['královéhrad', 'hradec'] },
  { key: 'pak', cs: 'Pardubický', en: 'Pardubice', stems: ['pardubic'] },
  { key: 'vys', cs: 'Vysočina', en: 'Vysočina', stems: ['vysočin', 'vysocin'] },
  { key: 'jhm', cs: 'Jihomoravský', en: 'South Moravian', stems: ['jihomorav', 'south morav'] },
  { key: 'olk', cs: 'Olomoucký', en: 'Olomouc', stems: ['olomouc'] },
  { key: 'zlk', cs: 'Zlínský', en: 'Zlín', stems: ['zlín', 'zlin'] },
  { key: 'msk', cs: 'Moravskoslezský', en: 'Moravian-Silesian', stems: ['moravskoslez', 'moravian-sil', 'moravian sil'] },
];

export function czRegionOf(place) {
  if (place.countryCode && place.countryCode !== 'CZ') return null;
  const r = (place.region || '').toLowerCase();
  if (!r) return null;
  return CZ_REGIONS.find((reg) => reg.stems.some((s) => r.includes(s))) || null;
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
    const y = (p.date || '').slice(0, 4);
    if (y) years.set(y, (years.get(y) || 0) + 1);
  }
  const dates = visited.map((p) => p.date).filter(Boolean).sort();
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
  el.innerHTML = `
    <div class="stat-tiles">
      <div class="tile"><b>${s.visited}</b><span>${t('st_visited')}</span></div>
      <div class="tile"><b>${s.wish}</b><span>${t('st_wish')}</span></div>
      <div class="tile"><b>${s.photos}</b><span>${t('st_photos')}</span></div>
      <div class="tile"><b>${s.regions.size}<small>/14</small></b><span>${t('st_regions')}</span></div>
    </div>
    <details class="stat-more">
      <summary>${t('st_more')}</summary>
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

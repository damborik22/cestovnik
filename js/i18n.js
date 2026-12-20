// Czech and English strings. Czech is the default.
const STRINGS = {
  cs: {
    layers: 'Styl mapy', my_location: 'Moje poloha', settings: 'Nastavení',
    map_style: 'Styl mapy', close: 'Zavřít', save: 'Uložit', saved: 'Uloženo',
    api_key: 'Mapy.com API klíč', language: 'Jazyk', storage: 'Úložiště',
    api_key_help: 'Zdarma na <a href="https://developer.mapy.com/" target="_blank" rel="noopener">developer.mapy.com</a>. Klíč zůstává jen v tomto telefonu.',
    no_key: 'Bez Mapy.com API klíče se zobrazuje OpenStreetMap. Klíč zadáš v Nastavení.',
    locating: 'Hledám polohu…',
    loc_denied: 'Přístup k poloze je zakázán. Povol ho v Nastavení iPhonu › Soukromí › Polohové služby › Safari.',
    loc_failed: 'Polohu se nepodařilo zjistit.',
    storage_persistent: 'Trvalé (iOS ho sám nesmaže)',
    storage_best_effort: 'Běžné. Přidej aplikaci na plochu, aby bylo úložiště trvalé.',
    storage_used: 'Využito {0} z {1}',
    install_hint: 'Tip: v Safari klepni na Sdílet › Přidat na plochu.',
    set_outdoor: 'Turistická', set_basic: 'Základní', set_aerial: 'Letecká',
    set_winter: 'Zimní', set_osm: 'OpenStreetMap',
  },
  en: {
    layers: 'Map style', my_location: 'My location', settings: 'Settings',
    map_style: 'Map style', close: 'Close', save: 'Save', saved: 'Saved',
    api_key: 'Mapy.com API key', language: 'Language', storage: 'Storage',
    api_key_help: 'Free at <a href="https://developer.mapy.com/" target="_blank" rel="noopener">developer.mapy.com</a>. The key stays on this phone only.',
    no_key: 'Without a Mapy.com API key the map shows OpenStreetMap. Add the key in Settings.',
    locating: 'Finding your location…',
    loc_denied: 'Location access is blocked. Allow it in iPhone Settings › Privacy › Location Services › Safari.',
    loc_failed: 'Could not get your location.',
    storage_persistent: 'Persistent (iOS will not clear it)',
    storage_best_effort: 'Best effort. Add the app to your home screen to make it persistent.',
    storage_used: '{0} used of {1}',
    install_hint: 'Tip: in Safari tap Share › Add to Home Screen.',
    set_outdoor: 'Outdoor', set_basic: 'Basic', set_aerial: 'Aerial',
    set_winter: 'Winter', set_osm: 'OpenStreetMap',
  },
};

let lang = localStorage.getItem('lang') || (navigator.language || 'cs').slice(0, 2);
if (!STRINGS[lang]) lang = 'cs';

export function getLang() { return lang; }

export function setLang(l) {
  if (!STRINGS[l]) return;
  lang = l;
  localStorage.setItem('lang', l);
  applyI18n();
}

export function t(key, ...args) {
  let s = STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
  args.forEach((a, i) => { s = s.replace(`{${i}}`, a); });
  return s;
}

export function applyI18n(root = document) {
  document.documentElement.lang = lang;
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => { el.innerHTML = t(el.dataset.i18nHtml); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
    el.setAttribute('aria-label', el.title);
  });
}

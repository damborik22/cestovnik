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
    search_ph: 'Hledat místo nebo adresu', my_places: 'Moje místa', add_place: 'Přidat místo',
    pick_hint: 'Posuň mapu tak, aby křížek byl na místě. Nebo kdekoli na mapě dlouze podrž prst.',
    cancel: 'Zrušit', from_photos: 'Z fotek', add_here: 'Přidat sem',
    navigate: 'Navigovat', edit: 'Upravit', name: 'Název', date: 'Datum',
    notes: 'Poznámky', photos: 'Fotky', add_photos: 'Přidat fotky', delete_place: 'Smazat místo',
    status_visited: 'Navštíveno', status_wish: 'Chci navštívit', filter_all: 'Vše', filter_wish: 'Chci jet',
    new_place: 'Nové místo', edit_place: 'Upravit místo', unnamed: 'Bez názvu', remove: 'Odebrat',
    processing_photos: 'Zpracovávám fotky ({0})…', save_failed: 'Uložení selhalo: {0}',
    confirm_delete: 'Smazat „{0}“ i se všemi fotkami? Nejde to vrátit.',
    no_photo_gps: 'Fotky nemají polohu. Místo je uprostřed mapy, v editoru ho můžeš přejmenovat.',
    summary: 'Navštíveno {0} · Chci navštívit {1}',
    list_empty: 'Zatím tu nic není. Klepni na + nebo dlouze podrž prst na mapě.',
    search_needs_key: 'Hledání míst potřebuje Mapy.com API klíč (Nastavení).',
    no_results: 'Nic nenalezeno.', my_place: 'Moje místo',
    add_visited: '+ Navštíveno', add_wish: '+ Chci navštívit',
    backup: 'Záloha', restore: 'Obnovit', backup_now: 'Zálohovat',
    backup_never: 'Zatím nikdy. Záloha uloží místa, poznámky a originály fotek do souboru (např. na iCloud Drive).',
    backup_last: 'Poslední záloha: {0}',
    backup_summary: '{0} míst, {1} fotek, {2}. Záloha bude mít {3} {4}.',
    backup_parts_1: 'soubor', backup_parts_n: 'soubory',
    backup_building: 'Připravuji soubor {0} z {1}… ({2} / {3} fotek)',
    backup_ready: 'Soubor {0} z {1} je připravený ({2}). Klepni a ulož ho do Souborů (např. iCloud Drive).',
    backup_save: 'Uložit soubor {0} z {1}',
    backup_done: 'Hotovo. Záloha je uložená. Soubory si nech v bezpečí, třeba na iCloud Drive nebo v počítači.',
    backup_cancelled: 'Ukládání zrušeno. Zkus to znovu klepnutím na tlačítko.',
    backup_empty: 'Zatím není co zálohovat.',
    backup_reminder: 'Od poslední zálohy přibyly vzpomínky. Zálohuj v Nastavení › Záloha.',
    restoring: 'Obnovuji… {0} / {1}',
    restore_done: 'Obnoveno: {0} míst, {1} fotek ({2} už v telefonu bylo).',
    trip_ideas: 'Tipy na výlet', trip_ideas_hint: 'Vyber, co chceš na mapě vidět. Klepnutím na ikonu si místo uložíš.',
    poi_castle: 'Hrady a zámky', poi_ruins: 'Zříceniny', poi_view: 'Rozhledny a vyhlídky', poi_museum: 'Muzea', poi_peak: 'Vrcholy',
    poi_zoom_in: 'Přibliž mapu, ať se ukážou tipy na výlet.', poi_failed: 'Tipy na výlet se teď nepodařilo načíst.',
    st_visited: 'navštíveno', st_wish: 'chci navštívit', st_photos: 'fotek', st_regions: 'krajů ČR',
    st_more: 'Více statistik', st_regions_cz: 'Kraje', st_countries: 'Země', st_years: 'Místa podle roku',
    check_photos: 'Zkontrolovat fotky', checking: 'Kontroluji… {0} / {1}',
    check_summary: 'Fotek: {0}. V pořádku: {1}. Chybí originál: {2}. Náhled nejde vytvořit: {3}.',
    check_no_original: 'Bez originálu (iOS je ztratil): {0}',
    check_failed: 'Chyby: {0}',
    restore_errors: 'Nepodařilo se obnovit {0} položek: {1}',
    restore_missing_parts: 'Chybí části zálohy: {0}. Vyber je a obnov znovu.',
    backup_share_failed: 'Soubor se nepodařilo předat k uložení. Zkus to znovu.',
    backup_part_saved: 'Soubor {0} z {1} předán. Pokud se neuložil, klepni na Uložit znovu.',
    backup_next: 'Další soubor ({0} z {1})', backup_finish: 'Dokončit', backup_again: 'Uložit znovu',
    backup_incomplete: 'Záloha NENÍ úplná: {0} fotek se nepodařilo přečíst ({1}). Ostatní soubory jsou v pořádku.',
    err_not_a_backup: 'není to záloha Cestovníku', err_damaged: 'soubor je poškozený',
    err_recompressed: 'soubor byl znovu zkomprimován, použij původní .zip', err_newer_version: 'záloha je z novější verze aplikace',
    no_preview: 'U {0} fotek nejde udělat náhled. Originály se uloží i tak.',
    storage_full: 'V telefonu došlo místo pro aplikaci. Nic dalšího se neuložilo; uvolni místo a zkus to znovu.',
    not_persistent: 'Pozor: iOS zatím nepovolil trvalé úložiště. Dokud nebude záloha, nemaž aplikaci z plochy.',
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
    search_ph: 'Search a place or address', my_places: 'My places', add_place: 'Add place',
    pick_hint: 'Move the map so the cross is on the spot. Or long-press anywhere on the map.',
    cancel: 'Cancel', from_photos: 'From photos', add_here: 'Add here',
    navigate: 'Navigate', edit: 'Edit', name: 'Name', date: 'Date',
    notes: 'Notes', photos: 'Photos', add_photos: 'Add photos', delete_place: 'Delete place',
    status_visited: 'Visited', status_wish: 'Want to visit', filter_all: 'All', filter_wish: 'Want to go',
    new_place: 'New place', edit_place: 'Edit place', unnamed: 'Unnamed', remove: 'Remove',
    processing_photos: 'Processing photos ({0})…', save_failed: 'Saving failed: {0}',
    confirm_delete: 'Delete "{0}" and all its photos? This cannot be undone.',
    no_photo_gps: 'The photos have no location. The place is at the map centre; you can rename it in the editor.',
    summary: 'Visited {0} · Want to visit {1}',
    list_empty: 'Nothing here yet. Tap + or long-press on the map.',
    search_needs_key: 'Place search needs the Mapy.com API key (Settings).',
    no_results: 'No results.', my_place: 'My place',
    add_visited: '+ Visited', add_wish: '+ Want to visit',
    backup: 'Backup', restore: 'Restore', backup_now: 'Back up',
    backup_never: 'Never yet. A backup saves places, notes and original photos to a file (e.g. on iCloud Drive).',
    backup_last: 'Last backup: {0}',
    backup_summary: '{0} places, {1} photos, {2}. The backup will be {3} {4}.',
    backup_parts_1: 'file', backup_parts_n: 'files',
    backup_building: 'Preparing file {0} of {1}… ({2} / {3} photos)',
    backup_ready: 'File {0} of {1} is ready ({2}). Tap to save it to Files or iCloud Drive.',
    backup_save: 'Save file {0} of {1}',
    backup_done: 'Done. Your backup is saved. Keep the files somewhere safe, like iCloud Drive or your computer.',
    backup_cancelled: 'Saving was cancelled. Tap the button to try again.',
    backup_empty: 'Nothing to back up yet.',
    backup_reminder: 'New memories since your last backup. Back up in Settings › Backup.',
    restoring: 'Restoring… {0} / {1}',
    restore_done: 'Restored {0} places and {1} photos ({2} were already on the phone).',
    trip_ideas: 'Trip ideas', trip_ideas_hint: 'Choose what to show on the map. Tap an icon to save the place.',
    poi_castle: 'Castles & chateaux', poi_ruins: 'Ruins', poi_view: 'Lookout towers & views', poi_museum: 'Museums', poi_peak: 'Peaks',
    poi_zoom_in: 'Zoom in to see trip ideas.', poi_failed: 'Could not load trip ideas right now.',
    st_visited: 'visited', st_wish: 'want to visit', st_photos: 'photos', st_regions: 'Czech regions',
    st_more: 'More stats', st_regions_cz: 'Regions', st_countries: 'Countries', st_years: 'Places by year',
    check_photos: 'Check photos', checking: 'Checking… {0} / {1}',
    check_summary: 'Photos: {0}. OK: {1}. Original missing: {2}. Preview failed: {3}.',
    check_no_original: 'No original (lost by iOS): {0}',
    check_failed: 'Errors: {0}',
    restore_errors: '{0} items could not be restored: {1}',
    restore_missing_parts: 'Backup parts missing: {0}. Select them and restore again.',
    backup_share_failed: 'Could not hand the file over for saving. Please try again.',
    backup_part_saved: 'File {0} of {1} handed over. If it was not saved, tap Save again.',
    backup_next: 'Next file ({0} of {1})', backup_finish: 'Finish', backup_again: 'Save again',
    backup_incomplete: 'The backup is NOT complete: {0} photos could not be read ({1}). The other files are fine.',
    err_not_a_backup: 'not a Cestovník backup', err_damaged: 'the file is damaged',
    err_recompressed: 'the file was compressed again, use the original .zip', err_newer_version: 'the backup is from a newer app version',
    no_preview: 'Could not make a preview for {0} photos. The originals are saved anyway.',
    storage_full: 'The phone has run out of space for the app. Nothing more was saved; free some space and try again.',
    not_persistent: 'Note: iOS has not granted persistent storage yet. Until backups exist, do not remove the app from the home screen.',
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
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
    el.setAttribute('aria-label', el.title);
  });
}

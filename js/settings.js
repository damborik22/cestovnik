// Small settings store in localStorage. The Mapy.com key never leaves the phone
// except in tile requests to api.mapy.com.
const DEFAULTS = { mapyKey: '', mapset: 'outdoor', categories: {}, own: [] };

function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('settings') || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export const settings = load();

export function saveSettings(patch) {
  Object.assign(settings, patch);
  localStorage.setItem('settings', JSON.stringify(settings));
}

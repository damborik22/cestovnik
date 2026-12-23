// Trips group visits. A visit carries the name of its trip in `trip`, so trips
// need no storage of their own: they travel in backups with the places, and a
// trip exists as long as a visit belongs to it.
import * as store from './store.js';
import { visitsOf, visitFields } from './visits.js';
import { t } from './i18n.js';

export const cleanTrip = (name) => String(name || '').normalize('NFC').replace(/\s+/g, ' ').trim();

// Every visit of every place: [{ key, place, visit }]
export function allVisits(places) {
  return places.filter((p) => p.status !== 'wish').flatMap((place) => visitsOf(place)
    .map((visit) => ({ key: `${place.id}|${visit.id}`, place, visit })));
}

export const inTrip = (place, name) => visitsOf(place).some((v) => v.trip === name);

// [{ name, stops (visits, oldest first), from, to }], the latest trip first.
export function allTrips(places) {
  const trips = new Map();
  allVisits(places).filter((s) => s.visit.trip).forEach((s) => {
    if (!trips.has(s.visit.trip)) trips.set(s.visit.trip, []);
    trips.get(s.visit.trip).push(s);
  });
  return [...trips].map(([name, stops]) => {
    stops.sort((a, b) => (a.visit.date || '9').localeCompare(b.visit.date || '9')
      || (a.place.createdAt || '').localeCompare(b.place.createdAt || ''));
    const dates = stops.map((s) => s.visit.date).filter(Boolean);
    return { name, stops, from: dates[0] || '', to: dates[dates.length - 1] || '' };
  }).sort((a, b) => (b.to || '9').localeCompare(a.to || '9') || a.name.localeCompare(b.name));
}

// The existing trip with this name, whatever the capitals, or the name itself.
export function matchTrip(places, name) {
  const wanted = cleanTrip(name);
  const same = allVisits(places).find((s) => s.visit.trip?.toLowerCase() === wanted.toLowerCase());
  return same ? same.visit.trip : wanted;
}

// The menu of trips; its last choice opens a field for the name of a new one.
export function fillTripMenu(sel, input, names, chosen = null) {
  sel.replaceChildren(new Option(t('trip_none'), ''), ...names.map((n) => new Option(n, n)),
    new Option(t('trip_new_option')));
  sel.selectedIndex = chosen ? names.indexOf(chosen) + 1 : 0;
  input.value = '';
  input.classList.add('hidden');
}
const newTripChosen = (sel) => sel.selectedIndex === sel.options.length - 1;
export function initTripMenu(sel, input) {
  sel.addEventListener('change', () => {
    input.classList.toggle('hidden', !newTripChosen(sel));
    if (newTripChosen(sel)) input.focus();
  });
}
// The trip chosen in the menu, or null.
export function chosenTrip(sel, input, places) {
  return (newTripChosen(sel) ? matchTrip(places, input.value) : sel.value) || null;
}

// Makes the visits in `keys` the stops of the trip; others in `oldName` leave it.
export async function saveTrip(places, oldName, name, keys) {
  for (const p of places) {
    const cur = await store.getPlaceRaw(p.id); // the newest version, not the one on screen
    if (!cur || cur.deletedAt) continue;
    let changed = false;
    const visits = visitsOf(cur).map((v) => {
      const trip = keys.has(`${p.id}|${v.id}`) ? name : (oldName && v.trip === oldName ? null : v.trip);
      if ((trip || null) === (v.trip || null)) return v;
      changed = true;
      return { ...v, trip };
    });
    if (changed) await store.savePlace({ ...cur, ...visitFields(visits) });
  }
}

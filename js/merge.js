// Joins two places that are really one. The first keeps its name and position;
// the visits, photos, notes and categories of both end up in it.
import { storedVisits, newVisit, visitFields, visitOfPhoto, daysApart, GAP_DAYS } from './visits.js';

// Visits with the photos of each. A place not visited yet has none, unless
// earlier visits are kept in it.
function stays(place, photos) {
  const visits = storedVisits(place);
  if (place.status === 'wish' && visits.length < 2) return [];
  return visits.map((visit) => ({ visit, photos: photos.filter((ph) => visitOfPhoto(ph, visits) === visit) }))
    .filter(({ visit, photos: own }) => visit.date || visit.trip || visit.note || own.length);
}

// A visit covers its date and the days in a row on which photos were taken, so
// a longer stay is one visit, while an odd photo from another year is not.
function days(s) {
  const taken = [...new Set(s.photos.map((ph) => ph.takenAt?.slice(0, 10)).filter(Boolean))];
  if (!s.visit.date) return taken;
  const covered = [s.visit.date];
  for (let more = true; more;) {
    const next = taken.filter((d) => !covered.includes(d) && covered.some((c) => daysApart(c, d) <= GAP_DAYS));
    covered.push(...next);
    more = next.length > 0;
  }
  return covered;
}
function gap(a, b) {
  const [da, db] = [days(a), days(b)];
  if (!da.length && !db.length) return 0;
  return da.reduce((min, x) => db.reduce((m, y) => Math.min(m, daysApart(x, y)), min), Infinity);
}

// Adds a day to a place: { place, visitOf } as below, and the id of its visit.
export function mergeDay(place, photos, day, trip) {
  const added = { id: '+', takenAt: day, thumb: null };
  const r = mergePlaces(place, photos, { status: 'visited', visits: [{ ...newVisit(day), trip }], date: day }, [added]);
  if (r.place.coverPhotoId === added.id) r.place.coverPhotoId = null;
  const visitId = r.visitOf.get(added.id) || r.place.visits[0].id;
  r.visitOf.delete(added.id);
  return { ...r, visitId };
}

const together = (...texts) => [...new Set(texts.map((x) => (x || '').trim()).filter(Boolean))].join('\n\n');

// A note kept with the only visit of a place that is not visited yet.
const wishNote = (p) => (p.status === 'wish' && storedVisits(p).length < 2 ? storedVisits(p)[0].note : '');

// The photo a place shows when none is starred, as in store.photoSummary.
const shown = (place, photos) => (photos.find((ph) => ph.id === place.coverPhotoId && ph.thumb)
  || photos.find((ph) => ph.thumb) || photos[0])?.id || null;

// Photos come from store.photosFor(), earliest first.
// Returns { place, visitOf: photo id -> visit id, or null when there is one visit }.
export function mergePlaces(a, photosA, b, photosB) {
  const all = stays(a, photosA);
  const kept = [...all];
  for (const s of stays(b, photosB)) {
    // the same visit entered twice becomes one; one that is in another trip stays apart
    const same = kept.filter((k) => gap(k, s) <= GAP_DAYS && !(k.visit.trip && s.visit.trip && k.visit.trip !== s.visit.trip))
      .sort((x, y) => gap(x, s) - gap(y, s))[0];
    if (same) {
      const i = all.indexOf(same);
      const { visit } = same;
      const joined = {
        visit: {
          ...visit,
          date: [visit.date, s.visit.date].filter(Boolean).sort()[0] || null,
          trip: visit.trip || s.visit.trip,
          note: together(visit.note, s.visit.note),
        },
        photos: [...same.photos, ...s.photos],
      };
      all[i] = joined;
      kept[kept.indexOf(same)] = joined;
    } else {
      all.push({ visit: { ...s.visit, id: newVisit().id }, photos: s.photos }); // ids may repeat between places
    }
  }
  const visits = all.length ? all.map((s) => s.visit) : [newVisit()];
  const visitOf = new Map();
  if (visits.length > 1) all.forEach((s) => s.photos.forEach((ph) => visitOf.set(ph.id, s.visit.id)));
  return {
    place: {
      ...a,
      name: a.name || b.name || '',
      status: a.status === 'visited' || b.status === 'visited' ? 'visited' : 'wish',
      ...visitFields(visits),
      notes: together(a.notes, wishNote(a), b.notes, wishNote(b)),
      categories: [...new Set([...(a.categories || []), ...(b.categories || [])])],
      coverPhotoId: shown(a, photosA) || shown(b, photosB),
    },
    visitOf,
  };
}

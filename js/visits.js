// Visits: a place can be visited more than once. Each visit has its own date,
// trip and note; photos belong to one of them.
//
// place.visits = [{ id, date, trip, note }]. place.date is always the date of
// the latest visit. Places saved before there were visits have one, made here.

import { uuid } from './store.js';

const FIRST = 'v1';
export const GAP_DAYS = 1; // days in a row are one visit, a longer break means another

// Records can come from a backup file, so nothing about their shape is trusted.
const text = (v) => (typeof v === 'string' ? v : '');

export function visitsOf(p) {
  if (p.status === 'wish') return [{ id: FIRST, date: null, trip: null, note: '' }]; // not visited yet
  return storedVisits(p);
}

// Also what a place holds from the time before it was marked as "want to visit".
export function storedVisits(p) {
  const visits = (Array.isArray(p.visits) ? p.visits : []).filter((v) => v && typeof v === 'object')
    .map((v) => ({ id: text(v.id) || FIRST, date: text(v.date) || null, trip: text(v.trip) || null, note: text(v.note) }));
  if (visits.length > 1) return visits;
  return [{ id: FIRST, trip: null, note: '', ...visits[0], date: text(p.date) || null }];
}

export const newVisit = (date = null) => ({ id: uuid(), date, trip: null, note: '' });

// The fields to save with a place.
export function visitFields(visits) {
  return { visits, date: visits.map((v) => v.date).filter(Boolean).sort().pop() || null };
}

export const sortVisits = (visits) => [...visits].sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));

export function yearsOf(p) {
  const years = [...new Set(visitsOf(p).map((v) => (v.date || '').slice(0, 4)).filter(Boolean))].sort();
  return years.length ? years : ['none'];
}

export const daysApart = (a, b) => Math.abs(Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 864e5;

// The dated visit closest to a day, or null.
export function nearestVisit(visits, day) {
  return visits.filter((v) => v.date)
    .sort((a, b) => daysApart(a.date, day) - daysApart(b.date, day))[0] || null;
}

// The visit a photo belongs to: the one it was added to, else the closest in time.
export function visitOfPhoto(photo, visits) {
  return visits.find((v) => v.id === photo.visitId)
    || (photo.takenAt && nearestVisit(visits, photo.takenAt)) || visits[0];
}

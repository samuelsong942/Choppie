// Each account's study records: study days, missed questions, bookmarks, notes and timetable.
import { userKey } from './account.js';

export const KCSE_2027 = '2027-11-08';

export function loadStudy() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(userKey('study'))) || {}; } catch { /* start fresh */ }
  return { days: [], mistakes: {}, bookmarks: [], notes: {}, timetable: [], exam: KCSE_2027, ...saved };
}

export function changeStudy(change) {
  const data = loadStudy();
  change(data);
  try { localStorage.setItem(userKey('study'), JSON.stringify(data)); return true; } catch { return false; }
}

// Local date as YYYY-MM-DD, so a day ends at midnight where the student is.
export function isoDay(offset = 0, from = new Date()) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const markStudied = () => changeStudy((s) => { if (!s.days.includes(isoDay())) s.days.push(isoDay()); });

// The streak survives until a whole day is missed.
export function streak() {
  const days = new Set(loadStudy().days);
  let offset = days.has(isoDay()) ? 0 : -1;
  let count = 0;
  while (days.has(isoDay(offset))) { count++; offset--; }
  return count;
}

export const recordAnswer = (topicId, question, right) => changeStudy((s) => {
  const key = `${topicId}|${question}`;
  if (right) delete s.mistakes[key];
  else s.mistakes[key] = true;
});

export function daysUntil(date) {
  const [y, m, d] = date.split('-').map(Number);
  const now = new Date();
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
}

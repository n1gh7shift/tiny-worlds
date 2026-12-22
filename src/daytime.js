// Which look the scene should have right now, from the real sunrise and sunset. Uses the panel's own clock.
const LAT = -33.87, LON = 151.21; // Sydney. Change these if the panel lives elsewhere.
const BEFORE = 60, AFTER = 30; // the sunset look runs from an hour before the sun goes down to half an hour after
const RAD = Math.PI / 180;

// Sunrise and sunset in minutes after local midnight (good to a few minutes).
export function sunTimes(date) {
  const day = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12) - new Date(date.getFullYear(), 0, 1, 12)) / 864e5) + 1;
  const tilt = -23.44 * Math.cos((2 * Math.PI / 365) * (day + 10)) * RAD;
  const b = (2 * Math.PI / 365) * (day - 81);
  const drift = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b); // clock time vs sun time
  const noon = 720 - 4 * LON - drift - date.getTimezoneOffset();
  const half = 4 * Math.acos((Math.sin(-0.833 * RAD) - Math.sin(LAT * RAD) * Math.sin(tilt)) / (Math.cos(LAT * RAD) * Math.cos(tilt))) / RAD;
  return { rise: noon - half, set: noon + half };
}
export function timeOfDay(date) {
  const { rise, set } = sunTimes(date), now = date.getHours() * 60 + date.getMinutes();
  if (now < rise || now >= set + AFTER) return 'night';
  return now < set - BEFORE ? 'day' : 'sunset';
}
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const timeText = (d) => `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'am' : 'pm'}`;
export const dateText = (d) => `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

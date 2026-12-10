// The refresh schedule, kept in code: every 4 hours, starting at 08:05 Zurich local time, just after the SLF bulletin is issued at 08:00
// (08:05, 12:05, 16:05, 20:05, 00:05, 04:05). Follows daylight saving because it works on local time.
import { localParts } from './time.mjs';

export const SLOT_MINUTES = 4 * 60;
export const FIRST_SLOT_MIN = 8 * 60 + 5; // minutes after local midnight

/** Start (UTC ms) of the schedule slot that `now` falls in. */
export function currentSlotStart(now = Date.now()) {
  const p = localParts(now);
  const minuteOfDay = p.hour * 60 + p.minute;
  const sinceFirst = (((minuteOfDay - FIRST_SLOT_MIN) % 1440) + 1440) % 1440;
  const intoSlot = sinceFirst % SLOT_MINUTES;
  const secondsIn = Math.floor(now / 1000) % 60;
  return now - (intoSlot * 60 + secondsIn) * 1000 - (now % 1000);
}

/** True when the saved data predates the current slot, so a refresh is due. */
export function isDue(latest, now = Date.now()) {
  if (!latest?.generated_at) return true;
  return Date.parse(latest.generated_at) < currentSlotStart(now);
}

// Pure time helpers, shared by map.js and the Node checks. No DOM, no map.
export const TZ = "America/Toronto";

/** "open" | "closed" | "upcoming" for a segment's properties at instant `now`. */
export function segmentStatus(props, now) {
  const opens = Date.parse(props.opens);
  const closes = Date.parse(props.closes);
  if (Number.isNaN(opens) || Number.isNaN(closes)) return "invalid";
  if (now < opens) return "upcoming"; // should never ship (brief 4.2), see scripts/check.js
  if (now < closes) return "open";
  return "closed";
}

const fmt = (opts) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, ...opts });
const dayFmt = fmt({ weekday: "short", month: "short", day: "numeric" });
const timeFmt = fmt({ hour: "numeric", minute: "2-digit", hour12: true });

/** e.g. "Sat, Apr 10, 11:59 p.m." -> normalised to "Sat Apr 10, 11:59 PM" (Toronto time). */
export function formatRaceTime(iso) {
  const d = new Date(iso);
  const day = dayFmt.format(d).replace(/,/g, "");
  const time = timeFmt.format(d).replace(/\s?a\.m\./i, " AM").replace(/\s?p\.m\./i, " PM");
  return `${day}, ${time}`;
}

/** Toronto-local date of the next Sunday drop, as "Sun Apr 11" (today if it's Sunday). */
export function nextDropLabel(now) {
  const parts = Object.fromEntries(
    fmt({ weekday: "short", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(now)).map((p) => [p.type, p.value]),
  );
  const dow = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday.replace(".", ""));
  const daysAhead = (7 - dow) % 7;
  // Noon UTC on the Toronto calendar date, shifted by whole days: safe across DST.
  const target = new Date(Date.UTC(+parts.year, +parts.month - 1, +parts.day + daysAhead, 12));
  const label = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" })
    .format(target).replace(/,/g, "");
  return daysAhead === 0 ? `tonight (${label})` : label;
}

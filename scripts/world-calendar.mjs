/**
 * Dates in whatever calendar the world uses.
 *
 * The campaign calendar (calendar.mjs) is optional. When the world runs on another one (dnd5e's Harptos or Greyhawk, or
 * Simple Timekeeping's), the Hearth reads game.time.calendar as it is: its months, weeks, leap days and seasons. Nothing
 * here registers, edits or switches a calendar. A calendar imported from a file is read this way too, and adds its moons
 * and events.
 */
import * as Cal from "./calendar.mjs";

const TIMEKEEPING = "simple-timekeeping";
const cal = () => game.time.calendar;
const loc = s => game.i18n.localize(String(s ?? ""));
const mod = (a, n) => ((a % n) + n) % n;

/** Simple Timekeeping's settings while it is active, or null. */
function timekeeping() {
  if ( !game.modules.get(TIMEKEEPING)?.active || Cal.isImported() ) return null;
  try { return game.settings.get(TIMEKEEPING, "configuration") ?? {}; } catch(err) { return {}; }
}

/** Is there another calendar to show? False while the campaign calendar is in use, or if the world has no months. */
export const isOther = () => !Cal.isActive() && !!cal()?.months?.values?.length;

/** What to add to a stored year to get the year people see. Simple Timekeeping counts from 1 and ignores yearZero. */
export const yearShift = () => (!Cal.isActive() && timekeeping() ? 1 : Number(cal()?.years?.yearZero) || 0);

/* ---------- days ---------- */

export const secondsPerDay = () => {
  const d = cal()?.days ?? {};
  return (Number(d.hoursPerDay) || 24) * (Number(d.minutesPerHour) || 60) * (Number(d.secondsPerMinute) || 60);
};
/** Whole days since the start of world time. */
export const dayIndex = (t = game.time.worldTime) => Math.floor(t / secondsPerDay());
const partsOfDay = day => cal().timeToComponents(day * secondsPerDay());

/* ---------- dates as text ---------- */

function text(t, formatter, plain) {
  try {
    const c = cal().timeToComponents(t);
    if ( Cal.isActive() ) {
      const p = Cal.dateParts(cal(), c);
      return `${p.D} of ${p.month}${plain.year ? `, ${p.yearText}` : ""}`;
    }
    // Simple Timekeeping's calendars don't have dnd5e's formatters, and the year has to match its clock.
    if ( !timekeeping() ) try { return cal().format(c, formatter); } catch(err) { /* a calendar without that formatter */ }
    return `${(c.dayOfMonth ?? 0) + 1} ${loc(cal().months.values[c.month]?.name)}${plain.year ? ` ${c.year + yearShift()}` : ""}`;
  } catch(err) { return ""; }
}
export const dateText = (t = game.time.worldTime) => text(t, "formatMonthDayYear", { year: true });
export const monthDayText = (t = game.time.worldTime) => text(t, "formatMonthDay", { year: false });
/** The year on its own, as people write it. */
export function yearText(t = game.time.worldTime) {
  return yearLabel(cal().timeToComponents(t).year ?? 0);
}
/** The same for a year as Foundry stores it. */
export const yearLabel = year => (Cal.inUse() ? Cal.yearText(year + yearShift()) : String(year + yearShift()));

/* ---------- seasons ---------- */

/** The Hearth has four season colours: spring, summer, autumn, winter. Match by name, then by order. */
const TONES = [/spring|bloom/i, /summer/i, /autumn|fall|harvest/i, /winter/i];
function seasonOf(components) {
  const s = cal().seasons?.values?.[components.season];
  if ( !s || s.name === "Missing Seasons" ) return null; // what Simple Timekeeping calls having none
  const name = loc(s.name), tone = TONES.findIndex(r => r.test(name));
  return { name, tone: tone >= 0 ? tone : components.season % 4 };
}
export const seasonAt = (t = game.time.worldTime) => seasonOf(cal().timeToComponents(t));

/* ---------- months ---------- */

const monthDays = c => {
  const m = cal().months.values[c.month] ?? {};
  return Math.max(1, Number(c.leapYear ? (m.leapDays ?? m.days) : m.days) || 1);
};

// Foundry's own leap-year calendars (14.369) read the last day of a leap year as the 1st of the next, so the 1st comes twice.
const repeats = day => {
  const a = partsOfDay(day), b = partsOfDay(day + 1);
  return a.year === b.year && a.day === b.day;
};

// Months are found by stepping from a day the calendar has read, not by adding up lengths, so leap days, festivals
// outside the months and calendars with their own rules all come out as the calendar has them.
function monthFrom(first) {
  if ( repeats(first) ) first++;
  const c = partsOfDay(first), days = monthDays(c);
  return { first, days, index: c.month, year: c.year, dayOfYear: c.day, weekday: c.dayOfWeek ?? 0,
    name: loc(cal().months.values[c.month]?.name), season: seasonOf(partsOfDay(first + Math.floor(days / 2))) };
}

/** The month `offset` months from today's: { first, days, index, year, dayOfYear, weekday, name, season }. first is a day index. */
export function month(offset = 0) {
  const today = dayIndex();
  let m = monthFrom(today - (partsOfDay(today).dayOfMonth ?? 0));
  for ( let i = 0; i < offset; i++ ) m = monthFrom(m.first + m.days);
  for ( let i = 0; i > offset; i-- ) {
    const last = m.first - (repeats(m.first - 1) ? 2 : 1);
    m = monthFrom(last - (partsOfDay(last).dayOfMonth ?? 0));
  }
  return m;
}

/** Every month of the year `m` is in. */
export function monthsOfYear(m) {
  const out = [];
  for ( let x = monthFrom(m.first - m.dayOfYear); x.year === m.year && out.length < 60; x = monthFrom(x.first + x.days) ) out.push(x);
  return out;
}

export const weekdays = () => (cal().days?.values ?? []).map(d => loc(d.name));
/** Empty cells before the 1st, so days sit under their weekday. */
export const blanksBefore = m => mod(m.weekday, Math.max(1, weekdays().length));

/**
 * World time for a date typed by the GM: year as people see it, month as an index into the calendar's months, day from 1
 * (kept inside the month). Null if this year doesn't have that month.
 */
export function timeOf({ year, month: index, day = 1, hour = 0, minute = 0 }) {
  const y = Math.round(Number(year) || 0) - yearShift();
  let at = Math.floor(cal().componentsToTime({ year: y, day: 0 }) / secondsPerDay());
  // Some calendars are a day or so out when turning a leap year into time. Step to the real first day of the year.
  for ( let i = 0; i < 12; i++ ) {
    const c = partsOfDay(at);
    if ( c.year === y ) { at -= c.day; break; }
    at += Math.sign(y - c.year);
  }
  if ( partsOfDay(at).year !== y ) return null;
  const m = monthsOfYear(monthFrom(at)).find(x => x.index === index);
  if ( !m ) return null;
  const d = m.first + Math.max(1, Math.min(m.days, Math.round(Number(day) || 1))) - 1;
  const { minutesPerHour = 60, secondsPerMinute = 60 } = cal().days;
  return d * secondsPerDay() + ((Math.round(Number(hour) || 0) * minutesPerHour) + Math.round(Number(minute) || 0)) * secondsPerMinute;
}

/* ---------- an imported calendar's events ---------- */

/** What happens on a day (GM-only events only with `secrets`). Other calendars have no events here. */
export const events = (day, secrets) => (Cal.isImported() ? Cal.imported().eventsOn(day).filter(e => secrets || !e.gm) : []);
export const monthNote = m => (Cal.isImported() ? Cal.imported().data.months[m.index]?.note ?? "" : "");

/* ---------- moons (an imported calendar's, or Simple Timekeeping's) and weather ---------- */

/** The weather on Simple Timekeeping's clock, or null. */
export function weather() {
  const label = String(timekeeping()?.weatherLabel ?? "").trim();
  return label ? { text: loc(label) } : null;
}

/** An imported calendar's moons, or Simple Timekeeping's: the GM's own, or the calendar's. Foundry's own calendars have none. */
export function moons(secrets = game.user.isGM) {
  if ( Cal.isImported() ) return Cal.imported().data.moons.filter(m => secrets || !m.gm);
  const cfg = timekeeping();
  if ( !cfg ) return [];
  let list = CONFIG.time.worldCalendarConfig?.moons?.values;
  if ( cfg.useCustomMoons && cfg.customMoons?.length > 10 ) {
    try { const j = JSON.parse(cfg.customMoons); list = j?.moons?.values ?? j; } catch(err) { /* keep the calendar's */ }
  }
  return (Array.isArray(list) ? list : []).map(m => ({ name: loc(m.name || "Moon"), cycle: Number(m.cycleLength) || 30, offset: Number(m.offset) || 0, color: "#e9e6f2" }));
}

const PHASES = ["New", "Waxing crescent", "First quarter", "Waxing gibbous", "Full", "Waning gibbous", "Last quarter", "Waning crescent"];
const phase = (moon, day) => Math.floor(mod(day + moon.offset, moon.cycle) / (moon.cycle / 8));

/** As Cal.moonPhase, on Simple Timekeeping's eighths. full and new are true on the first day of that phase. */
export function moonPhase(moon, day) {
  if ( Cal.isImported() ) return Cal.imported().moonPhase(moon, day);
  const f = (mod(day + moon.offset, moon.cycle) / moon.cycle + 0.5) % 1;
  const i = phase(moon, day), first = i !== phase(moon, day - 1);
  return { f, name: PHASES[i], full: i === 4 && first, new: i === 0 && first, lit: Math.round(((1 + Math.cos(2 * Math.PI * f)) / 2) * 100) };
}

/** Days until a moon is next full (0 while it is, null if it never is). */
export function daysToFull(moon, day) {
  if ( Cal.isImported() ) return Cal.imported().daysToFull(moon, day);
  for ( let n = 0; n <= moon.cycle; n++ ) if ( phase(moon, day + n) === 4 ) return n;
  return 0;
}

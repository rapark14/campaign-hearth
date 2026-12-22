/**
 * The campaign's own calendar: 12 months of 4 weeks (7 days each, 336 days a year) in 4 seasons of 3 months.
 *
 * It is added to dnd5e's calendar list ("Campaign Calendar") and becomes Foundry's world calendar, so everything that
 * reads game.time.calendar follows it: dnd5e's calendar HUD and rests, the Ledger's dates and Dawn, the Atlas's
 * season and weather. Names, the year and days of note are a world setting the GM edits in the calendar editor;
 * edits apply live on every client.
 *
 * A calendar imported from a file (calendar-import.mjs) takes its place in that same list entry: the setting then also
 * holds `imported`, with its own months, weeks, leap years and seasons. isActive() is true only for the 12 x 28 calendar;
 * isImported() only for an imported one; inUse() for either.
 */
import { ImportedCalendar } from "./calendar-import.mjs";

const ID = "campaign-hearth";
export const CAL_KEY = "campaign";
const DAYS_PER_WEEK = 7, WEEKS = 4, MONTHS = 12;
export const DAYS_PER_MONTH = DAYS_PER_WEEK * WEEKS;

// A plain calendar for a new world (the first-run setup and the calendar editor rename everything). The WoW campaign's
// names (Thawmoon..., the White Lady and the Blue Child) are saved in that world's setting, not here.
export const DEFAULT_DEF = {
  name: "Campaign Calendar",
  seasons: ["Spring", "Summer", "Autumn", "Winter"],
  months: ["Early Spring", "Mid Spring", "Late Spring", "Early Summer", "Midsummer", "Late Summer",
    "Early Autumn", "Mid Autumn", "Late Autumn", "Early Winter", "Midwinter", "Late Winter"],
  monthNotes: Array(12).fill(""),
  days: ["Firstday", "Secondday", "Thirdday", "Fourthday", "Fifthday", "Sixthday", "Restday"],
  yearFormat: "Year {y}",
  year: 1,
  winterSeason: 3,
  holidays: [],
  // Moons: a cycle in days and the day of the year a full moon falls on (month, day), read in year 0 of world time.
  moons: [{ name: "The Moon", cycle: 28, month: 1, day: 14, color: "#e9e6f2" }]
};

/** The stored definition, filled out to the full shape. */
export function calendarDef() {
  let s = {};
  try { s = game.settings.get(ID, "calendar") ?? {}; } catch(err) { s = {}; }
  const fill = (arr, def, n) => Array.from({ length: n }, (_, i) => String(arr?.[i] ?? "").trim() || def[i]);
  return {
    ...DEFAULT_DEF, ...s,
    seasons: fill(s.seasons, DEFAULT_DEF.seasons, 4),
    months: fill(s.months, DEFAULT_DEF.months, MONTHS),
    monthNotes: Array.from({ length: MONTHS }, (_, i) => String(s.monthNotes?.[i] ?? DEFAULT_DEF.monthNotes[i] ?? "")),
    days: fill(s.days, DEFAULT_DEF.days, DAYS_PER_WEEK),
    holidays: Array.isArray(s.holidays) ? s.holidays : DEFAULT_DEF.holidays,
    year: Number.isFinite(Number(s.year)) ? Math.round(Number(s.year)) : DEFAULT_DEF.year,
    winterSeason: Math.max(0, Math.min(3, Number(s.winterSeason ?? 3))),
    moons: (Array.isArray(s.moons) ? s.moons : DEFAULT_DEF.moons).map(m => ({ name: String(m.name ?? "Moon"), cycle: Math.max(2, Math.round(Number(m.cycle) || 28)),
      month: Math.max(1, Math.min(MONTHS, Math.round(Number(m.month) || 1))), day: Math.max(1, Math.min(DAYS_PER_MONTH, Math.round(Number(m.day) || 1))),
      color: /^#[0-9a-f]{6}$/i.test(String(m.color ?? "")) ? m.color : "#e9e6f2",
      anchor: Number.isFinite(Number(m.anchor)) && m.anchor !== null && m.anchor !== "" ? Math.round(Number(m.anchor)) : null }))
  };
}

/** The imported calendar saved in the setting (ImportedCalendar), whether or not the world uses it, or null. */
let importedNow = null;
export const imported = () => importedNow;
function readImported() {
  importedNow = null;
  try {
    const data = game.settings.get(ID, "calendar")?.imported;
    if ( data?.months?.length ) importedNow = new ImportedCalendar(foundry.utils.deepClone(data));
  } catch(err) { console.error(`${ID} | The imported calendar couldn't be read, so the standard one is used.`, err); }
  return importedNow;
}

const abbr = name => String(name).replace(/[^A-Za-z]/g, "").slice(0, 3) || String(name).slice(0, 3);

/** The Foundry calendar config for a definition. yearZero makes the current world year read as def.year. */
export function buildConfig(def = calendarDef(), worldYear = null) {
  const yearZero = worldYear === null ? (Number(def.yearZero) || 0) : def.year - worldYear;
  return {
    name: def.name,
    years: { yearZero, firstWeekday: 0 },
    months: { values: def.months.map((name, i) => ({ name, abbreviation: abbr(name), ordinal: i + 1, days: DAYS_PER_MONTH })) },
    days: {
      values: def.days.map((name, i) => ({ name, abbreviation: abbr(name), ordinal: i + 1 })),
      daysPerYear: DAYS_PER_MONTH * MONTHS, hoursPerDay: 24, minutesPerHour: 60, secondsPerMinute: 60
    },
    seasons: { values: def.seasons.map((name, i) => ({ name, monthStart: i * 3 + 1, monthEnd: i * 3 + 3 })) }
  };
}

/** The Foundry calendar config for an imported calendar. */
function importedConfig(cal) {
  const d = cal.data, starts = d.seasons.map(s => cal.epochOf(d.yearZero, s.month, s.day) - cal.yearStart(d.yearZero) + 1);
  return {
    name: d.name,
    years: { yearZero: d.yearZero, firstWeekday: cal.parts(cal.epochAt(0)).weekday },
    months: { values: d.months.map((m, i) => ({ name: m.name, abbreviation: abbr(m.name), ordinal: i + 1, days: m.days, ...(m.leapDays ? { leapDays: m.leapDays } : {}) })) },
    days: { values: d.week.map((name, i) => ({ name, abbreviation: abbr(name), ordinal: i + 1 })),
      daysPerYear: cal.daysPerYear, hoursPerDay: d.hours, minutesPerHour: d.minutes, secondsPerMinute: 60 },
    seasons: { values: d.seasons.map((s, i) => {
      const next = starts.filter(x => x > starts[i]).sort((a, b) => a - b)[0] ?? Math.min(...starts);
      return { name: s.name, monthStart: null, monthEnd: null, dayStart: starts[i], dayEnd: next - 1 || cal.daysPerLeapYear };
    }) }
  };
}
const currentConfig = () => (importedNow ? importedConfig(importedNow) : buildConfig(calendarDef()));

const ordinal = n => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

/** Date parts for the current definition: { weekday, D, d, month, year, yearText, season, week }. */
export function dateParts(calendar = game.time.calendar, components = game.time.components) {
  const c = components ?? {};
  const d = (c.dayOfMonth ?? 0) + 1;
  const y = (c.year ?? 0) + (calendar?.years?.yearZero ?? 0);
  if ( importedNow ) {
    const { data } = importedNow, week = data.week.length;
    return { weekday: data.week[c.dayOfWeek ?? 0] ?? "", d, D: ordinal(d), month: data.months[c.month ?? 0]?.name ?? "", monthIndex: c.month ?? 0, y,
      yearText: yearText(y), season: data.seasons[c.season]?.name ?? "", seasonIndex: c.season ?? null, week: Math.floor((d - 1) / week) + 1 };
  }
  const def = calendarDef();
  return {
    weekday: def.days[((c.dayOfWeek ?? 0) % DAYS_PER_WEEK + DAYS_PER_WEEK) % DAYS_PER_WEEK],
    d, D: ordinal(d), month: def.months[c.month ?? 0] ?? "", monthIndex: c.month ?? 0, y,
    yearText: yearText(y),
    season: def.seasons[Math.floor((c.month ?? 0) / 3)] ?? "", seasonIndex: Math.floor((c.month ?? 0) / 3),
    week: Math.floor((d - 1) / DAYS_PER_WEEK) + 1
  };
}

/** A year number as this calendar writes it. */
export const yearText = y => String((importedNow ? importedNow.data.yearFormat : calendarDef().yearFormat) || "Year {y}").replace("{y}", y);
export const calendarName = () => importedNow?.data.name ?? calendarDef().name;

/** Is the world calendar this one? Chosen in dnd5e's settings, and not replaced since by a module such as Simple Timekeeping. */
export const inUse = () => game.settings.get("dnd5e", "calendar") === CAL_KEY
  && CONFIG.time.worldCalendarConfig === CONFIG.DND5E.calendar.calendars.find(c => c.value === CAL_KEY)?.config;
export const isActive = () => !importedNow && inUse();
export const isImported = () => !!importedNow && inUse();

/** True in the season marked as winter (the Atlas uses it for winter weather), or null if this calendar isn't in use. */
export function isWinter() {
  if ( isImported() ) return importedNow.data.winterSeason >= 0 ? game.time.components?.season === importedNow.data.winterSeason : null;
  if ( !isActive() ) return null;
  return dateParts().seasonIndex === calendarDef().winterSeason;
}

/** Days of note in a month (1-based month). */
export function holidaysIn(month) {
  return calendarDef().holidays.filter(h => Number(h.month) === month)
    .map(h => ({ ...h, day: Math.max(1, Math.min(DAYS_PER_MONTH, Number(h.day) || 1)) }));
}

/** The next days of note from today, with days until each: [{ name, note, month, day, inDays }]. */
export function upcoming(limit = 3, secrets = game.user.isGM) {
  if ( isImported() ) return importedNow.upcoming(Math.floor(game.time.worldTime / importedNow.secondsPerDay), limit, e => secrets || !e.gm);
  const c = game.time.components ?? {};
  const todayIndex = (c.month ?? 0) * DAYS_PER_MONTH + (c.dayOfMonth ?? 0);
  const year = DAYS_PER_MONTH * MONTHS;
  return calendarDef().holidays.map(h => {
    const idx = (Number(h.month) - 1) * DAYS_PER_MONTH + (Number(h.day) - 1);
    return { ...h, inDays: (idx - todayIndex + year) % year };
  }).sort((a, b) => a.inDays - b.inDays).slice(0, limit);
}

/* -------------------------------------------- */
/*  Moons                                        */
/* -------------------------------------------- */

export const DAYS_PER_YEAR = DAYS_PER_MONTH * MONTHS;
const PHASES = ["Full", "Waning gibbous", "Last quarter", "Waning crescent", "New", "Waxing crescent", "First quarter", "Waxing gibbous"];

/** Days since the start of world time (day 0 is the 1st of the first month of world year 0). */
export function dayIndex(worldTime = game.time.worldTime) {
  const c = game.time.calendar?.timeToComponents?.(worldTime) ?? game.time.components ?? {};
  return (c.year ?? 0) * DAYS_PER_YEAR + (c.month ?? 0) * DAYS_PER_MONTH + (c.dayOfMonth ?? 0);
}

/**
 * A moon's phase on an absolute day: { f, name, full, new, lit }. f is 0 at full and 0.5 at new; a moon's month/day
 * is a full moon in world year 0, so every later full moon follows from its cycle.
 */
export function moonPhase(moon, day) {
  const anchor = moon.anchor ?? ((moon.month - 1) * DAYS_PER_MONTH + (moon.day - 1));
  const p = (((day - anchor) % moon.cycle) + moon.cycle) % moon.cycle;
  const f = p / moon.cycle;
  // Full, the quarters and new each fall on exactly one day of the cycle; the days between are gibbous or crescent.
  const half = Math.round(moon.cycle / 2), q1 = Math.round(moon.cycle / 4), q3 = Math.round(moon.cycle * 3 / 4);
  const idx = p === 0 ? 0 : p < q1 ? 1 : p === q1 ? 2 : p < half ? 3 : p === half ? 4 : p < q3 ? 5 : p === q3 ? 6 : 7;
  return { f, name: PHASES[idx], full: p === 0, new: p === half, lit: Math.round(((1 + Math.cos(2 * Math.PI * f)) / 2) * 100), p };
}

/** The first full moon on or after the start of the current world year: { month, day } (1-based). */
export function firstFullThisYear(moon) {
  const yearStart = (game.time.components?.year ?? 0) * DAYS_PER_YEAR;
  const anchor = moon.anchor ?? ((moon.month - 1) * DAYS_PER_MONTH + (moon.day - 1));
  const d = (((anchor - yearStart) % moon.cycle) + moon.cycle) % moon.cycle;
  return { month: Math.floor(d / DAYS_PER_MONTH) + 1, day: (d % DAYS_PER_MONTH) + 1 };
}

/** The anchor for "a full moon falls on month/day of the current world year". */
export function anchorThisYear(month, day) {
  return (game.time.components?.year ?? 0) * DAYS_PER_YEAR + (month - 1) * DAYS_PER_MONTH + (day - 1);
}

/** Days until a moon is next full (0 = tonight). */
export function daysToFull(moon, day) {
  const { p } = moonPhase(moon, day);
  return p === 0 ? 0 : moon.cycle - p;
}

/** A small SVG of a moon at phase f (0 full, 0.5 new). */
export function moonSVG(f, color = "#e9e6f2", size = 16) {
  const r = 7, c = 8;
  const k = (1 + Math.cos(2 * Math.PI * f)) / 2;
  const waxing = f > 0.5;
  const rx = Math.abs(1 - 2 * k) * r;
  const outer = waxing ? 1 : 0;
  const inner = k > 0.5 ? (waxing ? 1 : 0) : (waxing ? 0 : 1);
  const lit = k < 0.02 ? "" : k > 0.98 ? `<circle cx="${c}" cy="${c}" r="${r}" fill="${color}"/>`
    : `<path d="M ${c} ${c - r} A ${r} ${r} 0 0 ${outer} ${c} ${c + r} A ${rx.toFixed(2)} ${r} 0 0 ${inner} ${c} ${c - r} Z" fill="${color}"/>`;
  return `<svg class="hh-moon" viewBox="0 0 16 16" width="${size}" height="${size}" aria-hidden="true"><circle cx="${c}" cy="${c}" r="${r}" fill="rgba(0,0,0,.55)" stroke="${color}" stroke-opacity=".45" stroke-width=".8"/>${lit}</svg>`;
}

/* -------------------------------------------- */
/*  Registration with dnd5e                     */
/* -------------------------------------------- */

let registered = false;
function registerSetting() {
  if ( registered ) return;
  registered = true;
  game.settings.register(ID, "calendar", { scope: "world", config: false, type: Object, default: {}, onChange: () => applyLive() });
}

/** Build the subclass on dnd5e's calendar class so its HUD, rests and formatters keep working. */
function calendarClass(Base) {
  return class CampaignCalendar extends Base {
    /* An imported calendar has its own leap years, weeks and seasons, so Foundry's sums are replaced for it. */
    isLeapYear(year) { return importedNow ? importedNow.isLeap(year + importedNow.data.yearZero) : super.isLeapYear(year); }
    countLeapYears(year) {
      if ( !importedNow ) return super.countLeapYears(year);
      return importedNow.leapsUntil(year + importedNow.data.yearZero) - importedNow.leapsUntil(importedNow.data.yearZero);
    }
    componentsToTime(components) {
      if ( !importedNow ) return super.componentsToTime(components);
      const { minutesPerHour, secondsPerMinute } = this.days;
      const days = importedNow.dayOf(importedNow.yearStart((components.year ?? 0) + importedNow.data.yearZero)) + (components.day ?? 0);
      return (days * importedNow.secondsPerDay) + ((((components.hour ?? 0) * minutesPerHour) + (components.minute ?? 0)) * secondsPerMinute) + (components.second ?? 0);
    }
    _decomposeTimeYears(time) {
      if ( !importedNow ) return super._decomposeTimeYears(time);
      const p = importedNow.parts(importedNow.epochAt(Math.floor(time / importedNow.secondsPerDay)));
      return { year: p.year - importedNow.data.yearZero, leapYear: p.leap, second: time - (importedNow.dayOf(importedNow.yearStart(p.year)) * importedNow.secondsPerDay) };
    }
    timeToComponents(time = 0) {
      const c = super.timeToComponents(time);
      if ( !importedNow ) return c;
      const p = importedNow.parts(importedNow.epochAt(Math.floor(time / importedNow.secondsPerDay)));
      return { ...c, dayOfWeek: p.weekday, season: p.season ?? undefined };
    }
    static formatMonthDay(calendar, components) {
      const p = dateParts(calendar, components);
      return `${p.D} of ${p.month}`;
    }
    static formatMonthDayYear(calendar, components) {
      const p = dateParts(calendar, components);
      return `${p.D} of ${p.month}, ${p.yearText}`;
    }
    static formatApproximateDate(calendar, components) {
      const p = dateParts(calendar, components);
      if ( importedNow ) {
        const part = (p.d - 1) / importedNow.monthDays(p.monthIndex, components.leapYear);
        return `${part < 1 / 3 ? "Early" : part < 2 / 3 ? "Mid" : "Late"} ${p.month}${p.season ? `, ${p.season.toLowerCase()}` : ""}`;
      }
      return `${["Early", "Early", "Late", "Late"][p.week - 1]} ${p.month}, ${p.season.toLowerCase()}`;
    }
  };
}

let CampaignCalendarClass = null;

// dnd5e fires this during its init, right before it picks the world calendar from its "calendar" setting.
Hooks.on("dnd5e.setupCalendar", () => {
  registerSetting();
  CampaignCalendarClass = calendarClass(CONFIG.time.worldCalendarClass);
  readImported();
  const entry = { value: CAL_KEY, label: importedNow ? `${importedNow.data.name} (imported)` : "Campaign Calendar (12 × 4 weeks)", config: currentConfig(), class: CampaignCalendarClass };
  const list = CONFIG.DND5E.calendar.calendars;
  const i = list.findIndex(c => c.value === CAL_KEY);
  if ( i >= 0 ) list[i] = entry; else list.push(entry);
});

Hooks.once("init", () => registerSetting());

/** Rebuild the world calendar from the setting without a reload (every client, on change). */
export function applyLive() {
  const using = inUse();
  readImported();
  if ( !game.ready || !using || !CampaignCalendarClass ) return;
  const entry = CONFIG.DND5E.calendar.calendars.find(c => c.value === CAL_KEY);
  const config = currentConfig();
  if ( entry ) entry.config = config;
  CONFIG.time.worldCalendarConfig = config;
  CONFIG.time.worldCalendarClass = CampaignCalendarClass;
  game.time.initializeCalendar();
  Hooks.callAll("updateWorldTime", game.time.worldTime, 0, {}, null);
}

/** Save a definition (GM). The year typed is the current in-world year; yearZero is derived from it. */
export async function saveDef(def, worldYear = game.time.components?.year ?? 0) {
  if ( !game.user.isGM ) return;
  const clean = { ...def, yearZero: Math.round(Number(def.year) || 1) - worldYear };
  delete clean.imported;
  await game.settings.set(ID, "calendar", clean);
}

/** Save an imported calendar (GM). The standard calendar's names stay in the setting, for going back to it. */
export async function saveImported(data) {
  if ( !game.user.isGM ) return;
  const { imported: old, ...rest } = game.settings.get(ID, "calendar") ?? {};
  await game.settings.set(ID, "calendar", { ...rest, imported: data });
}

/** Make this the world calendar (GM): dnd5e reads its setting at startup, so everyone reloads. */
export async function activate() {
  if ( !game.user.isGM ) return;
  const def = calendarDef();
  if ( !importedNow && !Number.isFinite(Number(game.settings.get(ID, "calendar")?.yearZero)) ) await saveDef(def);
  await game.settings.set("dnd5e", "calendar", CAL_KEY);
  const cfg = foundry.utils.deepClone(game.settings.get("dnd5e", "calendarConfig") ?? {});
  try { await game.settings.set("dnd5e", "calendarConfig", { ...cfg, enabled: true }); } catch(err) { /* older dnd5e */ }
  game.socket.emit(`module.${ID}`, { type: "reload" });
  foundry.utils.debouncedReload();
}

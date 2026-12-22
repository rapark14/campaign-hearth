/**
 * Calendars imported from a file (Fantasy-Calendar's JSON export), and the date math for them.
 *
 * Nothing here touches Foundry: parseCalendar() turns the file into plain data the campaign calendar's setting can hold,
 * and ImportedCalendar answers questions about it (which day is it, which season, what happens then). Months can have
 * any length, seasons can start mid-month, and leap years, moons and events follow Fantasy-Calendar's own rules.
 *
 * An "epoch" is Fantasy-Calendar's day count: 0 is the first day of year 1 (of year 0 if the calendar has one).
 */
const mod = (a, n) => ((a % n) + n) % n;
const num = (v, d = 0) => (v === null || v === "" || !Number.isFinite(Number(v)) ? d : Number(v));
const int = (v, d = 0) => Math.round(num(v, d));
const str = (v, n = 200) => String(v ?? "").trim().slice(0, n);
const list = v => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

const TONES = [/spring|bloom/i, /summer/i, /autumn|fall|harvest/i, /winter/i];
const MAX_NOTE = 1000;

/** Fantasy-Calendar's descriptions are HTML. The Hearth shows notes as plain text. */
export function plainText(html) {
  const names = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", ndash: "\u2013", mdash: "\u2014", hellip: "\u2026" };
  return String(html ?? "").replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (m, n) => (Number(n) > 0 && Number(n) < 0x110000 ? String.fromCodePoint(Number(n)) : " "))
    .replace(/&([a-z]+);/gi, (m, n) => names[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ").replace(/ ([,.;:!?])/g, "$1").trim().slice(0, MAX_NOTE);
}

/* -------------------------------------------- */
/*  Event rules                                  */
/* -------------------------------------------- */

const COMPARE = ["==", "!=", ">=", "<=", ">", "<"];
/** Six comparisons in a row on one field, as Fantasy-Calendar numbers them. */
const six = (from, field) => Object.fromEntries(COMPARE.map((op, i) => [from + i, [field, op]]));
/** Rule type -> number -> [what it looks at, how it compares]. Anything not here can't be imported. */
const RULES = {
  Date: six(0, "epoch"),
  Year: { ...six(0, "year"), 6: ["year", "%"] },
  Month: { ...six(0, "month"), 13: ["monthName", "=="], 14: ["monthName", "!="] },
  Day: { ...six(0, "day"), 6: ["day", "%"], ...six(7, "yearDay"), 13: ["yearDay", "%"], ...six(14, "daysLeft"), 20: ["festival", "=="], 21: ["festival", "!="] },
  Epoch: { ...six(0, "epoch"), 6: ["epoch", "%"] },
  Weekday: { 0: ["weekdayName", "=="], 1: ["weekdayName", "!="], ...six(2, "weekday"), ...six(8, "nthWeekday") },
  Season: { 0: ["season", "=="], 1: ["season", "!="], ...six(8, "seasonDay"), 14: ["seasonDay", "%"] },
  Moons: six(0, "moon")
};

/** Does every part of an event's rule use something known here? */
function understood(conditions) {
  return conditions.every(c => {
    if ( !Array.isArray(c) ) return false;
    if ( c.length === 1 ) return ["&&", "||", "^", "NAND"].includes(c[0]);
    if ( Array.isArray(c[1]) ) return understood(c[1]);
    return !!RULES[c[0]]?.[c[1]];
  });
}

const compare = (op, a, b, offset = 0) => {
  switch ( op ) {
    case "==": return a === b;
    case "!=": return a !== b;
    case ">=": return a >= b;
    case "<=": return a <= b;
    case ">": return a > b;
    case "<": return a < b;
    case "%": return b > 0 && mod(a - offset, b) === 0;
  }
  return false;
};
const join = (op, a, b) => (op === "||" ? a || b : op === "^" ? a !== b : op === "NAND" ? !(a && b) : a && b);

/* -------------------------------------------- */
/*  The calendar                                 */
/* -------------------------------------------- */

export class ImportedCalendar {
  constructor(data) {
    this.data = data;
    this.firstYear = data.yearZeroExists ? 0 : 1;
    this.daysPerYear = data.months.reduce((n, m) => n + m.days, 0);
    this.daysPerLeapYear = data.months.reduce((n, m) => n + (m.leapDays ?? m.days), 0);
    this.festivalDays = data.months.reduce((n, m) => n + (m.festival ? m.days : 0), 0);
    this.festivalLeap = data.months.reduce((n, m) => n + (m.festival ? (m.leapDays ?? m.days) - m.days : 0), 0);
    // Leap years repeat, so count them once for a whole cycle.
    const terms = data.leap ?? [];
    this.leapCycle = terms.reduce((n, t) => (n * t.interval) / gcd(n, t.interval), 1);
    this.leapsBefore = [0];
    if ( terms.length ) for ( let y = 0; y < this.leapCycle; y++ ) this.leapsBefore.push(this.leapsBefore[y] + (this.isLeap(y) ? 1 : 0));
    // World time starts at the start of the year shown as yearZero.
    this.base = this.yearStart(data.yearZero);
    this.secondsPerDay = data.hours * data.minutes * 60;
    this.days = new Map();
    this.starts = new Map();
  }

  /** The first rule that names this year decides ("400, not 100, 4" is the Gregorian calendar). */
  isLeap(year) {
    const t = (this.data.leap ?? []).find(x => mod(year - x.offset, x.interval) === 0);
    return !!t && !t.not;
  }

  #leaps(year) {
    if ( !this.data.leap?.length ) return 0;
    const c = this.leapCycle;
    return Math.floor(year / c) * this.leapsBefore[c] + this.leapsBefore[mod(year, c)];
  }
  leapsUntil(year) { return this.#leaps(year) - this.#leaps(this.firstYear); }

  /** The epoch of a year's first day. */
  yearStart(year) {
    return (year - this.firstYear) * this.daysPerYear + this.leapsUntil(year) * (this.daysPerLeapYear - this.daysPerYear);
  }

  yearLength(year) { return this.isLeap(year) ? this.daysPerLeapYear : this.daysPerYear; }

  yearAt(epoch) {
    let y = this.firstYear + Math.floor(epoch / this.daysPerYear);
    while ( this.yearStart(y) > epoch ) y--;
    while ( this.yearStart(y + 1) <= epoch ) y++;
    return y;
  }

  monthDays(i, leap) { const m = this.data.months[i]; return leap ? (m.leapDays ?? m.days) : m.days; }

  /** The epoch of a date: month from 0, day from 1, kept inside the month. */
  epochOf(year, month, day) {
    const leap = this.isLeap(year);
    let e = this.yearStart(year);
    for ( let i = 0; i < month; i++ ) e += this.monthDays(i, leap);
    return e + Math.max(1, Math.min(this.monthDays(month, leap), day)) - 1;
  }

  /** Everything about one day: { epoch, year, leap, month, day, yearDay, weekday, season, seasonDay, … }. */
  parts(epoch) {
    let p = this.days.get(epoch);
    if ( p ) return p;
    const year = this.yearAt(epoch), leap = this.isLeap(year), start = this.yearStart(year);
    let month = 0, day = epoch - start, festivals = 0;
    while ( day >= this.monthDays(month, leap) ) {
      const n = this.monthDays(month, leap);
      if ( this.data.months[month].festival ) festivals += n;
      day -= n;
      month++;
    }
    const m = this.data.months[month], week = this.data.week.length;
    if ( m.festival ) festivals += day;
    // Festival months sit outside the week, so they don't move the weekday on.
    const skipped = (year - this.firstYear) * this.festivalDays + this.leapsUntil(year) * this.festivalLeap + festivals;
    const weekday = this.data.weekRestarts ? day % week : mod(epoch - skipped + this.data.firstDay - 1 + (this.data.shift ?? 0), week);
    p = { epoch, year, leap, month, day: day + 1, yearDay: epoch - start + 1, daysLeft: this.monthDays(month, leap) - day, weekday,
      monthName: m.name, festival: !!m.festival, nthWeekday: Math.floor(day / week) + 1, ...this.#season(epoch, year) };
    if ( this.days.size > 4000 ) this.days.clear();
    this.days.set(epoch, p);
    return p;
  }

  /** The season a day is in, as an index into data.seasons, and the day of that season (from 1). */
  #season(epoch, year) {
    let best = null;
    this.data.seasons.forEach((s, i) => {
      let e = this.epochOf(year, s.month, s.day);
      if ( e > epoch ) e = this.epochOf(year - 1, s.month, s.day);
      if ( !best || e > best.e ) best = { e, i };
    });
    return best ? { season: best.i, seasonDay: epoch - best.e + 1 } : { season: null, seasonDay: null };
  }

  /* ---------- world time ---------- */

  epochAt(day) { return day + this.base; }
  /** Days since the start of world time to an epoch. */
  dayOf(epoch) { return epoch - this.base; }

  /* ---------- moons ---------- */

  /** { p, of }: how far through its cycle a moon is, in Fantasy-Calendar's steps. 0 is new, half is full. */
  #moonStep(moon, epoch) {
    if ( moon.phases ) return { p: moon.phases[Math.abs(epoch % moon.phases.length)], of: moon.steps };
    const at = (epoch - moon.shift) / moon.cycle, f = at - Math.floor(at);
    return { p: Math[moon.rounding](f * moon.steps) % moon.steps, of: moon.steps };
  }

  moonPhase(moon, day) {
    const e = this.epochAt(day), { p, of } = this.#moonStep(moon, e), before = this.#moonStep(moon, e - 1).p;
    const q = p / of;
    const name = q === 0 ? "New" : q < 0.25 ? "Waxing crescent" : q === 0.25 ? "First quarter" : q < 0.5 ? "Waxing gibbous"
      : q === 0.5 ? "Full" : q < 0.75 ? "Waning gibbous" : q === 0.75 ? "Last quarter" : "Waning crescent";
    // f counts from full, as the Hearth's moon pictures do.
    const f = (q + 0.5) % 1;
    return { f, name, full: q === 0.5 && p !== before, new: q === 0 && p !== before, lit: Math.round(((1 + Math.cos(2 * Math.PI * f)) / 2) * 100) };
  }

  /** Days until a moon is next full (0 while it is), or null if it never is. */
  daysToFull(moon, day) {
    const span = Math.ceil(moon.phases ? moon.phases.length : moon.cycle) + 1;
    for ( let n = 0; n <= span; n++ ) {
      const { p, of } = this.#moonStep(moon, this.epochAt(day + n));
      if ( p / of === 0.5 ) return n;
    }
    return null;
  }

  /* ---------- events ---------- */

  #one([type, id, values], p) {
    const [field, op] = RULES[type][id], v = i => num(values?.[i]);
    if ( type === "Date" ) return compare(op, p.epoch, this.epochOf(v(0), Math.min(v(1), this.data.months.length - 1), v(2)));
    if ( field === "monthName" ) return compare(op, p.monthName, String(values[0]));
    if ( field === "festival" ) return compare(op, p.festival, !!v(0));
    if ( field === "weekdayName" ) {
      const name = Number.isFinite(Number(values[0])) ? this.data.week[Number(values[0])] : String(values[0]);
      return compare(op, this.data.week[p.weekday], name);
    }
    if ( field === "weekday" ) return compare(op, p.weekday + 1, v(0));
    if ( field === "season" ) return compare(op, this.data.seasons[p.season]?.was ?? null, v(0));
    if ( field === "moon" ) {
      const moon = this.data.moons.find(m => m.was === v(0));
      return !!moon && compare(op, this.#moonStep(moon, p.epoch).p, v(1));
    }
    return compare(op, p[field], v(0), v(1));
  }

  #test(c, p) {
    if ( !Array.isArray(c[1]) ) return this.#one(c, p);
    if ( c[0] !== "" && c[0] !== "!" ) return c[1].filter(x => x.length > 1 && this.#test(x, p)).length >= Number(c[0]);
    const r = this.#group(c[1], p);
    return c[0] === "!" ? !r : r;
  }

  /** Conditions alternate with joining words and are read from the last to the first, as Fantasy-Calendar does. */
  #group(conditions, p) {
    let r = false;
    for ( let i = conditions.length - 1; i >= 0; i -= 2 ) {
      const x = this.#test(conditions[i], p), word = conditions[i + 1]?.[0];
      r = word ? join(word, r, x) : x;
    }
    return r;
  }

  #matches(i, epoch) { return this.#group(this.data.events[i].when, this.parts(epoch)); }

  /** Does event i begin on this day? A "limited repeat" event waits that many days before it can begin again. */
  #begins(i, epoch) {
    const key = `${i}:${epoch}`;
    if ( this.starts.has(key) ) return this.starts.get(key);
    let r = this.#matches(i, epoch);
    const wait = this.data.events[i].wait ?? 0;
    if ( r && wait > 1 ) {
      // Go back to a gap long enough that nothing before it matters, then count forward.
      let from = epoch, quiet = 0;
      while ( quiet < wait && epoch - from < 1000 ) { from--; quiet = this.#matches(i, from) ? 0 : quiet + 1; }
      let next = from;
      for ( let e = from; e <= epoch; e++ ) if ( e >= next && this.#matches(i, e) ) { next = e + wait; r = e === epoch; } else if ( e === epoch ) r = false;
    }
    if ( this.starts.size > 60000 ) this.starts.clear();
    this.starts.set(key, r);
    return r;
  }

  /** Events on a day: [{ ...event, index, begins }]. */
  eventsOn(day) {
    const e = this.epochAt(day), out = [];
    this.data.events.forEach((ev, index) => {
      const n = Math.max(1, ev.days ?? 1);
      for ( let k = 0; k < n; k++ ) {
        if ( ev.endsOnly && k > 0 && k < n - 1 ) continue;
        if ( this.#begins(index, e - k) ) { out.push({ ...ev, index, begins: k === 0 }); break; }
      }
    });
    return out;
  }

  /** The next events from a day on, within a year or so: [{ ...event, inDays, month (1-based), day }]. */
  upcoming(day, limit = 3, allow = () => true) {
    const seen = new Set(), out = [];
    for ( let n = 0; n <= this.daysPerLeapYear && out.length < limit; n++ ) {
      for ( const ev of this.eventsOn(day + n) ) {
        if ( seen.has(ev.index) || !allow(ev) || (n > 0 && !ev.begins) ) continue;
        seen.add(ev.index);
        const p = this.parts(this.epochAt(day + n));
        out.push({ ...ev, inDays: n, month: p.month + 1, day: p.day });
      }
    }
    return out.slice(0, limit);
  }

  /** When an event happens, in words. */
  describe(ev) {
    const s = simpleRule(ev.when), name = i => this.data.months[i]?.name ?? "?";
    if ( s?.type === "yearly" ) return `${s.day} ${name(s.month)}, ${s.every > 1 ? `every ${s.every} years` : "every year"}`;
    if ( s?.type === "once" ) return `${s.day} ${name(s.month)}, year ${s.year}`;
    if ( s?.type === "season" ) return `Day ${s.day} of ${this.data.seasons.find(x => x.was === s.season)?.name ?? "a season"}, every year`;
    return "Its own rule from the file";
  }
}

/** The common shapes of rule: a day every year (or every few), one date, or a day of a season. Null for anything else. */
export function simpleRule(when) {
  const c = when.filter(x => x.length > 1);
  if ( when.some(x => x.length === 1 && x[0] !== "&&") || c.some(x => Array.isArray(x[1])) ) return null;
  const is = (x, type, id) => x && x[0] === type && Number(x[1]) === id;
  const find = (type, id) => c.find(x => is(x, type, id));
  if ( c.length === 1 && is(c[0], "Date", 0) ) return { type: "once", year: int(c[0][2][0]), month: int(c[0][2][1]), day: int(c[0][2][2], 1) };
  const m = find("Month", 0), d = find("Day", 0), y = find("Year", 6);
  if ( m && d && c.length === (y ? 3 : 2) ) return { type: "yearly", month: int(m[2][0]), day: int(d[2][0], 1), every: y ? int(y[2][0], 1) : 1, offset: y ? int(y[2][1]) : 0 };
  const s = find("Season", 0), sd = find("Season", 8);
  if ( s && sd && c.length === 2 ) return { type: "season", season: int(s[2][0]), day: int(sd[2][0], 1) };
  return null;
}

export const yearlyRule = (month, day, every = 1, offset = 0) => [["Month", "0", [month]], ["&&"], ["Day", "0", [day]],
  ...(every > 1 ? [["&&"], ["Year", "6", [every, offset]]] : [])];
export const onceRule = (year, month, day) => [["Date", "0", [year, month, day]]];

/* -------------------------------------------- */
/*  Reading the file                             */
/* -------------------------------------------- */

/** Fantasy-Calendar's leap rule ("4", "400,!100,4", with an offset) as a list the first match of which decides. */
function leapTerms(leap) {
  const parts = String(leap.interval ?? "1").split(",").map(s => s.trim()).filter(Boolean);
  if ( leap.cyclic_interval ) {
    const n = Math.max(int(leap.offset, 1), Math.min(...parts.map(p => int(p, 1))), 1);
    return parts.map(p => ({ interval: n, offset: mod(int(p), n), not: false }));
  }
  const terms = parts.map(p => {
    const interval = Math.max(1, int(p.replace(/[!+]/g, ""), 1));
    return { interval, offset: interval === 1 || p.includes("+") ? 0 : mod(int(leap.offset), interval), not: p.includes("!") };
  });
  while ( terms.length && terms.at(-1).not ) terms.pop();
  return terms;
}

/** How the file's current era writes years, as the Hearth's "{y}" wording. */
function yearWording(sd, dyn, warn) {
  const era = sd.settings?.hide_eras ? null : list(sd.eras)[dyn.current_era ?? -1];
  if ( !era ) return "Year {y}";
  const s = era.settings ?? {};
  const custom = s.use_custom_format && era.formatting;
  const format = custom ? String(era.formatting) : "Year {{year}} - {{era_name}}";
  if ( /era_(nth_)?year/.test(format) || s.restart ) warn("This era counts its own years. The Hearth shows the calendar's ordinary year number instead; change \"Year written as\" if you want other wording.");
  const text = format.replace(/{{{?\s*era_name\s*}?}}/g, era.name ?? "").replace(/{{{?\s*(abs_)?(era_)?(nth_)?year\s*}?}}/g, "{y}")
    .replace(/{{{?[^}]*}?}}/g, "").replace(/\s+/g, " ").trim().slice(0, 120);
  return text.includes("{y}") ? text : `${text} {y}`.trim();
}

/** Seasons that run on their own clock ("periodic") are pinned to the dates they start on in the file's current year. */
function seasonStarts(sd, cal, year, warn) {
  const raw = list(sd.seasons?.data).filter(s => str(s?.name));
  const g = sd.seasons?.global_settings ?? {};
  let out;
  if ( g.periodic_seasons ) {
    const len = s => Math.max(0, num(s.transition_length) + num(s.duration));
    const total = raw.reduce((n, s) => n + len(s), 0);
    if ( !raw.length || total <= 0 ) return [];
    const first = cal.yearStart(year), into = mod(first - num(g.season_offset), total);
    let at = 0;
    out = raw.map((s, was) => {
      const p = cal.parts(first + mod(Math.round(mod(at - into, total)), cal.yearLength(year)));
      at += len(s);
      return { name: str(s.name), month: p.month, day: p.day, was };
    });
    const average = cal.daysPerYear + (cal.data.leap?.length ? cal.leapsBefore.at(-1) / cal.leapCycle : 0) * (cal.daysPerLeapYear - cal.daysPerYear);
    if ( Math.abs(total - average) > 0.01 ) warn(`The file's seasons last ${Math.round(total * 100) / 100} days in all and its years about ${Math.round(average * 100) / 100}, so there they drift. Here they start on the same dates every year.`);
  } else {
    out = raw.map(s => ({ name: str(s.name), month: Math.max(0, Math.min(cal.data.months.length - 1, int(s.timespan))), day: Math.max(1, int(s.day, 1)) }))
      .sort((a, b) => a.month - b.month || a.day - b.day).map((s, was) => ({ ...s, was }));
  }
  // The Atlas's weather tables are spring, summer, autumn, winter in that order, so keep to it when the names allow.
  const tone = s => TONES.findIndex(r => r.test(s.name));
  if ( out.length === 4 && new Set(out.map(tone)).size === 4 && out.every(s => tone(s) >= 0) ) out.sort((a, b) => tone(a) - tone(b));
  else if ( out.length ) warn("The seasons aren't the usual spring, summer, autumn and winter, so check the Atlas's weather tables match them.");
  return out;
}

/**
 * Read a Fantasy-Calendar export. Returns { calendar, today, hidden, warnings, skipped }, where calendar is the plain data
 * to save, today is the file's current date, and skipped lists events whose rules can't be followed here.
 * Throws an Error with a message for the GM if the file isn't one that can be used.
 */
export function parseCalendar(text) {
  let j;
  try { j = typeof text === "string" ? JSON.parse(text.replace(/^\uFEFF/, "")) : text; }
  catch(err) { throw new Error("That file isn't valid JSON, so it can't be read."); }
  const sd = j?.static_data, yd = sd?.year_data;
  if ( !yd || !list(yd.timespans).length ) throw new Error("That file isn't a Fantasy-Calendar export. In Fantasy-Calendar, open the calendar and use Export to get its JSON file.");
  const dyn = j.dynamic_data ?? {};
  const warnings = [], warn = s => { if ( !warnings.includes(s) ) warnings.push(s); };

  /* months */
  const spans = list(yd.timespans);
  const months = spans.map((t, i) => ({ name: str(t.name) || `Month ${i + 1}`, days: Math.max(0, int(t.length)), leapDays: null, note: "", festival: t.type === "intercalary" }));
  let exact = true;
  const odd = spans.filter(t => int(t.interval, 1) > 1);
  if ( odd.length ) { exact = false; warn(`${odd.map(t => str(t.name)).join(", ")}: this only comes in some years, which Foundry's calendars can't do. It is counted every year.`); }
  const tooShort = months.filter(m => m.days < 1);
  if ( tooShort.length ) throw new Error(`The month ${tooShort[0].name} has no days, so the calendar can't be used in Foundry.`);
  if ( list(yd.global_week).length < 1 ) throw new Error("The calendar has no weekdays, and Foundry needs at least one.");
  if ( spans.some(t => list(t.week).length) ) warn("Some months have their own weekdays. Here every month uses the calendar's main week.");

  /* leap days */
  let leap = null;
  const groups = new Map();
  for ( const l of list(yd.leap_days) ) {
    const terms = leapTerms(l), key = JSON.stringify(terms);
    if ( !terms.length || !months[int(l.timespan)] ) continue;
    if ( l.intercalary && !months[int(l.timespan)].festival ) warn(`The leap day ${str(l.name) || ""} stands outside the week in the file. Here it counts as an ordinary weekday.`.replace("  ", " "));
    if ( !groups.has(key) ) groups.set(key, { terms, days: [] });
    groups.get(key).days.push(l);
  }
  for ( const g of [...groups.values()].filter(g => g.terms.length === 1 && g.terms[0].interval === 1) ) {
    // A "leap" day every year is just another day in that month.
    for ( const l of g.days ) months[int(l.timespan)].days++;
    groups.delete(JSON.stringify(g.terms));
  }
  if ( groups.size ) {
    const [g, ...others] = groups.values();
    const cycle = g.terms.reduce((n, t) => (n * t.interval) / gcd(n, t.interval), 1);
    if ( cycle > 100000 ) { exact = false; warn("The leap year rule is too long to follow, so leap days are left out."); }
    else {
      leap = g.terms;
      for ( const l of g.days ) { const m = months[int(l.timespan)]; m.leapDays = (m.leapDays ?? m.days) + 1; }
    }
    if ( others.length ) {
      exact = false;
      warn(`Leap days follow different rules in the file. Only ${g.days.map(l => str(l.name) || "the first").join(", ")} is kept; ${others.flatMap(o => o.days.map(l => str(l.name) || "a leap day")).join(", ")} is left out.`);
    }
  }
  if ( list(sd.eras).some(e => e?.settings?.ends_year) ) { exact = false; warn("An era in the file cuts a year short. Here every year runs its full length."); }

  const clock = sd.clock ?? {};
  const data = {
    source: "Fantasy-Calendar", name: str(j.name) || "Imported calendar", yearFormat: "Year {y}", yearZero: 0, yearZeroExists: !!sd.settings?.year_zero_exists,
    months, week: list(yd.global_week).map((d, i) => str(d) || `Day ${i + 1}`), weekRestarts: yd.overflow === false, firstDay: int(yd.first_day, 1),
    leap, seasons: [], winterSeason: -1, moons: [], events: [],
    hours: Math.max(1, int(clock.hours, 24)), minutes: Math.max(1, int(clock.minutes, 60))
  };
  data.yearFormat = yearWording(sd, dyn, warn);

  /* the date in the file */
  const month = Math.max(0, Math.min(months.length - 1, int(dyn.timespan)));
  const today = { year: int(dyn.year, 1), month, day: Math.max(1, Math.min(months[month].leapDays ?? months[month].days, int(dyn.day, 1))) };
  // Fantasy-Calendar has no year 0 unless asked for, and calls the year before 1 "-1". Foundry's years just count.
  if ( !data.yearZeroExists && today.year < 0 ) today.year++;
  data.yearZero = today.year;

  let cal = new ImportedCalendar(data);
  if ( !exact && Number.isFinite(Number(dyn.epoch)) && dyn.epoch !== null ) {
    // Days were added or left out above, so line the week and the moons up with the file on its current date.
    data.drift = Number(dyn.epoch) - cal.epochOf(today.year, today.month, today.day);
    data.shift = data.drift;
    cal = new ImportedCalendar(data);
  }
  data.seasons = seasonStarts(sd, cal, today.year, warn);
  data.winterSeason = data.seasons.findIndex(s => TONES[3].test(s.name));

  /* moons */
  data.moons = list(sd.moons).map((m, was) => {
    const steps = Math.max(2, int(m.granularity, 24));
    const custom = m.custom_phase ? String(m.custom_cycle ?? "").split(",").map(s => int(s)) : null;
    return { name: str(m.name) || `Moon ${was + 1}`, cycle: Math.max(1, num(m.cycle, 28)), shift: num(m.shift) - (data.drift ?? 0), steps,
      rounding: ["floor", "ceil"].includes(m.cycle_rounding) ? m.cycle_rounding : "round",
      ...(custom?.length ? { phases: custom.map(p => mod(p, steps)) } : {}),
      color: /^#[0-9a-f]{6}$/i.test(m.color ?? "") ? m.color : "#e9e6f2", gm: !!(m.hidden || sd.settings?.hide_moons), was };
  });

  /* events */
  const categories = new Map(list(j.categories ?? sd.event_data?.categories).map(c => [String(c.id), c]));
  const skipped = [];
  for ( const e of list(j.events ?? sd.event_data?.events) ) {
    const d = e?.data ?? {}, name = str(e?.name) || "Untitled event";
    const conditions = list(d.conditions).filter(c => Array.isArray(c) && c.length);
    while ( conditions.length && conditions.at(-1).length === 1 ) conditions.pop();
    const when = list(d.date).length === 3 ? onceRule(...d.date.map(Number)) : conditions;
    const moonsKnown = !/"Moons"/.test(JSON.stringify(when)) || data.moons.length;
    if ( !when.length || !understood(when) || !moonsKnown || list(d.connected_events).length ) { skipped.push(name); continue; }
    const category = categories.get(String(e.event_category_id))?.category_settings ?? {};
    data.events.push({ name, note: plainText(e.description), when, gm: !!(e.settings?.hide || category.hide || sd.settings?.hide_events),
      ...(d.has_duration && int(d.duration) > 1 ? { days: Math.min(1000, int(d.duration)), endsOnly: !!d.show_first_last } : {}),
      ...(d.limited_repeat && int(d.limited_repeat_num) > 1 ? { wait: Math.min(1000, int(d.limited_repeat_num)) } : {}) });
  }
  return { calendar: data, today, hidden: { events: data.events.filter(e => e.gm), moons: data.moons.filter(m => m.gm) }, warnings, skipped };
}

/** Leave out what the file hides from players. */
export function withoutHidden(data) {
  return { ...data, events: data.events.filter(e => !e.gm), moons: data.moons.filter(m => !m.gm) };
}

/**
 * Pick yearZero so that `year` is the year the world is in now, whatever day world time stands at. Leap years depend on
 * the answer, so it settles in a few steps.
 */
export function placeYear(data, year, worldDay) {
  let out = { ...data, yearZero: year - Math.floor(worldDay / data.months.reduce((n, m) => n + m.days, 0)) };
  for ( let i = 0; i < 8; i++ ) {
    const cal = new ImportedCalendar(out), off = year - cal.yearAt(cal.epochAt(worldDay));
    if ( !off ) break;
    out = { ...out, yearZero: out.yearZero + off };
  }
  return out;
}

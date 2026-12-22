/**
 * The GM's calendar editor: names for the seasons, months and weekdays, the year, and days of note.
 * Saving applies live on every client when the campaign calendar is the world calendar.
 * It also imports a calendar from a file (Fantasy-Calendar's JSON export) and edits an imported one.
 */
import * as Cal from "./calendar.mjs";
import { ImportedCalendar, parseCalendar, placeYear, withoutHidden, simpleRule, yearlyRule, onceRule } from "./calendar-import.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

/* ---------- importing a file ---------- */

/** Ask for a .json file (call it straight from a click). Resolves to a File, or null. */
export function pickFile() {
  return new Promise(resolve => {
    const input = Object.assign(document.createElement("input"), { type: "file", accept: ".json,application/json" });
    input.addEventListener("change", () => resolve(input.files[0] ?? null));
    input.addEventListener("cancel", () => resolve(null));
    input.click();
  });
}

const worldDay = data => Math.floor(game.time.worldTime / (data.hours * data.minutes * 60));

/** Read a calendar file, show what's in it, and use it if the GM agrees. Returns true once imported. */
export async function importCalendar(file) {
  if ( !file || !game.user.isGM ) return false;
  let read;
  try { read = parseCalendar(await file.text()); }
  catch(err) {
    console.error("campaign-hearth | calendar import", err);
    ui.notifications.error(err.message);
    return false;
  }
  const { calendar, today, hidden, warnings, skipped } = read;
  const cal = new ImportedCalendar(calendar), secrets = hidden.events.length + hidden.moons.length;
  const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const date = `${today.day} ${calendar.months[today.month].name}`;
  const fresh = worldDay(calendar) === 0;
  // The same calendar again (a newer export, say): the campaign may have moved past the file's year.
  const again = Cal.isImported() && Cal.imported().data.name === calendar.name;
  const yearNow = again ? Cal.dateParts().y : today.year;
  const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const content = `<div class="campaign-hearth-dialog cui hc-import">
    <dl>${row("Year", `${count(calendar.months.length, "month")}, ${cal.daysPerYear} days${calendar.leap ? ` (${cal.daysPerLeapYear} in a leap year)` : ""}`)}
      ${row("Months", esc(calendar.months.map(m => `${m.name} ${m.days}`).join(", ")))}
      ${row("Week", esc(calendar.week.join(", ")))}
      ${row("Seasons", esc(calendar.seasons.map(s => `${s.name} from ${s.day} ${calendar.months[s.month].name}`).join(", ")) || "None")}
      ${row("Moons", esc(calendar.moons.filter(m => !m.gm).map(m => `${m.name}, ${Math.round(m.cycle * 100) / 100} days`).join("; ")) || "None")}
      ${row("Events", `${count(calendar.events.length - hidden.events.length, "day")} of note${hidden.events.length ? `, and ${hidden.events.length} hidden from players` : ""}`)}</dl>
    ${warnings.length || skipped.length ? `<div class="hc-warn"><b>Not quite the same as the file</b><ul>${warnings.map(x => `<li>${esc(x)}</li>`).join("")}
      ${skipped.length ? `<li>${skipped.length === 1 ? "This event has a rule" : "These events have rules"} the Hearth can't follow, so ${skipped.length === 1 ? "it is" : "they are"} left out: ${esc(skipped.join(", "))}.</li>` : ""}</ul></div>` : ""}
    <div class="form-group"><label>The year now</label><input type="number" name="year" step="1" value="${yearNow}"></div>
    <div class="form-group"><label>How years are written</label><input type="text" name="yearFormat" value="${esc(calendar.yearFormat)}" placeholder="Year {y}"></div>
    <div class="form-group"><label class="checkbox"><input type="checkbox" name="setDate" ${fresh ? "checked" : ""}> Also set today's date to the file's: ${esc(date)}</label></div>
    <p class="hint">Setting the date moves the world clock within the year. Leave it off to keep the clock where it is.</p>
    ${secrets ? `<div class="form-group"><label class="checkbox"><input type="checkbox" name="secrets"> Bring in what the file hides from players too, for the GM only (${esc([...hidden.events, ...hidden.moons].map(x => x.name).join(", "))})</label></div>
    <p class="hint">Players won't see these on the Hearth, but someone determined could dig them out with their browser's developer tools. Leave real secrets out.</p>` : ""}
    ${game.modules.get("simple-timekeeping")?.active ? `<p class="hint"><b>Simple Timekeeping is on and runs this world's calendar.</b> Turn it off for this one to be used.</p>` : ""}
    <p class="hint">${Cal.inUse() ? `This replaces the calendar in use now, on everyone's screen at once.` : "This becomes the world's calendar, and everyone connected reloads."}${Cal.imported() ? " Changes made to the calendar imported before are lost." : ""} Dates already written in chat keep their old wording.</p>
  </div>`;
  const form = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: `Import ${calendar.name}`, icon: "fa-solid fa-file-import" }, position: { width: 600 }, content, rejectClose: false,
    ok: { label: "Import", icon: "fa-solid fa-file-import", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object } });
  if ( !form ) return false;
  const year = Number.isFinite(form.year) ? Math.round(form.year) : yearNow;
  const data = placeYear({ ...(form.secrets ? calendar : withoutHidden(calendar)), yearFormat: yearWords(form.yearFormat, calendar.yearFormat) }, year, worldDay(calendar));
  await Cal.saveImported(data);
  if ( form.setDate ) {
    const placed = new ImportedCalendar(data), spd = placed.secondsPerDay, now = game.time.worldTime;
    const delta = (placed.dayOf(placed.epochOf(year, today.month, today.day)) - Math.floor(now / spd)) * spd;
    if ( delta ) await game.time.advance(delta);
  }
  if ( !Cal.inUse() ) await Cal.activate();
  else ui.notifications.info(`${data.name} is now the calendar.`);
  return true;
}

/** "Year {y}" wording, with {y} added if it was left out. */
const yearWords = (text, fallback = "Year {y}") => {
  const s = String(text ?? "").trim();
  return !s ? fallback : s.includes("{y}") ? s : `${s} {y}`;
};

export class CalendarEditor extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "campaign-hearth-calendar", tag: "form", classes: ["campaign-hearth-calendar", "cui-app"],
    window: { title: "Campaign Calendar", icon: "fa-solid fa-calendar-days", resizable: true },
    position: { width: 860, height: 760 },
    form: { handler: CalendarEditor.#onSubmit, submitOnChange: false, closeOnSubmit: false }
  };

  static instance = null;
  static open() {
    if ( !game.user.isGM ) return null;
    this.instance ??= new CalendarEditor();
    this.instance.draft = null;
    return this.instance.render({ force: true });
  }

  draft = null;

  async _renderHTML() {
    if ( Cal.imported() ) return this.#importedHTML();
    if ( this.draft?.months?.[0]?.name ) this.draft = null; // it was an imported calendar's
    const active = Cal.isActive();
    if ( !this.draft ) {
      this.draft = foundry.utils.deepClone(Cal.calendarDef());
      // The year shown is today's in-world year, which moves on as time passes.
      if ( active ) this.draft.year = Cal.dateParts().y;
    }
    const d = this.draft;
    const p = active ? Cal.dateParts() : null;
    const season = (s) => `<fieldset class="hc-season">
      <legend><input type="text" name="seasons.${s}" value="${esc(d.seasons[s])}" aria-label="Season ${s + 1} name"></legend>
      <label class="hc-winter" title="Winter weather from the Atlas's 2d6 table rolls in this season"><input type="radio" name="winterSeason" value="${s}" ${d.winterSeason === s ? "checked" : ""}> Winter weather</label>
      ${[0, 1, 2].map(k => {
        const m = s * 3 + k;
        return `<div class="hc-month"><span class="hc-num">${m + 1}</span>
          <input type="text" name="months.${m}" value="${esc(d.months[m])}" aria-label="Month ${m + 1} name">
          <input type="text" name="monthNotes.${m}" value="${esc(d.monthNotes[m])}" placeholder="What the month is like (shown to players)" class="hc-note"></div>`;
      }).join("")}
    </fieldset>`;
    const monthOpts = sel => d.months.map((m, i) => `<option value="${i + 1}" ${Number(sel) === i + 1 ? "selected" : ""}>${i + 1}. ${esc(m)}</option>`).join("");
    const holidays = d.holidays.map((h, i) => `<div class="hc-hol" data-i="${i}">
      <select name="holidays.${i}.month">${monthOpts(h.month)}</select>
      <input type="number" name="holidays.${i}.day" value="${Number(h.day) || 1}" min="1" max="${Cal.DAYS_PER_MONTH}" step="1" aria-label="Day">
      <input type="text" name="holidays.${i}.name" value="${esc(h.name)}" placeholder="Name">
      <input type="text" name="holidays.${i}.note" value="${esc(h.note)}" placeholder="Note (optional)" class="hc-note">
      <button class="cui-btn" type="button" data-hc="del" data-i="${i}" title="Remove"><i class="fa-solid fa-xmark"></i></button></div>`).join("");
    const moons = (d.moons ?? []).map((mo, i) => {
      const full = mo.anchor === null || mo.anchor === undefined ? { month: mo.month, day: mo.day } : Cal.firstFullThisYear(mo);
      return `<div class="hc-moon" data-i="${i}">
      <input type="color" name="moons.${i}.color" value="${esc(mo.color)}" title="Colour">
      <input type="text" name="moons.${i}.name" value="${esc(mo.name)}" placeholder="Name">
      <label>Cycle <input type="number" name="moons.${i}.cycle" value="${Number(mo.cycle) || 28}" min="2" step="1"> days</label>
      <label>Full on <select name="moons.${i}.month">${monthOpts(full.month)}</select>
        <input type="number" name="moons.${i}.day" value="${full.day}" min="1" max="${Cal.DAYS_PER_MONTH}" step="1" aria-label="Day"></label>
      <button class="cui-btn" type="button" data-hc="del-moon" data-i="${i}" title="Remove"><i class="fa-solid fa-xmark"></i></button></div>`;
    }).join("");
    return `<div class="hc-body">
      <div class="hc-status ${active ? "hc-on" : ""}">
        ${active ? `<i class="fa-solid fa-circle-check"></i><span>This is the world calendar. Today is <b>${esc(p.weekday)}, ${esc(p.D)} of ${esc(p.month)}, ${esc(p.yearText)}</b> (${esc(p.season)}, week ${p.week} of 4). Saving updates everyone's screens at once.</span>`
          : `<i class="fa-solid fa-circle-info"></i><span>The world still uses another calendar. <b>Use this calendar</b> switches dnd5e's calendar to this one and reloads everyone. The in-world time stays the same; it is read in the new months.</span>
             <button class="cui-btn" type="button" data-hc="activate"><i class="fa-solid fa-calendar-check"></i> Use this calendar</button>`}
      </div>
      <div class="hc-row">
        <label>Calendar name <input type="text" name="name" value="${esc(d.name)}"></label>
        <label>Current year <input type="number" name="year" value="${Number(d.year) || 1}" step="1"></label>
        <label>Year written as <input type="text" name="yearFormat" value="${esc(d.yearFormat)}" placeholder="Year {y}" title="{y} is the year number, e.g. '{y} AF' or 'Year {y} of the Horde'"></label>
      </div>
      <p class="hint">12 months of 4 weeks; each week has 7 days, so a month is 28 days and a year 336. Each season is 3 months. If yours is different, import it from Fantasy-Calendar with <b>Import a file</b>.</p>
      <div class="hc-seasons">${[0, 1, 2, 3].map(season).join("")}</div>
      <fieldset><legend>Days of the week</legend>
        <div class="hc-days">${d.days.map((n, i) => `<input type="text" name="days.${i}" value="${esc(n)}" aria-label="Weekday ${i + 1}">`).join("")}</div>
      </fieldset>
      <fieldset><legend>Days of note</legend>
        <p class="hint">Festivals, deadlines, anniversaries. Players see them on the Hearth's calendar.</p>
        <div class="hc-hols">${holidays || `<p class="hint">None yet.</p>`}</div>
        <button class="cui-btn" type="button" data-hc="add"><i class="fa-solid fa-plus"></i> Add a day of note</button>
      </fieldset>
      <fieldset><legend>Moons</legend>
        <p class="hint">Each moon has a cycle in days and a full moon on a date this year; the rest follow. The Hearth's calendar marks full and new moons and shows tonight's sky.</p>
        <div class="hc-moons">${moons || `<p class="hint">No moons.</p>`}</div>
        <button class="cui-btn" type="button" data-hc="add-moon"><i class="fa-solid fa-plus"></i> Add a moon</button>
      </fieldset>
    </div>
    <footer class="hc-foot">
      <button class="cui-btn" type="button" data-hc="import" title="Use a calendar exported from Fantasy-Calendar (.json)"><i class="fa-solid fa-file-import"></i> Import a file</button>
      <button class="cui-btn" type="button" data-hc="reset" title="Put back the default names (your days of note stay)"><i class="fa-solid fa-rotate-left"></i> Default names</button>
      <button type="submit" class="cui-btn hc-save"><i class="fa-solid fa-floppy-disk"></i> Save calendar</button>
    </footer>`;
  }

  /* ---------- an imported calendar ---------- */

  #importedHTML() {
    const active = Cal.isImported();
    if ( !this.draft?.months?.[0]?.name ) {
      this.draft = foundry.utils.deepClone(Cal.imported().data);
      this.draft.year = Cal.imported().parts(Cal.imported().epochAt(worldDay(this.draft))).year;
    }
    const d = this.draft, cal = new ImportedCalendar(d), p = active ? Cal.dateParts() : null;
    const monthOpts = sel => d.months.map((m, i) => `<option value="${i}" ${sel === i ? "selected" : ""}>${i + 1}. ${esc(m.name)}</option>`).join("");
    const months = d.months.map((m, i) => `<div class="hc-month hc-long"><span class="hc-num">${i + 1}</span>
      <input type="text" name="months.${i}.name" value="${esc(m.name)}" aria-label="Month ${i + 1} name"><span class="hc-num">${m.days}${m.leapDays ? `/${m.leapDays}` : ""} days</span>
      <input type="text" name="months.${i}.note" value="${esc(m.note)}" placeholder="What the month is like (shown to players)" class="hc-note"></div>`).join("");
    const seasons = d.seasons.map((s, i) => `<div class="hc-start"><input type="text" name="seasons.${i}.name" value="${esc(s.name)}" aria-label="Season name">
      <label>from <input type="number" name="seasons.${i}.day" value="${s.day}" min="1" step="1" aria-label="First day"><select name="seasons.${i}.month">${monthOpts(s.month)}</select></label>
      <label class="hc-winter" title="Winter weather from the Atlas"><input type="radio" name="winterSeason" value="${i}" ${d.winterSeason === i ? "checked" : ""}> Winter weather</label></div>`).join("");
    const events = d.events.map((ev, i) => {
      const s = simpleRule(ev.when), dated = s && s.type !== "season";
      const when = dated ? `<input type="number" name="events.${i}.day" value="${s.day}" min="1" step="1" aria-label="Day"><select name="events.${i}.month">${monthOpts(s.month)}</select>
          ${s.type === "once" ? `<input type="number" name="events.${i}.year" value="${s.year}" step="1" aria-label="Year" title="The year it happens">` : `<small>${s.every > 1 ? `every ${s.every} years` : "every year"}</small>`}`
        : `<small class="hc-rule">${esc(cal.describe(ev))}</small>`;
      return `<div class="hc-ev"><div class="hc-when">${when}</div>
        <input type="text" name="events.${i}.name" value="${esc(ev.name)}" placeholder="Name">
        <input type="text" name="events.${i}.note" value="${esc(ev.note)}" placeholder="Note (optional)" class="hc-note" title="${esc(ev.note)}">
        <label title="Players don't see it"><input type="checkbox" name="events.${i}.gm" ${ev.gm ? "checked" : ""}> GM only</label>
        <button class="cui-btn" type="button" data-hc="del-event" data-i="${i}" title="Remove"><i class="fa-solid fa-xmark"></i></button></div>`;
    }).join("");
    const moons = d.moons.map((m, i) => `<div class="hc-moon hc-moon-in"><input type="color" name="moons.${i}.color" value="${esc(m.color)}" title="Colour">
      <input type="text" name="moons.${i}.name" value="${esc(m.name)}" placeholder="Name"><span>${m.phases ? "Its own list of phases" : `${Math.round(m.cycle * 100) / 100}-day cycle`}</span>
      <label title="Players don't see it"><input type="checkbox" name="moons.${i}.gm" ${m.gm ? "checked" : ""}> GM only</label>
      <button class="cui-btn" type="button" data-hc="del-moon" data-i="${i}" title="Remove"><i class="fa-solid fa-xmark"></i></button></div>`).join("");
    return `<div class="hc-body">
      <div class="hc-status ${active ? "hc-on" : ""}">${active
        ? `<i class="fa-solid fa-circle-check"></i><span>Imported from ${esc(d.source)}, and the world calendar. Today is <b>${esc(p.weekday)}, ${esc(p.D)} of ${esc(p.month)}, ${esc(p.yearText)}</b>${p.season ? ` (${esc(p.season)})` : ""}. Saving updates everyone's screens at once.</span>`
        : `<i class="fa-solid fa-circle-info"></i><span>Imported from ${esc(d.source)}, but the world uses another calendar. <b>Use this calendar</b> switches to this one and reloads everyone.</span>
           <button class="cui-btn" type="button" data-hc="activate"><i class="fa-solid fa-calendar-check"></i> Use this calendar</button>`}</div>
      <div class="hc-row">
        <label>Calendar name <input type="text" name="name" value="${esc(d.name)}"></label>
        <label>Current year <input type="number" name="year" value="${d.year}" step="1"></label>
        <label>Year written as <input type="text" name="yearFormat" value="${esc(d.yearFormat)}" placeholder="Year {y}" title="{y} is the year number, e.g. '{y} AF'"></label>
      </div>
      <fieldset><legend>Months</legend>${months}</fieldset>
      ${seasons ? `<fieldset><legend>Seasons</legend>${seasons}</fieldset>` : ""}
      <fieldset><legend>Days of the week</legend><div class="hc-days">${d.week.map((n, i) => `<input type="text" name="week.${i}" value="${esc(n)}" aria-label="Weekday ${i + 1}">`).join("")}</div></fieldset>
      <fieldset><legend>Days of note</legend>
        <p class="hint">Players see these on the Hearth's calendar, except the ones marked GM only.</p>
        <div class="hc-add"><button class="cui-btn" type="button" data-hc="add-yearly"><i class="fa-solid fa-plus"></i> Add a yearly day</button>
        <button class="cui-btn" type="button" data-hc="add-once"><i class="fa-solid fa-plus"></i> Add a single date</button></div>
        <div class="hc-hols">${events || `<p class="hint">None yet.</p>`}</div></fieldset>
      ${moons ? `<fieldset><legend>Moons</legend>${moons}</fieldset>` : ""}
    </div>
    <footer class="hc-foot">
      <button class="cui-btn" type="button" data-hc="standard" title="Drop the imported calendar and go back to 12 months of 28 days"><i class="fa-solid fa-rotate-left"></i> Standard calendar</button>
      <button class="cui-btn" type="button" data-hc="import" title="Use a calendar exported from Fantasy-Calendar (.json)"><i class="fa-solid fa-file-import"></i> Import another file</button>
      <button type="submit" class="cui-btn hc-save"><i class="fa-solid fa-floppy-disk"></i> Save calendar</button>
    </footer>`;
  }

  #readImported() {
    const f = foundry.utils.expandObject(new foundry.applications.ux.FormDataExtended(this.element).object), d = this.draft;
    const text = (v, old) => String(v ?? "").trim() || old;
    const whole = (v, old, lo = -Infinity, hi = Infinity) => Math.max(lo, Math.min(hi, v === null || v === "" || !Number.isFinite(Number(v)) ? old : Math.round(Number(v))));
    // Months keep the day within their length (the longest, in a leap year).
    const dayIn = (month, day) => Math.max(1, Math.min(d.months[month].leapDays ?? d.months[month].days, day));
    const months = d.months.map((m, i) => ({ ...m, name: text(f.months?.[i]?.name, m.name), note: String(f.months?.[i]?.note ?? "").trim() }));
    const last = months.length - 1;
    this.draft = { ...d, name: text(f.name, d.name), year: whole(f.year, d.year), yearFormat: yearWords(f.yearFormat, d.yearFormat), months,
      week: d.week.map((n, i) => text(f.week?.[i], n)),
      winterSeason: whole(f.winterSeason, d.winterSeason),
      seasons: d.seasons.map((s, i) => { const x = f.seasons?.[i] ?? {}, month = whole(x.month, s.month, 0, last); return { ...s, name: text(x.name, s.name), month, day: dayIn(month, whole(x.day, s.day)) }; }),
      moons: d.moons.map((m, i) => ({ ...m, name: text(f.moons?.[i]?.name, m.name), color: String(f.moons?.[i]?.color ?? m.color), gm: !!f.moons?.[i]?.gm })),
      events: d.events.map((ev, i) => {
        const x = f.events?.[i] ?? {}, s = simpleRule(ev.when);
        let when = ev.when;
        if ( s && s.type !== "season" ) {
          const month = whole(x.month, s.month, 0, last), day = dayIn(month, whole(x.day, s.day));
          when = s.type === "once" ? onceRule(whole(x.year, s.year), month, day) : yearlyRule(month, day, s.every, s.offset);
        }
        return { ...ev, name: String(x.name ?? "").trim(), note: String(x.note ?? "").trim(), gm: !!x.gm, when };
      }) };
    return this.draft;
  }

  async #saveImported() {
    const { year, ...d } = this.#readImported();
    const now = Cal.imported(), day = worldDay(d);
    d.events = d.events.filter(ev => ev.name);
    d.yearZero = now.data.yearZero;
    // Only a changed year moves the calendar, and the week and moons with it.
    await Cal.saveImported(year === now.parts(now.epochAt(day)).year ? d : placeYear(d, year, day));
    this.draft = null;
  }

  async #onImported(act, btn) {
    if ( act === "activate" ) { await this.#saveImported(); return Cal.activate(); }
    if ( act === "standard" ) {
      const ok = await DialogV2.confirm({ classes: ["cui-app", "cui-dialog"], window: { title: "Go back to the standard calendar" }, rejectClose: false,
        content: `<p>Use the Hearth's own 12 months of 28 days again? ${esc(this.draft.name)} and its days of note are removed from this world. To get them back, import the file again.</p>` });
      if ( !ok ) return;
      const { year } = this.draft;
      this.draft = null;
      // The years have different lengths, so count this one afresh in the standard calendar.
      const def = Cal.calendarDef(), standardYear = Math.floor(Math.floor(game.time.worldTime / 86400) / Cal.DAYS_PER_YEAR);
      await Cal.saveDef({ ...def, year }, standardYear);
      return this.render();
    }
    const d = this.#readImported(), p = Cal.imported().parts(Cal.imported().epochAt(worldDay(d)));
    if ( act === "add-yearly" ) d.events.unshift({ name: "", note: "", gm: false, when: yearlyRule(p.month, p.day) });
    if ( act === "add-once" ) d.events.unshift({ name: "", note: "", gm: false, when: onceRule(p.year, p.month, p.day) });
    if ( act === "del-event" ) d.events.splice(Number(btn.dataset.i), 1);
    if ( act === "del-moon" ) d.moons.splice(Number(btn.dataset.i), 1);
    this.render();
  }

  _replaceHTML(html, content) {
    const top = content.querySelector(".hc-body")?.scrollTop ?? 0;
    content.innerHTML = html;
    content.querySelector(".hc-body").scrollTop = top;
    content.querySelectorAll("[data-hc]").forEach(b => b.addEventListener("click", ev => this.#onAction(ev, b)));
  }

  /** Read the form into the draft, so add/remove keeps what was typed. */
  #readForm() {
    const data = foundry.utils.expandObject(new foundry.applications.ux.FormDataExtended(this.element).object);
    const arr = (o, n) => Array.from({ length: n }, (_, i) => o?.[i] ?? "");
    const hol = Object.values(data.holidays ?? {}).map(h => ({ month: Number(h.month) || 1, day: Number(h.day) || 1, name: String(h.name ?? "").trim(), note: String(h.note ?? "").trim() }));
    this.draft = { ...this.draft, name: String(data.name ?? "").trim() || Cal.DEFAULT_DEF.name, year: Math.round(Number(data.year) || 1),
      yearFormat: String(data.yearFormat ?? "").includes("{y}") ? String(data.yearFormat).trim() : `${String(data.yearFormat ?? "Year").trim()} {y}`.trim(),
      seasons: arr(data.seasons, 4), months: arr(data.months, 12), monthNotes: arr(data.monthNotes, 12), days: arr(data.days, 7),
      winterSeason: Number(data.winterSeason ?? this.draft.winterSeason ?? 3), holidays: hol,
      moons: Object.values(data.moons ?? {}).map(m => {
        const month = Math.max(1, Math.min(12, Number(m.month) || 1)), day = Math.max(1, Math.min(Cal.DAYS_PER_MONTH, Number(m.day) || 1));
        return { name: String(m.name ?? "").trim() || "Moon", cycle: Math.max(2, Math.round(Number(m.cycle) || 28)), month, day,
          color: String(m.color || "#e9e6f2"), anchor: Cal.anchorThisYear(month, day) };
      }) };
    return this.draft;
  }

  async #onAction(ev, btn) {
    ev.preventDefault();
    const act = btn.dataset.hc;
    if ( act === "import" ) {
      if ( await importCalendar(await pickFile()) ) { this.draft = null; this.render(); }
      return;
    }
    if ( Cal.imported() ) return this.#onImported(act, btn);
    if ( act === "activate" ) {
      const ok = await DialogV2.confirm({ classes: ["cui-app", "cui-dialog"], window: { title: "Use the campaign calendar" }, rejectClose: false,
        content: "<p>Switch the world to this calendar? Everyone connected reloads. Dates already written in chat and logs keep their old wording.</p>" });
      if ( !ok ) return;
      await Cal.saveDef(this.#readForm());
      return Cal.activate();
    }
    this.#readForm();
    if ( act === "add" ) {
      const c = game.time.components ?? {};
      this.draft.holidays.push({ month: (c.month ?? 0) + 1, day: (c.dayOfMonth ?? 0) + 1, name: "", note: "" });
    }
    if ( act === "del" ) this.draft.holidays.splice(Number(btn.dataset.i), 1);
    if ( act === "add-moon" ) {
      const c = game.time.components ?? {};
      this.draft.moons.push({ name: "", cycle: 30, month: (c.month ?? 0) + 1, day: (c.dayOfMonth ?? 0) + 1, color: "#cfd8e6", anchor: null });
    }
    if ( act === "del-moon" ) this.draft.moons.splice(Number(btn.dataset.i), 1);
    if ( act === "reset" ) Object.assign(this.draft, foundry.utils.deepClone({ ...Cal.DEFAULT_DEF, holidays: this.draft.holidays, moons: this.draft.moons, year: this.draft.year }));
    this.render();
  }

  static async #onSubmit() {
    if ( Cal.imported() ) {
      await this.#saveImported();
      ui.notifications.info(Cal.inUse() ? "Calendar saved. Everyone's dates now use it." : "Calendar saved. Use this calendar to make it the world's calendar.");
      return this.render();
    }
    const def = this.#readForm();
    def.holidays = def.holidays.filter(h => h.name);
    await Cal.saveDef(def);
    ui.notifications.info(Cal.isActive() ? "Calendar saved. Everyone's dates now use it." : "Calendar saved. Use this calendar to make it the world's calendar.");
    this.render();
  }
}

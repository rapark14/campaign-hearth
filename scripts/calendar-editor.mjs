/**
 * The GM's calendar editor: names for the seasons, months and weekdays, the year, and days of note.
 * Saving applies live on every client when the campaign calendar is the world calendar.
 */
import * as Cal from "./calendar.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));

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
      <p class="hint">12 months of 4 weeks; each week has 7 days, so a month is 28 days and a year 336. Each season is 3 months.</p>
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
      <button class="cui-btn" type="button" data-hc="reset" title="Put back the default names (your days of note stay)"><i class="fa-solid fa-rotate-left"></i> Default names</button>
      <button type="submit" class="cui-btn hc-save"><i class="fa-solid fa-floppy-disk"></i> Save calendar</button>
    </footer>`;
  }

  _replaceHTML(html, content) {
    content.innerHTML = html;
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
    const def = this.#readForm();
    def.holidays = def.holidays.filter(h => h.name);
    await Cal.saveDef(def);
    ui.notifications.info(Cal.isActive() ? "Calendar saved. Everyone's dates now use it." : "Calendar saved. Use this calendar to make it the world's calendar.");
    this.render();
  }
}

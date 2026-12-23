// GM tools for the Hearth (0.6.0):
//  - Prepare the next session any time (title, recap or campaign intro, where the party is); Begin session fills in from it.
//  - Set the in-world date and time from the Hearth (month, day, year, hour).
//  - The weather editor: the four seasons' 2d6 tables (Campaign Atlas's RollTables), edited in place.
//  - Art: the art used before, and uploading an image dropped on the Hearth.
//  - First-run setup for a new world: the calendar's name, year and moons, and whether it's the world calendar.

import * as Cal from "./calendar.mjs";
import * as World from "./world-calendar.mjs";
import { CalendarEditor, importCalendar, pickFile } from "./calendar-editor.mjs";

const ID = "campaign-hearth";
const { ApplicationV2, DialogV2 } = foundry.applications.api;
const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
let ctx = null;

/** main.mjs hands over its state helpers: { state, setState, sessions, locationText, refresh }. */
export function configure(c) { ctx = c; }

/* ---------- prepare the next session ---------- */

export function draftFor(n) {
  const d = ctx.state().draft;
  return d && Number(d.n) === Number(n) ? d : null;
}

export async function prepareNext(n) {
  const d = await ctx.upcoming(n) ?? { n, title: "", text: "", location: ctx.state().location ?? "" };
  const content = `<div class="campaign-hearth-dialog cui">
    <p class="hint">Write session ${n} ahead of time. It then shows on your Hearth, and only yours, until you begin it: <b>Save and begin</b> here, or <b>Begin session ${n}</b> on the Hearth later, which starts from this draft.</p>
    <div class="form-group"><label>Title</label><input type="text" name="title" value="${esc(d.title)}" placeholder="Optional, e.g. Smoke over the Crossroads"></div>
    <div class="form-group stacked"><label>${n === 1 ? "The campaign intro" : "Previously on…"}</label>
      <textarea name="text" rows="11" placeholder="${n === 1 ? "Set the scene for the first session." : "What happened last time."} Blank lines start new paragraphs.">${esc(d.text)}</textarea></div>
    <div class="form-group"><label>Where the party is</label><input type="text" name="location" value="${esc(d.location ?? ctx.state().location ?? "")}" placeholder="e.g. On the road to Thornhill"></div>
  </div>`;
  const res = await DialogV2.wait({ classes: ["cui-app", "cui-dialog"], window: { title: `Prepare session ${n}`, icon: "fa-solid fa-pen-nib" }, position: { width: 600 }, content, rejectClose: false,
    buttons: [{ action: "save", label: "Save draft", icon: "fa-solid fa-floppy-disk", default: true,
      callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
      { action: "begin", label: "Save and begin", icon: "fa-solid fa-fire",
        callback: (event, button) => ({ ...new foundry.applications.ux.FormDataExtended(button.form).object, _begin: true }) },
      ...(draftFor(n) ? [{ action: "clear", label: "Discard draft", icon: "fa-solid fa-trash" }] : [])] });
  ctx.prepared?.();
  if ( res === "clear" ) return ctx.setState({ draft: null });
  if ( !res || typeof res !== "object" ) return;
  await ctx.setState({ draft: { n, title: String(res.title ?? "").trim(), text: String(res.text ?? "").trim(), location: String(res.location ?? "").trim(), md: !!d.md } });
  if ( res._begin ) return ctx.begin?.();
}

/* ---------- the date ---------- */

export async function setDate() {
  const cal = game.time.calendar;
  const months = cal?.months?.values ?? [];
  if ( !months.length ) return ui.notifications.warn("The world calendar has no months.");
  const c = game.time.components ?? {};
  const opts = months.map((m, i) => `<option value="${i}" ${i === c.month ? "selected" : ""}>${esc(game.i18n.localize(m.name))}</option>`).join("");
  const content = `<div class="campaign-hearth-dialog cui">
    <p class="hint">Moves the world clock. Rests, dawn, weather and the calendar all follow it.</p>
    <div class="form-group"><label>Day</label><input type="number" name="day" min="1" max="99" step="1" value="${(c.dayOfMonth ?? 0) + 1}"></div>
    <div class="form-group"><label>Month</label><select name="month">${opts}</select></div>
    <div class="form-group"><label>Year</label><input type="number" name="year" step="1" value="${(c.year ?? 0) + World.yearShift()}"></div>
    <div class="form-group"><label>Time</label><div class="form-fields"><input type="number" name="hour" min="0" max="${(cal.days?.hoursPerDay ?? 24) - 1}" value="${c.hour ?? 8}"> :
      <input type="number" name="minute" min="0" max="59" value="${c.minute ?? 0}"></div></div>
  </div>`;
  const data = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: "Set the date", icon: "fa-solid fa-calendar-day" }, content, rejectClose: false,
    ok: { label: "Set", icon: "fa-solid fa-check", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object } });
  if ( !data ) return;
  const m = Math.max(0, Math.min(months.length - 1, Number(data.month) || 0));
  const t = World.timeOf({ year: data.year, month: m, day: data.day, hour: data.hour, minute: data.minute });
  if ( t === null ) return ui.notifications.warn(`That year has no ${game.i18n.localize(months[m].name)}, so the date wasn't changed.`);
  await game.time.advance(t - game.time.worldTime);
}

/* ---------- the weather tables ---------- */

export class WeatherEditor extends ApplicationV2 {
  static DEFAULT_OPTIONS = { id: "hearth-weather-editor", classes: ["campaign-hearth-window", "cui-app"],
    window: { title: "Weather tables (2d6)", icon: "fa-solid fa-cloud-sun-rain", resizable: true }, position: { width: 760, height: 640 } };

  static async open() {
    const atlas = game.modules.get("campaign-atlas");
    if ( !atlas?.active || !atlas.api?.weatherTables ) return ui.notifications.warn("The weather tables belong to Campaign Atlas, which isn't active.");
    return new WeatherEditor().render({ force: true });
  }

  season = 0;
  #bound = false;

  async _renderHTML() {
    const tables = await game.modules.get("campaign-atlas").api.weatherTables();
    this.tables = tables;
    const t = tables[this.season];
    const tabs = tables.map((x, i) => `<button type="button" class="cui-btn hh-tab ${i === this.season ? "hh-on" : ""}" data-season="${i}">${esc(x?.name?.replace(/^Weather: /, "").replace(/ \(2d6\)$/, "") ?? `Season ${i + 1}`)}</button>`).join("");
    const rows = [...(t?.results ?? [])].sort((a, b) => a.range[0] - b.range[0]).map(r => `<tr data-id="${r.id}">
      <td><input type="number" name="lo" min="2" max="12" value="${r.range[0]}"> – <input type="number" name="hi" min="2" max="12" value="${r.range[1]}"></td>
      <td><input type="text" name="name" value="${esc(r.name)}"></td>
      <td><input type="text" name="description" value="${esc(r.description ?? "")}" placeholder="What it means at the table (optional)"></td></tr>`).join("");
    return `<div class="hh-wx-editor">
      <p class="hint">Rolled on 2d6 each dawn (or from the Hearth). 6-8 come up most often; 2 and 12 are rare. The ranges should cover 2 to 12.</p>
      <nav class="hh-tabs">${tabs}</nav>
      <table class="hh-wx-table"><thead><tr><th>2d6</th><th>Weather</th><th>What it means</th></tr></thead><tbody>${rows}</tbody></table>
      <footer><span class="hh-wx-status"></span><button class="cui-btn" type="button" data-act="wx-open"><i class="fa-solid fa-table-list"></i> Open the RollTable</button>
        <button class="cui-btn" type="button" data-act="wx-save"><i class="fa-solid fa-floppy-disk"></i> Save ${esc(t?.name ?? "")}</button></footer></div>`;
  }

  _replaceHTML(html, content) {
    content.innerHTML = html;
    if ( this.#bound ) return;
    this.#bound = true;
    content.addEventListener("click", async ev => {
      const tab = ev.target.closest("[data-season]");
      if ( tab ) { this.season = Number(tab.dataset.season); return this.render(); }
      const act = ev.target.closest("[data-act]")?.dataset.act;
      const table = this.tables?.[this.season];
      if ( act === "wx-open" ) return table?.sheet.render(true);
      if ( act !== "wx-save" || !table ) return;
      const updates = [...content.querySelectorAll("tr[data-id]")].map(tr => {
        const v = n => tr.querySelector(`[name=${n}]`).value;
        const lo = Math.max(2, Math.min(12, Number(v("lo")) || 2)), hi = Math.max(lo, Math.min(12, Number(v("hi")) || lo));
        return { _id: tr.dataset.id, name: v("name").trim(), description: v("description").trim(), range: [lo, hi], weight: hi - lo + 1 };
      });
      await table.updateEmbeddedDocuments("TableResult", updates);
      content.querySelector(".hh-wx-status").textContent = `Saved ${table.name}.`;
    });
  }
}

/* ---------- art ---------- */

/** Every piece of art used before: past sessions' art and anything uploaded, newest first. */
export function artHistory() {
  const seen = new Set();
  const out = [];
  const add = p => { if ( p && !seen.has(p) ) { seen.add(p); out.push(p); } };
  add(ctx.state().art);
  for ( const s of [...ctx.sessions()].reverse() ) add(s.art);
  for ( const p of ctx.state().artHistory ?? [] ) add(p);
  return out;
}

/** Upload an image file (dropped on the Hearth) into worlds/<world>/hearth-art and return its path. */
export async function uploadArt(file) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  const dir = `worlds/${game.world.id}/hearth-art`;
  await FP.createDirectory("data", dir).catch(() => null);
  const res = await FP.upload("data", dir, file, {}, { notify: false });
  const path = res?.path ?? (res?.status === "success" ? `${dir}/${file.name}` : null);
  if ( path ) await ctx.setState({ artHistory: [path, ...(ctx.state().artHistory ?? []).filter(p => p !== path)].slice(0, 40), artRemoved: (ctx.state().artRemoved ?? []).filter(p => p !== path) });
  return path;
}

/* ---------- first run ---------- */

/** A new world (no calendar saved, Hearth never set up): ask for the campaign's calendar name, year and moons. */
export async function firstRun() {
  if ( !game.user.isGM || ctx.state().setupDone ) return;
  const saved = game.settings.storage.get("world").find(s => s.key === `${ID}.calendar`);
  if ( saved ) { await ctx.setState({ setupDone: true }); return; }
  const def = Cal.calendarDef();
  // A world that has chosen a calendar keeps it unless the GM says otherwise.
  const chosen = game.settings.storage.get("world").some(s => s.key === "dnd5e.calendar") || !!game.modules.get("simple-timekeeping")?.active;
  const content = `<div class="campaign-hearth-dialog cui">
    <p>The Hearth is the screen every session starts on. A few things about this campaign first; all of them can be changed later (the calendar editor, the Art button).</p>
    <div class="form-group"><label>Calendar name</label><input type="text" name="name" value="${esc(def.name)}"></div>
    <div class="form-group"><label>The year now</label><input type="number" name="year" step="1" value="${def.year}"></div>
    <div class="form-group"><label>How years are written</label><input type="text" name="yearFormat" value="${esc(def.yearFormat)}" placeholder="Year {y}, {y} DR, {y} AF…"></div>
    <div class="form-group stacked"><label>Moons</label><input type="text" name="moons" value="${esc(def.moons.map(m => `${m.name}: ${m.cycle}`).join(", "))}" placeholder="Name: days in a cycle, separated by commas. Blank for none.">
      <p class="hint">e.g. "Selûne: 30" or "The Moon: 28, The Red Eye: 41".</p></div>
    <div class="form-group"><label class="checkbox"><input type="checkbox" name="use" ${chosen ? "" : "checked"}> Use the campaign calendar as this world's calendar (12 months of 28 days, 4 seasons; reloads everyone)</label></div>
    ${chosen ? `<p class="hint">This world already has a calendar, and the Hearth reads it as it is. Tick the box only to replace it.</p>` : ""}
  </div>`;
  let picked = null;
  const data = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: `Set up the Hearth: ${game.world.title}`, icon: "fa-solid fa-fire" }, position: { width: 560 }, content, rejectClose: false,
    ok: { label: "Save", icon: "fa-solid fa-check", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object },
    buttons: [{ action: "import", label: "Import from Fantasy-Calendar", icon: "fa-solid fa-file-import", callback: () => { picked = pickFile(); return "import"; } }] });
  await ctx.setState({ setupDone: true });
  if ( data === "import" ) {
    // Changed their mind, or the file couldn't be used: the editor has the same button.
    if ( !(await importCalendar(await picked)) ) CalendarEditor.open();
    return;
  }
  if ( !data ) return;
  const moons = String(data.moons ?? "").split(",").map(s => s.trim()).filter(Boolean).map((s, i) => {
    const [name, cycle] = s.split(":").map(x => x.trim());
    return { name: name || `Moon ${i + 1}`, cycle: Math.max(2, Math.round(Number(cycle) || 28)), month: 1, day: 14, color: i ? "#7fb4ff" : "#e9e6f2" };
  });
  await Cal.saveDef({ ...def, name: String(data.name ?? def.name).trim() || def.name, year: Math.round(Number(data.year) || def.year),
    yearFormat: String(data.yearFormat ?? "").trim() || def.yearFormat, moons });
  if ( data.use ) await Cal.activate();
}

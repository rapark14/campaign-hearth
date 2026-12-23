/**
 * Campaign Hearth: the screen every session starts on.
 *
 * A full-screen title card with painted art, the session's "Previously on" recap and dashboards the players
 * can read. Recaps are pages of one journal ("Session Recaps"), one per session, so they are ordinary Foundry
 * documents: written in Foundry's editor, hidden from players until the GM reveals them, and readable later from
 * the Journal tab. Everything else is read live from the party's actors and from Campaign Ledger, Campaign Atlas
 * and Campaign Professions when they are active. Only the GM writes; players only read.
 */
const ID = "campaign-hearth";
const SOCKET = `module.${ID}`;
// No art until the GM picks some (the first-run setup and the Art button); a plain backdrop meanwhile. The WoW world
// keeps the art it saved.
const DEFAULT_ART = "";
import * as Cal from "./calendar.mjs";
import * as World from "./world-calendar.mjs";
import * as Fit from "./art-fit.mjs";
import { CalendarEditor } from "./calendar-editor.mjs";
import * as Log from "./session-log.mjs";
import * as Tools from "./gm-tools.mjs";

const { ApplicationV2, DialogV2 } = foundry.applications.api;
const OWN = CONST.DOCUMENT_OWNERSHIP_LEVELS;

/** Dashboard panels in display order. "recap" is always shown when there is a revealed recap. */
const PANELS = [
  ["party", "The party"],
  ["world", "The world today"],
  ["calendar", "Calendar"],
  ["threads", "Open threads"],
  ["stash", "Party stash"],
  ["factions", "Standing"],
  ["clocks", "Clocks"],
  ["rumors", "Rumors"],
  ["charter", "The charter"]
];

/* -------------------------------------------- */
/*  Helpers                                     */
/* -------------------------------------------- */

const esc = s => foundry.utils.escapeHTML(String(s ?? ""));
const api = id => (game.modules.get(id)?.active ? game.modules.get(id).api : null) ?? null;
const ledger = () => api("campaign-ledger");
const atlas = () => api("campaign-atlas");
const professions = () => api("campaign-professions");
const isLeadGM = () => !!game.users.activeGM?.isSelf;
/** Whether to draw GM-only things: false for players, and for the GM while "See it as a player" is on. */
const gmView = () => game.user.isGM && !Hearth.instance?.asPlayer;
const safe = (fn, fallback = null) => { try { return fn() ?? fallback; } catch(err) { console.warn(`${ID} |`, err); return fallback; } };

function state() {
  const s = game.settings.get(ID, "state") ?? {};
  return { art: "", panels: {}, threads: [], journalId: "", stashId: "", ...s };
}
async function setState(patch) {
  if ( !game.user.isGM ) return;
  await game.settings.set(ID, "state", { ...state(), ...patch });
}
/** How the GM placed a picture (see art-fit.mjs), or null to let the Hearth place it. Kept in a list, as paths hold dots. */
const savedFit = path => { const f = (state().artFit ?? []).find(x => x.path === path); return f ? Fit.clean(f) : null; };
/** Pictures' own sizes, once loaded: { w, h } by url. */
const artSizes = new Map();
const panelShown = key => state().panels?.[key] !== false;

function todayText() {
  const t = safe(() => ledger()?.today());
  if ( t?.text ) return t.text;
  return World.dateText();
}
/** The Atlas's weather, or Simple Timekeeping's. */
const weatherNow = () => safe(() => atlas()?.weather()) ?? safe(() => World.weather());

function formatCp(cp) {
  const f = ledger()?.logic?.formatCp;
  if ( f ) return f(cp);
  return `${Math.round((Number(cp) || 0) / 100).toLocaleString()} gp`;
}

const ALL_COINS = [["pp", "Platinum"], ["gp", "Gold"], ["ep", "Electrum"], ["sp", "Silver"], ["cp", "Copper"]];
/** Only the coins this world uses: a world can take currencies out of CONFIG.DND5E.currencies. */
const coins = () => ALL_COINS.filter(([k]) => k in CONFIG.DND5E.currencies);
function coinHTML(currency = {}, { empty = "No coin" } = {}) {
  const parts = coins().filter(([k]) => Number(currency[k]) > 0)
    .map(([k, label]) => `<span class="hh-coin hh-coin-${k}" title="${label}"><i></i>${Number(currency[k]).toLocaleString()}<small>${k}</small></span>`);
  return parts.length ? parts.join("") : `<span class="hh-muted">${empty}</span>`;
}
function addCoins(into, c = {}) { for ( const [k] of coins() ) into[k] = (into[k] ?? 0) + (Number(c[k]) || 0); return into; }

/* -------------------------------------------- */
/*  Holding the players at the Hearth           */
/* -------------------------------------------- */

/** Letting the players in lasts this long; after that whoever joins is held again, so the next session starts here too. */
const RELEASE_MS = 12 * 60 * 60 * 1000;
const holdOn = () => !!game.settings.get(ID, "holdPlayers");
/** Whether players are kept at the Hearth: from joining until the GM lets them in. */
const playersHeld = () => holdOn() && Date.now() - (Number(game.settings.get(ID, "releasedAt")) || 0) > RELEASE_MS;
/** Whether this user can't close the Hearth. The GM always can. */
const isHeld = () => !game.user.isGM && playersHeld();

/** Runs on every client when the hold changes: bring players to the Hearth, or take them off it. */
function applyHold() {
  if ( !game.ready || game.user.isGM ) return;
  if ( playersHeld() ) Hearth.open();
  else Hearth.instance?.close();
}

/** GM: take every player off the Hearth and into the world. */
async function letPlayersIn() {
  if ( !game.user.isGM ) return;
  await game.settings.set(ID, "releasedAt", Date.now());
  ui.notifications.info("The players are in the world.");
}

/* -------------------------------------------- */
/*  Session recaps (journal pages)              */
/* -------------------------------------------- */

function recapJournal() {
  const s = state();
  return game.journal.get(s.journalId) ?? game.journal.find(j => j.getFlag(ID, "recaps")) ?? null;
}

async function ensureJournal() {
  let j = recapJournal();
  if ( j ) return j;
  j = await JournalEntry.create({ name: "Session Recaps", ownership: { default: OWN.OBSERVER }, flags: { [ID]: { recaps: true } } });
  await setState({ journalId: j.id });
  return j;
}

/** Session pages this user can read, oldest first: [{ page, n, title, date, art, revealed }]. */
function sessions() {
  const j = recapJournal();
  if ( !j ) return [];
  return j.pages.contents
    .filter(p => Number.isFinite(Number(p.getFlag(ID, "n"))) && p.testUserPermission(game.user, "OBSERVER"))
    .map(p => {
      const f = p.flags[ID] ?? {};
      return { page: p, n: Number(f.n), title: titleOf(p), date: sessionDate(f), art: f.art ?? "", revealed: isRevealed(p), span: lastSpan(p),
        location: f.location ?? "", worldTime: timeOf(p) };
    })
    .sort((a, b) => a.n - b.n);
}

/* ---------- days that passed ---------- */

const timeOf = page => {
  const t = page?.flags?.[ID]?.worldTime;
  return t === null || t === undefined || !Number.isFinite(Number(t)) ? null : Number(t);
};
/** Calendar days from one world time to another (midnights crossed). */
const daysBetween = (a, b) => World.dayIndex(b) - World.dayIndex(a);
const monthDay = t => World.monthDayText(t);

/**
 * How many in-world days the previous session covered, shown on this session's recap: from the previous session's start
 * to this one's. The GM can set the number by hand (flag "days"; 0 hides it). { days, from, to, manual } or null.
 */
function lastSpan(page) {
  const f = page.flags[ID] ?? {};
  const n = Number(f.n);
  if ( !(n > 1) ) return null;
  const manual = f.days;
  if ( manual !== null && manual !== undefined && manual !== "" && Number.isFinite(Number(manual)) ) {
    return Number(manual) > 0 ? { days: Math.round(Number(manual)), manual: true } : null;
  }
  const prev = recapJournal()?.pages.contents.filter(p => Number(p.getFlag(ID, "n")) < n).sort((a, b) => b.getFlag(ID, "n") - a.getFlag(ID, "n"))[0];
  const a = timeOf(prev), b = timeOf(page);
  if ( a === null || b === null || b < a ) return null;
  return { days: daysBetween(a, b), from: monthDay(a), to: monthDay(b), manual: false };
}

/** Days since the current session began: { days, since } or null. */
function currentSpan(latest) {
  const t = timeOf(latest?.page);
  if ( t === null ) return null;
  const days = daysBetween(t, game.time.worldTime);
  return days > 0 ? { days } : null;
}

const dayWord = n => `${n} day${n === 1 ? "" : "s"}`;

/** The session's title: from the page name ("Session 3: Title"), so renaming the page in the journal renames it here too. */
function titleOf(page) {
  const m = String(page.name ?? "").match(/^\s*Session\s+\d+\s*(?:[:\-–—]\s*(.*))?$/i);
  if ( m ) return (m[1] ?? "").trim() || String(page.flags[ID]?.title ?? "");
  return String(page.name ?? "").trim() || (page.flags[ID]?.title ?? "");
}

/** The in-world date a session started, read in today's calendar (so renamed months show), or the text saved with it. */
function sessionDate(f) {
  if ( Number.isFinite(Number(f.worldTime)) && f.worldTime !== null ) {
    const text = World.dateText(Number(f.worldTime));
    if ( text ) return text;
  }
  return f.gameDate ?? "";
}

/* ---------- where the party is ---------- */

/** Where the party is: the GM's own words ("On the road to Thornhill"), or the Atlas region the party marker is in. */
function locationText() {
  const own = String(state().location ?? "").trim();
  if ( own ) return own;
  const z = safe(() => atlas()?.partyZone());
  return z?.name || "";
}

async function editLocation() {
  if ( !game.user.isGM ) return;
  const own = String(state().location ?? "");
  const zone = safe(() => atlas()?.partyZone())?.name ?? "";
  const content = `<div class="campaign-hearth-dialog cui">
    <div class="form-group"><label>Where the party is</label><input type="text" name="location" value="${esc(own)}" placeholder="${esc(zone || "e.g. On the road to Thornhill")}" autofocus></div>
    <p class="hint">Anything goes: a village, "Camped at the Crossroads", "On the road to Thornhill". ${zone ? `Leave it blank to use the Atlas region (<b>${esc(zone)}</b>).` : "Leave it blank to use the Atlas region when the party marker is on the map."}
      Players see it on the Hearth; each session keeps where it started, and a running session's log notes every change.</p>
  </div>`;
  const data = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: "Where the party is", icon: "fa-solid fa-location-dot" }, content, rejectClose: false, position: { width: 480 },
    ok: { label: "Save", icon: "fa-solid fa-check", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object } });
  if ( !data ) return;
  const before = locationText();
  await setState({ location: String(data.location ?? "").trim() });
  Log.locationChanged(before, locationText());
}

const dateNow = () => World.dateText() || todayText();

/** Edit a session's number, title and in-world date (GM). */
async function editSession(page) {
  if ( !game.user.isGM || !page ) return;
  const f = page.flags[ID] ?? {};
  const content = `<div class="campaign-hearth-dialog cui">
    <div class="form-group"><label>Session</label><input type="number" name="n" value="${Number(f.n) || 1}" min="1" step="1"></div>
    <div class="form-group"><label>Title</label><input type="text" name="title" value="${esc(titleOf(page))}" placeholder="No title"></div>
    <div class="form-group"><label>In-world date</label><select name="when">
      <option value="keep">Keep: ${esc(sessionDate(f) || "none")}</option>
      <option value="today">Today: ${esc(dateNow())}</option>
      <option value="none">No date</option></select></div>
    ${Number(f.n) > 1 ? `<div class="form-group"><label>Days last session</label><input type="number" name="days" min="0" step="1"
      value="${f.days === null || f.days === undefined || f.days === "" ? "" : Number(f.days)}" placeholder="${(() => { const sp = lastSpan({ flags: { [ID]: { ...f, days: null } } }); return sp ? `Auto: ${sp.days}` : "Auto"; })()}"></div>
    <p class="hint">Shown on this recap as "N days passed last session". Blank counts it from the two sessions' dates; 0 hides it.</p>` : ""}
    <p class="hint">The recap text is edited with Edit recap. Renaming the page in the Session Recaps journal also changes the title here.</p>
  </div>`;
  const data = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: `Session ${f.n}: details`, icon: "fa-solid fa-pen" }, content, rejectClose: false, position: { width: 480 },
    ok: { label: "Save", icon: "fa-solid fa-check", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object } });
  if ( !data ) return;
  const n = Math.max(1, Math.round(Number(data.n) || f.n || 1));
  const title = String(data.title ?? "").trim();
  const update = { name: `Session ${n}${title ? `: ${title}` : ""}`, sort: n * 1000, [`flags.${ID}.n`]: n, [`flags.${ID}.title`]: title };
  if ( data.when === "today" ) Object.assign(update, { [`flags.${ID}.worldTime`]: game.time.worldTime, [`flags.${ID}.gameDate`]: dateNow() });
  if ( data.when === "none" ) Object.assign(update, { [`flags.${ID}.worldTime`]: null, [`flags.${ID}.gameDate`]: "" });
  if ( "days" in data ) update[`flags.${ID}.days`] = data.days === "" || data.days === null || data.days === undefined || Number.isNaN(Number(data.days)) ? null : Math.max(0, Math.round(Number(data.days)));
  await page.update(update);
  await syncSessionNumber();
  if ( Hearth.instance ) Hearth.instance.viewN = n;
}

/** Delete a session's page (GM), after asking. */
async function deleteSession(page) {
  if ( !game.user.isGM || !page ) return;
  const n = page.getFlag(ID, "n");
  const ok = await DialogV2.confirm({ classes: ["cui-app", "cui-dialog"], window: { title: `Delete session ${n}`, icon: "fa-solid fa-trash" }, rejectClose: false,
    content: `<p>Delete <b>${esc(page.name)}</b> and its recap? This removes the page from the Session Recaps journal and can't be undone.</p>` });
  if ( !ok ) return;
  await page.delete();
  await syncSessionNumber({ lower: true });
  if ( Hearth.instance ) Hearth.instance.viewN = null;
}

/** Keep the stored current session number at the highest session there is (and lower it after a delete). */
async function syncSessionNumber({ lower = false } = {}) {
  const top = sessions().at(-1)?.n ?? 0;
  const cur = Number(state().session) || 0;
  if ( top > cur || (lower && top < cur) ) await setState({ session: top });
}

/** Players can read a page when its own default ownership inherits from the journal (or grants Observer). */
function isRevealed(page) {
  const d = page.ownership?.default ?? OWN.INHERIT;
  return d === OWN.INHERIT || d >= OWN.OBSERVER;
}

const currentN = () => Math.max(Number(state().session) || 0, sessions().at(-1)?.n ?? 0);

/** The recap file of session n - 1, kept a few seconds because the board redraws often. */
let recapFile = { n: 0, at: 0, md: null };
async function readRecapFile(n) {
  if ( n < 2 ) return null;
  if ( recapFile.n !== n || Date.now() - recapFile.at > 15000 ) recapFile = { n, at: Date.now(), md: await Log.readFile(Log.recapFile(n - 1)) };
  return recapFile.md;
}

/**
 * What session n will open with, before it's begun: the GM's draft, and the recap written outside Foundry (e.g. in Obsidian)
 * as "Session N - Recap.md" in the session-logs folder for whatever the draft leaves blank.
 * { n, title, text, location, md, draft, file }, or null when there's neither. `md` says the text is Markdown.
 */
async function upcoming(n) {
  const draft = Tools.draftFor(n);
  const raw = draft?.text ? null : await readRecapFile(n);
  if ( !draft && !raw ) return null;
  const file = raw ? recapFromMarkdown(raw) : null;
  return { n, title: draft?.title || file?.title || "", text: draft?.text || file?.text || "", location: draft?.location ?? null,
    md: draft?.text ? !!draft.md : !!file, draft: !!draft, file: file ? Log.recapFile(n - 1) : null };
}

const recapHTML = async (text, md) => (!text ? "" : md ? Log.mdToHTML(text)
  : text.split(/\n\s*\n/).map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join(""));

/** Carry on with the last session after it was ended (GM): the same log goes on recording. */
async function resumeSession() {
  if ( !game.user.isGM || Log.live() ) return;
  const last = sessions().at(-1);
  if ( !last ) return;
  const live = await Log.resume({ n: last.n, title: last.title });
  await setState({ live });
  if ( Hearth.instance ) Object.assign(Hearth.instance, { viewN: last.n, resetScroll: true });
  ui.notifications.info(`Session ${last.n} is running again, and its log carries on. End it again when you're done.`);
}

async function beginSession() {
  if ( !game.user.isGM ) return;
  const running = Log.live();
  if ( running ) {
    const ok = await DialogV2.confirm({ classes: ["cui-app", "cui-dialog"], window: { title: `Session ${running.n} is still running`, icon: "fa-solid fa-flag-checkered" }, rejectClose: false,
      content: `<p>Session ${running.n} hasn't been ended. End it now and save its log, then begin the next one?</p>` });
    if ( !ok ) return;
    const done = await endSession({ ask: false });
    if ( !done ) return;
  }
  const list = sessions();
  const n = Math.max(Number(state().session) || 0, list.at(-1)?.n ?? 0) + 1;
  recapFile.at = 0; // read it afresh
  const next = await upcoming(n);
  const draft = next ?? { title: "", text: "" };
  const content = `<div class="campaign-hearth-dialog cui">
    <div class="form-group"><label>Session</label><input type="number" name="n" value="${n}" min="1" step="1"></div>
    <div class="form-group"><label>Title</label><input type="text" name="title" value="${esc(draft.title)}" placeholder="Optional, e.g. Smoke over the Crossroads"></div>
    ${next?.draft ? `<p class="hh-draft-note"><i class="fa-solid fa-pen-nib"></i> Filled in from the session ${n} you prepared.</p>` : ""}
    ${next?.file ? `<p class="hh-draft-note"><i class="fa-solid fa-feather"></i> The recap of session ${n - 1} is filled in from <b>${esc(next.file)}</b> (session-logs folder). Change anything you like.</p>` : ""}
    <div class="form-group stacked"><label>${n === 1 ? "The campaign intro" : "Previously on…"}</label>
      <textarea name="recap" rows="11" placeholder="${n === 1 ? "Set the scene for the first session: the world, the war, why the party is here. Or leave it blank." : "What happened last time."} Blank lines start new paragraphs. You can format it and add links later with Edit recap.">${esc(draft.text)}</textarea></div>
    <div class="form-group"><label>Where the party is</label><input type="text" name="location" value="${esc(String(next?.location || state().location || ""))}" placeholder="${esc(locationText() || "e.g. On the road to Thornhill")}"></div>
    <div class="form-group"><label>Players</label><select name="reveal">
      <option value="now">Show the recap now</option><option value="later">Keep it hidden until I reveal it</option></select></div>
    <div class="form-group"><label class="checkbox"><input type="checkbox" name="open" checked> Open the Hearth for everyone${holdOn() ? " and keep players there until you let them in" : ""}</label></div>
    <div class="form-group"><label class="checkbox"><input type="checkbox" name="log" checked> Keep a session log (combats, rolls, loot, /note)</label></div>
  </div>`;
  const form = (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object;
  let saveOnly = false;
  const data = await DialogV2.wait({ classes: ["cui-app", "cui-dialog"], window: { title: `Begin session ${n}`, icon: "fa-solid fa-fire" }, content, rejectClose: false, position: { width: 600 },
    buttons: [{ action: "begin", label: `Begin session ${n}`, icon: "fa-solid fa-fire", default: true, callback: form },
      { action: "save", label: "Save without starting", icon: "fa-solid fa-floppy-disk", callback: (event, button) => { saveOnly = true; return form(event, button); } }] });
  if ( !data || typeof data !== "object" ) return;
  if ( saveOnly ) {
    // Keep everything as the draft of this session; Begin (or the Prepare button) picks it up again.
    const dn = Math.max(1, Math.round(Number(data.n) || n));
    await setState({ draft: { n: dn, title: String(data.title ?? "").trim(), text: String(data.recap ?? "").trim(), location: String(data.location ?? "").trim(), md: !!next?.md } });
    if ( Hearth.instance ) Hearth.instance.viewN = null;
    ui.notifications.info(`Session ${dn} saved as a draft. Nothing has started; players see no change.`);
    return;
  }
  const num = Math.max(1, Math.round(Number(data.n) || n));
  const title = String(data.title ?? "").trim();
  const text = String(data.recap ?? "").trim();
  const html = await recapHTML(text, next?.md);
  const before = locationText();
  await setState({ location: String(data.location ?? "").trim() });
  const where = locationText();
  const journal = await ensureJournal();
  const [page] = await journal.createEmbeddedDocuments("JournalEntryPage", [{
    name: `Session ${num}${title ? `: ${title}` : ""}`, type: "text", text: { content: html, format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML },
    sort: num * 1000, ownership: { default: data.reveal === "now" ? OWN.INHERIT : OWN.NONE },
    flags: { [ID]: { n: num, title, gameDate: dateNow(), worldTime: game.time.worldTime, started: Date.now(), art: state().art || DEFAULT_ART, location: where } }
  }]);
  const patch = { draft: null };
  if ( num > (Number(state().session) || 0) ) patch.session = num;
  if ( data.log ) patch.live = await Log.start({ n: num, title });
  if ( Object.keys(patch).length ) await setState(patch);
  if ( before !== where ) Log.locationChanged(before, where);
  // The Atlas's trail: "Previously on" in the map replays the moves since this stamp.
  safe(() => atlas()?.stampSession?.({ n: num, date: dateNow() }));
  if ( Hearth.instance ) Object.assign(Hearth.instance, { viewN: num, resetScroll: true, mode: "board" });
  if ( data.open ) await showEveryone();
  else Hearth.open();
  if ( !html ) page?.sheet?.render(true);
}

/** A recap file from Obsidian: an optional "# Title" (or title: in the front matter) and the text. */
function recapFromMarkdown(md) {
  let body = String(md).replace(/\r/g, "");
  let title = "";
  const fm = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if ( fm ) {
    const t = fm[1].match(/^title:\s*"?(.*?)"?\s*$/m);
    if ( t ) title = t[1];
    body = body.slice(fm[0].length);
  }
  const h = body.match(/^\s*#\s+(.+)\n/);
  if ( h ) {
    if ( !title ) title = h[1].replace(/^Session\s+\d+\s*(recap)?\s*[:\-–—]?\s*/i, "").trim();
    body = body.slice(h[0].length);
  }
  return { title, text: body.trim() };
}

/** End the running session (GM): add closing notes, save the log to the journal and the session-logs folder. */
async function endSession({ ask = true } = {}) {
  const l = Log.live();
  if ( !game.user.isGM || !l ) return false;
  let notes = "";
  if ( ask ) {
    const c = Log.counts();
    const content = `<div class="campaign-hearth-dialog cui">
      <p>The log of session ${l.n} has <b>${c.combats}</b> combat${c.combats === 1 ? "" : "s"}, <b>${c.rolls}</b> roll${c.rolls === 1 ? "" : "s"} (${c.crits} critical) and <b>${c.notes}</b> note${c.notes === 1 ? "" : "s"}.</p>
      <div class="form-group stacked"><label>Anything to add before it's saved?</label>
        <textarea name="notes" rows="5" placeholder="Optional: what mattered, what the players decided, what to pick up next time."></textarea></div>
      <p class="hint">The log is saved to the Session Logs journal (GM only) and as <b>${esc(Log.logFile(l.n))}</b> in <code>${esc(Log.logDir())}</code>. You can pick the session up again afterwards with <b>Resume</b>.</p>
    </div>`;
    const data = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: `End session ${l.n}`, icon: "fa-solid fa-flag-checkered" }, content, rejectClose: false, position: { width: 560 },
      ok: { label: "End and save the log", icon: "fa-solid fa-flag-checkered", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object } });
    if ( !data ) return false;
    notes = String(data.notes ?? "");
  }
  const res = await Log.end({ notes });
  recapFile.at = 0;
  if ( Hearth.instance ) Hearth.instance.viewN = null; // on to the next session's recap, if there is one
  await setState({ live: null });
  if ( res?.path ) ui.notifications.info(`Session ${l.n} ended. Log saved: ${res.path}`);
  else ui.notifications.warn(`Session ${l.n} ended. The log is in the Session Logs journal; the file couldn't be written (see the console).`);
  return true;
}

/* -------------------------------------------- */
/*  Data for the panels                          */
/* -------------------------------------------- */

const playerCharacters = () => game.actors.filter(a => a.type === "character" && a.hasPlayerOwner).sort((a, b) => a.name.localeCompare(b.name));

/** The characters the GM picked for the board, or null for every player character. The Ledger's roster replaces it. */
function pickedParty() {
  if ( ledger() ) return null;
  const ids = (state().party ?? []).filter(id => game.actors.get(id));
  return ids.length ? ids : null;
}

function party() {
  const l = ledger();
  const ids = safe(() => l?.activeRoster(), null) ?? pickedParty();
  return ids ? ids.map(id => game.actors.get(id)).filter(Boolean) : playerCharacters();
}

/** Is this actor one of the party? The session log uses it to tell the players' characters from everyone else. */
const isPC = a => !!a?.hasPlayerOwner && a.type === "character" && (pickedParty()?.includes(a.id) ?? true);

/** Pick who is in the party (GM), so spare copies, retired characters and test sheets stay off the board. */
async function chooseParty() {
  if ( !game.user.isGM ) return;
  const all = playerCharacters(), now = new Set(party().map(a => a.id));
  const content = `<div class="campaign-hearth-dialog cui"><p class="hint">Tick the characters to show on the Hearth. Their purses are the ones it adds up, and the session log treats them as the party.
      Tick everyone to include new characters as they are made.</p>
    <div class="hh-pick">${all.map(a => `<label class="checkbox"><input type="checkbox" name="${a.id}" ${now.has(a.id) ? "checked" : ""}>
      <img src="${esc(a.img)}" alt=""><span>${esc(a.name)}</span></label>`).join("")}</div></div>`;
  const data = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: "Who's in the party", icon: "fa-solid fa-users" }, content, rejectClose: false, position: { width: 440 },
    ok: { label: "Save", icon: "fa-solid fa-check", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object } });
  if ( !data ) return;
  const ids = all.map(a => a.id).filter(id => data[id]);
  await setState({ party: ids.length === all.length ? [] : ids });
}

function stashActor() {
  const s = state();
  return game.actors.get(s.stashId) ?? game.actors.find(a => a.type === "group" && a.getFlag(ID, "stash"))
    ?? game.actors.find(a => a.type === "group" && a.testUserPermission(game.user, "OBSERVER")) ?? null;
}

async function createStash() {
  if ( !game.user.isGM ) return;
  const members = party().map(a => ({ actor: a.id }));
  const actor = await Actor.create({ name: "Party Stash", type: "group", img: "icons/svg/chest.svg", system: { members },
    ownership: { default: OWN.OWNER }, flags: { [ID]: { stash: true } } });
  await setState({ stashId: actor.id });
  ui.notifications.info("Party Stash created. Every player owns it, so they can move items in and out from its sheet.");
}

const INV_TYPES = ["weapon", "equipment", "consumable", "tool", "container", "loot"];
const TYPE_LABEL = { weapon: "Weapons", equipment: "Armor & gear", consumable: "Consumables", tool: "Tools", container: "Containers", loot: "Loot & treasure" };

/* -------------------------------------------- */
/*  The Hearth                                   */
/* -------------------------------------------- */

export class Hearth extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "campaign-hearth", classes: ["campaign-hearth"],
    window: { frame: false, positioned: false },
    position: { width: "auto", height: "auto" }
  };

  static instance = null;
  static open() {
    this.instance ??= new Hearth();
    return this.instance.render({ force: true });
  }
  /** Players can't close it by any route (button, key, another module) while the GM is holding them here. */
  async close(options) {
    if ( isHeld() ) return this;
    return super.close(options);
  }
  static refresh() {
    const app = this.instance;
    if ( !app?.rendered ) return;
    clearTimeout(app._t);
    app._t = setTimeout(() => app.render(), 120);
  }

  viewN = null;
  /** The session shown before it has begun (GM only): see upcoming(). Null when a real one is on screen. */
  coming = null;
  mode = "board";
  arrange = false;
  filter = "";
  /** While the GM is adjusting the picture: { path, fit }. */
  fitting = null;
  #embers = null;
  #artResize = null;

  async _renderHTML() {
    const GM = gmView();
    const s = state();
    const list = sessions();
    const latest = list.at(-1) ?? null;
    let view = list.find(x => x.n === this.viewN) ?? latest;
    if ( view && !GM && !view.revealed ) view = [...list].reverse().find(x => x.revealed) ?? null;
    // Between sessions the GM sees what the next one opens with; during one, the arrow leads to it.
    const nextN = Math.max(Number(s.session) || 0, latest?.n ?? 0) + 1;
    const next = GM ? (Log.live() ? (Tools.draftFor(nextN) ? await upcoming(nextN) : null) : await upcoming(nextN)) : null;
    this.coming = next && (this.viewN === next.n || (!Log.live() && !list.some(x => x.n === this.viewN))) ? next : null;
    if ( this.coming ) { view = null; this.coming.html = await recapHTML(next.text, next.md); }
    const art = view?.art || s.art || DEFAULT_ART;
    if ( this.fitting && (!GM || this.fitting.path !== art) ) this.fitting = null;
    const fit = this.fitting?.fit ?? savedFit(art);
    const zone = safe(() => atlas()?.partyZone());
    const weather = weatherNow();
    // The newest session can be hidden from players while its recap is drafted; the number still shows.
    const current = Math.max(Number(s.session) || 0, latest?.n ?? 0);
    const sessionLabel = `Session ${this.coming?.n ?? (current || 1)}`;
    const curSpan = !this.coming && latest?.n === current ? currentSpan(latest) : null;
    const running = Log.live();
    const held = playersHeld();
    const where = locationText();
    const headTitle = this.coming ? this.coming.title : latest?.n === current ? latest.title : "";

    const panels = [];
    for ( const [key, label] of PANELS ) {
      const shown = panelShown(key);
      if ( !shown && !GM ) continue;
      const body = await safe(() => this[`_${key}`](), null);
      if ( body === null ) continue;
      panels.push(this.#panel(key, label, body, shown));
    }

    return `<div class="hh-root ${this.arrange ? "hh-arranging" : ""} ${this.fitting ? "hh-fitting" : ""}" data-art="${esc(art)}" data-title="${fit?.title ?? "bottom"}" data-orient="${art ? Fit.orientation(fit, artSizes.get(artURL(art))) : "portrait"}">
      <section class="hh-art">
        <div class="hh-art-img ${art ? "" : "hh-noart"}" ${art ? `style="--art:url('${artURL(art)}')"` : ""}></div>
        <canvas class="hh-embers"></canvas>
        <div class="hh-art-shade"></div>
        <header class="hh-title">
          <div class="hh-kicker">${esc(game.world.title)}</div>
          <h1>${esc(sessionLabel)}</h1>
          ${headTitle ? `<div class="hh-subtitle">${esc(headTitle)}</div>` : ""}
          <div class="hh-meta">
            ${todayText() ? `<span><i class="fa-solid fa-calendar-day"></i>${esc(todayText())}</span>` : ""}
            ${this.coming ? `<span title="Only you see this"><i class="fa-solid fa-pen-nib"></i>Not started yet</span>` : ""}
            ${curSpan ? `<span title="In-world days since this session began"><i class="fa-solid fa-hourglass-half"></i>Day ${curSpan.days + 1} of this session</span>` : ""}
            ${weather?.text ? `<span><i class="fa-solid fa-cloud-sun-rain"></i>${esc(weather.season ? `${weather.season}, ` : "")}${esc(weather.text)}</span>` : ""}
            ${where ? `<span><i class="fa-solid fa-location-dot"></i>${esc(where)}</span>` : ""}
          </div>
          ${GM && running ? `<div class="hh-rec" title="The session log is recording combats, rolls, loot, days and /note lines"><i></i>Recording session ${running.n}</div>` : ""}
        </header>
        ${this.fitting ? this.#fitTools(fit) : GM ? `<div class="hh-art-btns"><button type="button" class="hh-art-btn" data-act="art" title="Choose the art for this session (or drop an image file on the art)"><i class="fa-solid fa-image"></i> ${art ? "Art" : "Choose art"}</button>
          ${art ? `<button type="button" class="hh-art-btn" data-act="art-fit" title="Move and zoom this picture, and choose how it's laid out"><i class="fa-solid fa-up-down-left-right"></i> Adjust</button>` : ""}</div>` : ""}
      </section>
      <section class="hh-board cui">
        <nav class="hh-bar">
          ${this.#links()}
          <span class="hh-spacer"></span>
          <button type="button" class="cui-btn hh-btn hh-icon ${this.mode === "chronicle" ? "hh-on" : ""}" data-act="chronicle" title="${this.mode === "chronicle" ? "Back to the board" : "The chronicle: every session on the calendar"}"><i class="fa-solid fa-timeline"></i></button>
          ${GM && running ? `<button type="button" class="cui-btn hh-btn hh-icon" data-act="note" title="Add a note to the session log (anyone can also type /note … in chat)"><i class="fa-solid fa-feather"></i></button>
            <button type="button" class="cui-btn hh-btn hh-end" data-act="end" title="End the session and save its log"><i class="fa-solid fa-flag-checkered"></i><span>End session ${running.n}</span></button>` : ""}
          ${GM && !(this.coming && this.mode !== "chronicle") ? `<button type="button" class="cui-btn hh-btn ${Tools.draftFor(current + 1) ? "hh-on" : ""}" data-act="prepare" title="${Tools.draftFor(current + 1) ? `Session ${current + 1} is drafted: edit it. Nothing starts until you begin it` : `Write session ${current + 1} ahead of time (title, recap, where the party is) without starting it`}"><i class="fa-solid fa-pen-nib"></i><span>${Tools.draftFor(current + 1) ? `Edit session ${current + 1}` : `Prepare session ${current + 1}`}</span></button>` : ""}
          ${GM && !running && latest ? `<button type="button" class="cui-btn hh-btn" data-act="resume" title="Carry on with session ${latest.n} after ending it: the same log goes on recording. Players see no change"><i class="fa-solid fa-play"></i><span>Resume</span></button>` : ""}
          ${GM && !running ? `<button type="button" class="cui-btn hh-btn" data-act="begin" title="Start the next session: write its recap and open the Hearth for everyone"><i class="fa-solid fa-fire"></i><span>Begin session ${current + 1}</span></button>` : ""}
          ${GM ? `
            ${held ? `<button type="button" class="cui-btn hh-btn hh-on" data-act="release" title="Players can't leave the Hearth until you click this. It closes the Hearth on every player's screen"><i class="fa-solid fa-door-open"></i><span>Let players in</span></button>`
              : `<button type="button" class="cui-btn hh-btn hh-icon" data-act="show" title="${holdOn() ? "Bring every player to the Hearth and keep them there until you let them in" : "Open the Hearth on every player's screen"}"><i class="fa-solid fa-tower-broadcast"></i></button>`}
            <button type="button" class="cui-btn hh-btn hh-icon ${this.arrange ? "hh-on" : ""}" data-act="arrange" title="Choose which panels players see"><i class="fa-solid fa-eye"></i></button>` : ""}
          ${game.user.isGM ? `<button type="button" class="cui-btn hh-btn hh-icon ${this.asPlayer ? "hh-on" : ""}" data-act="as-player" title="${this.asPlayer ? "Back to the GM view" : "See the Hearth as a player sees it"}"><i class="fa-solid ${this.asPlayer ? "fa-user-shield" : "fa-user"}"></i></button>` : ""}
          ${held && !GM ? `<span class="hh-waiting"><i class="fa-solid fa-hourglass-half"></i>Waiting for the GM to begin</span>`
            : `<button type="button" class="cui-btn hh-btn hh-enter" data-act="close" title="${held ? "Close the Hearth on your screen only; players stay until you let them in" : "Close the Hearth (reopen it from the token controls)"}"><span>Enter the world</span><i class="fa-solid fa-arrow-right"></i></button>`}
        </nav>
        ${this.asPlayer ? `<div class="hh-preview"><i class="fa-solid fa-user"></i> You're seeing what players see. <button type="button" class="hh-more" data-act="as-player">Back to the GM view</button></div>` : ""}
        ${this.mode === "chronicle" ? `<div class="hh-scroll" data-scroll="chronicle">${this.#chronicle(list, running)}</div>` : `<div class="hh-scroll" data-scroll="board">
          ${this.#recap(view, list, next)}
          <div class="hh-grid">${panels.join("")}</div>
        </div>`}
      </section>
    </div>`;
  }

  _replaceHTML(html, content) {
    const prev = {};
    if ( !this.resetScroll ) content.querySelectorAll("[data-scroll]").forEach(el => { prev[el.dataset.scroll] = el.scrollTop; });
    this.resetScroll = false;
    const focus = document.activeElement?.dataset?.focusKey;
    const caret = document.activeElement?.selectionStart;
    content.innerHTML = html;
    content.querySelectorAll("[data-scroll]").forEach(el => { if ( prev[el.dataset.scroll] ) el.scrollTop = prev[el.dataset.scroll]; });
    if ( focus ) {
      const el = content.querySelector(`[data-focus-key="${focus}"]`);
      if ( el ) { el.focus(); try { el.setSelectionRange(caret, caret); } catch(err) { /* not a text input */ } }
    }
    this.#bind(content);
    this.#orient(content);
    this.#startEmbers(content);
  }

  _onClose(options) {
    this.fitting = null;
    this.#artResize?.disconnect();
    this.#embers?.stop();
    this.#embers = null;
    super._onClose?.(options);
  }

  /* ---------- pieces ---------- */

  #fitTools(fit) {
    const opt = (v, label, on) => `<option value="${v}" ${v === on ? "selected" : ""}>${label}</option>`;
    return `<div class="hh-fit-tools cui">
      <p>Drag the picture to move it. Scroll to zoom.</p>
      <label>Zoom <input type="range" name="zoom" min="${Math.round(Fit.MIN_ZOOM * 100)}" max="${Math.round(Fit.MAX_ZOOM * 100)}" step="1"></label>
      <label>Picture <select name="layout">${opt("auto", "Automatic", fit.layout)}${opt("beside", "Beside the board", fit.layout)}${opt("behind", "Behind everything", fit.layout)}</select></label>
      <label>Title <select name="title">${opt("bottom", "At the bottom", fit.title)}${opt("top", "At the top", fit.title)}</select></label>
      <div><button type="button" class="cui-btn" data-act="fit-whole" title="Shrink it until all of it shows">Whole picture</button>
        <button type="button" class="cui-btn" data-act="fit-reset" title="Back to how the Hearth places it by itself">Reset</button></div>
      <div><button type="button" class="cui-btn" data-act="fit-save"><i class="fa-solid fa-check"></i> Save</button>
        <button type="button" class="cui-btn" data-act="fit-cancel">Cancel</button></div>
    </div>`;
  }

  #panel(key, label, body, shown) {
    const eye = gmView() ? `<button type="button" class="hh-eye ${shown ? "" : "hh-off"}" data-act="panel" data-key="${key}"
      title="${shown ? "Players see this panel. Click to hide it from them." : "Hidden from players. Click to show it."}"><i class="fa-solid ${shown ? "fa-eye" : "fa-eye-slash"}"></i></button>` : "";
    return `<article class="hh-card hh-card-${key} ${shown ? "" : "hh-hidden"}">
      <header><h2>${esc(label)}</h2>${!shown ? `<span class="hh-tag">GM only</span>` : ""}${eye}</header>
      <div class="hh-card-body">${body}</div>
    </article>`;
  }

  #links() {
    const GM = gmView();
    const b = (act, icon, label) => `<button type="button" class="hh-link" data-act="${act}" title="${esc(label)}"><i class="fa-solid ${icon}"></i><span>${esc(label)}</span></button>`;
    const out = [];
    if ( atlas() ) out.push(b("atlas", "fa-map-location-dot", "Atlas"));
    if ( ledger() ) out.push(b("ledger", "fa-book-atlas", "Ledger"));
    if ( professions() ) out.push(b("professions", "fa-hammer", "Professions"));
    if ( ledger() && (GM || safe(() => ledger().charter()?.granted)) ) out.push(b("charterhouse", "fa-chess-rook", "Charter House"));
    if ( recapJournal() ) out.push(b("journal", "fa-book-open", "Recaps"));
    return `<div class="hh-links">${out.join("")}</div>`;
  }

  #recap(view, list, next = null) {
    const GM = gmView();
    if ( this.coming ) {
      const c = this.coming, last = list.at(-1), running = Log.live();
      return `<article class="hh-recap hh-coming cui">
        <header>
          <button type="button" class="hh-nav" data-act="view" data-n="${last?.n ?? ""}" ${last ? "" : "disabled"} title="Earlier session"><i class="fa-solid fa-chevron-left"></i></button>
          <div class="hh-recap-head">
            <div class="hh-kicker">${c.n === 1 ? "The story begins" : "Previously on…"} · session ${c.n}</div>
            <h2>${esc(c.title || `Session ${c.n}`)}</h2>
          </div>
          <button type="button" class="hh-nav" disabled title="Later session"><i class="fa-solid fa-chevron-right"></i></button>
        </header>
        <p class="hh-coming-note"><i class="fa-solid fa-eye-slash"></i> Only you can see this. Session ${c.n} hasn't started${c.file ? `; the text is from ${esc(c.file)}` : ""}.</p>
        <div class="hh-recap-text" data-scroll="recap">${c.html || `<p class="hh-muted">No recap written yet.</p>`}</div>
        <footer>
          <button type="button" class="cui-btn hh-btn" data-act="prepare"><i class="fa-solid fa-pen-nib"></i><span>${c.n === 1 ? "Edit the intro" : "Edit recap"}</span></button>
          ${running ? "" : `<button type="button" class="cui-btn hh-btn" data-act="begin"><i class="fa-solid fa-fire"></i><span>Begin session ${c.n}</span></button>`}
        </footer>
      </article>`;
    }
    if ( !view ) {
      return `<article class="hh-recap hh-recap-empty cui">
        <h2>The story begins…</h2>
        <p class="hh-muted">${GM ? "No sessions yet. Write the campaign intro now with <b>Prepare session 1</b>, or when you <b>Begin session 1</b>. From session 2 on, this card is the \"Previously on…\" recap; each one is a page of the Session Recaps journal." : "The tale hasn't been told yet. It begins when the GM starts the first session."}</p>
        ${GM ? `<div class="hh-recap-tools"><button type="button" class="cui-btn hh-btn" data-act="prepare"><i class="fa-solid fa-pen-nib"></i><span>Prepare session 1</span></button></div>` : ""}
      </article>`;
    }
    const i = list.indexOf(view);
    const prev = list[i - 1], later = list[i + 1];
    const visiblePrev = GM ? prev : [...list.slice(0, i)].reverse().find(x => x.revealed);
    const visibleNext = GM ? later ?? next : list.slice(i + 1).find(x => x.revealed);
    const enriched = this._enriched?.[view.page.id] ?? "";
    const body = enriched.trim() ? enriched : `<p class="hh-muted">${GM ? "No recap written yet. Use <b>Edit recap</b>." : "No recap for this session."}</p>`;
    return `<article class="hh-recap cui" data-page="${view.page.id}">
      <header>
        <button type="button" class="hh-nav" data-act="view" data-n="${visiblePrev?.n ?? ""}" ${visiblePrev ? "" : "disabled"} title="Earlier session"><i class="fa-solid fa-chevron-left"></i></button>
        <div class="hh-recap-head">
          <div class="hh-kicker">${view.n === 1 ? "The story begins" : "Previously on…"} · session ${view.n}${view.date ? ` · ${esc(view.date)}` : ""}</div>
          <h2>${esc(view.title || `Session ${view.n}`)}</h2>
          ${view.span ? `<div class="hh-span" title="In-world days from the start of session ${view.n - 1} to the start of session ${view.n}${view.span.manual ? " (set by the GM)" : ""}">
            <i class="fa-solid fa-hourglass-half"></i>${view.span.days === 0 ? "Last session took place within a single day"
              : `${esc(dayWord(view.span.days))} passed last session`}${!view.span.manual && view.span.days > 0 && view.span.from && view.span.to ? ` <span>· ${esc(view.span.from)} to ${esc(view.span.to)}</span>` : ""}</div>` : ""}
        </div>
        <button type="button" class="hh-nav" data-act="view" data-n="${visibleNext?.n ?? ""}" ${visibleNext ? "" : "disabled"} title="Later session"><i class="fa-solid fa-chevron-right"></i></button>
      </header>
      <div class="hh-recap-text" data-scroll="recap">${body}</div>
      ${GM ? `<footer>
        <button type="button" class="cui-btn hh-btn" data-act="edit"><i class="fa-solid fa-pen-nib"></i><span>Edit recap</span></button>
        <button type="button" class="cui-btn hh-btn" data-act="details" title="Change the session's number, title or in-world date"><i class="fa-solid fa-pen"></i><span>Title &amp; date</span></button>
        <button type="button" class="cui-btn hh-btn ${view.revealed ? "" : "hh-warn"}" data-act="reveal"><i class="fa-solid ${view.revealed ? "fa-eye" : "fa-eye-slash"}"></i>
          <span>${view.revealed ? "Players can read this" : "Hidden from players: reveal"}</span></button>
        ${Log.logPage(view.n) ? `<button type="button" class="cui-btn hh-btn" data-act="log" data-n="${view.n}" title="Session ${view.n}'s log: combats, rolls, loot and notes"><i class="fa-solid fa-scroll"></i><span>Log</span></button>` : ""}
        <button type="button" class="cui-btn hh-btn hh-icon hh-danger" data-act="delete" title="Delete this session"><i class="fa-solid fa-trash"></i></button>
      </footer>` : ""}
    </article>`;
  }

  /** Every session in order on the campaign calendar: when, where, how long, and the start of its recap. */
  #chronicle(list, running) {
    const GM = gmView();
    const shown = list.filter(x => GM || x.revealed || x.n === list.at(-1)?.n);
    if ( !shown.length ) return `<div class="hh-chron-empty"><h2>The chronicle</h2><p class="hh-muted">No sessions yet. Each session you begin is added here, on the campaign calendar.</p></div>`;
    /** { name, tone } of the season a session started in, or null. */
    const seasonOf = t => {
      if ( t === null ) return null;
      if ( !Cal.isActive() ) return safe(() => World.seasonAt(t));
      const i = safe(() => Math.floor((game.time.calendar.timeToComponents(t).month ?? 0) / 3));
      return i === null ? null : { name: Cal.calendarDef().seasons[i], tone: i };
    };
    const yearOf = t => (t === null ? "" : safe(() => World.yearText(t), ""));
    const out = [];
    let lastYear = null;
    shown.forEach((x, i) => {
      const hidden = !x.revealed && !GM;
      const y = yearOf(x.worldTime);
      if ( y && y !== lastYear ) { out.push(`<div class="hh-chron-year">${esc(y)}</div>`); lastYear = y; }
      const next = shown[i + 1];
      // Days to the next session shown (players don't see hidden ones, so count between the two shown).
      let span = null;
      if ( next ) {
        if ( next.n === x.n + 1 && next.span ) span = next.span;
        else if ( x.worldTime !== null && next.worldTime !== null && next.worldTime >= x.worldTime ) span = { days: daysBetween(x.worldTime, next.worldTime) };
      } else if ( x.n === list.at(-1)?.n ) span = currentSpan(x);
      const raw = hidden ? "" : (this._enriched?.[x.page.id] ?? "");
      const tmp = document.createElement("div");
      tmp.innerHTML = raw.replace(/<\/(p|h\d|li|div|blockquote)>/gi, "</$1> ");
      const excerpt = (tmp.textContent ?? "").replace(/\s+/g, " ").trim();
      const s = seasonOf(x.worldTime);
      const when = (x.worldTime !== null && monthDay(x.worldTime)) || x.date.split(/,\s*/)[0];
      out.push(`<article class="hh-chron-item ${s ? `hh-cs${s.tone}` : ""} ${x.revealed ? "" : "hh-secret"}" data-act="chron-open" data-n="${x.n}" title="Open session ${x.n}">
        <div class="hh-chron-when"><b>${esc(when)}</b><small>${esc(s?.name ?? "")}</small></div>
        <div class="hh-chron-node"><i></i></div>
        <div class="hh-chron-card">
          <div class="hh-chron-art" style="--art:url('${artURL(x.art || DEFAULT_ART)}')${savedFit(x.art) ? `;background-position:${Math.round(savedFit(x.art).x * 100)}% ${Math.round(savedFit(x.art).y * 100)}%` : ""}"></div>
          <div class="hh-chron-main">
            <div class="hh-kicker">Session ${x.n}${!x.revealed ? ` · <span class="hh-tag">${GM ? "hidden from players" : "not yet told"}</span>` : ""}</div>
            <h3>${esc(hidden ? `Session ${x.n}` : (x.title || `Session ${x.n}`))}</h3>
            <div class="hh-chron-meta">
              ${x.location ? `<span><i class="fa-solid fa-location-dot"></i>${esc(x.location)}</span>` : ""}
              ${running?.n === x.n ? `<span class="hh-live"><i class="fa-solid fa-circle"></i>Being played</span>` : ""}
            </div>
            ${excerpt ? `<p>${esc(excerpt.length > 220 ? `${excerpt.slice(0, 217).replace(/\s+\S*$/, "")}…` : excerpt)}</p>` : ""}
          </div>
        </div>
      </article>`);
      if ( span && span.days > 0 ) out.push(`<div class="hh-chron-gap"><span><i class="fa-solid fa-hourglass-half"></i>${esc(dayWord(span.days))}${!next && running?.n === x.n ? " so far" : ""}</span></div>`);
    });
    if ( running && !shown.some(x => x.n === running.n) ) out.push("");
    return `<div class="hh-chron"><header class="hh-chron-head"><h2>The chronicle</h2>
      <p class="hh-muted">${shown.length} session${shown.length === 1 ? "" : "s"}${Cal.inUse() ? `, on the ${esc(Cal.calendarName().replace(/^the /i, ""))}` : ""}. Click one to read it.</p></header>
      <div class="hh-chron-line">${out.join("")}</div></div>`;
  }

  async _prepareContext(options) {
    // Enrich the recap pages before the HTML build reads them.
    this._enriched = {};
    const TE = foundry.applications.ux.TextEditor.implementation;
    for ( const s of sessions() ) {
      this._enriched[s.page.id] = await TE.enrichHTML(s.page.text?.content ?? "", { secrets: s.page.isOwner, relativeTo: s.page });
    }
    return {};
  }

  /* ---------- panels ---------- */

  _party() {
    const actors = party();
    if ( !actors.length ) return `<p class="hh-muted">No player characters yet.</p>`;
    const l = ledger();
    return `<div class="hh-party">${actors.map(a => {
      const sys = a.system;
      const hp = sys.attributes?.hp ?? {};
      const max = Number(hp.effectiveMax ?? hp.max) || 0;
      const val = Number(hp.value) || 0;
      const pct = max ? Math.max(0, Math.min(100, Math.round(val / max * 100))) : 0;
      const temp = Number(hp.temp) || 0;
      const classes = Object.values(a.classes ?? {}).map(c => `${c.name} ${c.system?.levels ?? ""}`.trim()).join(" / ");
      const level = sys.details?.level ?? "";
      const ac = sys.attributes?.ac?.value ?? "–";
      const pp = sys.skills?.prc?.passive ?? "–";
      const exh = Number(sys.attributes?.exhaustion) || 0;
      const insp = !!sys.attributes?.inspiration;
      const fails = Number(a.flags["campaign-ledger"]?.deathFails) || 0;
      const statuses = [...(a.effects ?? [])].filter(e => e.active && !e.disabled && (e.statuses?.size || e.img) && !e.getFlag?.("dnd5e", "riders"))
        .filter(e => e.statuses?.size || e.isTemporary).slice(0, 6)
        .map(e => `<img src="${esc(e.img)}" alt="" title="${esc(e.name)}">`).join("");
      const training = safe(() => l?.training.state(a)?.active);
      const tLine = training ? `<div class="hh-train" title="Training with ${esc(training.factionName)}"><i class="fa-solid fa-dumbbell"></i>${esc(training.option?.label ?? training.perkName)}
        <span class="hh-bar-mini"><i style="width:${Math.min(100, Math.round((training.done / Math.max(1, training.days)) * 100))}%"></i></span><small>${training.done}/${training.days} d</small></div>` : "";
      const tone = pct <= 25 ? "low" : pct <= 60 ? "mid" : "ok";
      return `<div class="hh-pc" data-act="sheet" data-uuid="${a.uuid}" title="${a.isOwner || a.testUserPermission(game.user, "OBSERVER") ? `Open ${esc(a.name)}'s sheet` : esc(a.name)}">
        <img class="hh-pc-img" src="${esc(a.img)}" alt="">
        <div class="hh-pc-main">
          <div class="hh-pc-name">${esc(a.name)}${insp ? `<i class="fa-solid fa-star hh-insp" title="Inspiration"></i>` : ""}</div>
          <div class="hh-pc-sub">${classes ? esc(classes) : `Level ${esc(level)}`}</div>
          <div class="hh-hp hh-hp-${tone}" title="${val} / ${max} hit points${temp ? `, ${temp} temporary` : ""}"><i style="width:${pct}%"></i><span>${val}${temp ? `+${temp}` : ""} / ${max}</span></div>
          ${tLine}
        </div>
        <div class="hh-pc-stats">
          <span title="Armor Class"><i class="fa-solid fa-shield-halved"></i>${ac}</span>
          <span title="Passive Perception"><i class="fa-solid fa-eye"></i>${pp}</span>
          ${exh ? `<span class="hh-bad" title="Exhaustion ${exh}"><i class="fa-solid fa-bed"></i>${exh}</span>` : ""}
          ${fails ? `<span class="hh-bad" title="Failed death saves that last until a long rest"><i class="fa-solid fa-skull"></i>${fails}</span>` : ""}
        </div>
        ${statuses ? `<div class="hh-pc-fx">${statuses}</div>` : ""}
      </div>`;
    }).join("")}</div>${gmView() && !l && playerCharacters().length > 1
      ? `<button type="button" class="hh-more" data-act="party-pick"><i class="fa-solid fa-users"></i> Choose who's in the party</button>` : ""}`;
  }

  _calendar() {
    const GM = gmView();
    if ( World.isOther() ) return this.#worldCalendar();
    if ( !Cal.isActive() ) {
      if ( !GM ) return null;
      return `<p class="hh-muted">The world still uses another calendar. The campaign calendar has 12 months of 4 weeks in 4 seasons; name them and switch to it in the editor.</p>
        <button type="button" class="cui-btn hh-btn" data-act="calendar-edit"><i class="fa-solid fa-calendar-days"></i><span>Open the calendar editor</span></button>`;
    }
    const def = Cal.calendarDef();
    const now = Cal.dateParts();
    const m = ((now.monthIndex + (this.calOffset ?? 0)) % 12 + 12) % 12;
    const yearShift = Math.floor((now.monthIndex + (this.calOffset ?? 0)) / 12);
    const viewingNow = m === now.monthIndex && yearShift === 0;
    const hols = Cal.holidaysIn(m + 1);
    const holAt = d => hols.filter(h => h.day === d);
    const isPast = d => yearShift < 0 || (yearShift === 0 && (m < now.monthIndex || (m === now.monthIndex && d < now.d)));
    const todayAbs = Cal.dayIndex();
    const absOf = d => todayAbs + yearShift * Cal.DAYS_PER_YEAR + (m * Cal.DAYS_PER_MONTH + d - 1) - (now.monthIndex * Cal.DAYS_PER_MONTH + now.d - 1);
    const moons = def.moons ?? [];
    const cells = Array.from({ length: Cal.DAYS_PER_MONTH }, (_, i) => {
      const d = i + 1, h = holAt(d);
      const ph = moons.map(mo => ({ mo, ...Cal.moonPhase(mo, absOf(d)) })).filter(x => x.full || x.new);
      const cls = [viewingNow && d === now.d ? "hh-today" : "", isPast(d) ? "hh-past" : "", h.length ? "hh-hol" : ""].filter(Boolean).join(" ");
      const tip = [viewingNow && d === now.d ? "Today" : "", ...h.map(x => `${x.name}${x.note ? `: ${x.note}` : ""}`),
        ...ph.map(x => `${x.mo.name}: ${x.full ? "full" : "new"}`)].filter(Boolean).join(" · ");
      const moonIcons = ph.length ? `<em class="hh-day-moons">${ph.map(x => Cal.moonSVG(x.f, x.mo.color, 10)).join("")}</em>` : "";
      return `<div class="hh-day ${cls}" ${tip ? `title="${esc(tip)}"` : ""}><span>${d}</span>${h.length ? `<i class="fa-solid fa-star"></i>` : ""}${moonIcons}</div>`;
    }).join("");
    const sky = moons.map(mo => {
      const p = Cal.moonPhase(mo, todayAbs);
      const toFull = Cal.daysToFull(mo, todayAbs);
      return `<li title="${esc(mo.name)}: ${esc(p.name.toLowerCase())}, ${p.lit}% lit; a ${mo.cycle}-day cycle">${Cal.moonSVG(p.f, mo.color, 22)}
        <span><b>${esc(mo.name)}</b><small>${esc(p.name)}${toFull === 0 ? "" : ` · full ${toFull === 1 ? "tomorrow" : `in ${toFull} days`}`}</small></span></li>`;
    }).join("");
    const seasonOf = i => Math.floor(i / 3);
    const ribbon = def.months.map((name, i) => `<span class="hh-rib hh-s${seasonOf(i)} ${i === now.monthIndex ? "hh-rib-now" : ""} ${i === m ? "hh-rib-view" : ""}" title="${esc(name)} (${esc(def.seasons[seasonOf(i)])})">
      ${i === now.monthIndex ? `<b style="left:${Math.round(((now.d - 0.5) / Cal.DAYS_PER_MONTH) * 100)}%"></b>` : ""}</span>`).join("");
    const soon = Cal.upcoming(3).map(h => `<li><i class="fa-solid fa-star"></i><span><b>${esc(h.name)}</b> <small>${esc(Cal.calendarDef().months[h.month - 1])} ${h.day}</small></span>
      <em>${h.inDays === 0 ? "today" : h.inDays === 1 ? "tomorrow" : `in ${h.inDays} days`}</em></li>`).join("");
    const yearText = String(def.yearFormat || "Year {y}").replace("{y}", now.y + yearShift);
    return `<div class="hh-cal">
      <div class="hh-cal-head">
        <button type="button" class="hh-nav" data-act="cal-move" data-d="-1" title="Previous month"><i class="fa-solid fa-chevron-left"></i></button>
        <div class="hh-cal-title"><h3>${esc(def.months[m])}</h3>
          <div class="hh-muted">${esc(def.seasons[seasonOf(m)])} · ${esc(yearText)}${viewingNow ? ` · week ${now.week} of 4` : ""}</div></div>
        <button type="button" class="hh-nav" data-act="cal-move" data-d="1" title="Next month"><i class="fa-solid fa-chevron-right"></i></button>
      </div>
      ${def.monthNotes[m] ? `<p class="hh-cal-note">${esc(def.monthNotes[m])}</p>` : ""}
      <div class="hh-cal-grid hh-season-${seasonOf(m)}">
        ${def.days.map(n => `<div class="hh-dow" title="${esc(n)}">${esc(n.slice(0, 3))}</div>`).join("")}
        ${cells}
      </div>
      <div class="hh-ribbon" title="The year">${ribbon}</div>
      ${sky ? `<ul class="hh-sky" title="Tonight's sky">${sky}</ul>` : ""}
      ${!viewingNow ? `<button type="button" class="hh-more" data-act="cal-today">Back to today</button>` : ""}
      ${soon ? `<ul class="hh-soon">${soon}</ul>` : ""}
      ${GM ? `<button type="button" class="hh-more" data-act="calendar-edit"><i class="fa-solid fa-pen"></i> Edit the calendar</button>` : ""}
    </div>`;
  }

  /** The calendar panel for a calendar imported from a file, or when the world uses one that isn't the campaign's. */
  #worldCalendar() {
    const GM = gmView(), short = s => (s.length > 160 ? `${s.slice(0, 157).replace(/\s+\S*$/, "")}…` : s);
    const view = World.month(this.calOffset ?? 0), now = World.month();
    const today = World.dayIndex(), viewingNow = view.first === now.first;
    const days = World.weekdays(), moons = World.moons(GM);
    const cells = Array.from({ length: view.days }, (_, i) => {
      const day = view.first + i;
      const ph = moons.map(mo => ({ mo, ...World.moonPhase(mo, day) })).filter(x => x.full || x.new);
      const ev = World.events(day, GM);
      const tip = [day === today ? "Today" : "", ...ev.map(x => `${x.name}${x.gm ? " (GM only)" : ""}${x.note ? `: ${short(x.note)}` : ""}`),
        ...ph.map(x => `${x.mo.name}: ${x.full ? "full" : "new"}`)].filter(Boolean).join(" · ");
      const moonIcons = ph.length ? `<em class="hh-day-moons">${ph.map(x => Cal.moonSVG(x.f, x.mo.color, 10)).join("")}</em>` : "";
      return `<div class="hh-day ${day === today ? "hh-today" : day < today ? "hh-past" : ""} ${ev.length ? "hh-hol" : ""}" ${tip ? `title="${esc(tip)}"` : ""}><span>${i + 1}</span>${ev.length ? `<i class="fa-solid ${ev.every(x => x.gm) ? "fa-eye-slash" : "fa-star"}"></i>` : ""}${moonIcons}</div>`;
    }).join("");
    const sky = moons.map(mo => {
      const p = World.moonPhase(mo, today), toFull = World.daysToFull(mo, today);
      return `<li title="${esc(mo.name)}: ${esc(p.name.toLowerCase())}, ${p.lit}% lit">${Cal.moonSVG(p.f, mo.color, 22)}
        <span><b>${esc(mo.name)}</b><small>${esc(p.name)}${!toFull ? "" : ` · full ${toFull === 1 ? "tomorrow" : `in ${toFull} days`}`}</small></span></li>`;
    }).join("");
    const months = World.monthsOfYear(view), note = World.monthNote(view);
    const soon = (Cal.isImported() ? Cal.upcoming(3, GM) : []).map(h => `<li title="${esc(short(h.note))}"><i class="fa-solid ${h.gm ? "fa-eye-slash" : "fa-star"}"></i><span><b>${esc(h.name)}</b> <small>${esc(Cal.imported().data.months[h.month - 1].name)} ${h.day}</small></span>
      <em>${h.inDays === 0 ? "today" : h.inDays === 1 ? "tomorrow" : `in ${h.inDays} days`}</em></li>`).join("");
    const ribbon = months.map(x => `<span class="hh-rib ${x.season ? `hh-s${x.season.tone}` : "hh-rib-plain"} ${x.first === now.first ? "hh-rib-now" : ""} ${x.first === view.first ? "hh-rib-view" : ""}"
      title="${esc(x.name)}${x.season ? ` (${esc(x.season.name)})` : ""}">${x.first === now.first ? `<b style="left:${Math.round(((today - now.first + 0.5) / now.days) * 100)}%"></b>` : ""}</span>`).join("");
    return `<div class="hh-cal">
      <div class="hh-cal-head">
        <button type="button" class="hh-nav" data-act="cal-move" data-d="-1" title="Previous month"><i class="fa-solid fa-chevron-left"></i></button>
        <div class="hh-cal-title"><h3>${esc(view.name)}</h3>
          <div class="hh-muted">${view.season ? `${esc(view.season.name)} · ` : ""}${esc(World.yearLabel(view.year))}</div></div>
        <button type="button" class="hh-nav" data-act="cal-move" data-d="1" title="Next month"><i class="fa-solid fa-chevron-right"></i></button>
      </div>
      ${note ? `<p class="hh-cal-note">${esc(note)}</p>` : ""}
      <div class="hh-cal-grid hh-season-${view.season?.tone ?? 0}" style="grid-template-columns:repeat(${days.length || 7}, 1fr)">
        ${days.map(n => `<div class="hh-dow" title="${esc(n)}">${esc(n.slice(0, 3))}</div>`).join("")}
        ${"<div></div>".repeat(World.blanksBefore(view))}${cells}
      </div>
      <div class="hh-ribbon" style="grid-template-columns:${months.map(x => `minmax(3px, ${x.days}fr)`).join(" ")}" title="The year">${ribbon}</div>
      ${sky ? `<ul class="hh-sky" title="Tonight's sky">${sky}</ul>` : ""}
      ${!viewingNow ? `<button type="button" class="hh-more" data-act="cal-today">Back to today</button>` : ""}
      ${soon ? `<ul class="hh-soon">${soon}</ul>` : ""}
      ${GM && Cal.isImported() ? `<button type="button" class="hh-more" data-act="calendar-edit"><i class="fa-solid fa-pen"></i> Edit the calendar</button>` : ""}
    </div>`;
  }

  _world() {
    const rows = [];
    const t = safe(() => ledger()?.today());
    const date = todayText();
    if ( date || gmView() ) rows.push(["fa-calendar-day", "Date", `${date ? esc(date) : `<span class="hh-muted">No calendar date</span>`}${t?.clock ? ` <span class="hh-muted">· ${esc(t.clock)}</span>` : ""}${gmView() ? `<span class="hh-wx-btns">
        <button type="button" class="hh-mini" data-act="set-date" title="Set the in-world date and time"><i class="fa-solid fa-pen"></i></button></span>` : ""}`]);
    const w = weatherNow();
    const season = w?.season || (World.isOther() ? safe(() => World.seasonAt())?.name : "");
    if ( season ) rows.push(["fa-leaf", "Season", esc(season)]);
    if ( w?.text || (atlas() && gmView()) ) {
      const roll = w?.roll ? ` <span class="hh-muted" title="2d6${w.roller ? `, rolled by ${esc(w.roller)}` : ""}">(${w.roll}${w.roller ? `, ${esc(w.roller)}` : ""})</span>` : "";
      const gmBtns = gmView() && atlas()?.rollWeather ? `<span class="hh-wx-btns">
        <button type="button" class="hh-mini" data-act="wx-roll" title="Roll today's weather on the season's 2d6 table"><i class="fa-solid fa-dice"></i></button>
        <button type="button" class="hh-mini" data-act="wx-ask" title="Ask a player to roll the weather"><i class="fa-solid fa-hand-point-right"></i></button>
        <button type="button" class="hh-mini" data-act="wx-edit" title="Edit the seasons' weather tables"><i class="fa-solid fa-table-list"></i></button></span>` : "";
      rows.push(["fa-cloud-sun-rain", "Weather", `${w?.text ? `<span title="${esc(w.note ?? "")}">${esc(w.text)}</span>${roll}` : `<span class="hh-muted">Not rolled</span>`}${gmBtns}
        ${w?.note ? `<div class="hh-wx-note">${esc(w.note)}</div>` : ""}`]);
    }
    const where = locationText();
    if ( where || gmView() ) {
      rows.push(["fa-location-dot", "Where", `${where ? esc(where) : `<span class="hh-muted">Not set</span>`}${gmView() ? `<span class="hh-wx-btns">
        <button type="button" class="hh-mini" data-act="location" title="Where the party is (e.g. On the road to Thornhill)"><i class="fa-solid fa-pen"></i></button></span>` : ""}`]);
    }
    const z = safe(() => atlas()?.partyZone());
    if ( z ) {
      const name = z.name || (gmView() ? "(unnamed)" : "Uncharted lands");
      // Campaign Atlas 0.14 names the spreading threat (or switches it off) and the tier fields; older Atlases had both (generically, Corruption).
      const fx = safe(() => atlas()?.features?.()) ?? { blight: { on: true, name: "Corruption", names: ["None", "Tainted", "Festering", "Spreading", "Rampant", "Consumed"] }, tiers: true };
      rows.push(["fa-map", "Region", `${esc(name)}${z.tier && fx.tiers !== false ? ` <span class="hh-pill">tier ${esc(z.tier)}</span>` : ""}`]);
      const b = Math.max(0, Math.min(5, Number(z.blight) || 0));
      if ( fx.blight?.on !== false && (b || gmView()) ) {
        const pips = Array.from({ length: 5 }, (_, i) => `<i class="${i < b ? "on" : ""}"></i>`).join("");
        rows.push(["fa-virus", esc(fx.blight.name), `<span class="hh-blight" title="${esc(fx.blight.name)} level ${b} of 5: ${esc(fx.blight.names?.[b] ?? "")}">${pips}</span>`]);
      }
    }
    const nodes = safe(() => atlas()?.nodes(), []);
    if ( nodes.length && z?.id ) {
      const here = nodes.filter(n => n.zoneId === z.id && n.discovered);
      if ( here.length ) rows.push(["fa-seedling", "Gathering", `${here.length} known node${here.length === 1 ? "" : "s"} here`]);
    }
    if ( !rows.length ) return `<p class="hh-muted">Install Campaign Ledger and Campaign Atlas for the date, weather and the party's region.</p>`;
    return `<dl class="hh-facts">${rows.map(([i, k, v]) => `<div><dt><i class="fa-solid ${i}"></i>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>`;
  }

  _threads() {
    const GM = gmView();
    const list = state().threads ?? [];
    const visible = GM ? list : list.filter(t => t.shown);
    if ( !visible.length && !GM ) return `<p class="hh-muted">No open threads yet.</p>`;
    const items = visible.map(t => `<li class="${t.done ? "hh-done" : ""} ${t.shown ? "" : "hh-secret"}">
      ${GM ? `<button type="button" class="hh-tick" data-act="thread-done" data-id="${t.id}" title="${t.done ? "Reopen" : "Mark done"}"><i class="fa-${t.done ? "solid fa-square-check" : "regular fa-square"}"></i></button>` : `<i class="fa-${t.done ? "solid fa-square-check" : "regular fa-square"} hh-tick"></i>`}
      <span class="hh-thread-text">${esc(t.text)}</span>
      ${GM ? `<button type="button" class="hh-mini" data-act="thread-shown" data-id="${t.id}" title="${t.shown ? "Players see this. Click to hide it." : "Hidden from players. Click to show it."}"><i class="fa-solid ${t.shown ? "fa-eye" : "fa-eye-slash"}"></i></button>
        <button type="button" class="hh-mini" data-act="thread-del" data-id="${t.id}" title="Remove"><i class="fa-solid fa-xmark"></i></button>` : ""}
    </li>`).join("");
    return `<ul class="hh-threads">${items || `<li class="hh-muted">No open threads.</li>`}</ul>
      ${GM ? `<form class="hh-add" data-form="thread"><input type="text" name="text" placeholder="Add a thread: a goal, a lead, a promise…" data-focus-key="thread" autocomplete="off">
        <button type="submit" class="hh-mini" title="Add (hidden from players until you show it)"><i class="fa-solid fa-plus"></i></button></form>` : ""}`;
  }

  _stash() {
    const GM = gmView();
    const stash = stashActor();
    const pocket = party().reduce((acc, a) => addCoins(acc, a.system?.currency), {});
    const pocketRow = `<div class="hh-coins-row"><span class="hh-coins-label">Party purses</span>${coinHTML(pocket)}</div>`;
    let storageRows = "";
    const P = professions();
    if ( P && game.modules.get("campaign-professions")?.active ) {
      const st = safe(() => game.settings.get("campaign-professions", "storage"), {}) ?? {};
      const cat = P.logic?.CATEGORIES ?? {};
      const lots = [...(st.larder ?? []).map(l => ["Larder", l]), ...(st.vault ?? []).map(l => ["Vault", l])];
      if ( lots.length ) storageRows = `<div class="hh-inv-group"><h3>Charter storage</h3>${lots.map(([where, l]) =>
        `<div class="hh-inv-row" data-name="${esc(`${cat[l.cat]?.label ?? l.cat} ${where}`.toLowerCase())}"><i class="hh-inv-icon fa-solid ${where === "Larder" ? "fa-drumstick-bite" : "fa-vault"}"></i>
          <span class="hh-inv-name">${esc(cat[l.cat]?.label ?? l.cat)} <small>tier ${esc(l.tier)}</small></span><span class="hh-muted">${esc(where)}</span><b>${esc(safe(() => P.logic.lotUnits(l), l.units ?? ""))}</b></div>`).join("")}</div>`;
    }
    if ( !stash ) {
      return `${pocketRow}${storageRows}<p class="hh-muted">${GM ? "No party stash yet. A dnd5e Group actor holds shared loot; players move items in and out from its sheet." : "The party has no shared stash yet."}</p>
        ${GM ? `<button type="button" class="cui-btn hh-btn" data-act="stash-create"><i class="fa-solid fa-box-open"></i><span>Create the party stash</span></button>` : ""}`;
    }
    const items = stash.items.filter(i => INV_TYPES.includes(i.type)).sort((a, b) => a.name.localeCompare(b.name));
    const groups = INV_TYPES.map(type => [type, items.filter(i => i.type === type)]).filter(([, g]) => g.length);
    const f = this.filter.toLowerCase();
    const groupHTML = groups.map(([type, g]) => `<div class="hh-inv-group"><h3>${TYPE_LABEL[type]}</h3>${g.map(i => {
      const qty = Number(i.system?.quantity ?? 1);
      const inside = i.system?.container ? stash.items.get(i.system.container)?.name : "";
      const hide = f && !i.name.toLowerCase().includes(f) ? "hidden" : "";
      return `<div class="hh-inv-row" data-name="${esc(i.name.toLowerCase())}" data-act="sheet" data-uuid="${i.uuid}" ${hide}>
        <img class="hh-inv-icon" src="${esc(i.img)}" alt=""><span class="hh-inv-name">${esc(i.name)}${inside ? ` <small>in ${esc(inside)}</small>` : ""}</span>
        ${i.system?.rarity && i.system.rarity !== "common" && i.system.rarity !== "" ? `<span class="hh-rarity hh-r-${esc(i.system.rarity)}">${esc(i.system.rarity.replace(/([A-Z])/g, " $1").toLowerCase())}</span>` : "<span></span>"}
        <b>${qty > 1 ? `×${qty}` : ""}</b></div>`;
    }).join("")}</div>`).join("");
    return `<div class="hh-coins-row"><span class="hh-coins-label">${esc(stash.name)}</span>${coinHTML(stash.system?.currency, { empty: "Empty coffer" })}</div>
      ${pocketRow}
      <div class="hh-inv-tools"><input type="search" name="filter" placeholder="Search ${items.length} item${items.length === 1 ? "" : "s"}…" value="${esc(this.filter)}" data-focus-key="filter" autocomplete="off">
        <button type="button" class="cui-btn hh-btn" data-act="sheet" data-uuid="${stash.uuid}" title="Open the stash sheet to move items and coin"><i class="fa-solid fa-box-open"></i><span>Open stash</span></button></div>
      <div class="hh-inv" data-scroll="inv">${groupHTML || `<p class="hh-muted">Nothing stored yet.</p>`}${storageRows}</div>`;
  }

  _factions() {
    const l = ledger();
    if ( !l ) return null;
    const list = safe(() => l.factions(), []).filter(f => f.met && f.kind !== "rivalry");
    const rows = list.map(f => ({ f, r: safe(() => l.partyRank(f.id)) })).filter(x => x.r)
      .sort((a, b) => b.r.index - a.r.index || a.f.name.localeCompare(b.f.name));
    if ( !rows.length ) return `<p class="hh-muted">The party hasn't met any factions yet.</p>`;
    const shown = rows.slice(0, 9);
    return `<ul class="hh-factions">${shown.map(({ f, r }) => {
      const tone = r.index < 0 ? "neg" : r.index === 0 ? "zero" : r.index >= 3 ? "high" : "pos";
      const pips = r.index > 0 ? Array.from({ length: Math.min(r.index, 6) }, () => "<i></i>").join("") : "";
      return `<li class="hh-f-${tone}"><span class="hh-f-name">${esc(f.name)}</span><span class="hh-f-pips">${pips}</span><span class="hh-f-rank">${esc(r.label)}</span></li>`;
    }).join("")}</ul>${rows.length > shown.length ? `<button type="button" class="hh-more" data-act="ledger" data-tab="renown">${rows.length - shown.length} more in the Ledger</button>` : ""}`;
  }

  _clocks() {
    const l = ledger();
    if ( !l ) return null;
    const GM = gmView();
    const list = safe(() => l.clocks.list(), []).filter(c => (GM || c.playerVisible) && !c.archived);
    if ( !list.length ) return `<p class="hh-muted">No clocks are ticking.</p>`;
    return `<div class="hh-clocks">${list.map(c => {
      const size = Math.max(1, Number(c.size) || 6), value = Math.max(0, Math.min(size, Number(c.value) || 0));
      return `<div class="hh-clock ${c.playerVisible ? "" : "hh-secret"} ${value >= size ? "hh-full" : ""}" title="${esc(c.name)}: ${value} of ${size}${c.playerVisible ? "" : " (GM only)"}">
        ${clockSVG(value, size)}<span>${esc(c.name)}</span>
        ${GM ? `<button type="button" class="hh-mini hh-clock-eye" data-act="clock-shown" data-id="${esc(c.id)}" title="${c.playerVisible ? "Players see this clock. Click to hide it." : "Hidden from players. Click to show it."}"><i class="fa-solid ${c.playerVisible ? "fa-eye" : "fa-eye-slash"}"></i></button>` : ""}</div>`;
    }).join("")}</div>`;
  }

  _rumors() {
    const l = ledger();
    if ( !l ) return null;
    const list = safe(() => l.rumors.list(), []).filter(r => r.posted)
      .sort((a, b) => (b.postedAt ?? 0) - (a.postedAt ?? 0)).slice(0, 4);
    if ( !list.length ) return `<p class="hh-muted">No rumors on the board.</p>`;
    return `<ul class="hh-rumors">${list.map(r => `<li><q>${esc(r.text)}</q>${r.source || r.postedDate ? `<small>${esc([r.source, r.postedDate].filter(Boolean).join(" · "))}</small>` : ""}</li>`).join("")}</ul>
      <button type="button" class="hh-more" data-act="ledger" data-tab="rumors">The rumor board</button>`;
  }

  _charter() {
    const l = ledger();
    const c = safe(() => l?.charter());
    if ( !c?.granted ) return null;
    const rooms = (c.facilities ?? []).filter(f => !["planned"].includes(f.state));
    const building = [...(c.facilities ?? []).filter(f => f.state === "building"), ...(c.projects ?? []).filter(p => !p.done && p.status !== "done")];
    const threats = safe(() => l.charterHouse.threats(), []) ?? [];
    const arrears = Number(c.arrearsCp) || 0;
    return `<div class="hh-charter">
      <div class="hh-charter-name">${c.crest ? `<img class="hh-crest" src="${esc(c.crest)}" alt="">` : c.crestColor ? `<span class="hh-crest hh-crest-blank" style="background:${esc(c.crestColor)}"><i class="fa-solid fa-shield-halved"></i></span>` : ""}${esc(c.name || "The charter")}</div>
      <dl class="hh-facts">
        <div><dt><i class="fa-solid fa-coins"></i>Treasury</dt><dd>${esc(formatCp(c.treasuryCp))}</dd></div>
        ${arrears ? `<div class="hh-bad"><dt><i class="fa-solid fa-scroll"></i>Arrears</dt><dd>${esc(formatCp(arrears))}</dd></div>` : ""}
        <div><dt><i class="fa-solid fa-door-open"></i>Rooms</dt><dd>${rooms.length}</dd></div>
        ${building.length ? `<div><dt><i class="fa-solid fa-hammer"></i>Underway</dt><dd>${building.map(b => esc(b.name ?? b.label ?? "Project")).slice(0, 3).join(", ")}</dd></div>` : ""}
        ${Array.isArray(threats) && threats.length ? `<div class="hh-bad"><dt><i class="fa-solid fa-triangle-exclamation"></i>Threats</dt><dd>${threats.length}</dd></div>` : ""}
      </dl>
      <button type="button" class="cui-btn hh-btn" data-act="charterhouse"><i class="fa-solid fa-chess-rook"></i><span>Visit the Charter House</span></button>
    </div>`;
  }

  /* ---------- events ---------- */

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.element.addEventListener("click", ev => this.#onClick(ev));
    if ( game.user.isGM ) {
      this.element.addEventListener("dragover", ev => { if ( ev.target.closest(".hh-art") && [...(ev.dataTransfer?.types ?? [])].includes("Files") ) { ev.preventDefault(); ev.target.closest(".hh-art").classList.add("hh-drop"); } });
      this.element.addEventListener("dragleave", ev => ev.target.closest?.(".hh-art")?.classList.remove("hh-drop"));
      this.element.addEventListener("drop", async ev => {
        const zone = ev.target.closest(".hh-art");
        const file = [...(ev.dataTransfer?.files ?? [])].find(f => /^image\//.test(f.type));
        zone?.classList.remove("hh-drop");
        if ( !zone || !file ) return;
        ev.preventDefault();
        const path = await Tools.uploadArt(file);
        if ( path ) await this.#useArt(path);
      });
    }
  }

  #bind(root) {
    if ( this.fitting ) this.#bindFit(root);
    root.querySelector("[data-form=thread]")?.addEventListener("submit", async ev => {
      ev.preventDefault();
      const input = ev.currentTarget.elements.text;
      const text = input.value.trim();
      if ( !text ) return;
      input.value = "";
      await setState({ threads: [...(state().threads ?? []), { id: foundry.utils.randomID(), text, shown: false, done: false }] });
    });
    const filter = root.querySelector("input[name=filter]");
    filter?.addEventListener("input", () => {
      this.filter = filter.value;
      const f = this.filter.toLowerCase();
      root.querySelectorAll(".hh-inv .hh-inv-row").forEach(r => { r.hidden = !!f && !r.dataset.name.includes(f); });
      root.querySelectorAll(".hh-inv .hh-inv-group").forEach(g => { g.hidden = !g.querySelector(".hh-inv-row:not([hidden])"); });
    });
  }

  async #onClick(ev) {
    const el = ev.target.closest("[data-act]");
    if ( !el || el.disabled ) return;
    const act = el.dataset.act;
    const GM = game.user.isGM;
    switch ( act ) {
      case "close": return this.close();
      case "calendar-edit": return CalendarEditor.open();
      case "party-pick": return chooseParty();
      case "cal-move": this.calOffset = (this.calOffset ?? 0) + Number(el.dataset.d); return this.render();
      case "cal-today": this.calOffset = 0; return this.render();
      case "atlas": return atlas()?.open();
      case "ledger": return ledger()?.open(el.dataset.tab);
      case "professions": return professions()?.open();
      case "charterhouse": return ledger()?.charterHouse?.open();
      case "journal": return recapJournal()?.sheet.render(true);
      case "sheet": {
        const doc = await fromUuid(el.dataset.uuid);
        if ( doc?.testUserPermission(game.user, "LIMITED") ) return doc.sheet.render(true);
        return;
      }
      case "view": { this.viewN = Number(el.dataset.n); this.element.querySelector("[data-scroll=recap]")?.scrollTo(0, 0); return this.render(); }
      case "begin": return GM && beginSession();
      case "prepare": return GM && Tools.prepareNext(currentN() + 1);
      case "resume": return GM && resumeSession();
      case "as-player": if ( GM ) { this.asPlayer = !this.asPlayer; this.arrange = false; return this.render(); } return;
      case "set-date": return GM && Tools.setDate();
      case "wx-edit": return GM && Tools.WeatherEditor.open();
      case "end": return GM && endSession();
      case "note": return GM && this.#note();
      case "location": return GM && editLocation();
      case "chronicle": this.mode = this.mode === "chronicle" ? "board" : "chronicle"; this.resetScroll = true; return this.render();
      case "chron-open": this.viewN = Number(el.dataset.n); this.mode = "board"; this.resetScroll = true; return this.render();
      case "log": return GM && this.#openLog(Number(el.dataset.n));
      case "show": if ( GM ) { await showEveryone(); ui.notifications.info(`The Hearth is open on every connected player's screen.${holdOn() ? " They stay there until you let them in." : ""}`); } return;
      case "release": return letPlayersIn();
      case "arrange": this.arrange = !this.arrange; return this.render();
      case "panel": {
        if ( !GM ) return;
        const panels = { ...(state().panels ?? {}) };
        panels[el.dataset.key] = !panelShown(el.dataset.key);
        return setState({ panels });
      }
      case "edit": {
        const page = recapJournal()?.pages.get(el.closest("[data-page]")?.dataset.page);
        return page?.sheet.render(true);
      }
      case "details": return editSession(recapJournal()?.pages.get(el.closest("[data-page]")?.dataset.page));
      case "delete": return deleteSession(recapJournal()?.pages.get(el.closest("[data-page]")?.dataset.page));
      case "wx-roll": return atlas()?.rollWeather();
      case "wx-ask": return atlas()?.askPlayerForWeather();
      case "reveal": {
        const page = recapJournal()?.pages.get(el.closest("[data-page]")?.dataset.page);
        if ( !page ) return;
        await page.update({ "ownership.default": isRevealed(page) ? OWN.NONE : OWN.INHERIT });
        return;
      }
      case "art": return GM && this.#chooseArt();
      case "art-fit": return GM && this.#startFit();
      case "fit-whole": return this.#setFit({ x: 0.5, y: 0.5, ox: 0, oy: 0, zoom: 0 });
      case "fit-reset": return this.#setFit(Fit.standard(Fit.orientation(null, this.#artSize())));
      case "fit-cancel": this.fitting = null; return this.render();
      case "fit-save": return this.#saveFit();
      case "stash-create": return createStash();
      case "clock-shown": {
        // One clock at a time: the Ledger's own "players see it" flag (the Ledger's Clocks tab shows the same).
        const c = GM ? ledger()?.clocks.get(el.dataset.id) : null;
        if ( c ) await ledger().clocks.create({ id: c.id, playerVisible: !c.playerVisible });
        return;
      }
      case "thread-done": case "thread-shown": case "thread-del": {
        if ( !GM ) return;
        const id = el.dataset.id;
        let threads = [...(state().threads ?? [])];
        if ( act === "thread-del" ) threads = threads.filter(t => t.id !== id);
        else threads = threads.map(t => t.id === id ? { ...t, [act === "thread-done" ? "done" : "shown"]: !t[act === "thread-done" ? "done" : "shown"] } : t);
        return setState({ threads });
      }
    }
  }

  async #note() {
    const data = await DialogV2.prompt({ classes: ["cui-app", "cui-dialog"], window: { title: "Note for the session log", icon: "fa-solid fa-feather" }, rejectClose: false, position: { width: 480 },
      content: `<div class="campaign-hearth-dialog cui"><div class="form-group stacked"><textarea name="text" rows="4" autofocus placeholder="What just happened, what was decided, a line worth remembering…"></textarea></div>
        <p class="hint">Anyone can add one from chat too: <code>/note the ogre owes us a favour</code>. Notes are not posted to chat.</p></div>`,
      ok: { label: "Add", icon: "fa-solid fa-plus", callback: (event, button) => new foundry.applications.ux.FormDataExtended(button.form).object } });
    if ( data?.text?.trim() ) { Log.addNote(data.text, game.user); ui.notifications.info("Noted in the session log."); }
  }

  async #openLog(n) {
    const page = Log.logPage(n);
    if ( !page ) return;
    const running = Log.live()?.n === n;
    const md = page.getFlag(ID, "md");
    const choice = await DialogV2.wait({ classes: ["cui-app", "cui-dialog"], window: { title: `Session ${n} log`, icon: "fa-solid fa-scroll" }, position: { width: 520 }, rejectClose: false,
      content: `<div class="campaign-hearth-dialog cui"><p>${running ? "This session is still running; the log is written out when you end it." : md
        ? `Saved as <b>${esc(Log.logFile(n))}</b> in <code>${esc(Log.logDir())}</code>. Put it next to your session plan and notes (e.g. in Obsidian) to turn it into a recap.` : "No log was written for this session."}</p></div>`,
      buttons: [{ action: "open", label: "Open in Foundry", icon: "fa-solid fa-book-open", default: true },
        ...(md ? [{ action: "save", label: "Save the file again", icon: "fa-solid fa-floppy-disk" }, { action: "download", label: "Download .md", icon: "fa-solid fa-download" }] : [])] });
    if ( choice === "open" ) return page.parent.sheet.render(true, { pageId: page.id });
    if ( choice === "save" ) { const path = await Log.exportAgain(n); return path ? ui.notifications.info(`Saved: ${path}`) : ui.notifications.warn("Couldn't write the file."); }
    if ( choice === "download" ) return Log.download(n);
  }

  /** Use this art for the session on screen (and as the Hearth's art from now on). */
  async #useArt(path) {
    if ( !path ) return;
    const list = sessions();
    const view = this.coming ? null : list.find(x => x.n === this.viewN) ?? list.at(-1);
    await setState({ art: path, artHistory: [path, ...(state().artHistory ?? []).filter(p => p !== path)].slice(0, 40),
      artRemoved: (state().artRemoved ?? []).filter(p => p !== path) });
    if ( view ) await view.page.setFlag(ID, "art", path);
    this.render();
  }

  async #chooseArt() {
    const list = sessions();
    const view = this.coming ? null : list.find(x => x.n === this.viewN) ?? list.at(-1);
    const current = view?.art || state().art || DEFAULT_ART;
    const apply = path => this.#useArt(path);
    const used = Tools.artHistory();
    // A gallery of the art already in the campaign's modules, then Foundry's own file picker for anything else.
    const folders = [`modules/${ID}/assets/art`, "modules/wow-bestiary-port/assets/art", "modules/campaign-homebrew/assets"];
    const files = [];
    for ( const dir of folders ) {
      const res = await foundry.applications.apps.FilePicker.implementation.browse("data", dir).catch(() => null);
      for ( const f of res?.files ?? [] ) if ( /\.(webp|png|jpe?g)$/i.test(f) && !/world-map/i.test(f) && !/\/item-|sidebar-/i.test(f) ) files.push(f);
    }
    const removed = new Set(state().artRemoved ?? []);
    const tile = f => {
      const name = esc(safe(() => decodeURIComponent(f.split("/").pop()), f)), gone = removed.has(f);
      return `<div class="hh-tile"><button type="button" class="hh-gal ${f === current && !gone ? "hh-on" : ""}" data-path="${esc(f)}" title="${name}"><img src="${esc(f)}" loading="lazy" alt=""></button>
        <button type="button" class="hh-gal-x" data-path="${esc(f)}" title="${gone ? "Put it back" : "Remove from this list"}" aria-label="${gone ? "Put back" : "Remove"} ${name}"><i class="fa-solid ${gone ? "fa-rotate-left" : "fa-xmark"}"></i></button></div>`;
    };
    const galleries = () => {
      const more = files.filter(f => !used.includes(f)), all = [...used, ...more], keep = f => !removed.has(f);
      const gallery = l => `<div class="hh-gallery">${l.map(tile).join("")}</div>`, gone = all.filter(f => !keep(f));
      const a = used.filter(keep), b = more.filter(keep);
      return `${a.length ? `<h4>Used before</h4>${gallery(a)}` : ""}${b.length ? `<h4>More art</h4>${gallery(b)}` : ""}
        ${a.length || b.length ? "" : `<p>No art to pick from yet. Browse files to choose or upload some.</p>`}
        ${gone.length ? `<details class="hh-gone"><summary>Removed (${gone.length})</summary>${gallery(gone)}</details>` : ""}`;
    };
    const content = `<div class="campaign-hearth-dialog cui"><p>Pick the art for ${view ? `session ${view.n}` : "the Hearth"}. Each session keeps its own art, so earlier recaps show theirs. If a picture doesn't fit well, use <b>Adjust</b> on the Hearth afterwards.</p>
      <div class="hh-galleries">${galleries()}</div>
      <p class="hint"><i class="fa-solid fa-upload"></i> Or drop an image file straight onto the Hearth's art, or use Browse files to upload one. Removing a picture only takes it off this list: the file stays, and so do sessions that use it.</p></div>`;
    let picked = null;
    const choice = await DialogV2.wait({ classes: ["cui-app", "cui-dialog"],
      window: { title: "Hearth art", icon: "fa-solid fa-image" }, position: { width: 720 }, content, rejectClose: false,
      buttons: [{ action: "use", label: "Use this art", icon: "fa-solid fa-check", default: true, callback: () => picked },
        { action: "browse", label: "Browse files…", icon: "fa-solid fa-folder-open" }],
      render: (event, dialog) => {
        const el = dialog.element ?? event?.target?.element;
        const box = el?.querySelector(".hh-galleries");
        box?.addEventListener("click", async ev => {
          const x = ev.target.closest(".hh-gal-x"), pic = ev.target.closest(".hh-gal");
          if ( pic ) {
            picked = pic.dataset.path;
            box.querySelectorAll(".hh-gal").forEach(t => t.classList.toggle("hh-on", t === pic));
          }
          if ( !x ) return;
          const path = x.dataset.path, open = !!box.querySelector(".hh-gone")?.open, tops = [...box.querySelectorAll(".hh-gallery")].map(g => g.scrollTop);
          if ( !removed.delete(path) ) { removed.add(path); if ( picked === path ) picked = null; }
          box.innerHTML = galleries();
          if ( picked ) box.querySelectorAll(".hh-gal").forEach(t => t.classList.toggle("hh-on", t.dataset.path === picked));
          box.querySelectorAll(".hh-gallery").forEach((g, i) => { g.scrollTop = tops[i] ?? 0; });
          if ( open && box.querySelector(".hh-gone") ) box.querySelector(".hh-gone").open = true;
          await setState({ artRemoved: [...removed] });
        });
        box?.addEventListener("dblclick", ev => {
          const pic = ev.target.closest(".hh-gal");
          if ( pic ) { picked = pic.dataset.path; el.querySelector("[data-action=use]")?.click(); }
        });
      }
    });
    if ( choice === "browse" ) {
      const fp = new foundry.applications.apps.FilePicker.implementation({ type: "image", current, callback: apply });
      return fp.render(true);
    }
    if ( choice ) return apply(choice);
  }

  /** Tall art sits in a column beside the board; wide art fills the screen behind it. The GM can choose otherwise. */
  #orient(root) {
    this.#artResize?.disconnect();
    const el = root.querySelector(".hh-art-img"), path = root.querySelector(".hh-root")?.dataset.art;
    if ( !el || !path ) return;
    const url = artURL(path);
    if ( !artSizes.has(url) ) {
      const img = new Image();
      img.onload = () => { artSizes.set(url, { w: img.naturalWidth || 1, h: img.naturalHeight || 1 }); if ( el.isConnected ) this.#orient(root); };
      img.src = url;
      return;
    }
    this.#placeArt();
    // The picture's space changes with the window and with the layout.
    this.#artResize = new ResizeObserver(() => this.#placeArt());
    this.#artResize.observe(el);
  }

  /** The picture on screen: its element, path, own size and the space it has. */
  #artNow() {
    const root = this.element?.querySelector(".hh-root"), el = root?.querySelector(".hh-art-img"), path = root?.dataset.art;
    return { root, el, path, size: path ? artSizes.get(artURL(path)) : null, box: { w: el?.offsetWidth || 1, h: el?.offsetHeight || 1 } };
  }
  #artSize() { return this.#artNow().size; }

  #placeArt() {
    const { root, el, path, size } = this.#artNow();
    if ( !size ) return;
    const fit = this.fitting?.path === path ? this.fitting.fit : savedFit(path);
    root.dataset.orient = Fit.orientation(fit, size);
    root.dataset.title = fit?.title ?? "bottom";
    el.classList.toggle("hh-fit", !!fit);
    if ( !fit ) { el.classList.remove("hh-gap"); return; }
    const p = Fit.place(fit, size, this.#artNow().box); // measured after the layout is set
    el.style.setProperty("--fit-pos", `${p.left.toFixed(1)}px ${p.top.toFixed(1)}px`);
    el.style.setProperty("--fit-size", `${p.w.toFixed(1)}px ${p.h.toFixed(1)}px`);
    el.classList.toggle("hh-gap", p.gap);
    const slider = root.querySelector(".hh-fit-tools [name=zoom]");
    if ( slider ) slider.value = Math.round(p.zoom * 100);
  }

  /* ---------- adjusting the picture ---------- */

  #startFit() {
    const { path, size } = this.#artNow();
    if ( !path ) return;
    if ( !size ) return ui.notifications.warn("That picture hasn't loaded, so it can't be adjusted.");
    this.fitting = { path, fit: savedFit(path) ?? Fit.standard(Fit.orientation(null, size)) };
    this.render();
  }

  #setFit(patch) {
    if ( !this.fitting ) return;
    this.fitting.fit = Fit.clean({ ...this.fitting.fit, ...patch });
    const tools = this.element.querySelector(".hh-fit-tools");
    for ( const k of ["layout", "title"] ) if ( tools ) tools.querySelector(`[name=${k}]`).value = this.fitting.fit[k];
    this.#placeArt();
  }

  #bindFit(root) {
    const tools = root.querySelector(".hh-fit-tools"), el = root.querySelector(".hh-art-img");
    if ( !tools || !el ) return;
    const zoom = (z, at) => { const { size, box } = this.#artNow(); if ( size ) this.#setFit(Fit.zoomTo(this.fitting.fit, size, box, z, at)); };
    tools.querySelector("[name=zoom]").addEventListener("input", ev => {
      // Around the middle of the part that isn't under the board.
      const r = root.querySelector(".hh-art").getBoundingClientRect(), b = el.getBoundingClientRect();
      zoom(Number(ev.target.value) / 100, { x: r.left + r.width / 2 - b.left, y: r.top + r.height / 2 - b.top });
    });
    tools.querySelectorAll("select").forEach(s => s.addEventListener("change", () => this.#setFit({ [s.name]: s.value })));
    el.addEventListener("wheel", ev => {
      ev.preventDefault();
      const { size, box } = this.#artNow(), b = el.getBoundingClientRect();
      if ( size ) zoom(Fit.place(this.fitting.fit, size, box).zoom * Math.exp(-Math.sign(ev.deltaY) * 0.06), { x: ev.clientX - b.left, y: ev.clientY - b.top });
    }, { passive: false });
    el.addEventListener("pointerdown", ev => {
      const { size, box } = this.#artNow();
      if ( ev.button !== 0 || !size ) return;
      ev.preventDefault();
      const from = Fit.place(this.fitting.fit, size, box), sx = ev.clientX, sy = ev.clientY;
      el.setPointerCapture(ev.pointerId);
      const move = e => this.fitting && this.#setFit(Fit.moveTo(this.fitting.fit, { ...from, left: from.left + e.clientX - sx, top: from.top + e.clientY - sy }, box));
      const stop = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", stop); el.removeEventListener("pointercancel", stop); };
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", stop);
      el.addEventListener("pointercancel", stop);
    });
  }

  async #saveFit() {
    if ( !this.fitting ) return;
    const { path, fit } = this.fitting, plain = Fit.standard(Fit.orientation(null, this.#artSize()));
    const rest = (state().artFit ?? []).filter(f => f.path !== path);
    this.fitting = null;
    await setState({ artFit: Object.keys(plain).every(k => plain[k] === fit[k]) ? rest : [...rest, { path, ...fit }] });
    this.render();
  }

  #startEmbers(root) {
    this.#embers?.stop();
    const canvas = root.querySelector(".hh-embers");
    if ( !canvas || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ) return;
    this.#embers = embers(canvas);
  }
}

/** A CSS url for an image path: Foundry paths are made absolute so they don't resolve against the stylesheet. */
function artURL(path) {
  const p = String(path ?? "");
  const abs = /^(https?:|data:|blob:)/i.test(p) ? p : foundry.utils.getRoute(p.replace(/^\/+/, ""));
  // Foundry's file picker and uploads give paths already encoded ("my%20art.png"): don't encode those twice.
  return encodeURI(abs).replace(/%25([0-9a-f]{2})/gi, "%$1").replace(/'/g, "%27");
}

function clockSVG(value, size) {
  const r = 20, c = 24;
  const segs = [];
  for ( let i = 0; i < size; i++ ) {
    const a0 = (i / size) * Math.PI * 2 - Math.PI / 2, a1 = ((i + 1) / size) * Math.PI * 2 - Math.PI / 2;
    const x0 = c + r * Math.cos(a0), y0 = c + r * Math.sin(a0), x1 = c + r * Math.cos(a1), y1 = c + r * Math.sin(a1);
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const d = size === 1 ? `M ${c} ${c - r} A ${r} ${r} 0 1 1 ${c - 0.01} ${c - r} Z` : `M ${c} ${c} L ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
    segs.push(`<path d="${d}" class="${i < value ? "on" : ""}"/>`);
  }
  return `<svg viewBox="0 0 48 48" class="hh-clock-svg">${segs.join("")}<circle cx="${c}" cy="${c}" r="${r}" class="rim"/></svg>`;
}

/** Sparks drifting up from the bottom of the art. Returns { stop }. */
function embers(canvas) {
  const ctx = canvas.getContext("2d");
  let w = 0, h = 0, raf = 0, alive = true;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const resize = () => {
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.max(1, w * dpr); canvas.height = Math.max(1, h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const spawn = (y = h + 10) => ({ x: Math.random() * w, y, vy: 0.25 + Math.random() * 0.7, vx: (Math.random() - 0.5) * 0.3,
    r: 0.6 + Math.random() * 1.8, life: 0, max: 260 + Math.random() * 380, hue: 18 + Math.random() * 26, phase: Math.random() * 6.28 });
  resize();
  const parts = Array.from({ length: 46 }, () => spawn(Math.random() * h));
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  const tick = () => {
    if ( !alive ) return;
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";
    for ( let i = 0; i < parts.length; i++ ) {
      const p = parts[i];
      p.life++; p.y -= p.vy; p.phase += 0.03; p.x += p.vx + Math.sin(p.phase) * 0.25;
      if ( p.life > p.max || p.y < -10 ) { parts[i] = spawn(); continue; }
      const fade = Math.sin(Math.PI * (p.life / p.max));
      const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 4);
      g.addColorStop(0, `hsla(${p.hue}, 100%, 70%, ${0.85 * fade})`);
      g.addColorStop(1, `hsla(${p.hue}, 100%, 50%, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r * 4, 0, Math.PI * 2); ctx.fill();
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return { stop: () => { alive = false; cancelAnimationFrame(raf); ro.disconnect(); } };
}

/** Open the Hearth on every screen and, with the hold on, keep the players there. */
async function showEveryone() {
  if ( game.user.isGM && holdOn() ) await game.settings.set(ID, "releasedAt", 0);
  game.socket.emit(SOCKET, { type: "open" });
  Hearth.open();
}

/* -------------------------------------------- */
/*  Hooks                                        */
/* -------------------------------------------- */

/* The shared UI kit (styles/ui-kit.css): any window or dialog with the class "cui-app" gets the kit's frame and root
   on its content, so the player's look (the --ui-* tokens) and the kit's buttons, fields and text apply inside it. */
if ( !globalThis.__cuiFrameHook ) {
  globalThis.__cuiFrameHook = true;
  Hooks.on("renderApplicationV2", (app, element) => {
    const el = element instanceof HTMLElement ? element : app.element;
    if ( !el?.classList?.contains("cui-app") ) return;
    el.querySelector(":scope > .window-content")?.classList.add("cui", "cui-window");
  });
}

Hooks.once("init", () => {
  // The stylesheet is added here rather than in module.json: Foundry puts module styles in a low "modules" cascade
  // layer, where core rules for button, h1 and input win over a full-screen page that styles its own controls.
  const link = Object.assign(document.createElement("link"), { rel: "stylesheet", href: `modules/${ID}/styles/hearth.css?v=${game.modules.get(ID).version}` });
  document.head.append(link);
  game.settings.register(ID, "state", { scope: "world", config: false, type: Object, default: {}, onChange: () => Hearth.refresh() });
  game.settings.register(ID, "openOnJoin", { name: "Open the Hearth when people join", hint: "Everyone sees the Hearth when they load the world. Each player can turn it off for themselves below.",
    scope: "world", config: true, type: Boolean, default: true });
  game.settings.register(ID, "skipAuto", { name: "Don't open the Hearth for me when I join", hint: "Only for this browser. The GM's Begin session and Show everyone still open it, and so does joining while the GM is keeping players at the Hearth.",
    scope: "client", config: true, type: Boolean, default: false });
  game.settings.register(ID, "holdPlayers", { name: "Keep players at the Hearth until the GM lets them in", hint: "Players join on the Hearth and can't close it until the GM clicks Let players in. Twelve hours after that, anyone who joins is kept there again, ready for the next session.",
    scope: "world", config: true, type: Boolean, default: true, onChange: applyHold });
  // When the GM last let the players in (ms); 0 while they are being held.
  game.settings.register(ID, "releasedAt", { scope: "world", config: false, type: Number, default: 0, onChange: applyHold });
  game.settings.registerMenu(ID, "calendarMenu", { name: "Campaign calendar", label: "Edit the calendar", hint: "Name the 12 months, 4 seasons and 7 weekdays, set the year, add days of note, and make it the world calendar. Or import a calendar from Fantasy-Calendar.",
    icon: "fa-solid fa-calendar-days", type: CalendarEditor, restricted: true });
  game.keybindings.register(ID, "open", { name: "Open the Hearth", editable: [], onDown: () => { Hearth.open(); return true; } });
  game.modules.get(ID).api = { open: () => Hearth.open(), showEveryone, letPlayersIn, playersHeld, beginSession, calendar: { def: Cal.calendarDef, today: () => (Cal.inUse() ? Cal.dateParts() : null), isActive: Cal.inUse, isImported: Cal.isImported, isWinter: Cal.isWinter,
      upcoming: Cal.upcoming, edit: () => CalendarEditor.open() },
    sessions: () => sessions().map(s => ({ n: s.n, title: s.title, date: s.date, pageId: s.page.id, revealed: s.revealed, location: s.location })),
    endSession, location: locationText, setLocation: async text => { const before = locationText(); await setState({ location: String(text ?? "").trim() }); Log.locationChanged(before, locationText()); },
    log: { live: Log.live, note: text => Log.addNote(text, game.user), markdown: n => Log.logPage(n)?.getFlag(ID, "md") ?? null, folder: Log.logDir,
      readRecap: n => Log.readFile(Log.recapFile(n)) } };
  Log.configure({ party, isPC, stash: stashActor, location: locationText, weather: weatherNow });
  Tools.configure({ state, setState, sessions, locationText, begin: () => beginSession(), upcoming, prepared: () => { if ( Hearth.instance && !Log.live() ) Hearth.instance.viewN = null; } });
  Log.registerHooks();
});

Hooks.once("ready", () => {
  game.socket.on(SOCKET, msg => {
    if ( msg?.type === "open" ) Hearth.open();
    if ( msg?.type === "reload" ) foundry.utils.debouncedReload();
    Log.onSocket(msg);
  });
  if ( isHeld() || (game.settings.get(ID, "openOnJoin") && !game.settings.get(ID, "skipAuto")) ) Hearth.open();
  if ( isLeadGM() ) Tools.firstRun().catch(err => console.error(`${ID} | first run`, err));
});

Hooks.on("getSceneControlButtons", controls => {
  const tool = { name: ID, title: "The Hearth (session start)", icon: "fa-solid fa-fire", button: true, visible: true, onChange: () => Hearth.open() };
  if ( !Array.isArray(controls) ) {
    const tokens = controls.tokens ?? controls.token;
    if ( !tokens ) return;
    tokens.tools ??= {};
    tool.order = Object.keys(tokens.tools).length;
    tokens.tools[ID] = tool;
    return;
  }
  controls.find(c => c.name === "token")?.tools.push({ ...tool, onClick: () => Hearth.open() });
});

// Back from writing the recap somewhere else: look at the file again.
window.addEventListener("focus", () => {
  if ( !Hearth.instance?.rendered || !game.user?.isGM || Log.live() || Date.now() - recapFile.at < 3000 ) return;
  recapFile.at = 0;
  Hearth.refresh();
});

// Everything the board shows is live: redraw (debounced) when any of it changes.
const watched = ["campaign-ledger.", "campaign-atlas.", "campaign-professions.", "house-rules-engine.", "simple-timekeeping.configuration", `${ID}.`];
Hooks.on("updateSetting", s => { if ( watched.some(p => String(s.key).startsWith(p)) ) Hearth.refresh(); });
Hooks.on("createSetting", s => { if ( watched.some(p => String(s.key).startsWith(p)) ) Hearth.refresh(); });
for ( const h of ["updateActor", "createActor", "deleteActor", "createItem", "updateItem", "deleteItem", "createActiveEffect", "updateActiveEffect",
  "deleteActiveEffect", "createJournalEntryPage", "updateJournalEntryPage", "deleteJournalEntryPage"] ) {
  Hooks.on(h, () => Hearth.refresh());
}
// A running clock (Simple Timekeeping's) moves world time all through play. Without the Ledger, whose panel shows the
// hour, the board only changes when the date does.
let shownDate = "";
Hooks.on("updateWorldTime", () => {
  const date = World.dateText();
  if ( !ledger() && date && date === shownDate ) return;
  shownDate = date;
  Hearth.refresh();
});

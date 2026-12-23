/**
 * The session log: while a session is running (from Begin session to End session) the lead GM's client records what
 * happens at the table: combats (who fought, rounds, who dropped and who finished them), rolls (with crits, fumbles,
 * hits against AC), checks and saves, death saves, items gained, level-ups, days passing, weather and where the party
 * is, plus notes typed with /note (GM or players) and lines said in character.
 *
 * Events are kept on a page of the GM-only "Session Logs" journal. End session compares a snapshot of the party,
 * stash, clocks, standing and rumors with the one taken at the start, then writes the log as Markdown:
 *   - into the journal page (readable in Foundry), and
 *   - as a file, worlds/<world>/session-logs/Session N - Log.md, which can be linked into an Obsidian vault.
 * A recap written outside Foundry as "Session N - Recap.md" in the same folder is offered when session N+1 begins.
 */
import * as World from "./world-calendar.mjs";
const ID = "campaign-hearth";
const OWN = CONST.DOCUMENT_OWNERSHIP_LEVELS;
const INV = ["weapon", "equipment", "consumable", "tool", "container", "loot"];

let ctx = { party: () => [], isPC: a => !!a?.hasPlayerOwner && a.type === "character", stash: () => null, location: () => "", weather: () => null };
/** Hearth hands over how to read the party (and who counts as one of them), the stash, the location and the weather. */
export function configure(c) { ctx = { ...ctx, ...c }; }

const isLeadGM = () => !!game.users.activeGM?.isSelf;
const safe = (fn, fb = null) => { try { return fn() ?? fb; } catch(err) { console.warn(`${ID} | log`, err); return fb; } };
export const live = () => (game.settings.get(ID, "state") ?? {}).live ?? null;
const recording = () => isLeadGM() && !!live();
export const logDir = () => `worlds/${game.world.id}/session-logs`;
export const logFile = n => `Session ${n} - Log.md`;
export const recapFile = n => `Session ${n} - Recap.md`;

const plain = html => {
  const d = document.createElement("div");
  d.innerHTML = String(html ?? "");
  return (d.textContent ?? "").replace(/\s+/g, " ").trim();
};
const dayNo = t => World.dayIndex(t);
const dateOf = t => World.dateText(t);
const monthDayOf = t => World.monthDayText(t);
const clockOf = t => {
  try {
    const c = game.time.calendar.timeToComponents(t);
    return `${String(c.hour ?? 0).padStart(2, "0")}:${String(c.minute ?? 0).padStart(2, "0")}`;
  } catch(err) { return ""; }
};

/* -------------------------------------------- */
/*  Storage                                      */
/* -------------------------------------------- */

function logJournal() { return game.journal.find(j => j.getFlag(ID, "logs")) ?? null; }
async function ensureLogJournal() {
  return logJournal() ?? JournalEntry.create({ name: "Session Logs", ownership: { default: OWN.NONE }, flags: { [ID]: { logs: true } } });
}
export function logPage(n) {
  return logJournal()?.pages.find(p => Number(p.getFlag(ID, "n")) === Number(n)) ?? null;
}

let events = [];
let loadedFor = null;
let flushTimer = null;
function load() {
  const l = live();
  if ( !l ) { events = []; loadedFor = null; return; }
  if ( loadedFor === l.n ) return;
  events = foundry.utils.deepClone(logPage(l.n)?.getFlag(ID, "events") ?? []);
  loadedFor = l.n;
}
function flush(now = false) {
  clearTimeout(flushTimer);
  const go = async () => {
    const l = live();
    const page = l && logPage(l.n);
    if ( page ) await page.update({ [`flags.${ID}.events`]: events });
  };
  if ( now ) return go();
  flushTimer = setTimeout(go, 2500);
}

/** Record an event (lead GM, while a session runs). */
export function record(kind, text, data = {}) {
  if ( !recording() ) return null;
  load();
  const ev = { kind, text, t: game.time.worldTime, ts: Date.now(), combat: tracked.size ? [...tracked.keys()].at(-1) : null, ...data };
  events.push(ev);
  flush();
  return ev;
}

/* -------------------------------------------- */
/*  Snapshots                                    */
/* -------------------------------------------- */

function actorSnap(a) {
  // Stored as [name, quantity] pairs: names like "Rope (50 ft.)" would be split at the dot as object keys in a flag.
  const counts = new Map();
  for ( const i of a.items ) if ( INV.includes(i.type) ) counts.set(i.name, (counts.get(i.name) ?? 0) + (Number(i.system?.quantity ?? 1) || 1));
  const items = [...counts.entries()];
  return { name: a.name, level: Number(a.system?.details?.level) || 0, xp: Number(a.system?.details?.xp?.value) || 0,
    currency: { ...(a.system?.currency ?? {}) }, items, hp: Number(a.system?.attributes?.hp?.value) || 0 };
}
function snapshot() {
  const L = game.modules.get("campaign-ledger")?.active ? game.modules.get("campaign-ledger").api : null;
  const actors = {};
  for ( const a of ctx.party() ) actors[a.id] = actorSnap(a);
  const stash = ctx.stash();
  if ( stash ) actors[stash.id] = { ...actorSnap(stash), stash: true };
  const clocks = {};
  for ( const c of safe(() => L?.clocks.list(), []) ) clocks[c.id] = { name: c.name, value: Number(c.value) || 0, size: Number(c.size) || 0 };
  const factions = {};
  for ( const f of safe(() => L?.factions(), []) ) {
    const r = safe(() => L.partyRank(f.id));
    if ( r ) factions[f.id] = { name: f.name, rank: r.label, index: r.index };
  }
  const rumors = safe(() => L?.rumors.list(), []).filter(r => r.posted).map(r => ({ id: r.id, text: r.text }));
  return { t: game.time.worldTime, ts: Date.now(), actors, clocks, factions, rumors, location: ctx.location(), weather: safe(() => ctx.weather()?.text, "") };
}

/* -------------------------------------------- */
/*  Start and end                                */
/* -------------------------------------------- */

/** Open the log for session n. Returns the `live` record for the Hearth's state. */
export async function start({ n, title = "" }) {
  const j = await ensureLogJournal();
  const snap = snapshot();
  const existing = logPage(n);
  const data = { [`flags.${ID}`]: { n, title, start: snap, events: [] } };
  if ( existing ) await existing.update({ name: `Session ${n} log`, ...data });
  else await j.createEmbeddedDocuments("JournalEntryPage", [{ name: `Session ${n} log`, type: "text", sort: n * 1000,
    text: { content: "<p>Recording. The log is written here when the session ends.</p>", format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML },
    flags: { [ID]: { n, title, start: snap, events: [] } } }]);
  events = [];
  loadedFor = n;
  hpCache.clear();
  for ( const a of ctx.party() ) hpCache.set(a.uuid, Number(a.system?.attributes?.hp?.value) || 0);
  return { n, title, startedTs: Date.now(), worldStart: game.time.worldTime, location: snap.location };
}

/** Carry on with the log of a session that was ended, or start one if it had none. Returns the `live` record. */
export async function resume({ n, title = "" }) {
  const f = logPage(n)?.flags?.[ID];
  if ( !f?.start ) return start({ n, title });
  loadedFor = null; // read the saved events again
  lastDay = dayNo(game.time.worldTime);
  hpCache.clear();
  for ( const a of ctx.party() ) hpCache.set(a.uuid, Number(a.system?.attributes?.hp?.value) || 0);
  return { n, title, startedTs: f.start.ts ?? Date.now(), worldStart: f.start.t, location: f.start.location ?? "" };
}

/** Close the log: final snapshot, Markdown into the journal page and the session-logs folder. Returns { md, path }. */
export async function end({ notes = "" } = {}) {
  const l = live();
  if ( !l || !game.user.isGM ) return null;
  load();
  if ( notes.trim() ) events.push({ kind: "note", text: notes.trim(), who: game.user.name, gm: true, t: game.time.worldTime, ts: Date.now() });
  const page = logPage(l.n);
  const endSnap = snapshot();
  const md = markdown({ live: l, events, start: page?.getFlag(ID, "start") ?? null, end: endSnap });
  const html = await mdToHTML(md);
  if ( page ) await page.update({ text: { content: html }, [`flags.${ID}.events`]: events, [`flags.${ID}.end`]: endSnap, [`flags.${ID}.md`]: md });
  const path = await writeFile(logFile(l.n), md);
  return { md, path, n: l.n };
}

/** Write a text file into the session-logs folder (GM). Returns its path, or null. */
export async function writeFile(name, text) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  const dir = logDir();
  try { await FP.createDirectory("data", dir, {}); } catch(err) { /* already there */ }
  try {
    const file = new File([text], name, { type: "text/markdown" });
    const res = await FP.upload("data", dir, file, {}, { notify: false });
    return res?.path ?? `${dir}/${name}`;
  } catch(err) {
    console.warn(`${ID} | couldn't write ${name}`, err);
    return null;
  }
}

/** Read a file from the session-logs folder, or null. */
export async function readFile(name) {
  try {
    const res = await fetch(foundry.utils.getRoute(`${logDir()}/${encodeURIComponent(name)}`), { cache: "no-cache" });
    if ( !res.ok ) return null;
    const text = await res.text();
    return text.trim() ? text : null;
  } catch(err) { return null; }
}

/** Save a Markdown file of a finished session again (GM), from the journal page. */
export async function exportAgain(n) {
  const md = logPage(n)?.getFlag(ID, "md");
  return md ? writeFile(logFile(n), md) : null;
}

/** Download the log as a .md file in the browser. */
export function download(n) {
  const md = logPage(n)?.getFlag(ID, "md");
  if ( !md ) return false;
  foundry.utils.saveDataToFile(md, "text/markdown", logFile(n));
  return true;
}

export function counts() {
  load();
  const c = { rolls: 0, combats: 0, crits: 0, notes: 0, events: events.length };
  for ( const e of events ) {
    if ( e.kind === "roll" ) { c.rolls++; if ( e.crit ) c.crits++; }
    if ( e.kind === "combat-start" ) c.combats++;
    if ( e.kind === "note" ) c.notes++;
  }
  return c;
}

/* -------------------------------------------- */
/*  Markdown                                     */
/* -------------------------------------------- */

const signed = n => (n > 0 ? `+${n}` : `${n}`);
const COIN_ORDER = ["pp", "gp", "ep", "sp", "cp"];
function coinDiff(a = {}, b = {}) {
  return COIN_ORDER.map(k => [k, (Number(b[k]) || 0) - (Number(a[k]) || 0)]).filter(([, d]) => d).map(([k, d]) => `${signed(d)} ${k}`).join(", ");
}
const itemMap = x => new Map(Array.isArray(x) ? x : Object.entries(x ?? {}));
function itemDiff(a0, b0) {
  const a = Object.fromEntries(itemMap(a0)), b = Object.fromEntries(itemMap(b0));
  const gained = [], lost = [];
  for ( const name of new Set([...Object.keys(a), ...Object.keys(b)]) ) {
    const d = (b[name] ?? 0) - (a[name] ?? 0);
    if ( d > 0 ) gained.push(d > 1 ? `${name} ×${d}` : name);
    if ( d < 0 ) lost.push(-d > 1 ? `${name} ×${-d}` : name);
  }
  return { gained, lost };
}

function rollLine(e) {
  const tgt = e.targets?.length ? ` vs ${e.targets.map((t, i) => `${t.name}${t.ac !== null && t.ac !== undefined ? ` (AC ${t.ac}${e.hits?.[i] === true ? ", hit" : e.hits?.[i] === false ? ", miss" : ""})` : ""}`).join(", ")}` : "";
  const nat = e.crit ? " **critical**" : e.fumble ? " **natural 1**" : "";
  return `${e.who}: ${e.label || e.type || "roll"}${tgt}: **${e.total}**${e.nat && !e.crit && !e.fumble && e.type !== "damage" ? ` (d20 ${e.nat})` : ""}${nat}${e.secret ? " _(GM only)_" : ""}`;
}

/** Is a roll worth a line in the timeline (not just the full table)? */
function notable(e) {
  if ( e.kind !== "roll" ) return true;
  if ( e.crit || e.fumble ) return true;
  if ( ["death", "save", "skill", "check", "ability", "tool"].includes(e.type) ) return true;
  return false;
}

export function markdown({ live: l, events: evs, start, end }) {
  const out = [];
  const t0 = start?.t ?? l.worldStart ?? evs[0]?.t ?? game.time.worldTime;
  const t1 = end?.t ?? game.time.worldTime;
  const days = dayNo(t1) - dayNo(t0);
  const realDate = new Date(l.startedTs ?? Date.now()).toISOString().slice(0, 10);
  const combats = [];
  for ( const e of evs ) {
    if ( e.kind === "combat-start" ) combats.push({ start: e, rolls: [], downs: [], end: null });
    const c = e.combat ? combats.find(x => x.start.combatId === e.combat) : null;
    if ( c && e.kind === "roll" ) c.rolls.push(e);
    if ( c && (e.kind === "down" || e.kind === "up" || e.kind === "death") ) c.downs.push(e);
    if ( e.kind === "combat-end" ) { const cc = combats.find(x => x.start.combatId === e.combatId); if ( cc ) cc.end = e; }
  }
  const rolls = evs.filter(e => e.kind === "roll");
  const yaml = v => JSON.stringify(String(v ?? ""));
  out.push("---", `session: ${l.n}`, `title: ${yaml(l.title)}`, `played: ${realDate}`, `in-world-start: ${yaml(dateOf(t0))}`, `in-world-end: ${yaml(dateOf(t1))}`,
    `days: ${days}`, `location-start: ${yaml(start?.location ?? l.location ?? "")}`, `location-end: ${yaml(end?.location ?? "")}`,
    `combats: ${combats.length}`, `rolls: ${rolls.length}`, "source: Campaign Hearth session log", "---", "");
  out.push(`# Session ${l.n} log${l.title ? `: ${l.title}` : ""}`, "");
  out.push("> Recorded by Foundry during play: the raw material for the recap. Pair it with the session plan and the hand-written notes.", "");

  // At a glance
  const downs = evs.filter(e => e.kind === "down");
  const pcDowns = downs.filter(e => e.pc), foeDowns = downs.filter(e => !e.pc);
  out.push("## At a glance", "");
  out.push(`- **In-world:** ${dateOf(t0)}${days ? ` to ${dateOf(t1)} (${days} day${days === 1 ? "" : "s"})` : " (one day)"}`);
  const locs = [start?.location ?? l.location, ...evs.filter(e => e.kind === "location").map(e => e.to), end?.location].filter(Boolean);
  const locPath = locs.filter((x, i) => x !== locs[i - 1]);
  if ( locPath.length ) out.push(`- **Where:** ${locPath.join(" → ")}`);
  const wx = [start?.weather, ...evs.filter(e => e.kind === "weather").map(e => e.to)].filter(Boolean).filter((x, i, a) => x !== a[i - 1]);
  if ( wx.length ) out.push(`- **Weather:** ${wx.join(" → ")}`);
  out.push(`- **Combats:** ${combats.length}${combats.length ? ` (${combats.reduce((s, c) => s + (c.end?.rounds ?? 0), 0)} rounds)` : ""}; foes dropped: ${foeDowns.length}; party members dropped: ${pcDowns.length ? pcDowns.map(e => e.who).join(", ") : "none"}`);
  out.push(`- **Rolls:** ${rolls.length} (${rolls.filter(e => e.crit).length} critical, ${rolls.filter(e => e.fumble).length} natural 1s)`);
  const deaths = evs.filter(e => e.kind === "death");
  if ( deaths.length ) out.push(`- **Deaths:** ${deaths.map(e => e.who).join(", ")}`);
  out.push("");

  // Combats
  if ( combats.length ) {
    out.push("## Combats", "");
    combats.forEach((c, i) => {
      const s = c.start;
      const foes = (s.foes ?? []);
      const foeText = Object.entries(foes.reduce((m, n) => ({ ...m, [n]: (m[n] ?? 0) + 1 }), {})).map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", ");
      out.push(`### Combat ${i + 1}: ${foeText || "unknown foes"}`, "");
      out.push(`- **When:** ${dateOf(s.t)}, ${clockOf(s.t)}${s.scene ? ` · scene: ${s.scene}` : ""}${s.location ? ` · ${s.location}` : ""}`);
      if ( s.party?.length ) out.push(`- **Party:** ${s.party.join(", ")}`);
      if ( s.others?.length ) out.push(`- **Others:** ${s.others.join(", ")}`);
      out.push(`- **Length:** ${c.end ? `${c.end.rounds} round${c.end.rounds === 1 ? "" : "s"}` : "still running when the log ended"}`);
      const foeDown = c.downs.filter(e => e.kind === "down" && !e.pc);
      if ( foeDown.length ) out.push(`- **Foes dropped:** ${foeDown.map(e => `${e.who}${e.by ? ` (by ${e.by}${e.round ? `, round ${e.round}` : ""})` : e.round ? ` (round ${e.round})` : ""}`).join("; ")}`);
      const pcDown = c.downs.filter(e => e.pc);
      if ( pcDown.length ) out.push(`- **Party:** ${pcDown.map(e => `${e.text}${e.round ? ` (round ${e.round})` : ""}`).join("; ")}`);
      if ( c.end?.standing?.length ) out.push(`- **Foes still standing at the end:** ${c.end.standing.join(", ")}`);
      const big = c.rolls.filter(e => e.crit || e.fumble || e.type === "death");
      const dmg = c.rolls.filter(e => e.type === "damage").sort((a, b) => b.total - a.total).slice(0, 3);
      if ( big.length || dmg.length ) {
        out.push("- **Moments:**");
        for ( const e of big ) out.push(`  - R${e.round ?? "?"} ${rollLine(e)}`);
        for ( const e of dmg ) out.push(`  - Big hit: ${e.who}, ${e.label || "damage"}: ${e.total}`);
      }
      const byWho = {};
      for ( const e of c.rolls.filter(r => r.type === "damage") ) byWho[e.who] = (byWho[e.who] ?? 0) + e.total;
      const totals = Object.entries(byWho).sort((a, b) => b[1] - a[1]);
      if ( totals.length ) out.push(`- **Damage rolled:** ${totals.map(([w, d]) => `${w} ${d}`).join(", ")}`);
      out.push("");
    });
  }

  // Timeline
  out.push("## Timeline", "");
  let lastDay = null;
  for ( const e of evs ) {
    if ( !notable(e) ) continue;
    if ( e.kind === "roll" && e.combat && !e.crit && !e.fumble && e.type !== "death" ) continue;
    const d = dayNo(e.t);
    if ( d !== lastDay ) { if ( out.at(-1) !== "" ) out.push(""); out.push(`### ${monthDayOf(e.t)}`, ""); lastDay = d; }
    const line = e.kind === "roll" ? rollLine(e) : e.kind === "note" ? `📝 **Note${e.gm ? "" : ` (${e.who})`}:** ${e.text}` : e.text;
    out.push(`- ${clockOf(e.t)} · ${line}`);
  }
  out.push("");

  // What changed
  if ( start && end ) {
    const lines = [];
    for ( const [id, b] of Object.entries(end.actors ?? {}) ) {
      const a = start.actors?.[id];
      if ( !a ) { lines.push(`- **${b.name}:** joined during the session`); continue; }
      const parts = [];
      if ( b.level !== a.level ) parts.push(`level ${a.level} → ${b.level}`);
      if ( b.xp !== a.xp ) parts.push(`${signed(b.xp - a.xp)} XP`);
      const cd = coinDiff(a.currency, b.currency);
      if ( cd ) parts.push(`coin ${cd}`);
      const { gained, lost } = itemDiff(a.items, b.items);
      if ( gained.length ) parts.push(`gained ${gained.join(", ")}`);
      if ( lost.length ) parts.push(`used or gave away ${lost.join(", ")}`);
      if ( parts.length ) lines.push(`- **${b.name}${b.stash ? " (stash)" : ""}:** ${parts.join("; ")}`);
    }
    for ( const [id, b] of Object.entries(end.clocks ?? {}) ) {
      const a = start.clocks?.[id];
      if ( !a ) lines.push(`- **Clock started:** ${b.name} (${b.value}/${b.size})`);
      else if ( a.value !== b.value ) lines.push(`- **Clock:** ${b.name} ${a.value} → ${b.value} of ${b.size}${b.value >= b.size ? " (full)" : ""}`);
    }
    for ( const [id, b] of Object.entries(end.factions ?? {}) ) {
      const a = start.factions?.[id];
      if ( !a ) lines.push(`- **Met:** ${b.name} (${b.rank})`);
      else if ( a.rank !== b.rank ) lines.push(`- **Standing:** ${b.name} ${a.rank} → ${b.rank}`);
    }
    const oldR = new Set((start.rumors ?? []).map(r => r.id));
    for ( const r of end.rumors ?? [] ) if ( !oldR.has(r.id) ) lines.push(`- **Rumor posted:** "${r.text}"`);
    if ( lines.length ) out.push("## What changed", "", ...lines, "");
  }

  const notes = evs.filter(e => e.kind === "note");
  if ( notes.length ) {
    out.push("## Notes from the table", "");
    for ( const e of notes ) out.push(`- ${monthDayOf(e.t)} ${clockOf(e.t)} · ${e.gm ? "GM" : e.who}: ${e.text}`);
    out.push("");
  }
  if ( rolls.length ) {
    out.push("## All rolls", "", "| In-world | Who | Roll | Result | Notes |", "|---|---|---|---|---|");
    const cell = s => String(s ?? "").replace(/\|/g, "\\|");
    for ( const e of rolls ) {
      const notes2 = [e.crit ? "critical" : "", e.fumble ? "natural 1" : "", e.nat && e.type !== "damage" ? `d20 ${e.nat}` : "",
        e.targets?.length ? `vs ${e.targets.map((t, i) => `${t.name}${e.hits?.[i] === true ? " (hit)" : e.hits?.[i] === false ? " (miss)" : ""}`).join(", ")}` : "",
        e.combat ? `combat R${e.round ?? "?"}` : "", e.secret ? "GM only" : ""].filter(Boolean).join("; ");
      out.push(`| ${monthDayOf(e.t)} ${clockOf(e.t)} | ${cell(e.who)} | ${cell(e.label || e.type)} (${cell(e.formula)}) | ${e.total} | ${cell(notes2)} |`);
    }
    out.push("");
  }
  return out.join("\n");
}

/** Markdown to HTML for the journal page and for recaps written in Obsidian. Covers what these files use. */
export async function mdToHTML(md) {
  const text = String(md ?? "").replace(/^---\n[\s\S]*?\n---\n?/, "");
  const inline = s => foundry.utils.escapeHTML(s)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*(?!\s)(.+?)\*/g, "$1<em>$2</em>").replace(/_(.+?)_/g, "<em>$1</em>")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1");
  const html = [];
  let list = null, table = null, para = [];
  const endPara = () => { if ( para.length ) html.push(`<p>${inline(para.join(" "))}</p>`); para = []; };
  const endList = () => { if ( list ) html.push(`</${list}>`); list = null; };
  const endTable = () => { if ( table ) html.push("</tbody></table>"); table = null; };
  for ( const raw of text.split(/\r?\n/) ) {
    const line = raw.replace(/\s+$/, "");
    let m;
    if ( table && !line.startsWith("|") ) endTable();
    if ( !line.trim() ) { endPara(); endList(); continue; }
    if ( (m = line.match(/^(#{1,6})\s+(.*)$/)) ) { endPara(); endList(); const h = Math.min(6, m[1].length + 1); html.push(`<h${h}>${inline(m[2])}</h${h}>`); continue; }
    if ( line.startsWith("|") ) {
      endPara(); endList();
      const cells = line.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, "|"));
      if ( cells.every(c => /^:?-+:?$/.test(c)) ) continue;
      if ( !table ) { table = true; html.push(`<table><thead><tr>${cells.map(c => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>`); continue; }
      html.push(`<tr>${cells.map(c => `<td>${inline(c)}</td>`).join("")}</tr>`);
      continue;
    }
    if ( (m = line.match(/^>\s?(.*)$/)) ) { endPara(); endList(); html.push(`<blockquote><p>${inline(m[1])}</p></blockquote>`); continue; }
    if ( (m = line.match(/^(\s*)[-*]\s+(.*)$/)) ) {
      endPara();
      if ( !list ) { list = "ul"; html.push("<ul>"); }
      html.push(`<li${m[1].length ? ' style="margin-left:1.5em"' : ""}>${inline(m[2])}</li>`);
      continue;
    }
    endList();
    para.push(line.trim());
  }
  endPara(); endList(); endTable();
  return html.join("\n");
}

/* -------------------------------------------- */
/*  What gets recorded                           */
/* -------------------------------------------- */

const tracked = new Map(); // combat id -> { round }
const hpCache = new Map(); // actor uuid -> hp
let lastHit = null; // { who, ts } of the last damage roll, to say who dropped a foe

const isPC = a => ctx.isPC(a);

function onCreateChatMessage(msg) {
  if ( !recording() ) return;
  if ( msg.getFlag?.(ID, "nolog") ) return;
  const speakerActor = safe(() => ChatMessage.implementation.getSpeakerActor(msg.speaker));
  const who = msg.speaker?.alias || speakerActor?.name || msg.author?.name || "Someone";
  const secret = !!msg.blind || (!!msg.whisper?.length && !!msg.author?.isGM);
  const rolls = msg.rolls ?? [];
  if ( !rolls.length ) return;
  const f = msg.flags?.dnd5e ?? {};
  const combat = game.combat?.started ? game.combat : null;
  for ( const r of rolls ) {
    const cls = r.constructor?.name ?? "";
    const type = f.roll?.type ?? (cls === "DamageRoll" ? "damage" : cls === "D20Roll" ? "check" : "roll");
    const d20 = r.dice?.find(d => d.faces === 20);
    const nat = d20 ? Number(d20.total) : null;
    const crit = type !== "damage" && (r.isCritical === true || (d20 && nat === 20));
    const fumble = type !== "damage" && (r.isFumble === true || (d20 && nat === 1));
    const targets = (f.targets ?? []).map(t => ({ name: t.name, ac: t.ac ?? null }));
    const hits = type === "attack" ? targets.map(t => (t.ac === null ? null : crit || (!fumble && Number(r.total) >= t.ac))) : [];
    const label = plain(msg.flavor) || (f.item?.name ?? "") || r.options?.flavor || "";
    const ev = record("roll", "", { who, user: msg.author?.name ?? "", type, label: label.slice(0, 120), total: Number(r.total) || 0, formula: r.formula,
      nat, crit: !!crit, fumble: !!fumble, targets, hits, secret, pc: isPC(speakerActor), round: combat?.round ?? null,
      combat: combat ? combat.id : null });
    if ( ev && type === "damage" ) lastHit = { who, ts: Date.now() };
  }
}

function onUpdateActor(actor, changes, options) {
  if ( !recording() ) return;
  const hpChanged = foundry.utils.hasProperty(changes, "system.attributes.hp.value");
  const deathChanged = foundry.utils.hasProperty(changes, "system.attributes.death");
  const levelChanged = foundry.utils.hasProperty(changes, "system.details.level");
  const name = actor.token?.name ?? actor.name;
  const pc = isPC(actor);
  const round = game.combat?.started ? game.combat.round : null;
  if ( hpChanged ) {
    const hp = Number(actor.system?.attributes?.hp?.value) || 0;
    const prev = options?.dnd5e?.hp?.value ?? hpCache.get(actor.uuid);
    hpCache.set(actor.uuid, hp);
    if ( prev !== undefined && prev > 0 && hp <= 0 ) {
      const by = lastHit && Date.now() - lastHit.ts < 30000 && lastHit.who !== name ? lastHit.who : "";
      record("down", pc ? `${name} drops to 0 hit points${by ? ` (${by})` : ""}` : `${name} is dropped${by ? ` by ${by}` : ""}`, { who: name, by, pc, round });
    } else if ( prev !== undefined && prev <= 0 && hp > 0 ) {
      record("up", `${name} is back on their feet (${hp} HP)`, { who: name, pc, round });
    }
  }
  if ( deathChanged && pc ) {
    const fails = Number(actor.system?.attributes?.death?.failure) || 0;
    if ( fails >= 3 ) record("death", `${name} dies (three failed death saves)`, { who: name, pc, round });
  }
  if ( levelChanged && pc ) record("level", `${name} reaches level ${actor.system.details.level}`, { who: name, pc });
}

function onUpdateItem(item, changes) {
  if ( !recording() || item.type !== "class" || !foundry.utils.hasProperty(changes, "system.levels") ) return;
  const a = item.parent;
  if ( isPC(a) ) record("level", `${a.name} reaches level ${a.system?.details?.level ?? "?"} (${item.name} ${item.system.levels})`, { who: a.name, pc: true });
}

function onCreateItem(item) {
  if ( !recording() || !INV.includes(item.type) ) return;
  const a = item.parent;
  if ( !a ) return;
  const stash = ctx.stash();
  if ( !isPC(a) && a.id !== stash?.id ) return;
  const q = Number(item.system?.quantity ?? 1) || 1;
  record("item", `${a.name} gets ${item.name}${q > 1 ? ` ×${q}` : ""}`, { who: a.name, item: item.name, qty: q });
}

function onUpdateCombat(combat, changes) {
  if ( !recording() ) return;
  if ( "round" in changes && Number(changes.round) >= 1 && !tracked.has(combat.id) ) {
    tracked.set(combat.id, { round: Number(changes.round) });
    const party = [], foes = [], others = [];
    for ( const c of combat.combatants ) {
      const a = c.actor;
      if ( a && !hpCache.has(a.uuid) ) hpCache.set(a.uuid, Number(a.system?.attributes?.hp?.value) || 0);
      const nm = c.name ?? a?.name ?? "?";
      if ( isPC(a) || c.hasPlayerOwner ) party.push(nm);
      else if ( (c.token?.disposition ?? -1) === CONST.TOKEN_DISPOSITIONS.HOSTILE ) foes.push(nm);
      else others.push(nm);
    }
    const foeList = Object.entries(foes.reduce((m, n) => ({ ...m, [n]: (m[n] ?? 0) + 1 }), {})).map(([n, k]) => (k > 1 ? `${n} ×${k}` : n)).join(", ");
    record("combat-start", `⚔ Combat begins against ${foeList || "unknown foes"}`, { combatId: combat.id, party, foes, others,
      scene: combat.scene?.name ?? "", location: ctx.location(), combat: combat.id, round: 1 });
    return;
  }
  const t = tracked.get(combat.id);
  if ( t && "round" in changes ) t.round = Math.max(t.round, Number(changes.round) || 0);
}

function onDeleteCombat(combat) {
  if ( !recording() ) return;
  const t = tracked.get(combat.id);
  if ( !t ) return;
  tracked.delete(combat.id);
  const standing = [];
  for ( const c of combat.combatants ) {
    const a = c.actor;
    if ( isPC(a) || c.hasPlayerOwner ) continue;
    if ( (c.token?.disposition ?? -1) !== CONST.TOKEN_DISPOSITIONS.HOSTILE ) continue;
    if ( !c.isDefeated && (Number(a?.system?.attributes?.hp?.value) || 0) > 0 ) standing.push(c.name);
  }
  const rounds = Math.max(t.round, combat.round || 0);
  record("combat-end", `Combat ends after ${rounds} round${rounds === 1 ? "" : "s"}${standing.length ? ` (still standing: ${standing.join(", ")})` : ""}`,
    { combatId: combat.id, combat: combat.id, rounds, standing });
}

let lastDay = null;
function onWorldTime(worldTime) {
  if ( !recording() ) return;
  const d = dayNo(worldTime);
  if ( lastDay === null ) lastDay = dayNo(live().worldStart ?? worldTime);
  if ( d > lastDay ) {
    const n = d - lastDay;
    record("day", n === 1 ? `🌅 A new day: ${dateOf(worldTime)}` : `🌅 ${n} days pass: ${dateOf(worldTime)}`, { days: n });
  }
  lastDay = d;
}

function onSetting(setting) {
  if ( !recording() ) return;
  if ( setting.key === "campaign-atlas.weather" ) {
    const text = safe(() => ctx.weather()?.text, "");
    if ( text ) record("weather", `🌦 Weather: ${text}`, { to: text });
  }
}

/** "/note something" in chat adds a note to the log (GM or player); nothing is posted. */
function onChatInput(chatLog, message) {
  const m = String(message ?? "").match(/^\/note\s+([\s\S]+)/i);
  if ( !m ) return true;
  const text = m[1].trim();
  if ( !live() ) { ui.notifications.warn("No session is running, so there's no log to add the note to."); return false; }
  if ( isLeadGM() ) addNote(text, game.user);
  // Every other client gets it too, but only GMs act on it: the lead GM records it and each GM is told.
  game.socket.emit(`module.${ID}`, { type: "note", text, userId: game.user.id });
  ui.notifications.info("Noted in the session log. Only the GM sees it.");
  return false;
}

/** Add a note (lead GM records it). */
export function addNote(text, user = game.user) {
  if ( !text?.trim() ) return;
  record("note", text.trim(), { who: user?.name ?? "", gm: !!user?.isGM });
}

export function onSocket(msg) {
  if ( msg?.type !== "note" || !game.user.isGM ) return;
  const user = game.users.get(msg.userId);
  if ( isLeadGM() && !user?.isSelf ) addNote(msg.text, user);
  // Tell the GM someone made a note (players never see each other's notes).
  if ( user && !user.isGM ) notifyGM(user, msg.text);
}

function notifyGM(user, text) {
  const short = String(text).length > 140 ? `${String(text).slice(0, 137)}…` : String(text);
  ui.notifications.info(`📝 ${user.name} added a note to the session log: "${short}"`, { console: false });
}

let hooked = false;
export function registerHooks() {
  if ( hooked ) return;
  hooked = true;
  Hooks.on("createChatMessage", onCreateChatMessage);
  Hooks.on("updateActor", onUpdateActor);
  Hooks.on("updateItem", onUpdateItem);
  Hooks.on("createItem", onCreateItem);
  Hooks.on("updateCombat", onUpdateCombat);
  Hooks.on("deleteCombat", onDeleteCombat);
  Hooks.on("updateWorldTime", onWorldTime);
  Hooks.on("updateSetting", onSetting);
  Hooks.on("chatMessage", onChatInput);
}

/** Record the location changing (called by the Hearth). */
export function locationChanged(from, to) {
  if ( to && to !== from ) record("location", `📍 ${to}`, { from, to });
}

# Campaign Hearth (0.9.0)

The screen every session starts on. A full-screen title card with painted art on one side and the board on the other: the session number, the in-game date, the "Previously on…" recap, and dashboards players can read before play begins. Players stay on it until the GM lets them in.

Standalone. It reads Campaign Ledger, Campaign Atlas and Campaign Professions when they are active.

## Players wait at the Hearth (0.8.0)
- Players join on the Hearth and can't close it: instead of "Enter the world" they see "Waiting for the GM to begin". Refreshing or rejoining puts them back on it. Sheets, the Ledger and the Atlas still open on top.
- **Let players in** (GM, in the bar) closes the Hearth on every player's screen. After that players can open and close it as they like, and anyone who joins late can close it.
- The broadcast button and **Begin session** (with "Open the Hearth for everyone" ticked) bring everyone back and hold them again.
- Letting players in lasts 12 hours. After that whoever joins is held again, so the next session starts here without the GM doing anything, even if players join first. They wait until a GM is on.
- The GM is never held; "Enter the world" closes only the GM's own Hearth.
- Turn it off in Module Settings ("Keep players at the Hearth until the GM lets them in"). While it holds players, it overrides "Open the Hearth when people join" and "Don't open the Hearth for me when I join".
- API: `api.letPlayersIn()`, `api.showEveryone()`, `api.playersHeld()`.

## Look (0.7.0)

The board (top bar, the "Previously on" card since 0.8.1, panels, calendar, threads, stash, the chronicle), the buttons, the calendar and weather editors and the Hearth's dialogs follow the player's look. **The art and the title over it keep the Hearth's own look in any theme.** Each player picks their own look (Custom Sheets: **Your look** in the Game Settings sidebar, or the sheet's settings); a player who hasn't picked one gets D&D Beyond dark. Without Custom Sheets, the campaign's dark look. The buttons, tabs, cards, fields and dialogs come from the shared UI kit (`styles/ui-kit.css`, copied in from `shared-ui` by `Install-Modules.ps1`: don't edit the copy).

## GM tools (0.6.0)
- **Prepare the next session** (pen button in the bar, any time, even while a session runs or before session 1): title, recap or campaign intro, where the party is. Nothing changes for players until **Begin session**, which starts from the draft. Before session 1 the card shows the intro you've drafted, with **Prepare session 1** / **Edit the intro**.
- **See it as a player** (person button): the Hearth as players see it, without GM buttons, hidden panels or hidden recaps. A banner and the same button take you back.
- **Set the date** (pencil next to Date on The world today): day, month, year and time; moves the world clock, so rests, dawn and weather follow.
- **Weather tables** (table button next to Weather): the four seasons' 2d6 tables (Campaign Atlas's RollTables), edited in place: ranges, weather and what it means at the table.
- **Art**: the Art button always shows for the GM; the gallery starts with **Used before**; drop an image file on the art to upload it (into `worlds/<world>/hearth-art`) and use it.
- **Adjust** (next to Art, 0.11.0): drag the picture to move it and scroll (or use the slider) to zoom. **Whole picture** shrinks it until all of it shows; any gap is filled with a blurred copy. Choose whether it sits beside the board or behind everything, and whether the title is at the top or the bottom. It is saved for that picture, wherever it's used, and players see it at once. **Reset** and Save goes back to the automatic placement.
- Pictures with a space in the file name show properly since 0.11.0.
- **Removing art from the picker** (0.11.0): the × on a picture takes it off the list; **Removed** at the bottom puts it back. Files aren't deleted, and sessions that use the picture keep it. Choosing or uploading it again also puts it back.
- **New worlds**: no WoW art or names. The art is a plain backdrop until you choose some, and the first time the GM opens a new world a short setup asks for the calendar's name, the year, how years are written and the moons, and whether to use it as the world calendar. The shipped calendar defaults are plain (Spring..., one moon); the WoW world keeps its own saved calendar.
- **Empty states**: before session 1, with no threads, clocks or rumors, the panels say so instead of disappearing.

## The campaign calendar (0.2.0)
The campaign's own calendar: **12 months of 4 weeks** (7-day weeks, so 28-day months and a 336-day year) in **4 seasons of 3 months**. It is added to dnd5e's calendar list as "Campaign Calendar" and, once chosen, is Foundry's world calendar, so everything follows it: dnd5e's calendar HUD and rests, the Ledger's dates and Dawn, the Atlas's season and weather, and the Hearth.

- **Edit it** from the Calendar panel (GM), or Module Settings → Campaign Hearth → Edit the calendar. Name the calendar, the 4 seasons, the 12 months (each with a one-line description players see), and the 7 weekdays; set the current year and how years are written (`Year {y}`, `{y} AF`…); mark which season gets winter weather; add days of note (festivals, deadlines).
- **Use this calendar** (in the editor) switches dnd5e's calendar setting and reloads everyone. In-world time is unchanged; it is read in the new months. After that, saving the editor updates every screen at once, without a reload.
- Seasons (chosen 15 Nov): **Blooming** (spring), **Highsun** (summer), **Reaping** (autumn), **Longnight** (winter; gets winter weather). Months: Thawmoon, Seedtide, Bloomfall; Sunreach, Dustwind, Emberdusk; Goldfall, Leaffall, Mistwane; Frostfang, Hollowmoon, Wolfmoon. Weekdays Sunsday to Spiritsday; four festivals; the campaign is in Year 32.
- Dates read like "7th of Thawmoon, Year 32"; dnd5e's approximate format reads "Early Thawmoon, blooming".
- The **Calendar panel** shows the month as a 4 × 7 grid with today lit in the season's colour, days of note starred (hover for the note), a year ribbon coloured by season with a marker for today, the next three days of note, and arrows to look at other months.
- The calendar is stored in the world setting `campaign-hearth.calendar`. Module API: `api.calendar.def()`, `today()`, `isActive()`, `isWinter()`, `upcoming(n)`, `edit()`, and since 0.10.0 `isImported()`. `isActive()` is true for an imported calendar too.

## Importing a calendar (0.10.0)
**Import a file** in the calendar editor (or **Import from Fantasy-Calendar** in a new world's setup) reads the JSON file Fantasy-Calendar's Export makes and uses it as the campaign's calendar, with its real month lengths.

- It brings in the months, weekdays, seasons (they can start mid-month), leap years, moons, how years are written, and the events. A window shows what was found, and what couldn't be matched, before anything changes.
- **Events** keep their own rules: every year, every few years, one date, a day of a season, a weekday, a moon phase, several days long. Events that depend on chance, on weeks of the year or on other events are left out, and named.
- **Hidden events** (hidden in the file, or in a hidden category) are left out unless you tick the box. Then only the GM sees them, marked with a crossed-out eye. They are stored in a world setting, which a determined player could read with browser tools.
- **The date** stays where the world clock is, read as the year you give. Tick "Also set today's date" to move the clock to the file's date (ticked already in a world whose clock hasn't moved). Weekdays and moons match the file either way.
- Afterwards the editor shows the imported calendar: rename things, move seasons, add yearly days or single dates, mark days GM only. Month lengths come from the file; to change them, change the file and import it again. **Standard calendar** goes back to 12 months of 28 days.
- Not copied: weather, clock faces, cycles, eras other than the current one's wording, and months that only come in some years (they are counted every year, and the window says so).

## Other calendars
The campaign calendar is optional. If the world uses another one (dnd5e's Harptos or Greyhawk, or a Simple Timekeeping calendar), the Hearth reads it as it is and never changes it: the Calendar panel, the chronicle, the log and **Set the date** follow its months, weeks, leap days and seasons.
- With **Simple Timekeeping**, years match its clock, and its weather and moons show when the Atlas has no weather.
- The first-run setup leaves "Use the campaign calendar" unticked when the world has already chosen a calendar.
- To switch to the campaign calendar later: Module Settings → Campaign Hearth → Edit the calendar.
- The board no longer redraws every time the clock moves, only when the date changes (with the Ledger, whose panel shows the hour, it still does).

## Session 1
Session 1's card reads "The story begins…" instead of "Previously on…", and Begin session 1 asks for the campaign intro (optional). From session 2 on it is the recap.

## Opening it
- It opens for everyone when they join the world. Turn that off for the whole table in Module Settings ("Open the Hearth when people join"), or per browser ("Don't open the Hearth for me when I join").
- The fire button in the token controls reopens it. Foundry ignores toolbar buttons until a scene is active; with no scene, use the keybinding "Open the Hearth" (unbound by default; set it in Configure Controls) or `game.modules.get("campaign-hearth").api.open()`.
- The GM's broadcast button opens it on every connected player's screen and keeps players there (see above).

## GM controls (top bar)
- **Begin session N**: enter a title and the recap (blank lines start new paragraphs), choose whether players see it now or later, and choose whether to open the Hearth for everyone. If you leave the recap blank, Foundry's editor opens so you can write it with formatting and links.
- **Let players in** / **Broadcast**: one button that switches. While players are held it lets them in; after that it brings them back to the Hearth.
- **Eye (Arrange)**: every panel gets an eye button. A hidden panel is dashed and tagged "GM only"; players don't get it at all.
- **Art** (top-left of the art, on hover): a gallery of the art in the campaign modules, or Browse files for anything else. Each session keeps its own art, so older recaps show theirs. Tall art sits in a column beside the board; wide art fills the screen behind it (chosen automatically from the image's shape).
- On the recap: **Edit recap** opens the journal page in Foundry's editor; **Title & date** changes the session's number, title and in-world date (keep it, set it to today, or none); the eye button hides or reveals the recap for players; the bin deletes the session (after asking), and the session count drops back if it was the latest. Renaming the page in the Session Recaps journal ("Session 3: New title") also renames it here.
- Session dates are saved as in-world time and shown in the current calendar, so renamed months show up in old recaps too.
- **Days passed** (0.4.0): from session 2 on, the recap shows how many in-world days the last session covered, e.g. "3 days passed last session · 4th of Thawmoon to 7th of Thawmoon". It counts the days from the previous session's start date to this one's, so time you skip between sessions (downtime) counts too. To change it, set **Days last session** in Title & date: a number replaces the count, 0 hides it, blank goes back to counting. While a session runs past its first day, the title also shows "Day N of this session".
- On **The world today** the GM has two weather buttons: roll today's weather on the season's 2d6 table, or ask a player to roll it (Campaign Atlas 0.9.0).

## Session log, recaps from Obsidian (0.5.0)
- **Begin session** now also asks where the party is and starts a **session log** (tick box, on by default). While it runs the header shows "Recording session N" (GM only) and the bar shows **End session N** instead of Begin.
- The lead GM's client records: combats (party, foes, rounds, who dropped whom and in which round, foes still standing), rolls (who, what, total, natural d20, crits and natural 1s, hit or miss against the target's AC, whispered GM rolls marked GM only), checks and saves, death saves and deaths, items gained by the party or the stash, level-ups, each new day, weather and location changes, and notes. Talk at the table is not recorded.
- **Notes:** anyone types `/note …` in chat, or the GM uses the feather button. Nothing is posted to chat: the writer gets a private "Noted" message and, when a player makes one, every GM gets a notification with the note.
- **End session** asks for closing notes, compares the party, stash, clocks, standing and rumors with the start (XP, levels, coin, items gained and used, clocks moved, factions met, rumors posted) and writes the log as Markdown: into the GM-only **Session Logs** journal, and as `Session N - Log.md` in `worlds/<world>/session-logs`. The recap's **Log** button opens it, saves the file again or downloads it.
- **Recap from Obsidian:** if `session-logs/Session N - Recap.md` exists (front matter `title:` or a `# Title`, then paragraphs; bold, italics and lists work), **Begin session N+1** fills the title and "Previously on…" from it.
- **The next recap, before you begin** (0.11.0): between sessions the GM's board shows what the next session opens with, from the draft or the recap file, marked "Not started yet". Nothing starts and players see no change. While a session runs, the right arrow on the recap leads to the next draft.
- **Resume** (0.11.0): shown after End session. The same session runs again and its log carries on; ending it again rewrites the log with everything in it.
- In the test world, `session-logs` is a Windows junction to the vault's `Sessions/Foundry` folder (`Obsidian/WoW Campaign`), so logs land in Obsidian and recaps written there reach Foundry. The vault's `Sessions/How sessions work.md` explains the routine, `Templates/` has the plan and notes templates, and the project skill `session-recap` writes the recap from the plan, notes and log.
- Players with file-browse permission could find the log files in Foundry's file picker; they include GM-only rolls and notes.

## Where the party is, chronicle, moons (0.5.0)
- **Where** on The world today (GM pencil): free text such as "On the road to Thornhill", or blank for the Atlas region. It shows under the session title, is saved with each session at Begin session, and changes during a session go into the log. Begin session also stamps the Atlas trail for its "Previously on" replay.
- **The chronicle** (timeline button in the bar): every session in order on the campaign calendar with its date, season colour, art, location and the start of its recap, and the days between sessions. Click one to read it. Players see only revealed sessions (and the newest one's number).
- **Moons:** the calendar editor has a Moons section (name, colour, cycle in days, a full moon this year). Defaults: the White Lady, 28 days, full on the 14th of every month; the Blue Child, 37 days. The Calendar panel marks full and new moons on the grid and shows tonight's phase and days to the next full moon.

## Where things are stored
- Recaps are pages of the **Session Recaps** journal (created on the first Begin session), one per session. Players can read revealed ones from the Journal tab too, and the arrows on the recap step back through earlier sessions. A hidden recap is a page with no player permission; while it is hidden, players see the session number but not its title.
- Art, panel visibility, open threads, the party stash and the current session number are one world setting (`campaign-hearth.state`). Only the GM writes it.

## Panels
| Panel | Shows | Needs |
|---|---|---|
| The party | Portrait, class and level, hit points (and temporary), AC, passive Perception, inspiration, exhaustion, lasting failed death saves, conditions, active training with days done. Click a card to open the sheet. Without the Ledger, the GM can choose who's in the party. | The Ledger's active roster, or player-owned characters without it |
| The world today | Date and time, season, weather, the party's region with tier and blight level, known gathering nodes there | Ledger, Atlas |
| Open threads | Goals and leads the GM writes. New ones are hidden from players until you show them; tick them off when done. | — |
| Party stash | A dnd5e Group actor's coin and items, grouped and searchable, plus the party's purses and the charter's larder and vault. "Open stash" opens the group sheet, where players move items and coin. The GM can create the stash in one click (every player owns it). | Professions for charter storage |
| Standing | Party rank with each faction the party has met | Ledger |
| Clocks | Clocks marked visible to players (the GM also sees hidden ones, in purple) | Ledger |
| Rumors | The four newest posted rumors | Ledger |
| The charter | Treasury, arrears, rooms, work underway, threats, and a link to the Charter House. Only once the charter is granted. | Ledger |

Everything redraws live when actors, items, settings or recap pages change.

## Notes
- The stylesheet is added by the script, not module.json: Foundry 14 puts module styles in a low cascade layer, where its own rules for buttons and headings win over a page that styles its own controls. Class names use the `hh-` prefix (the Ledger's Charter House already uses `ch-`).
- The default art, `assets/art/thrall-storm.webp`, is cropped from the Book Port's Thrall art: private use only, like the Book Port.

## Checked in Foundry: holding players (0.8.0, 22 Dec 2026)
Blank test world, Foundry 14.369, only this module on, GM and one player connected at once. The player joined on the Hearth with no exit button; Escape and a scripted close did nothing. Let players in (real click) closed it on the player's screen, and the player could then open and close it. Broadcast and Begin session brought the player back and held them; a refresh kept them there, even with "Don't open the Hearth for me" on. A release 11 hours old still counted, one 13 hours old held the player on joining. Turning the setting off let the player out.

## Checked in Foundry: log, chronicle, moons (0.5.0, 15 Nov 2026)
Real clicks: Where set to "On the road to Thornhill" (header and panel); Begin session 3 filled the title and recap from `Session 2 - Recap.md` written in the vault (bold and italics kept); a combat (gnoll dropped by Krusk in round 1, 3 rounds, one gnoll left standing), attacks with hit against AC, a skill check, an in-character line, loot, a day passing, a note from the feather button; End session 3 with closing notes wrote `Session 3 - Log.md` into the vault. Session 4 showed "coin +12 gp; gained Silk Rope (50 ft.)". The chronicle as GM and player (hidden session 2 left out, "3 days" between 1 and 3), clicking a card opens that recap. Moons: grid marks, tonight's sky for the player, editing the Blue Child's full moon moved it on the grid.
The combat, rolls and loot were made by script, not by playing a fight on a scene. `/note` was checked through Foundry's chat submit function: keystrokes from the test browser don't reach Foundry 14's chat editor.

Notes (15 Nov, GM and player connected at once): a player's `/note` was recorded in the log, nothing was posted to chat, the player got "Noted… Only the GM sees it." and the GM got "📝 Test Player added a note to the session log: …". In-character chat is no longer recorded.

## Checked in Foundry: sessions and weather (0.3.0, 15 Nov 2026, real clicks)
Title & date renamed session 2 and moved its date from "January 7th, 0" to "7th of Thawmoon, Year 32"; a third session was deleted and the count went back to 2. The GM's weather roll made the Blooming table and rolled on it. With the GM and the test player connected at once: Ask a player sent the card to the player only, the player's button rolled 2d6 (6), the GM's client set "Mild and fair (6, Test Player)", and the card changed to "Rolled: 6."

## Checked in Foundry: days passed (0.4.0, 15 Nov 2026, real clicks)
Session 2's recap showed "3 days passed last session · 4th of Thawmoon to 7th of Thawmoon"; after advancing the clock 2 days the title read "Day 3 of this session"; Days last session set to 5 showed "5 days passed last session", and clearing it went back to 3.

## Checked in Foundry: calendar (15 Nov 2026, real clicks)
GM: the editor from the Calendar panel, the year set to 32, Use this calendar (confirm, reload): the date read "7th of Thawmoon, Year 32", spring, today lit on the grid. Renaming a month and the year wording updated the Hearth, Foundry's calendar and the Ledger's date live. Next-month arrow and Back to today. In Frostfang the Atlas rolled winter weather (whiteout, grey and bitter) and spring weather again after. Player: the panel without the edit link.

## Checked in Foundry (15 Nov 2026, test world, real clicks)
GM: create the stash, add and show threads, Begin session 1 and 2 (shown and hidden), Edit recap and save (the board updates), hide and reveal a recap, the arrows between sessions, hiding a panel, the art gallery with tall and wide art, the toolbar button with a scene active.
Player: opens on join, hidden panels and the GM-only clock are absent, no GM controls, a hidden recap shows only the session number, clicking a party card opens the sheet, Enter the world.
Not yet checked: the broadcast reaching a second connected player (needs two clients at once), and the charter panel with a granted charter after the 0.1.0 fixes (it showed correctly in the first render).

# Cauldron

<img src="app/icon.svg" width="72" align="right" alt="">

A local-first meal planner for people who eat roughly the same day most days and want it to hit their nutrient targets while cutting or bulking.

You describe one **base day** (the meals you usually eat, with variations), and Cauldron keeps a **version** of it for each goal (cut and bulk), each with one daily target. Each version is the base day plus a few changes: drop a meal, resize it, add a food. Cauldron totals every nutrient against that version's targets and suggests the smallest set of changes that closes the gaps.

## What it does

- **Day planner**: each version is drawn as blocks over the base day's dashed outline (block height is calories); click a meal to see its ingredients, resize it or drop it, or add a food. An overview shows the versions side by side.
- **Nutrient tracking**: totals for 28 nutrients (macros, fats, fiber, vitamins, minerals, caffeine) against targets, with the range a day can swing across its meal variations. Hover any number to see which meals contribute most.
- **Suggested fixes**: a deterministic solver fits a version to its targets by adding liked foods, shrinking meals or dropping them. It never undoes your own choices, respects per-nutrient tolerances, and is capped by hard upper limits (vitamins A, C, D and E, iron, zinc, calcium, caffeine, protein per kg of body weight) that no suggestion can exceed.
- **Targets**: calorie and macro targets for all three goals from your profile, plus which nutrients may run over and by how much.
- **AI proposals with review**: describe what you want in words and the `claude` CLI maps it to ingredient searches, meals, liked foods or kitchen placements. Ingredient nutrients come from USDA FoodData Central. Everything lands as *proposed* and counts only after you approve it on the Review page.
- **Kitchen**: name the places food lives (pantry, fridge shelves, freezer) and see where each ingredient is kept.
- **Recipes**: a meal can say how it's cooked, on its own page: an ingredient list (every line as written, plus what to buy for it) and free-text sections (instructions, log, storage, notes), with a summary, times and tags. The page is laid out for reading while cooking (`lib/recipe-view.ts`): the summary's bold "serves · times" line as tags, jumps to each part, ingredients by group with amounts in their own column, instructions (or directions, method, steps) as numbered cards headed by their bold opening sentence, times and temperatures and "until …" cues marked, "Issues with last time" first, and the long parts (storage, notes, sources, log) folded. The stored text is untouched; `GET /api/recipes/<id>` adds the same layout as `layout`, which the iPhone and Mac apps draw. The meal's counted ingredients keep the nutrition; the recipe never feeds totals. A recipe is typical when its meal is in the typical day. `npm run import-recipes -- recipes.json` loads recipes from a file (format at the top of `scripts/import-recipes.ts`), each onto the meal of its name, or as a new occasional meal when there is none; re-running replaces them. `/api/recipes` reads and writes them as JSON, with the meal's id.
- **US amounts beside grams**: a weight in grams within 3% of a round US amount shows it in brackets, "454 g (~1 lb)", "85 g (~3 oz)", and for butter "113 g (~1 stick)": in recipe lines, prep steps and the prep guide, the weekly check, shopping quantities and a meal's ingredients on the Day page. The round amounts are 1, 2, 3, 4, 6, 8, 10, 12 and 14 oz, then pounds in quarters to 2, halves to 4, then 5, 6, 8 and 10 (`nearStandard` in `lib/units.ts`). Nothing stored changes: a recipe line (`shown`, `GET /api/recipes/<id>`) and a shopping quantity (`qtyShown`) come a second time with the hint, only when there is one, and a line that already names ounces, pounds or sticks is left as written. Nutrient grams (protein, carbs) get none.
- **Prep**: what's made ahead for the usual meals, worked out from stored data only. Each thing made ahead is a *component* (`lib/components.ts`): its kind (meat, vegetable, starch, sauce, other), how it's made (roast, brown, bake, cook, simmer a grain, mix in a jar, divide into jars), what one serving is made of (ingredients with amounts, in each ingredient's own serving), a fixed batch size or "as much as the days need", servings per jar or container, how long it keeps, whether it freezes, and which meals use it and how many of its servings each takes (`meal_components`). How often each meal is eaten comes from the Day page: each option of the base day can say how many times a week it's eaten (`slot_options.times_per_week`; left empty, an equal share of what its part's other options leave). The week has two prep days (Sunday and Wednesday), but Prep shows one list: each thing once, with how much to have prepped at a time for half a week, grouped by kind; each task says the literal action with amounts (`"Divide 120 g oats and 480 ml oat milk between 2 jars…"`), and which meals it's for and how many servings the week eats. A fixed batch that outlasts its keeping and freezes is frozen in single servings. Nothing on the page is ticked off. (The server still takes ticks from older installed apps: `PUT /api/prep/week` with `{week, keys, done}`, which records frozen batches in `freezer_batches` and thaws in `freezer_draws`.) Each row names the meals it's for on one line ("For Wraps, Tacos and 2 more"; `usedIn`). That standing amount is what half a week eats, taken as the longer cook's 4 days, so it doesn't change with the date and the shorter one is never short; both cooks plan and record that amount. Something that keeps a week or more is made once a week; a fixed batch says how long one batch lasts, and one that freezes says how many servings to keep thawed. A component marked "Keep on hand" (`stocked`, cookie dough in the freezer) is listed under Kept on hand whether or not a meal uses it. Meals of the day with nothing made ahead that take 5 minutes or more are listed under Cooked on the day, each with its time and its recipe or note (`standing.onTheDay`). The tab has a toggle for each of the day's meals (Breakfast, Lunch and so on; all on until turned off, remembered per device): what only meals turned off eat is hidden, and what they share shrinks. What no usual week eats folds under the list whatever is turned off. `GET /api/prep/week` gives the list (`standing`), the next two prep days (`days`) and the day's meals (`slots`), with `?skip=Lunch&skip=Snack` leaving meals out. `GET`/`POST /api/components` and `PUT`/`DELETE /api/components/<id>` read and change components.
- **Prep guide**: under the list (web) and from the Prep screen (iPhone, Mac), every option of the meals turned on (`?skip=` on `GET /api/prep/guide`) with what's made ahead for it and how much of it goes into one serving (in grams when it isn't baked or simmered down), or, when nothing is, how many minutes it takes made on the day (`meals.fresh_minutes`, `fresh_note`). Each component also holds its written steps (one per line), how it goes into a meal on the day (`serve`: reheat, portion) and the kitchen tools it uses; the tools are a list of their own (`equipment`: name, product, owned or not, note), linked from components and meals (`component_tools`, `meal_tools`), and the ones not owned are flagged. A meal with neither a component nor an on-the-day time is listed as missing. `GET /api/prep/guide` gives it all; `PUT /api/prep/meals/<id>` sets `{freshMinutes, freshNote, toolIds}`; `GET`/`POST /api/equipment` and `PUT`/`DELETE /api/equipment/<id>` read and change tools; components take optional `steps`, `serve` and `toolIds` (left out, they stay as stored). Debug builds of the iPhone app open on a screen named at launch (`-screen prep`, `prepMeals`, `prepTools`; with `-open <row or meal name>` and `-recipeAt ingredients` or a section's id, on a recipe), for headless simulator screenshots. On the Mac, ⌘← and ⌘[ go back one screen; ⌘← is left to the cursor while typing in a field.
- **Weekly check** (the usual week): the second view of Shopping on the web, iPhone and Mac (To buy | Weekly check, which says how many are left), everything the usual meals use in a week, added up per ingredient (meal ingredients × times a week; a sauce made at home counts as what it's made of; foods counted cooked show the uncooked weight when the ingredient says how much it shrinks), grouped by aisle like the list, then the kept staples. Each open row has two choices: "Have it" (at home this week; it moves into a folded "Checked this week", where "Not at home" takes it back) and the "Rarely runs out" switch. Nothing is put on the list from a row: the pinned bar says what the pass is, counts what's left ("13 left · 1 at home · 2 already on To buy") and finishes with one action, "Add the other N to To buy", which puts everything still unmarked on the list for its meals in one transaction, with Undo. Then it says "Week of Dec 6 done: added 13 to To buy, 1 at home" with See To buy. Something typed into To buy by name counts as already on it, so the finishing action skips it. An item that rarely runs out comes back in the main list, like any other row, in the week it's due. Ticks are kept per week (its Sunday), so each week starts fresh; "Reset" (a quiet menu under the bar; each choice says how many it changes, asks once and has Undo, and is disabled with nothing to change; `POST {action: "reset", week, what}`) does it by hand: Reset "Have it" (the week's at-home ticks taken back), Check rarely items now (waiting "Rarely runs out" items come into this week, still marked; `check_now`), Start the week over (both) and, set apart, Unmark all rarely (the mark comes off). None touches To buy, and what's on it stays out of the check; the add-item bar shows only on To buy. An ingredient marked "Rarely runs out" (the switch at the end of every row: "Rarely runs out" in words on the web and Mac, the calendar symbol on iPhone; touch and hold or right-click does it too) is checked every 4 weeks (`ingredients.check_every_weeks`) instead of every week. Marking it moves it into a folded "Rarely runs out" group at once (`rarely_from`, the week it was marked), with Undo at the top; it's left out of the week, and out of the answers for all, until 4 weeks after it was marked or last checked, which is the last week it was ticked as at home (`usual_have`, kept per week) or put on the list from the usual week (`usual_added`, gone with the item). Ticking or adding it in the fold brings it back. A To buy item added for an ingredient or a kept staple has the same switch (`rarely` on the item; absent for one typed in by hand), set with `PUT /api/shopping/<id>/rarely {rarely}`. Nothing is marked to start with. `GET /api/shopping/usual` (`rarely`: the ones not due; `toAdd`: how many Add all would add); `PUT` with `{week, ingredientId, have}` ticks one, `{ingredientId, checkEvery}` sets its interval; `POST {action: "addAll", week}` and `{action: "undoAdd", ids}` (Need the other N), `{action: "haveAll", week}` and `{action: "undoHave", week, ticked}` (Have the other N).
- **Undo**: every change can be taken back, from any client. The server keeps a two-week history (`undo_log`, `lib/undo.ts`): while a change runs, temporary triggers copy each row it touches, before and after. Undo puts those rows back only if they still look as the change left them; if something changed them since (another device, Claude), or putting them back would touch other rows (a freezer batch a thaw has drawn from), it refuses and changes nothing. Columns a background lookup fills later (aisle, photo) are not compared. Web: ⌘Z / Ctrl+Z takes back this browser's latest change, ⇧⌘Z / Ctrl+Y redoes it, with a note saying what was undone (typing in a field keeps its own undo). iPhone and Mac: Edit ▸ Undo names each step ("Check Off Milk"); the phone also has an Undo button and shake. The apps send their own key with each change (`Cauldron-Undo` header) and undo with `POST /api/undo {key, redo}`; without a key it takes the newest change of the `Cauldron-Client` header's client. The Undo buttons in notes use the same history.
- **Staples**: things kept in the house that no usual meal accounts for (oils, spices, tinned goods, freezer basics, baking basics, juice and snacks for guests), stored in `staples` (`lib/staples.ts`). Kept ones show in the usual week after the aisles, in their own groups (Pantry, Spices & seasonings, Fridge, Freezer, Baking, For hosting), with the same Have, Need, answers for all and Rarely runs out (`staple_have`, `staple_added`). Suggested ones (status `suggested`, with a reason) wait at the top of "Your staples" (a fold on the web, a sheet on iPhone and Mac, its button saying how many are suggested) to be kept or dropped one at a time or all at once; until kept they never count or get added, and a dropped one stays stored so it isn't suggested again. Add, change and remove them there too. `GET/POST /api/staples` (`{action: "acceptAll" | "dropAll"}` settles suggestions), `PATCH/DELETE /api/staples/<id>`; in the usual week, rows with a `stapleId` tick with `PUT {week, stapleId, have}` and go on the list with `POST {action: "add", stapleId}`. Shopping items link the meals they're for by id (`shopping_item_meals`); other reasons stay words.
- **Supplements**: what you take on a schedule rather than eat in a meal (name, product, how much each time, times a day, breakfast/dinner/bedtime, with food or not, a note) with a status: taking, sometimes, stopped (with a reason) or suggested (an idea to consider, shown tinted). Everything about taking one can be changed in the list itself. The ones being taken add their nutrients to every day, so the Day page's totals and suggested fixes count them, and the Supplements page shows food and supplements together against the upper limits. `/api/supplements` (GET, POST) and `/api/supplements/<id>` (GET, PUT, PATCH with only the fields to change, DELETE) read and write them as JSON. The iPhone app has a native Supplements tab: the ones taken at breakfast, dinner and bedtime, each with its amount, times a day and with food, and a tap to change any of them.
- **Shopping list**: every item grouped by aisle, with check-off and undo. An item can say what it's for (meals, an occasion, any reason), picked from the reasons used so far or typed in new; added without one, it's for the typical meals whose recipe lists it as something to buy. Each reason on the list is a chip above it: switch one off and its items leave this trip, on every client (`PUT /api/shopping/hidden`). To see only one reason's items for a moment, shift+click its chip (Mac app and web page) or long-press it (iPhone): the chip turns solid, the others dim, and nothing is saved or shared with other clients. Shift+click or long-press it again, press Escape, click any chip or "Show all" to go back to what the switches say. Each row is one line: the checkbox, the name with what it's for as a small tag beside it, then the item's photo; the tag opens its reasons, and each tick is saved at once. A tap on a checkbox waits two seconds before it takes effect, so a slip can be tapped back. A new item waits in an Inbox group at the top while its aisle is being found. When an item is added without an aisle, the server asks Claude (the `claude` command, with web search) which aisle it's in at your store and shows it as looking until the answer comes back. Items can carry a photo (of the exact product, say). An item that names a brand gets that product's picture by itself: the server asks Claude to find it on the web. "Find product photo" does the same for any item. An item remembers its aisle and photo the next time it's added; with no aisle known, it goes under a store section guessed from its name (Produce, Dairy & eggs, Pantry and so on, in walking order). A small JSON API (`/api/shopping`) lets other clients, such as a phone or watch app, read and change the same list.

## How it works

```
 browser ──> Next.js App Router (server components + server actions)
                 │
                 ├── lib/queries.ts, lib/resolve.ts ── read and resolve days, versions, meals
                 ├── lib/solver.ts, lib/fixes.ts ───── suggested fixes (pure, deterministic)
                 ├── lib/ai.ts ──> `claude -p` ─────── words -> structured proposals (no arithmetic)
                 ├── lib/usda.ts ──> USDA FoodData Central API
                 └── lib/db.ts ──> node:sqlite (data/cauldron.db)
```

- **One process, one file.** The Next.js server renders every page on the server and writes through server actions straight to a SQLite database via Node's built-in `node:sqlite`. There is no separate API or ORM; the schema and its migrations live in `lib/db.ts`.
- **Arithmetic stays in code.** The AI only turns free text into structured requests over foods you already have. The solver (`lib/solver.ts`) does the maths, and `lib/guardrails.ts` enforces upper limits on anything the solver or a user tolerance could push too high.
- **Human in the loop.** AI output and solver suggestions are stored with status `proposed` and appear on the Review page with a plain-language diff and before/after numbers against targets.
- **Import.** `scripts/import-xlsx.ts` does a one-time, read-only import of a diet spreadsheet (sheets named Foods, Recipes, Meals and Day Comparison) into the database, and refuses to overwrite a database that already has version changes.

## Tech stack

TypeScript, Next.js 16 (App Router, server actions), React 19, SQLite via `node:sqlite`, Node's built-in test runner, ExcelJS (import only), the `claude` CLI (optional, for AI proposals), USDA FoodData Central API.

## Getting started

Requirements:

- Node.js 22.18 or newer (uses the built-in `node:sqlite` module and runs `.ts` files directly with type stripping)
- Optional: the Claude Code CLI (`claude`), logged in, for AI proposals
- Optional: a free [USDA FoodData Central API key](https://fdc.nal.usda.gov/api-key-signup)

```sh
npm install
cp .env.example .env.local   # then fill in USDA_API_KEY
npm run dev                  # http://127.0.0.1:3100
```

The database is created on first run at `data/cauldron.db`. To seed it from a spreadsheet instead of starting empty:

```sh
npm run import -- path/to/diet.xlsx
```

Production build:

```sh
npm run build
npm start                    # http://127.0.0.1:3100
```

Both servers bind to `127.0.0.1` only; there is no authentication, so put it behind a reverse proxy or VPN if you run it on a server. Even there, a page on another site open in a browser that can reach the server could send it a form post, so `proxy.ts` (with `lib/write-guard.ts`) refuses any write whose `Sec-Fetch-Site` says it came from another site, and any API write with a body that isn't `application/json` (a photo upload, `PUT /api/shopping/<id>/photo`, may send the image itself).

### Running on a server

`ops/deploy.sh` runs the tests, copies the code to a Mac you can reach over ssh, builds it there and keeps it running under launchd (`com.cauldron.server`, log `~/Library/Logs/cauldron.log`). It also sets up a tailnet-only `tailscale serve` in front of port 3100, so only your own devices can reach it.

```sh
echo 'CAULDRON_DEPLOY_HOST=my-server' >> .env.local
./ops/deploy.sh
```

The script never copies or changes `data/`. To start the server with your existing data, copy `data/cauldron.db` there once, before the first deploy. After that the server's database is the one to use; a second copy edited elsewhere will drift.

It also installs a nightly backup (`ops/backup.sh`, launchd `com.cauldron.backup`, 3:45am, log `~/Library/Logs/cauldron-backup.log`): a dated, self-contained copy of the database plus the shopping photos in `CAULDRON_BACKUP_DIR`, keeping the newest 30. Run it by hand with `./ops/backup.sh`; to restore, stop the server and copy a dated file over `data/cauldron.db`.

### Phone and watch app

Where this is going: Cauldron should be a native app on desktop (Mac), phone and watch, with the server as the shared store. Today only the shopping list is native; the planner pages are still web-only.

`apple/` holds a small native iPhone app with an Apple Watch app inside it, a client for the shopping list API. The phone talks to the server; the watch gets the list from the phone (WatchConnectivity), so it works anywhere the phone can reach the server and shows the last list it had when it can't. Check-offs made while offline are queued and sent later.

```sh
cd apple
cp .env.example .env   # server URL, Apple team ID, bundle ID prefix
./generate.sh          # needs XcodeGen; writes Cauldron.xcodeproj
```

Then open `Cauldron.xcodeproj` and run the `Cauldron` scheme on a phone that has a paired watch.

The server in `.env` is only used by Release builds on a real device or Mac. Debug builds and every simulator build use `http://127.0.0.1:3112` instead, which is what `scripts/sample-server` serves: a fresh `data/sample.db` with made-up items and supplements, with aisle lookups and product photos turned off. Run it before trying the apps in a simulator. `CAULDRON_URL=...` on the `xcodebuild` command line overrides both. The app's settings sheet can also change the server, and that choice stays in the simulator after reinstalls, so erase a simulator rather than reuse one that was pointed somewhere else. The apps have no iCloud or other sync: they only show what that server sends.

The `CauldronMac` scheme is the Mac app: a sidebar with the native shopping list (the same sync code as the phone) and the planner pages, which are the server's web pages shown inside the app until they get native screens. Build and install it with `scripts/install-mac` (shared-ui's install script; `scripts/build-mac` runs it too). It never quits or replaces a running copy: it stages the new build beside it as `/Applications/.Cauldron.app.staged`, and the running app moves onto it by itself (`apple/Mac/AppUpdate.swift`). In the background it restarts at once, behind the app in front, with the same window, sidebar place, Shopping view, folds and scroll, and the same planner page and scroll. While it's in front and in use, an "Update ready" button in the toolbar restarts it in one click, and it restarts by itself after 90 seconds with nothing touched. It never restarts while a change is unsent, a check-off is in its grace, a request is out, a sheet is open, text is being typed or a planner form has changes; it also swaps on quit and at the next launch. `CAULDRON_APP_DEST` installs somewhere else (a stand-in copy) and `CAULDRON_APP_BUILT` installs an app already built.

### Configuration

| Variable | Purpose | Default |
| --- | --- | --- |
| `USDA_API_KEY` | USDA FoodData Central key for ingredient lookups | `DEMO_KEY` (about 10 requests per hour) |
| `CAULDRON_DB` | SQLite database path; shopping photos go in a folder beside it (`data/cauldron-photos/`) | `data/cauldron.db` |
| `CAULDRON_XLSX` | Spreadsheet `npm run import` reads when no path is given | `data/diet.xlsx` |
| `CAULDRON_DEPLOY_HOST` | ssh host `ops/deploy.sh` deploys to | none (required to deploy) |
| `CAULDRON_SERVE_PORT` | Tailnet HTTPS port `ops/deploy.sh` serves on | `8456` |
| `CAULDRON_AISLE_LOOKUP` | `off` turns off store aisle lookups. They run the `claude` command (Claude Code, signed in on the server) with web search, so they need no API key | on when `claude` is installed |
| `CAULDRON_STORE` | The store aisle lookups search for, e.g. `Example Market, <neighborhood>, <city>` | a typical US grocery store |
| `CAULDRON_PRODUCT_PHOTOS` | `off` turns off product photos. They run the `claude` command with web search, like aisle lookups | on when `claude` is installed |
| `CAULDRON_BACKUP_DIR` | Where `ops/backup.sh` writes the nightly copies | `~/CauldronBackups` |

Next.js reads these from `.env.local`. The import script is plain Node, so pass variables inline there, for example `CAULDRON_DB=data/other.db npm run import -- diet.xlsx`.

## Tests

```sh
npm test
```

Runs Node's built-in test runner over `lib/*.test.ts`: 134 tests across 21 files covering the solver, fixes and proposals, guardrails and tolerances, nutrient totals and contributors, version resolution, day-variation spread, the target calculators, schema migrations and the spreadsheet importer. Each test file uses its own database under `data/`, never `data/cauldron.db`.

## Project layout

```
app/                  Next.js routes, server actions and UI
  days/[id]/          day planner: version blocks, overview, base day, nutrient tables
  meals/ ingredients/ kitchen/ shopping/ targets/ review/
  api/shopping/       JSON API for the shopping list
  actions.ts          every server action (writes)
lib/                  domain logic and data access, with tests alongside (*.test.ts)
  db.ts               schema, migrations, SQLite connection
  solver.ts fixes.ts  suggested fixes
  ai.ts usda.ts       AI proposals and USDA lookups
  recipes.ts          recipes (how a meal is cooked): storage, input checks, which meals a shopping item is for
  shopping.ts         shopping list: grouping by aisle, input checks, storage
  sections.ts         store sections guessed from an item's name, in walking order
apple/                iPhone and Apple Watch client for the shopping list (SwiftUI, XcodeGen)
scripts/
  import-xlsx.ts      one-time spreadsheet import
CLAUDE.md             notes for AI coding assistants working in this repo
```

## License

See [LICENSE](LICENSE).

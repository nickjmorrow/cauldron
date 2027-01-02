import { RETIRED_SECTIONS, SECTIONS } from "./sections.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { installUndo } from "./undo.ts";

const DB_PATH = process.env.CAULDRON_DB ?? "data/cauldron.db";
// Shopping item photos live next to the database, one folder per database file, so tests never share the real one.
export const PHOTOS_DIR = `${DB_PATH.replace(/\.db$/, "")}-photos`;
// Used to average old workout and rest targets when no profile says how many workout days there are.
const DEFAULT_WORKOUT_DAYS = 4;

// proposed = AI or import suggestion waiting for approval; approved counts toward totals.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS ingredients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  serving TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  fdc_id INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved')),
  nutrients TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS meals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  typical_slot TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved'))
);
CREATE TABLE IF NOT EXISTS meal_items (
  meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL,
  PRIMARY KEY (meal_id, ingredient_id)
);
CREATE TABLE IF NOT EXISTS days (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);
-- A day has one version per goal: the base day plus that version's adjustments.
CREATE TABLE IF NOT EXISTS day_versions (
  id INTEGER PRIMARY KEY,
  day_id INTEGER NOT NULL REFERENCES days(id) ON DELETE CASCADE,
  goal TEXT NOT NULL CHECK (goal IN ('cut','bulk')),
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved')),
  UNIQUE (day_id, goal)
);
-- The base day: slots and meals every version starts from. Meals in a slot are variations (same part) or eaten together (different parts).
CREATE TABLE IF NOT EXISTS day_slots (
  id INTEGER PRIMARY KEY,
  day_id INTEGER NOT NULL REFERENCES days(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL
);
-- One option = a recurring meal; several = variations. Exactly one is planned.
CREATE TABLE IF NOT EXISTS slot_options (
  id INTEGER PRIMARY KEY,
  slot_id INTEGER NOT NULL REFERENCES day_slots(id) ON DELETE CASCADE,
  meal_id INTEGER NOT NULL REFERENCES meals(id),
  is_planned INTEGER NOT NULL DEFAULT 0,
  UNIQUE (slot_id, meal_id)
);
-- A version is the base day plus these: drop a base meal, scale one, pick the planned variation, or add a food (an ingredient or a meal) to a slot.
CREATE TABLE IF NOT EXISTS version_adjustments (
  id INTEGER PRIMARY KEY,
  version_id INTEGER NOT NULL REFERENCES day_versions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('remove','scale','plan','add')),
  option_id INTEGER REFERENCES slot_options(id) ON DELETE CASCADE,
  slot_id INTEGER REFERENCES day_slots(id) ON DELETE CASCADE,
  meal_id INTEGER REFERENCES meals(id) ON DELETE CASCADE,
  ingredient_id INTEGER REFERENCES ingredients(id) ON DELETE CASCADE,
  qty REAL,
  factor REAL,
  UNIQUE (version_id, kind, option_id),
  CHECK (
    (kind IN ('remove','plan') AND option_id IS NOT NULL) OR
    (kind = 'scale' AND option_id IS NOT NULL AND factor IS NOT NULL) OR
    (kind = 'add' AND slot_id IS NOT NULL AND qty IS NOT NULL AND ((meal_id IS NULL) != (ingredient_id IS NULL)))
  )
);
-- Foods the user confirmed they like, per kind of meal; the pool fixes and generation add from.
CREATE TABLE IF NOT EXISTS liked_foods (
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  slot_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('proposed','approved')),
  PRIMARY KEY (ingredient_id, slot_name)
);
-- "It's okay to exceed this": allowed only within the health ceiling, see lib/guardrails.ts.
CREATE TABLE IF NOT EXISTS tolerances (
  nutrient TEXT PRIMARY KEY,
  ok_to_exceed INTEGER NOT NULL DEFAULT 1,
  up_to REAL
);
-- Suggested changes to a version, waiting for review. Accepting applies the stored adjustments.
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY,
  version_id INTEGER NOT NULL REFERENCES day_versions(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('fix','generate')),
  adjustments TEXT NOT NULL,
  totals_before TEXT NOT NULL,
  totals_after TEXT NOT NULL,
  base_adjustments TEXT NOT NULL DEFAULT '[]', -- the version's adjustments when this was suggested; accepting is refused if they have changed since
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','dismissed')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS targets (
  nutrient TEXT PRIMARY KEY,
  daily REAL,
  type TEXT CHECK (type IN ('at_least','no_more_than'))
);
-- One row: the body stats and goal the calorie and macro calculators run on.
CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  age INTEGER NOT NULL,
  sex TEXT NOT NULL CHECK (sex IN ('male','female')),
  height_cm REAL NOT NULL,
  weight_kg REAL NOT NULL,
  workout_days INTEGER NOT NULL
);
-- Calories, carbs, protein and fat for each goal; every other target is shared and lives in targets.
CREATE TABLE IF NOT EXISTS goal_targets (
  goal TEXT NOT NULL CHECK (goal IN ('cut','bulk')),
  nutrient TEXT NOT NULL,
  daily REAL,
  PRIMARY KEY (goal, nutrient)
);
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY,
  parent_id INTEGER REFERENCES locations(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ingredient_locations (
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  PRIMARY KEY (ingredient_id, location_id)
);
-- The shopping list. aisle is a number ("4") or a named area ("Produce"). later is no longer used: it became the reason "Later".
-- done_at is when it was checked off; cleared = hidden after the trip but kept, so its aisle is remembered.
CREATE TABLE IF NOT EXISTS shopping_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  qty TEXT NOT NULL DEFAULT '',
  aisle TEXT NOT NULL DEFAULT '',
  later INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  done_at TEXT,
  cleared INTEGER NOT NULL DEFAULT 0,
  photo_type TEXT NOT NULL DEFAULT '', -- the photo's image type; '' = no photo
  photo_at TEXT NOT NULL DEFAULT '',   -- when it was last set, so clients can tell a new photo from a cached one
  aisle_from TEXT NOT NULL DEFAULT '', -- where the aisle came from: 'you', 'remembered', 'store' (looked up), 'guess', or ''
  lookup INTEGER NOT NULL DEFAULT 0,   -- 1 while the store's aisle is being looked up
  meals TEXT NOT NULL DEFAULT '[]'     -- no longer used: what it's for is in shopping_item_meals and reasons
);
-- What a part of a slot is called ("Sauce"): the parts of a slot are eaten together, the meals in a part are swaps.
CREATE TABLE IF NOT EXISTS slot_part_names (
  slot_id INTEGER NOT NULL REFERENCES day_slots(id) ON DELETE CASCADE,
  part INTEGER NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (slot_id, part)
);
-- How a meal is cooked (lib/recipes.ts), next to its summary, serves, times and tags on the meal itself.
-- One line of its ingredient list as written; buy is what to shop for ('' = nothing), group_name a sub-list heading.
CREATE TABLE IF NOT EXISTS meal_lines (
  id INTEGER PRIMARY KEY,
  meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  group_name TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  buy TEXT NOT NULL DEFAULT ''
);
-- The rest of how it's cooked (instructions, log, storage...): a title and a body of Markdown bullets.
CREATE TABLE IF NOT EXISTS meal_sections (
  id INTEGER PRIMARY KEY,
  meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT ''
);
-- Reasons switched off for this trip: their items are hidden. '' = items with no reason.
CREATE TABLE IF NOT EXISTS shopping_hidden (
  reason TEXT PRIMARY KEY
);
-- What each numbered aisle of the store holds ("Pasta, condiments, Mexican and Asian foods"), shown next to its heading.
CREATE TABLE IF NOT EXISTS aisle_contents (
  aisle TEXT PRIMARY KEY,
  holds TEXT NOT NULL
);
-- Pills and powders taken on a schedule rather than eaten in a meal (lib/supplements.ts). amount is how much each time
-- ("2 softgels"), per_day how many times a day, nutrients what a whole day adds (JSON, the same keys as an
-- ingredient's), reason why it was stopped. Only 'taking' counts.
CREATE TABLE IF NOT EXISTS supplements (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  product TEXT NOT NULL DEFAULT '',
  amount TEXT NOT NULL DEFAULT '',
  per_day INTEGER NOT NULL DEFAULT 1,
  time TEXT NOT NULL DEFAULT 'breakfast' CHECK (time IN ('breakfast','dinner','bedtime')),
  with_food INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'taking' CHECK (status IN ('taking','sometimes','stopped','suggested')),
  reason TEXT NOT NULL DEFAULT '',
  nutrients TEXT NOT NULL DEFAULT '{}'
);
-- What's made ahead for a meal and how often (lib/prep.ts). makes is servings in a batch, keeps_days how long a
-- batch stays good (0 = not known), every_days how often it's made.
CREATE TABLE IF NOT EXISTS meal_prep (
  meal_id INTEGER PRIMARY KEY REFERENCES meals(id) ON DELETE CASCADE,
  task TEXT NOT NULL,
  makes REAL NOT NULL,
  keeps_days INTEGER NOT NULL DEFAULT 0,
  every_days INTEGER NOT NULL
);
-- The week's prep tasks ticked off (lib/prep-week.ts): week is the date of that week's Sunday, so a new week starts
-- with nothing ticked. key names the task within the week.
CREATE TABLE IF NOT EXISTS prep_done (
  week TEXT NOT NULL,
  key TEXT NOT NULL,
  PRIMARY KEY (week, key)
);
-- Something made ahead and eaten in typical meals (lib/components.ts): a roast, a sauce, a pot of grain. kind is what
-- it is in a meal, so prep can be grouped by it. method says what's done to make it; the step's words are written
-- from it and the amounts. scales = 1: made in whatever amount the coming days need; 0: the recipe makes a fixed batch
-- of batch_servings. per_container: servings in one jar or container (null = not portioned). makes_ingredient_id:
-- the ingredient this batch is, when meals list it as one ingredient (a sauce): shopping expands it into what it's
-- made of. keeps_days: days it stays good in the fridge (0 = not known). freezes = 1: it's kept in the freezer in
-- portions when a batch outlasts keeps_days. oven_f and minutes come from the recipe when it says. recipe_meal_id: the
-- meal whose recipe holds how it's made, for when that isn't the only meal with a recipe among those it's in.
CREATE TABLE IF NOT EXISTS components (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  kind TEXT NOT NULL CHECK (kind IN ('meat','vegetable','starch','sauce','other')),
  method TEXT NOT NULL CHECK (method IN ('roast','brown','bake','cook','grain','shake_jar','fill_jars')),
  scales INTEGER NOT NULL DEFAULT 1 CHECK (scales IN (0, 1)),
  batch_servings REAL CHECK (batch_servings IS NULL OR batch_servings > 0),
  per_container REAL CHECK (per_container IS NULL OR per_container > 0),
  container TEXT NOT NULL DEFAULT 'container' CHECK (container IN ('jar','container','bag')),
  makes_ingredient_id INTEGER UNIQUE REFERENCES ingredients(id) ON DELETE SET NULL,
  keeps_days INTEGER NOT NULL DEFAULT 0 CHECK (keeps_days BETWEEN 0 AND 365),
  freezes INTEGER NOT NULL DEFAULT 0 CHECK (freezes IN (0, 1)),
  oven_f INTEGER CHECK (oven_f IS NULL OR oven_f BETWEEN 200 AND 550),
  minutes INTEGER CHECK (minutes IS NULL OR minutes BETWEEN 1 AND 600),
  recipe_meal_id INTEGER REFERENCES meals(id) ON DELETE SET NULL,
  CHECK (scales = 1 OR batch_servings IS NOT NULL)
);
-- What one serving of a component is made of: qty in the ingredient's own servings (0.8 of "100 g" = 80 g).
CREATE TABLE IF NOT EXISTS component_ingredients (
  component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
  qty REAL NOT NULL CHECK (qty > 0),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (component_id, ingredient_id)
);
-- Which meals a component is in, and how many of its servings one serving of the meal takes.
CREATE TABLE IF NOT EXISTS meal_components (
  meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  servings REAL NOT NULL DEFAULT 1 CHECK (servings > 0),
  PRIMARY KEY (meal_id, component_id)
);
-- Servings of a component put in the freezer, one row per batch, written when its make step is ticked (and removed
-- when the tick is taken back), so prep only ever thaws what was recorded as frozen. week and key name the ticked
-- step. Servings left are servings minus what freezer_draws took, worked out when read.
CREATE TABLE IF NOT EXISTS freezer_batches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE CASCADE,
  made_on TEXT NOT NULL CHECK (made_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  servings INTEGER NOT NULL CHECK (servings > 0),
  week TEXT NOT NULL,
  key TEXT NOT NULL,
  UNIQUE (week, key)
);
-- Servings a ticked thaw step took out of a batch (one row per batch it drew from), so unticking puts them back.
CREATE TABLE IF NOT EXISTS freezer_draws (
  week TEXT NOT NULL,
  key TEXT NOT NULL,
  batch_id INTEGER NOT NULL REFERENCES freezer_batches(id) ON DELETE CASCADE,
  servings INTEGER NOT NULL CHECK (servings > 0),
  PRIMARY KEY (week, key, batch_id)
);
-- The usual week's ingredients already at home, ticked while walking the fridge (lib/usual-week.ts). week is the
-- date of that week's Sunday, so each week starts with nothing ticked.
CREATE TABLE IF NOT EXISTS usual_have (
  week TEXT NOT NULL,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  PRIMARY KEY (week, ingredient_id)
);
-- A usual-week ingredient put on the shopping list (from the usual week, or any add that names the ingredient), by the
-- week it was added. Together with usual_have it says when each ingredient was last confirmed (at home, or bought), so
-- one checked only every few weeks (ingredients.check_every_weeks) knows when it's due again. Deleting the shopping
-- item takes its row with it, so undoing an add undoes the confirmation.
CREATE TABLE IF NOT EXISTS usual_added (
  item_id INTEGER PRIMARY KEY REFERENCES shopping_items(id) ON DELETE CASCADE,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  week TEXT NOT NULL CHECK (week GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
-- Staples: things kept in the house that no usual meal accounts for (oil, spices, tinned goods, juice for guests),
-- checked in the usual week alongside the meals' ingredients. grp: the group it shows under ("Pantry", "For hosting").
-- buy: what to buy when it's out ("1 bottle"). status: kept (his), suggested (an idea awaiting yes or no; never
-- counted, never added), dropped (said no to; kept so it isn't suggested again). reason: why it was suggested.
CREATE TABLE IF NOT EXISTS staples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  grp TEXT NOT NULL DEFAULT 'Pantry' CHECK (length(trim(grp)) > 0),
  buy TEXT NOT NULL DEFAULT '',
  check_every_weeks INTEGER NOT NULL DEFAULT 1 CHECK (check_every_weeks BETWEEN 1 AND 52),
  status TEXT NOT NULL DEFAULT 'kept' CHECK (status IN ('kept', 'suggested', 'dropped')),
  reason TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS staples_name ON staples (name COLLATE NOCASE);
-- A staple ticked as at home for the week starting on that Sunday, and a staple put on the list from the usual week:
-- together they say when it was last checked, as usual_have and usual_added do for ingredients.
CREATE TABLE IF NOT EXISTS staple_have (
  week TEXT NOT NULL CHECK (week GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  staple_id INTEGER NOT NULL REFERENCES staples(id) ON DELETE CASCADE,
  PRIMARY KEY (week, staple_id)
);
CREATE TABLE IF NOT EXISTS staple_added (
  item_id INTEGER PRIMARY KEY REFERENCES shopping_items(id) ON DELETE CASCADE,
  staple_id INTEGER NOT NULL REFERENCES staples(id) ON DELETE CASCADE,
  week TEXT NOT NULL CHECK (week GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')
);
-- The meals a shopping item is bought for, by id; any other reason ("Later", "a party") is in shopping_items.reasons.
CREATE TABLE IF NOT EXISTS shopping_item_meals (
  item_id INTEGER NOT NULL REFERENCES shopping_items(id) ON DELETE CASCADE,
  meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
  PRIMARY KEY (item_id, meal_id)
);
-- The undo history (lib/undo.ts): each change as the rows it touched, before and after (JSON). client: the browser or
-- app that made it, for the web's ⌘Z; state: done, or undone (can be redone).
CREATE TABLE IF NOT EXISTS undo_log (
  key TEXT PRIMARY KEY,
  client TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL,
  at TEXT NOT NULL,
  rows TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'done' CHECK (state IN ('done', 'undone')),
  undone_at TEXT
);
-- Data moves that have run, so each runs once however often the server starts.
CREATE TABLE IF NOT EXISTS migrations (
  name TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS usda_cache (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL
);
`;

// Columns added after the first release; CREATE TABLE IF NOT EXISTS won't add them to an existing file.
// Days used to carry their own kind, goal and status; each old day becomes a day with one version.
// Version ids reuse the old day ids, so day_slots.day_id values carry straight over as version_id.
// Workout and rest days, and the maintain goal, used to be separate versions with their own targets. Now each goal has one
// version and one daily target: the workout version's changes are kept, rest and maintain versions go (with their
// suggestions), and a workout/rest pair of targets becomes their weekly average over the profile's workout days.
function mergeDayKinds(db: DatabaseSync) {
  if (!(db.prepare("PRAGMA table_info(day_versions)").all() as { name: string }[]).some((c) => c.name === "kind")) return;
  const profile = db.prepare("SELECT workout_days FROM profile WHERE id = 1").get() as { workout_days: number } | undefined;
  const workoutDays = profile?.workout_days ?? DEFAULT_WORKOUT_DAYS;
  const average = `ROUND((workout * ${workoutDays} + rest * ${7 - workoutDays}) / 7.0)`;
  db.exec("BEGIN");
  try {
    // With foreign keys on, these cascade to the versions' adjustments and suggestions.
    db.exec("DELETE FROM day_versions WHERE kind = 'rest' OR goal = 'maintain'");
    db.exec("DELETE FROM goal_targets WHERE goal = 'maintain'");
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  // Rebuilding a table someone references needs foreign keys off, or the drop would cascade.
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec("BEGIN");
  try {
    db.exec(`CREATE TABLE day_versions_new (
      id INTEGER PRIMARY KEY,
      day_id INTEGER NOT NULL REFERENCES days(id) ON DELETE CASCADE,
      goal TEXT NOT NULL CHECK (goal IN ('cut','bulk')),
      status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','approved')),
      UNIQUE (day_id, goal)
    )`);
    db.exec("INSERT INTO day_versions_new (id, day_id, goal, status) SELECT id, day_id, goal, status FROM day_versions");
    db.exec("DROP TABLE day_versions");
    db.exec("ALTER TABLE day_versions_new RENAME TO day_versions");
    db.exec(`CREATE TABLE goal_targets_new (goal TEXT NOT NULL CHECK (goal IN ('cut','bulk')), nutrient TEXT NOT NULL, daily REAL, PRIMARY KEY (goal, nutrient))`);
    db.exec(`INSERT INTO goal_targets_new (goal, nutrient, daily) SELECT goal, nutrient, ${average} FROM goal_targets`);
    db.exec("DROP TABLE goal_targets");
    db.exec("ALTER TABLE goal_targets_new RENAME TO goal_targets");
    db.exec(`UPDATE targets SET daily = ${average} WHERE daily IS NULL AND workout IS NOT NULL AND rest IS NOT NULL`);
    db.exec("ALTER TABLE targets DROP COLUMN workout");
    db.exec("ALTER TABLE targets DROP COLUMN rest");
    const broken = db.prepare("PRAGMA foreign_key_check").all();
    if (broken.length) throw new Error(`merging workout and rest days left ${broken.length} broken references`);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  } finally {
    db.exec("PRAGMA foreign_keys = ON");
  }
}

function migrate(db: DatabaseSync) {
  const columns = db.prepare("PRAGMA table_info(locations)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "position")) {
    db.exec("ALTER TABLE locations ADD COLUMN position INTEGER NOT NULL DEFAULT 0; UPDATE locations SET position = id;");
  }
  const days = db.prepare("PRAGMA table_info(days)").all() as { name: string }[];
  if (!days.some((c) => c.name === "position")) {
    db.exec("ALTER TABLE days ADD COLUMN position INTEGER NOT NULL DEFAULT 0; UPDATE days SET position = id;");
  }
  // Added before the slot moves below, which read it. Options in the same part of a slot are variations; different parts are eaten together.
  const options = db.prepare("PRAGMA table_info(slot_options)").all() as { name: string }[];
  if (!options.some((c) => c.name === "part")) {
    db.exec("ALTER TABLE slot_options ADD COLUMN part INTEGER NOT NULL DEFAULT 0;");
  }
  mergeDayKinds(db);
  const proposals = db.prepare("PRAGMA table_info(proposals)").all() as { name: string }[];
  if (!proposals.some((c) => c.name === "base_adjustments")) db.exec("ALTER TABLE proposals ADD COLUMN base_adjustments TEXT NOT NULL DEFAULT '[]'");
  const profile = db.prepare("PRAGMA table_info(profile)").all() as { name: string }[];
  if (profile.some((c) => c.name === "activity")) db.exec("ALTER TABLE profile DROP COLUMN activity;");
  if (profile.some((c) => c.name === "goal")) db.exec("ALTER TABLE profile DROP COLUMN goal;");
  const ingredients = db.prepare("PRAGMA table_info(ingredients)").all() as { name: string }[];
  if (ingredients.some((c) => c.name === "contains_dairy")) db.exec("ALTER TABLE ingredients DROP COLUMN contains_dairy;");
  if (!ingredients.some((c) => c.name === "category")) db.exec("ALTER TABLE ingredients ADD COLUMN category TEXT NOT NULL DEFAULT '';");
  // Where it's found in the store: an aisle number, a named area, or '' (then its category says, when it can).
  if (!ingredients.some((c) => c.name === "aisle")) db.exec("ALTER TABLE ingredients ADD COLUMN aisle TEXT NOT NULL DEFAULT '';");
  // 1 = cooked now and then, outside the typical day (cookies, a stew), so its ingredients still count as in use.
  const meals = db.prepare("PRAGMA table_info(meals)").all() as { name: string }[];
  if (!meals.some((c) => c.name === "occasional")) db.exec("ALTER TABLE meals ADD COLUMN occasional INTEGER NOT NULL DEFAULT 0;");
  // How it's cooked, in a few words; tags is a JSON list of words. The ingredient lines and sections are in their own tables.
  if (!meals.some((c) => c.name === "summary")) {
    db.exec(`ALTER TABLE meals ADD COLUMN summary TEXT NOT NULL DEFAULT '';
      ALTER TABLE meals ADD COLUMN serves TEXT NOT NULL DEFAULT '';
      ALTER TABLE meals ADD COLUMN active_time TEXT NOT NULL DEFAULT '';
      ALTER TABLE meals ADD COLUMN total_time TEXT NOT NULL DEFAULT '';
      ALTER TABLE meals ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';`);
  }
  mergeRecipes(db);
  const shoppingColumns = db.prepare("PRAGMA table_info(shopping_items)").all() as { name: string }[];
  if (!shoppingColumns.some((c) => c.name === "photo_type")) {
    db.exec("ALTER TABLE shopping_items ADD COLUMN photo_type TEXT NOT NULL DEFAULT ''; ALTER TABLE shopping_items ADD COLUMN photo_at TEXT NOT NULL DEFAULT '';");
  }
  // Shopping item ids must never be reused: the phone and watch apps may still hold a change for a deleted item.
  const shopping = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'shopping_items'").get() as { sql: string };
  if (!shopping.sql.includes("AUTOINCREMENT")) {
    db.exec("BEGIN");
    try {
      db.exec("ALTER TABLE shopping_items RENAME TO shopping_items_old");
      db.exec(SCHEMA); // recreates shopping_items with AUTOINCREMENT; every other table already exists
      const old = (db.prepare("PRAGMA table_info(shopping_items_old)").all() as { name: string }[]).map((c) => c.name).join(", ");
      db.exec(`INSERT INTO shopping_items (${old}) SELECT ${old} FROM shopping_items_old`);
      db.exec("DROP TABLE shopping_items_old");
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  const shoppingNow = db.prepare("PRAGMA table_info(shopping_items)").all() as { name: string }[];
  if (!shoppingNow.some((c) => c.name === "aisle_from")) {
    db.exec(`ALTER TABLE shopping_items ADD COLUMN aisle_from TEXT NOT NULL DEFAULT '';
      ALTER TABLE shopping_items ADD COLUMN lookup INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE shopping_items ADD COLUMN meals TEXT NOT NULL DEFAULT '[]';
      UPDATE shopping_items SET aisle_from = 'you' WHERE aisle != '';`);
    // Sections filled in by name before lookups existed are guesses, which a store lookup may replace.
    const sections = SECTIONS.map((s) => `'${s.replace(/'/g, "''")}'`).join(", ");
    db.exec(`UPDATE shopping_items SET aisle_from = 'guess' WHERE aisle IN (${sections})`);
  }
  migrateLater(db);
  migrateSupplements(db);
  // Made-up areas ("Pantry", "Household"...) aren't places in the store: those items have no aisle until one is known.
  const retired = RETIRED_SECTIONS.map((s) => `'${s.replace(/'/g, "''")}'`).join(", ");
  db.exec(`UPDATE shopping_items SET aisle = '', aisle_from = 'guess' WHERE aisle IN (${retired}) AND aisle_from != 'you'`);
  const placements = db.prepare("PRAGMA table_info(ingredient_locations)").all() as { name: string }[];
  if (!placements.some((c) => c.name === "status")) {
    db.exec("ALTER TABLE ingredient_locations ADD COLUMN status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('proposed','approved'));");
  }
  // How many times a week an option of the base day is eaten (lib/week.ts). NULL = an equal share of the days the
  // part's other options leave, which is how every option was counted before this column.
  if (!(db.prepare("PRAGMA table_info(slot_options)").all() as { name: string }[]).some((c) => c.name === "times_per_week")) {
    db.exec("ALTER TABLE slot_options ADD COLUMN times_per_week REAL CHECK (times_per_week IS NULL OR (times_per_week >= 0 AND times_per_week <= 21));");
  }
  // shop_name: what it's called on a shopping list ("Chicken thighs", not "Chicken Thigh, Meat Only, Cooked").
  // raw_per_cooked: grams bought and handled raw per gram eaten cooked, for foods counted cooked (1.3 for chicken).
  const ingredientsNow = db.prepare("PRAGMA table_info(ingredients)").all() as { name: string }[];
  if (!ingredientsNow.some((c) => c.name === "shop_name")) {
    db.exec(`ALTER TABLE ingredients ADD COLUMN shop_name TEXT NOT NULL DEFAULT '';
      ALTER TABLE ingredients ADD COLUMN raw_per_cooked REAL CHECK (raw_per_cooked IS NULL OR raw_per_cooked > 0);`);
  }
  // bought: 0 for what comes from the tap rather than a shop (water), so the usual week leaves it off.
  if (!(db.prepare("PRAGMA table_info(ingredients)").all() as { name: string }[]).some((c) => c.name === "bought")) {
    db.exec("ALTER TABLE ingredients ADD COLUMN bought INTEGER NOT NULL DEFAULT 1 CHECK (bought IN (0, 1));");
  }
  // check_every_weeks: how often the usual week asks about an ingredient. 1 = every week; more for what rarely runs
  // out (oil, salt, spices), which then shows only once that many weeks have passed since it was last confirmed.
  if (!(db.prepare("PRAGMA table_info(ingredients)").all() as { name: string }[]).some((c) => c.name === "check_every_weeks")) {
    db.exec("ALTER TABLE ingredients ADD COLUMN check_every_weeks INTEGER NOT NULL DEFAULT 1 CHECK (check_every_weeks BETWEEN 1 AND 52);");
  }
  // rarely_from: the week an ingredient or staple was marked "Rarely runs out", so it waits from then (in the
  // usual week's fold) even with no check yet; cleared when it's ticked as at home or added again (lib/usual-week.ts).
  for (const table of ["ingredients", "staples"]) {
    if (!(db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "rarely_from")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN rarely_from TEXT CHECK (rarely_from GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');`);
    }
  }
  // check_now: the week "Check rarely items now" brought a waiting "Rarely runs out" item back into the weekly check;
  // it's due that week only, keeping its mark (lib/usual-week.ts).
  for (const table of ["ingredients", "staples"]) {
    if (!(db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "check_now")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN check_now TEXT CHECK (check_now GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');`);
    }
  }
  // recipe_meal_id: the meal whose recipe says how a component is made, so a prep step can open it (lib/components.ts).
  if (!(db.prepare("PRAGMA table_info(components)").all() as { name: string }[]).some((c) => c.name === "recipe_meal_id")) {
    db.exec("ALTER TABLE components ADD COLUMN recipe_meal_id INTEGER REFERENCES meals(id) ON DELETE SET NULL;");
  }
  // The prep guide (lib/prep-guide.ts): a component's written steps (one per line) and how it goes into a meal on
  // the day (serve); a meal made on the day with nothing made ahead for it (fresh_minutes, fresh_note); the kitchen
  // tools (equipment) and which ones each component and each meal uses.
  if (!(db.prepare("PRAGMA table_info(components)").all() as { name: string }[]).some((c) => c.name === "steps")) {
    db.exec(`ALTER TABLE components ADD COLUMN steps TEXT NOT NULL DEFAULT '';
      ALTER TABLE components ADD COLUMN serve TEXT NOT NULL DEFAULT '';`);
  }
  if (!(db.prepare("PRAGMA table_info(meals)").all() as { name: string }[]).some((c) => c.name === "fresh_minutes")) {
    db.exec(`ALTER TABLE meals ADD COLUMN fresh_minutes INTEGER CHECK (fresh_minutes IS NULL OR fresh_minutes BETWEEN 0 AND 600);
      ALTER TABLE meals ADD COLUMN fresh_note TEXT NOT NULL DEFAULT '';`);
  }
  // stocked = 1: kept on hand whether or not a meal of the usual week eats it (cookie dough in the freezer), so Prep
  // always lists it.
  if (!(db.prepare("PRAGMA table_info(components)").all() as { name: string }[]).some((c) => c.name === "stocked")) {
    db.exec("ALTER TABLE components ADD COLUMN stocked INTEGER NOT NULL DEFAULT 0 CHECK (stocked IN (0, 1));");
  }
  db.exec(`CREATE TABLE IF NOT EXISTS equipment (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      product TEXT NOT NULL DEFAULT '',
      owned INTEGER NOT NULL DEFAULT 1 CHECK (owned IN (0, 1)),
      note TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS component_tools (
      component_id INTEGER NOT NULL REFERENCES components(id) ON DELETE CASCADE,
      equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
      PRIMARY KEY (component_id, equipment_id)
    );
    CREATE TABLE IF NOT EXISTS meal_tools (
      meal_id INTEGER NOT NULL REFERENCES meals(id) ON DELETE CASCADE,
      equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
      PRIMARY KEY (meal_id, equipment_id)
    );`);
  // reasons: what an item is for besides meals (JSON list of words). ingredient_id: the ingredient it was added for
  // from the usual week, so the usual week can tell it's on the list.
  const shoppingLater = db.prepare("PRAGMA table_info(shopping_items)").all() as { name: string }[];
  if (!shoppingLater.some((c) => c.name === "reasons")) {
    db.exec(`ALTER TABLE shopping_items ADD COLUMN reasons TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE shopping_items ADD COLUMN ingredient_id INTEGER REFERENCES ingredients(id) ON DELETE SET NULL;`);
  }
  migrateShoppingMealIds(db);
}

// A shopping item's reasons used to be names only (the meals column). A name that is a meal's becomes a link to
// that meal by id; any other stays a reason in words. Runs once; the old column is left as it was.
export function migrateShoppingMealIds(db: DatabaseSync): { unmatched: string[] } {
  if (db.prepare("SELECT 1 FROM migrations WHERE name = 'shopping-meal-ids'").get()) return { unmatched: [] };
  const meals = new Map((db.prepare("SELECT id, name FROM meals").all() as { id: number; name: string }[]).map((m) => [m.name.toLowerCase(), m.id]));
  const unmatched = new Set<string>();
  db.exec("BEGIN");
  try {
    for (const item of db.prepare("SELECT id, meals FROM shopping_items").all() as { id: number; meals: string }[]) {
      const others: string[] = [];
      for (const name of JSON.parse(item.meals) as string[]) {
        const meal = meals.get(name.toLowerCase());
        if (meal) db.prepare("INSERT OR IGNORE INTO shopping_item_meals (item_id, meal_id) VALUES (?, ?)").run(item.id, meal);
        else {
          others.push(name);
          unmatched.add(name);
        }
      }
      db.prepare("UPDATE shopping_items SET reasons = ? WHERE id = ?").run(JSON.stringify(others), item.id);
    }
    db.prepare("INSERT INTO migrations (name) VALUES ('shopping-meal-ids')").run();
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return { unmatched: [...unmatched].sort() };
}

// The supplements table has been reshaped twice (a 'suggested' status; then meal-named times, times a day, with food
// and a reason), and SQLite can't change a CHECK in place: an older table is rebuilt, its clock times renamed.
export function migrateSupplements(db: DatabaseSync): void {
  const supplements = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'supplements'").get() as { sql: string };
  if (supplements.sql.includes("'breakfast'")) return;
  db.exec("BEGIN");
  try {
    db.exec("ALTER TABLE supplements RENAME TO supplements_old");
    db.exec(SCHEMA); // recreates supplements in its new shape; every other table already exists
    db.exec(`INSERT INTO supplements (id, name, product, amount, time, note, status, nutrients)
      SELECT id, name, product, amount, CASE time WHEN 'morning' THEN 'breakfast' WHEN 'bedtime' THEN 'bedtime' ELSE 'dinner' END, note, status, nutrients
      FROM supplements_old`);
    db.exec("DROP TABLE supplements_old");
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// "Later" used to be a switch on the item; it's now a reason like any other, hidden until it's switched on.
export function migrateLater(db: DatabaseSync): void {
  const later = db.prepare("SELECT id, meals FROM shopping_items WHERE later = 1").all() as { id: number; meals: string }[];
  const hasReasons = (db.prepare("PRAGMA table_info(shopping_items)").all() as { name: string }[]).some((c) => c.name === "reasons");
  for (const row of later) {
    const meals = [...new Set([...(JSON.parse(row.meals) as string[]), "Later"])];
    db.prepare("UPDATE shopping_items SET meals = ?, later = 0 WHERE id = ?").run(JSON.stringify(meals), row.id);
    if (hasReasons)
      db.prepare(
        "UPDATE shopping_items SET reasons = json_insert(reasons, '$[#]', 'Later') WHERE id = ? AND NOT EXISTS (SELECT 1 FROM json_each(reasons) WHERE value = 'Later')",
      ).run(row.id);
  }
  if (later.length > 0) db.prepare("INSERT OR IGNORE INTO shopping_hidden (reason) VALUES ('Later')").run();
}

// Recipes used to be their own thing, linked to the meals they make. A recipe is now the cooking half of a meal:
// its text moves onto its meal (onto each of them, when it had several). A recipe with no meal joins the meal of the
// same name, or becomes a new occasional meal. [[links]] and shopping reasons that named a recipe follow it to its meal.
export function mergeRecipes(db: DatabaseSync): void {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'recipes'").get()) return;
  type Old = { id: number; name: string; summary: string; serves: string; active_time: string; total_time: string; tags: string };
  const HEAD = ["summary", "serves", "active_time", "total_time"] as const;
  db.exec("BEGIN");
  try {
    const mealsOf = new Map<string, string[]>(); // lower-cased recipe name -> the meals it became
    for (const recipe of db.prepare("SELECT * FROM recipes ORDER BY id").all() as unknown as Old[]) {
      let mealIds = (db.prepare("SELECT meal_id FROM meal_recipes WHERE recipe_id = ? ORDER BY meal_id").all(recipe.id) as { meal_id: number }[]).map((r) => r.meal_id);
      if (mealIds.length === 0) {
        const same = db.prepare("SELECT id FROM meals WHERE name = ? COLLATE NOCASE").get(recipe.name) as { id: number } | undefined;
        mealIds = [same?.id ?? Number(db.prepare("INSERT INTO meals (name, status, occasional) VALUES (?, 'approved', 1)").run(recipe.name).lastInsertRowid)];
      }
      for (const mealId of mealIds) {
        // A meal that already took another recipe keeps its own words; this one's lines and sections go after them.
        const meal = db.prepare("SELECT name, summary, serves, active_time, total_time, tags FROM meals WHERE id = ?").get(mealId) as unknown as Old;
        const head = HEAD.map((field) => meal[field] || recipe[field]);
        const tags = [...new Set([...(JSON.parse(meal.tags) as string[]), ...(JSON.parse(recipe.tags) as string[])])];
        db.prepare("UPDATE meals SET summary = ?, serves = ?, active_time = ?, total_time = ?, tags = ? WHERE id = ?").run(...head, JSON.stringify(tags), mealId);
        for (const [to, from] of [
          ["meal_lines", "recipe_ingredients"],
          ["meal_sections", "recipe_sections"],
        ]) {
          const columns = to === "meal_lines" ? "group_name, text, buy" : "title, body";
          const after = (db.prepare(`SELECT COUNT(*) AS n FROM ${to} WHERE meal_id = ?`).get(mealId) as { n: number }).n;
          db.prepare(`INSERT INTO ${to} (meal_id, position, ${columns}) SELECT ?, ? + position, ${columns} FROM ${from} WHERE recipe_id = ? ORDER BY position`).run(
            mealId,
            after,
            recipe.id,
          );
        }
        mealsOf.set(recipe.name.toLowerCase(), [...(mealsOf.get(recipe.name.toLowerCase()) ?? []), meal.name]);
      }
    }
    // A link can only go to one page, so a recipe that became several meals keeps its old name as plain text.
    const relink = (text: string) =>
      text.replace(/\[\[([^\]]+)\]\]/g, (whole, name: string) => {
        const meals = mealsOf.get(name.trim().toLowerCase());
        return meals?.length === 1 ? `[[${meals[0]}]]` : whole;
      });
    for (const [table, column] of [
      ["meals", "summary"],
      ["meal_lines", "text"],
      ["meal_sections", "body"],
    ]) {
      for (const row of db.prepare(`SELECT id, ${column} AS text FROM ${table} WHERE ${column} LIKE '%[[%'`).all() as { id: number; text: string }[]) {
        const text = relink(row.text);
        if (text !== row.text) db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).run(text, row.id);
      }
    }
    for (const item of db.prepare("SELECT id, meals FROM shopping_items WHERE meals != '[]'").all() as { id: number; meals: string }[]) {
      const reasons = [...new Set((JSON.parse(item.meals) as string[]).flatMap((reason) => mealsOf.get(reason.toLowerCase()) ?? [reason]))];
      if (JSON.stringify(reasons) !== item.meals) db.prepare("UPDATE shopping_items SET meals = ? WHERE id = ?").run(JSON.stringify(reasons), item.id);
    }
    for (const { reason } of db.prepare("SELECT reason FROM shopping_hidden").all() as { reason: string }[]) {
      const meals = mealsOf.get(reason.toLowerCase());
      if (!meals) continue;
      db.prepare("DELETE FROM shopping_hidden WHERE reason = ?").run(reason);
      for (const meal of meals) db.prepare("INSERT OR IGNORE INTO shopping_hidden (reason) VALUES (?)").run(meal);
    }
    for (const table of ["meal_recipes", "recipe_ingredients", "recipe_sections", "recipes"]) db.exec(`DROP TABLE ${table}`);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

let db: DatabaseSync | undefined;

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync("data", { recursive: true });
  const opened = new DatabaseSync(DB_PATH);
  try {
    opened.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    opened.exec(SCHEMA);
    migrate(opened);
    installUndo(opened);
  } catch (e) {
    opened.close(); // not cached, so the next call retries instead of serving a half-migrated file
    throw e;
  }
  db = opened;
  return db;
}

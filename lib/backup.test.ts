import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// ops/backup.sh runs nightly with no one watching. A failed run must say so: in its log (stderr), and through the
// heartbeat command named by CAULDRON_HEARTBEAT when one is set, with the exit status. It runs from a copy in a
// scratch folder, so no .env.local of the checkout's is read.
const tools = ["/bin/zsh", "/usr/bin/sqlite3", "/usr/bin/python3"].every(existsSync);

function run(db: string | null, settings = "") {
  const root = mkdtempSync(join(tmpdir(), "cauldron-backup-"));
  mkdirSync(join(root, "ops"));
  copyFileSync(new URL("../ops/backup.sh", import.meta.url), join(root, "ops/backup.sh"));
  if (settings) writeFileSync(join(root, ".env.production.local"), settings);
  // A stand-in heartbeat: writes its arguments to a file.
  const beats = join(root, "beats.txt");
  const heartbeat = join(root, "heartbeat.py");
  writeFileSync(heartbeat, `import sys\nopen(${JSON.stringify(beats)}, "a").write(" ".join(sys.argv[1:]) + "\\n")\n`);
  let path = join(root, "missing.db");
  if (db !== null) {
    path = join(root, "test.db");
    spawnSync("/usr/bin/sqlite3", [path, db]);
  }
  const result = spawnSync("/bin/zsh", [join(root, "ops/backup.sh")], {
    env: { PATH: "/usr/bin:/bin", HOME: root, CAULDRON_DB: path, CAULDRON_BACKUP_DIR: join(root, "out"), CAULDRON_HEARTBEAT: heartbeat, NODE_ENV: "test" },
    encoding: "utf8",
  });
  const beat = existsSync(beats) ? readFileSync(beats, "utf8").trim() : "";
  rmSync(root, { recursive: true, force: true });
  return { status: result.status, stderr: result.stderr, stdout: result.stdout, beat };
}

test("a backup that works beats ok", { skip: !tools }, () => {
  const r = run("CREATE TABLE shopping_items (id INTEGER); INSERT INTO shopping_items VALUES (1);");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /backed up to .*\(1 shopping items\)/);
  assert.equal(r.beat, "cauldron-backup 0 24");
});

test("a backup that fails says so in its log and in its heartbeat, and exits non-zero", { skip: !tools }, () => {
  const r = run(null);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /backup FAILED \(exit \d+\) while finding the database/);
  assert.match(r.beat, /^cauldron-backup [1-9]\d* 24 failed while finding the database$/);
});

test("settings the shell can't read are a failure too", { skip: !tools }, () => {
  const r = run("CREATE TABLE shopping_items (id INTEGER);", "VALUE=(unclosed\n");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /backup FAILED \(exit \d+\) while reading the settings/);
  assert.match(r.beat, /^cauldron-backup [1-9]\d* 24 failed while reading the settings$/);
});

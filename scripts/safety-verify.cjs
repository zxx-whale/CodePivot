const { DatabaseSync } = require("node:sqlite");
const assert = require("node:assert/strict");
const a = new DatabaseSync(process.argv[2], { readOnly: true }),
  b = new DatabaseSync(process.argv[3], { readOnly: true });
assert.equal(b.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
assert.equal(b.prepare("PRAGMA user_version").get().user_version, 4);
for (const table of [
  "settings",
  "resources",
  "entries",
  "documents",
  "sqlite_sequence",
]) {
  assert.deepEqual(
    b.prepare("SELECT * FROM " + table + " ORDER BY rowid").all(),
    a.prepare("SELECT * FROM " + table + " ORDER BY rowid").all(),
  );
}
const rows = b
  .prepare("SELECT payload FROM entries WHERE kind=?")
  .all("workspace");
assert.equal(rows.length, 4);
assert.equal(
  b
    .prepare("SELECT count(*) AS n FROM documents WHERE documents MATCH ?")
    .get('"synthetic"').n,
  1,
);
for (const r of rows) {
  const s = JSON.parse(Buffer.from(r.payload).toString());
  assert.equal(Array.isArray(s) ? s.length : s.items.length, 0);
}
a.close();
b.close();

const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const db = new DatabaseSync(process.argv[2]);
for (const n of ["001", "002", "003"])
  db.exec(fs.readFileSync("src-tauri/migrations/" + n + ".sql", "utf8"));
const base = {
  kind: "web",
  title: "合成删除入口",
  target: "https://example.org",
  tags: "保留字段",
};
db.prepare("INSERT INTO resources(id,payload) VALUES(?,?)").run(
  1,
  JSON.stringify(base),
);
db.prepare("INSERT INTO resources(id,payload) VALUES(?,?)").run(
  2,
  JSON.stringify({
    ...base,
    kind: "file",
    title: "合成缺失文件",
    target: "F:\\CodePivot-missing-fixture.txt",
  }),
);
const insert = db.prepare(
  "INSERT INTO entries(name,kind,payload) VALUES(?,?,?)",
);
const snap = (id) => ({
  version: 1,
  items: [
    {
      key: "fixture",
      enabled: true,
      resourceId: id,
      exe: "",
      title: "合成标题",
      args: [],
      cwd: "",
      behavior: "moveExisting",
      timeoutMs: 1000,
      layout: null,
    },
  ],
  timeoutMs: 10000,
  updatedAt: 1,
  confirmedPlan: null,
});
for (const [name, value] of [
  ["合成旧清单", [1]],
  ["合成快照", snap(1)],
  ["合成失效清单", [999]],
  ["合成失效快照", snap(999)],
])
  insert.run(name, "workspace", Buffer.from(JSON.stringify(value)));
insert.run("合成普通条目", "snippet", Buffer.from("synthetic-body"));
db.prepare("INSERT INTO documents(path,body) VALUES(?,?)").run(
  "synthetic.md",
  "synthetic indexed text",
);
db.close();

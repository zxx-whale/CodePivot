import { expect, test } from "vitest";
import { fresh } from "./catalog";
import { commandResults, resourceActions } from "./commands";

const item = (id: number, title: string) => ({
  ...fresh("file"),
  id,
  title,
  target: `C:\\测试\\${id}.txt`,
});

test("名称强匹配始终高于高频收藏的路径和备注匹配", () => {
  const weak = {
    ...item(1, "其他"),
    target: "C:\\笔记",
    note: "笔记",
    favorite: true,
    uses: Number.MAX_SAFE_INTEGER,
  };
  const rows = commandResults(
    [weak, item(2, "我的笔记"), item(3, "笔记本"), item(4, "笔记")],
    [],
    "笔记",
  );
  expect(rows.map((row) => row.title)).toEqual([
    "笔记",
    "笔记本",
    "我的笔记",
    "其他",
  ]);
});

test("同等级匹配再按收藏、次数和最近使用排序", () => {
  const rows = commandResults(
    [
      { ...item(1, "资料一"), uses: 200 },
      { ...item(2, "资料二"), favorite: true },
      { ...item(3, "资料三"), uses: 200, lastUsedAt: 500 },
    ],
    [],
    "资料",
  );
  expect(
    rows.filter((row) => row.type === "resource").map((row) => row.title),
  ).toEqual(["资料二", "资料三", "资料一"]);
});

test("资源搜索覆盖首字母、别名、标签、备注、分类、网址和路径", () => {
  const value = {
    ...item(1, "文档"),
    initials: "wd",
    aliases: "manual",
    tags: "学习",
    note: "备忘",
    category: "课程",
    subcategory: "物理",
    site: "https://example.test/guide",
  };
  for (const query of [
    "WD",
    "manual",
    "学习",
    "备忘",
    "课程",
    "物理",
    "example.test",
    "测试",
  ])
    expect(
      commandResults([value], [], query).some((row) => row.type === "resource"),
    ).toBe(true);
});

test("场景仅搜索名称和引用资源名称，忽略窗口标题及其他快照字段", () => {
  const scene = {
    id: 1,
    name: "学习桌面",
    ids: [1, 999],
    windowTitle: "私有标题",
    target: "隐藏路径",
  };
  expect(commandResults([item(1, "课件")], [scene], "学习桌面")[0].type).toBe(
    "scene",
  );
  expect(
    commandResults([item(1, "课件")], [scene], "课件").some(
      (row) => row.type === "scene",
    ),
  ).toBe(true);
  expect(commandResults([], [scene], "私有标题")).toEqual([]);
  expect(commandResults([], [scene], "隐藏路径")).toEqual([]);
});

test("> 模式仅返回页面和命令，并支持空格、拼音提示词及已选类型", () => {
  const rows = commandResults(
    [item(1, "设置")],
    [{ id: 1, name: "设置", ids: [] }],
    "  > 设置",
    "file",
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ type: "command", title: "设置" });
  expect(commandResults([], [], ">sz")[0].title).toBe("设置");
  expect(commandResults([], [], ">磁盘")[0].title).toBe("磁盘与清理");
  expect(commandResults([], [], ">")).toHaveLength(10);
});

test("类型筛选、无结果和 60 条上限", () => {
  const entries = Array.from({ length: 70 }, (_, id) => item(id, `匹配 ${id}`));
  expect(commandResults(entries, [], "匹配")).toHaveLength(60);
  expect(commandResults(entries, [], "", "web")).toEqual([]);
  expect(commandResults(entries, [], "不存在")).toEqual([]);
});

test("保留名称跨字模糊匹配，排在普通文本命中之后", () => {
  const rows = commandResults(
    [item(1, "代码工作台"), { ...item(2, "其他"), note: "码台" }],
    [],
    "码台",
  );
  expect(rows.map((row) => row.title)).toEqual(["其他", "代码工作台"]);
});

test("动作根据资源类型与配置显示", () => {
  const ids = (value: ReturnType<typeof fresh>) =>
    resourceActions(value).map((action) => action.id);
  expect(ids(fresh("web"))).toEqual([
    "open",
    "copy",
    "favorite",
    "edit",
    "references",
  ]);
  expect(ids(fresh("folder"))).not.toContain("ide");
  expect(ids(fresh("folder"))).not.toContain("terminal");
  expect(
    ids({ ...fresh("project"), program: "code.exe", terminal: "wt.exe" }),
  ).toEqual([
    "open",
    "default",
    "ide",
    "terminal",
    "locate",
    "copy",
    "favorite",
    "edit",
    "references",
  ]);
  expect(
    resourceActions({ ...fresh(), favorite: true }).find(
      (action) => action.id === "favorite",
    )?.title,
  ).toBe("取消收藏");
});

import { expect, test } from "vitest";
import {
  fresh,
  search,
  initials,
  formPatch,
  websiteSort,
  pathName,
  suggestedName,
  validWebsite,
} from "./catalog";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ResourceEditor from "./components/ResourceEditor";
const project = {
  ...fresh("project"),
  title: "码枢开发",
  initials: await initials("码枢开发"),
  target: "F:\\资料 库",
  aliases: "pivot",
  tags: "工作",
  note: "开发者",
};
test("名称、首字母、别名、路径、备注、标签与模糊查询", () => {
  for (const q of [
    "码枢",
    "mskf",
    "pivot",
    "资料 库",
    "开发者",
    "工作",
    "码开",
  ])
    expect(search([project], q)).toHaveLength(1);
});
test("网址和收藏、频次、相关度", () => {
  const web = {
    ...fresh("web"),
    target: "https://example.org",
    title: "文档",
    favorite: true,
  };
  expect(search([project, web], "example")[0]).toBe(web);
  expect(search([project, web], "")[0]).toBe(web);
  expect(search([project, { ...project, uses: 2 }], "码枢")[0].uses).toBe(2);
  expect(
    search([project, { ...web, title: "码枢开发者" }], "码枢开发")[0],
  ).toBe(project);
});

test("五万条资源内按路径查找", () => {
  const data = Array.from({ length: 50000 }, (_, id) => ({
    ...project,
    id,
    target: "F:\\projects\\work-" + id,
  }));
  const start = performance.now();
  const hit = search(data, "work-49999");
  console.log("单次 50000 条内存查询耗时", performance.now() - start, "ms");
  expect(hit.map((r) => r.id)).toEqual([49999]);
});

test("三类表单仅展示指定字段，补丁不包含隐藏字段", () => {
  for (const [kind, fields] of [
    ["app", ["名称", "目标路径", "分类"]],
    ["command", ["名称", "目标路径", "分类"]],
    ["web", ["名称", "网址", "浏览器", "分类"]],
    ["project", ["名称", "目标路径"]],
  ] as const) {
    for (const id of [0, 15]) {
      const item = {
        ...fresh(kind),
        id,
        tags: "保留",
        note: "旧备注",
        aliases: "别名",
        cwd: "F:\\旧目录",
        program: "F:\\editor.exe",
      };
      const html = renderToStaticMarkup(
        createElement(ResourceEditor, {
          item,
          items: [],
          onSave: async () => {},
          onClose: () => {},
        }),
      );
      expect(html.match(/<label>/g) || []).toHaveLength(fields.length);
      for (const field of fields)
        expect(html).toContain(`aria-label="${field}"`);
      for (const hidden of [
        "工作目录",
        "子分类",
        "标签",
        "别名",
        "备注",
        "排序值",
        "IDE 程序",
        "启动参数",
        "类型",
      ])
        expect(html).not.toContain(`aria-label="${hidden}"`);
      const patch = formPatch(item);
      for (const hidden of [
        "tags",
        "note",
        "aliases",
        "cwd",
        "sortOrder",
        "favorite",
        "terminal",
        "args",
      ])
        expect(patch).not.toHaveProperty(hidden);
      if (kind === "project") {
        expect(patch).not.toHaveProperty("category");
        expect(patch).not.toHaveProperty("program");
      }
    }
  }
});
test("网址校验与中文长路径名称", () => {
  for (const url of ["https://example.org/中文", "http://example.org/a"])
    expect(validWebsite(url)).toBe(true);
  for (const url of [
    "javascript:alert(1)",
    "file:///F:/test",
    "https://a:b@example.org",
    "http://",
    "https://example.org\\test",
  ])
    expect(validWebsite(url)).toBe(false);
  expect(pathName("F:\\中文 空格\\项目\\")).toBe("项目");
  expect(pathName("F:/中文 空格/tool.exe")).toBe("tool.exe");
  expect(suggestedName("F:/中文 空格/tool.exe", "app")).toBe("tool");
  expect(suggestedName("F:/中文 空格/tool.lnk", "command")).toBe("tool");
  expect(suggestedName("F:/中文 空格/项目", "project")).toBe("项目");
});
test("网站持久化顺序优先，无顺序时按添加时间与编号稳定排序", () => {
  const items = [
    { ...fresh("web"), id: 1, createdAt: 10 },
    { ...fresh("web"), id: 2, createdAt: 10 },
    { ...fresh("web"), id: 3, createdAt: 20 },
  ];
  expect(websiteSort(items).map((r) => r.id)).toEqual([3, 2, 1]);
  expect(
    websiteSort(items.map((r) => ({ ...r, websiteOrder: r.id }))).map(
      (r) => r.id,
    ),
  ).toEqual([1, 2, 3]);
});

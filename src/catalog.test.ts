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
  pageIncludes,
  parseArgs,
  relativeTime,
} from "./catalog";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ResourceEditor from "./components/ResourceEditor";
import { readFileSync } from "node:fs";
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

test("资源表单保留历史字段，并展示必要的启动设置", () => {
  for (const [kind, fields] of [
    ["app", ["名称", "目标路径", "分类"]],
    ["command", ["名称", "目标路径", "分类"]],
    ["web", ["名称", "网址", "浏览器", "分类"]],
    ["project", ["名称", "目标路径"]],
    ["file", ["名称", "目标路径"]],
    ["folder", ["名称", "目标路径"]],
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
      for (const field of fields)
        expect(html).toContain(`aria-label="${field}"`);
      if (kind === "app" || kind === "command") {
        expect(html).toContain('aria-label="工作目录"');
        expect(html).toContain('aria-label="启动参数"');
      }
      if (kind === "project" || kind === "folder") {
        expect(html).toContain('aria-label="IDE 程序路径"');
        expect(html).toContain('aria-label="终端程序路径"');
        expect(html).toContain('aria-label="项目常用网站"');
      }
      const patch = formPatch(item);
      expect(patch).not.toHaveProperty("tags");
      expect(patch).not.toHaveProperty("note");
      expect(patch).not.toHaveProperty("aliases");
      expect(patch).not.toHaveProperty("sortOrder");
      expect(patch).not.toHaveProperty("favorite");
      if (kind === "project" || kind === "folder") {
        expect(patch).not.toHaveProperty("category");
        expect(patch).toHaveProperty("program");
        expect(patch).toHaveProperty("terminal");
        expect(patch).toHaveProperty("site");
      }
      if (kind === "app" || kind === "command") {
        expect(patch).toHaveProperty("cwd");
        expect(patch).toHaveProperty("args");
      }
    }
  }
});
test("文件与目录、应用与命令筛选保留历史类型", () => {
  for (const kind of ["project", "file", "folder"] as const)
    expect(pageIncludes("projects", kind)).toBe(true);
  for (const kind of ["app", "command", "web"] as const)
    expect(pageIncludes("projects", kind)).toBe(false);
  expect(pageIncludes("tools", "command")).toBe(true);
  expect(pageIncludes("websites", "project")).toBe(false);
});
test("参数保留旧空字符串，未修改启动设置不进入局部更新", () => {
  const args = ["", "--中文 参数", "", "trailing", ""];
  expect(parseArgs(args.join("\n"), args)).toBe(args);
  expect(parseArgs("--new\n\n末项\n", args)).toEqual(["--new", "", "末项", ""]);
  expect(parseArgs("", ["old"])).toEqual([]);
  expect(parseArgs("", [""], true)).toEqual([]);
  expect(parseArgs("", [""])).toEqual([""]);
  const legacy = {
    ...fresh("app"),
    cwd: " invalid old ",
    args: ["old\nlegacy"],
  };
  const legacyPatch = formPatch({ ...legacy, title: "新名称" }, legacy);
  expect(legacyPatch).not.toHaveProperty("cwd");
  expect(legacyPatch).not.toHaveProperty("args");
  const old = { ...fresh("app"), args, cwd: "旧的相对目录" };
  expect(formPatch({ ...old, title: "新名称" }, old)).not.toHaveProperty(
    "args",
  );
  expect(formPatch({ ...old, title: "新名称" }, old)).not.toHaveProperty("cwd");
  expect(formPatch({ ...old, cwd: "F:\\新目录" }, old)).toHaveProperty(
    "cwd",
    "F:\\新目录",
  );
});
test("最近使用显示相对时间", () => {
  const now = 2_000_000_000;
  expect(relativeTime(now, now * 1000)).toBe("刚刚");
  expect(relativeTime(now - 120, now * 1000)).toBe("2 分钟前");
  expect(relativeTime(now - 7200, now * 1000)).toBe("2 小时前");
  expect(relativeTime(now - 86400, now * 1000)).toBe("1 天前");
});
test("浅色辅助文字在两种页面背景上满足 4.5 比 1", () => {
  const css = readFileSync(
    new URL("./styles/tokens.css", import.meta.url),
    "utf8",
  );
  const faint = css.match(/--faint:\s*(#[0-9a-f]{6})/i)![1];
  const luminance = (color: string) => {
    const channels = color
      .slice(1)
      .match(/../g)!
      .map((hex) => {
        const value = parseInt(hex, 16) / 255;
        return value <= 0.04045
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  for (const background of ["#ffffff", "#f7f8fa"]) {
    const ratio = (luminance(background) + 0.05) / (luminance(faint) + 0.05);
    console.log(
      `辅助文字 ${faint} / ${background} 对比度 ${ratio.toFixed(3)} 比 1`,
    );
    expect(ratio).toBeGreaterThanOrEqual(4.5);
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

import { chromium } from "playwright-core";
import { preview } from "vite";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

// 前端专项验收，桌面 API 和剪贴板均为替身。真实桌面键盘另行验收。
const root = resolve(process.argv[2] || ".cache/m2-evidence");
mkdirSync(root, { recursive: true });
const out = mkdtempSync(join(root, "command-preview-"));
const base = {
  kind: "file",
  note: "保留备注",
  category: "资料",
  subcategory: "隐藏分类",
  aliases: "",
  tags: "",
  sortOrder: 0,
  icon: "",
  favorite: false,
  program: "",
  cwd: "",
  terminal: "",
  site: "",
  args: [],
  createdAt: 1,
  updatedAt: 1,
  lastUsedAt: 1,
  uses: 0,
  initials: "",
  websiteOrder: null,
};
let items = [
  {
    ...base,
    id: 1,
    title: "笔记",
    target: "C:\\测试\\笔记.txt",
    initials: "bj",
  },
  { ...base, id: 2, title: "笔记本", target: "C:\\测试\\本.txt" },
  { ...base, id: 3, title: "我的笔记", target: "C:\\测试\\我的.txt" },
  {
    ...base,
    id: 4,
    title: "高频入口",
    target: "C:\\笔记\\其他.txt",
    favorite: true,
    uses: 999999,
  },
  {
    ...base,
    id: 5,
    kind: "project",
    title: "项目甲",
    target: "C:\\测试 项目",
    program: "C:\\IDE.exe",
    terminal: "C:\\terminal.exe",
  },
  { ...base, id: 6, kind: "folder", title: "目录甲", target: "C:\\目录" },
  {
    ...base,
    id: 7,
    kind: "web",
    title: "课程网站",
    target: "https://example.test/course",
  },
  {
    ...base,
    id: 8,
    title: "超长资源".repeat(35),
    target: "C:\\" + "超长路径\\".repeat(35) + "file.txt",
  },
];
let scenes = [
  { id: 1, name: "学习场景", ids: [1, 2, 3], windowTitle: "隐私窗口标题" },
];
const preferences = {
  theme: "light",
  accent: "blue",
  compact: false,
  reducedMotion: false,
  highContrast: false,
  shortcut: "Alt+Space",
  lastPage: "home",
};
let failLaunch = false,
  failScenes = false,
  gate;
const launches = [],
  patches = [],
  commands = [];
const evidence = [];
const pass = (message) => {
  evidence.push(message);
  console.log("PASS", message);
};
const server = await preview({
  preview: { host: "127.0.0.1", port: 1443, strictPort: true },
});
let browser;
try {
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  page.on("dialog", (dialog) => dialog.accept());
  await page.exposeBinding(
    "__commandInvoke",
    async (_source, command, args = {}) => {
      commands.push(command);
      if (command === "app_info" || command === "save_preferences") {
        if (args.preferences) Object.assign(preferences, args.preferences);
        return {
          version: "0.2.0",
          dbVersion: 4,
          preferences,
          dataDir: "前端测试替身",
          shortcutError: null,
        };
      }
      if (command === "migration_backups") return [];
      if (command === "resources") return items;
      if (command === "workspaces") {
        if (failScenes) throw Error("场景读取测试失败");
        return scenes;
      }
      if (command === "open_resource") {
        launches.push(args);
        if (gate) await gate;
        if (failLaunch) throw Error("启动测试失败");
        items = items.map((item) =>
          item.id === args.id
            ? {
                ...item,
                uses: item.uses + 1,
                lastUsedAt: Math.floor(Date.now() / 1000),
              }
            : item,
        );
        return;
      }
      if (command === "patch_resource") {
        patches.push(args);
        items = items.map((item) =>
          item.id === args.id ? { ...item, ...args.changes } : item,
        );
        return;
      }
      if (command === "save_workspace") {
        const value = {
          ...args.workspace,
          id:
            args.workspace.id ||
            Math.max(0, ...scenes.map((scene) => scene.id)) + 1,
        };
        scenes = [value, ...scenes.filter((scene) => scene.id !== value.id)];
        return value.id;
      }
      if (command === "browser_bookmarks") return { bookmarks: [], errors: [] };
      if (command === "inspect_path") return "file";
      if (command === "resource_icon") throw Error("测试无图标");
      if (command.startsWith("plugin:event|")) return 1;
      throw Error("未模拟命令 " + command);
    },
  );
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args) => window.__commandInvoke(command, args),
      transformCallback: () => 1,
      unregisterCallback: () => {},
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (value) => {
          window.__copied = value;
        },
      },
    });
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page.locator(".workspace-card").first().waitFor();
  const panel = page.getByRole("dialog", { name: "命令面板", exact: true });
  const input = panel.getByRole("combobox", { name: "搜索资源、场景与动作" });
  const results = () =>
    panel.getByRole("listbox", { name: "搜索结果" }).getByRole("option");
  const open = async (query = "") => {
    await page.locator(".global-search").click();
    await input.waitFor();
    await page.waitForFunction(() => {
      const dialog = document.querySelector('dialog[aria-label="命令面板"]');
      return (
        dialog?.open &&
        dialog.querySelector("input")?.value === "" &&
        dialog.querySelector('[aria-label="搜索结果"]')
      );
    });
    await input.fill(query);
  };
  const submenu = async (query) => {
    await open(query);
    // 等待当前查询的首项更新，避免在旧结果仍可见时打开另一资源的动作。
    await page.waitForFunction(
      (title) =>
        document.querySelector('[aria-label="搜索结果"] [role="option"] strong')
          ?.textContent === title,
      query,
    );
    await input.press("Alt+Enter");
    await panel.getByRole("listbox", { name: "可用动作" }).waitFor();
  };
  await open("笔记");
  assert.deepEqual(
    (await results().allTextContents())
      .slice(0, 4)
      .map((value) => value.split("文件 ·")[0]),
    ["笔记", "笔记本", "我的笔记", "高频入口"],
  );
  await input.press("ArrowUp");
  assert.equal(await results().last().getAttribute("aria-selected"), "true");
  await input.press("ArrowDown");
  assert.equal(await results().first().getAttribute("aria-selected"), "true");
  await input.press("Alt+Enter");
  await input.press("ArrowDown");
  assert.equal(
    await panel.locator('[aria-selected="true"]').innerText(),
    "在资源管理器中定位",
  );
  await input.press("Escape");
  await results().first().waitFor();
  await input.press("Escape");
  await panel.waitFor({ state: "hidden" });
  assert(
    await page
      .locator(".global-search")
      .evaluate((node) => node === document.activeElement),
  );
  pass("强匹配排序、方向键循环、Alt+Enter、Esc 分层与焦点恢复");

  await open("笔记");
  await input.evaluate((node) =>
    node.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true, data: "笔" }),
    ),
  );
  for (const key of ["ArrowDown", "Enter", "Escape"]) await input.press(key);
  assert(await panel.isVisible());
  assert.equal(await results().first().getAttribute("aria-selected"), "true");
  assert.equal(launches.length, 0);
  await input.evaluate((node) => {
    node.dispatchEvent(
      new CompositionEvent("compositionend", { bubbles: true, data: "笔记" }),
    );
    node.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        isComposing: true,
      }),
    );
    node.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        keyCode: 229,
      }),
    );
  });
  assert.equal(launches.length, 0);
  await input.press("Escape");
  pass("组合输入事件、isComposing 和 keyCode 229 均不会选择或启动");

  await open();
  assert.equal(await input.inputValue(), "");
  await panel
    .getByRole("combobox", { name: "类型", exact: true })
    .selectOption("file");
  await input.fill(">设置");
  assert.equal(await results().count(), 1);
  await input.press("Enter");
  await page.getByRole("heading", { name: "设置", exact: true }).waitFor();
  await open(">磁盘");
  await input.press("Enter");
  await page
    .getByRole("heading", { name: "磁盘与清理", exact: true })
    .waitFor();
  pass("> 模式忽略资源类型筛选并通过键盘导航页面");

  await submenu("课程网站");
  assert.equal(
    await panel
      .getByRole("button", { name: "在资源管理器中定位", exact: true })
      .count(),
    0,
  );
  await panel.getByRole("button", { name: "复制网址", exact: true }).click();
  assert.equal(
    await page.evaluate(() => window.__copied),
    "https://example.test/course",
  );
  await submenu("目录甲");
  assert.equal(
    await panel
      .getByRole("button", { name: "用 IDE 打开", exact: true })
      .count(),
    0,
  );
  assert.equal(
    await panel
      .getByRole("button", { name: "在终端打开", exact: true })
      .count(),
    0,
  );
  await input.press("Escape");
  await input.press("Escape");
  await submenu("项目甲");
  await panel.getByRole("button", { name: "用 IDE 打开", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "已打开" }).waitFor();
  assert.deepEqual(launches.at(-1), { id: 5, action: "open" });
  await submenu("项目甲");
  await panel.getByRole("button", { name: "在终端打开", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "已打开" }).waitFor();
  assert.deepEqual(launches.at(-1), { id: 5, action: "terminal" });
  pass("网站、目录和项目的适用动作及 IDE、终端映射");

  await submenu("笔记");
  await panel.getByRole("button", { name: "收藏", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "已收藏" }).waitFor();
  assert(items.find((item) => item.id === 1).favorite);
  await submenu("笔记");
  await panel.getByRole("button", { name: "编辑", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "编辑入口", exact: true });
  await editor
    .getByRole("textbox", { name: "名称", exact: true })
    .fill("笔记已编辑");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(items.find((item) => item.id === 1).note, "保留备注");
  assert.equal(patches.at(-1).id, 1);
  assert.equal(items.find((item) => item.id === 1).title, "笔记已编辑");
  assert.equal(items.find((item) => item.id === 1).subcategory, "隐藏分类");
  assert(!Object.hasOwn(patches.at(-1).changes, "note"));
  pass("收藏与编辑局部更新保留历史隐藏字段");

  await submenu("笔记已编辑");
  await panel
    .getByRole("button", { name: "管理场景引用", exact: true })
    .click();
  const references = page.getByRole("dialog", {
    name: "管理场景引用",
    exact: true,
  });
  await references.waitFor();
  await references
    .getByText("正在读取场景…", { exact: true })
    .waitFor({ state: "hidden" });
  const referencedScene = references
    .locator("li")
    .filter({ hasText: "学习场景" });
  await referencedScene.waitFor();
  await referencedScene
    .getByRole("button", { name: "移除引用", exact: true })
    .click();
  await references.getByText("此资源暂无场景引用。").waitFor();
  assert.deepEqual(scenes[0].ids, [2, 3]);
  assert(items.some((item) => item.id === 1));
  await references.getByRole("button", { name: "关闭", exact: true }).click();
  pass("移除场景引用保留资源与其余入口顺序");

  await open(">创建场景");
  await input.press("Enter");
  const manager = page.getByRole("dialog", { name: "管理场景", exact: true });
  await manager
    .getByRole("textbox", { name: "场景名称", exact: true })
    .fill("新学习场景");
  await manager
    .getByRole("combobox", { name: "添加启动入口", exact: true })
    .selectOption("1");
  await manager.getByRole("button", { name: "保存", exact: true }).click();
  await manager.waitFor({ state: "hidden" });
  await open("新学习场景");
  await input.press("Alt+Enter");
  await panel.getByText("此场景为旧启动清单", { exact: false }).waitFor();
  assert.equal(
    await panel
      .getByRole("button", { name: "仅整理已打开窗口", exact: true })
      .count(),
    0,
  );
  await panel.getByRole("button", { name: "编辑场景", exact: true }).click();
  assert.equal(
    await manager
      .getByRole("textbox", { name: "场景名称", exact: true })
      .inputValue(),
    "新学习场景",
  );
  await manager.getByRole("button", { name: "取消", exact: true }).click();
  pass("命令创建场景、搜索与编辑旧清单，说明主动转换快照入口");

  const bookmarkCalls = commands.filter(
    (command) => command === "browser_bookmarks",
  ).length;
  await open(">导入浏览器收藏");
  assert.equal(
    commands.filter((command) => command === "browser_bookmarks").length,
    bookmarkCalls,
  );
  await input.press("Enter");
  const importer = page.getByRole("dialog", {
    name: "导入浏览器收藏",
    exact: true,
  });
  await importer.waitFor();
  assert.equal(
    commands.filter((command) => command === "browser_bookmarks").length,
    bookmarkCalls + 1,
  );
  await importer.getByRole("button", { name: "取消", exact: true }).click();
  pass("仅在明确执行导入动作后读取收藏");

  let release;
  gate = new Promise((resolve) => {
    release = resolve;
  });
  const before = launches.length;
  await open("笔记已编辑");
  await input.press("Enter");
  await panel.waitFor({ state: "hidden" });
  await open("笔记已编辑");
  await input.press("Enter");
  assert.equal(launches.length, before + 1);
  release();
  gate = undefined;
  await page.getByRole("status").filter({ hasText: "已打开" }).waitFor();
  failLaunch = true;
  await open("笔记已编辑");
  await input.press("Enter");
  await page.getByRole("alert").filter({ hasText: "启动测试失败" }).waitFor();
  await page.getByRole("button", { name: "关闭错误提示", exact: true }).click();
  failLaunch = false;
  pass("慢启动立即关闭面板、重复请求被拦截、失败显示持久错误");

  const originalScene = scenes.find((scene) => scene.id === 1);
  let releaseScene;
  gate = new Promise((resolve) => {
    releaseScene = resolve;
  });
  const beforeScene = launches.length;
  await open("学习场景");
  // 新场景也包含关键词，明确选取旧场景。
  await panel
    .locator(".command-result")
    .filter({ has: page.getByText("学习场景", { exact: true }) })
    .locator("button")
    .first()
    .click();
  await open(">工作台");
  await input.press("Enter");
  await page.getByRole("button", { name: new RegExp("^学习场景") }).click();
  assert.equal(launches.length, beforeScene + 1);
  releaseScene();
  gate = undefined;
  await page.getByRole("status").filter({ hasText: "场景已启动" }).waitFor();
  assert.deepEqual(
    launches.slice(beforeScene).map((entry) => entry.id),
    originalScene.ids,
  );
  pass("命令面板与首页共用场景运行锁，旧 ID 清单依序执行");

  failScenes = true;
  await open("zz-no-match");
  await panel
    .getByRole("alert")
    .filter({ hasText: "场景读取测试失败" })
    .waitFor();
  await input.fill(">设置");
  assert.equal(await results().count(), 1);
  await input.press("Escape");
  failScenes = false;
  pass("场景读取失败可见且页面命令继续可用");

  for (const [width, height] of [
    [1280, 720],
    [1920, 1080],
    [960, 640],
    [768, 512],
    [640, 426],
  ]) {
    await page.setViewportSize({ width, height });
    await open("超长资源");
    const bounds = await panel.boundingBox();
    assert(
      bounds.x >= 0 &&
        bounds.y >= 0 &&
        bounds.x + bounds.width <= width + 1 &&
        bounds.y + bounds.height <= height + 1,
    );
    const fits = await panel.evaluate(
      (node) => node.scrollWidth <= node.clientWidth + 1,
    );
    assert(fits, "长名称和路径不得横向溢出");
    await page.screenshot({
      path: join(out, `command-${width}-${height}.png`),
      fullPage: true,
    });
    await input.press("Escape");
  }
  const storage = await page.evaluate(() => ({
    local: { ...localStorage },
    session: { ...sessionStorage },
  }));
  assert(!JSON.stringify(storage).includes("笔记"));
  assert.deepEqual(errors, []);
  pass(
    "三种窗口尺寸与两种密度模拟、长内容、省略、搜索词不写入存储、无页面错误",
  );
  writeFileSync(
    join(out, "results.json"),
    JSON.stringify({ evidence, storage, launches, patches }, null, 2),
  );
  console.log("EVIDENCE", out);
} finally {
  await browser?.close();
  await server.close();
}

import { chromium } from "playwright-core";
import { preview } from "vite";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

// 此脚本仅验证前端，所有桌面接口均为内存替身。Windows 实测另行执行。
const root = resolve(process.argv[2] || ".cache/m3-evidence");
mkdirSync(root, { recursive: true });
const out = mkdtempSync(join(root, "scene-preview-"));
const evidence = [];
const pass = (text) => {
  evidence.push(text);
  console.log("PASS", text);
};
const monitor = {
  name: "DISPLAY-TEST",
  work: { x: 0, y: 0, width: 1920, height: 1040 },
  dpi: 96,
  primary: true,
};
const candidates = ["A", "B", "无权限"].map((name, index) => ({
  key: "window-" + index,
  title: "测试窗口 " + name,
  exe: index === 2 ? "" : "C:\\test.exe",
  layout: {
    rect: { x: index * 200 + 20, y: 30, width: 600, height: 400 },
    monitor,
    maximized: false,
  },
  unsupported: index === 2 ? "不支持，权限不足" : null,
}));
const base = {
  kind: "app",
  note: "",
  category: "",
  subcategory: "",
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
};
const items = [
  {
    ...base,
    id: 1,
    title: "测试资源",
    target: "C:\\bound.exe",
    args: ["绑定参数", ""],
  },
];
let scenes = [{ id: 1, name: "旧启动清单", ids: [1] }];
let saved,
  started = [],
  task = null,
  hold = false,
  polls = 0,
  captureCount = 0;
const preferences = {
  theme: "light",
  accent: "blue",
  compact: false,
  reducedMotion: false,
  highContrast: false,
  shortcut: "Alt+Space",
  lastPage: "home",
};
const server = await preview({
  preview: { host: "127.0.0.1", port: 1444, strictPort: true },
});
let browser;
try {
  browser = await chromium.launch({ channel: "msedge", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  page.on("dialog", (dialog) => dialog.accept());
  await page.exposeBinding(
    "__sceneInvoke",
    async (_source, command, args = {}) => {
      if (["app_info", "save_preferences"].includes(command)) {
        if (args.preferences) Object.assign(preferences, args.preferences);
        return {
          version: "0.2.0",
          dbVersion: 4,
          preferences,
          dataDir: "前端内存替身",
          shortcutError: null,
        };
      }
      if (command === "migration_backups") return [];
      if (command === "resources") return items;
      if (command === "workspaces") return scenes;
      if (command === "scene_monitors") return [monitor];
      if (command === "capture_desktop") {
        captureCount++;
        return candidates;
      }
      if (command === "save_workspace") {
        saved = { ...args.workspace, id: args.workspace.id || 2 };
        scenes = [saved, ...scenes.filter((item) => item.id !== saved.id)];
        return saved.id;
      }
      if (command === "remove_workspace") {
        scenes = scenes.filter((item) => item.id !== args.id);
        return;
      }
      if (command === "prepare_workspace")
        return {
          token: "test-token",
          requiresConfirmation: args.mode !== "arrange",
          launches: [
            {
              name: "测试应用",
              target: "C:\\test.exe",
              args: ["中文 参数", ""],
              cwd: "C:\\测试目录",
              enabled: true,
              behavior: "已运行时移动",
            },
          ],
        };
      if (command === "start_workspace") {
        started.push(args);
        polls = 0;
        task = {
          id: "task-test",
          name: "桌面测试",
          running: true,
          cancelled: false,
          items: [
            { key: "a", title: "测试窗口 A", state: "启动中", message: "" },
          ],
        };
        return task;
      }
      if (command === "workspace_task") {
        polls++;
        if (!hold && polls > 1)
          task = {
            ...task,
            running: false,
            items: task.items.map((item) => ({
              ...item,
              state: "成功",
              message: "窗口已整理",
            })),
          };
        return task || { id: "", running: false, items: [] };
      }
      if (command === "cancel_workspace") {
        task = {
          ...task,
          cancelled: true,
          running: false,
          items: task.items.map((item) => ({
            ...item,
            state: "跳过",
            message: "已取消后续任务",
          })),
        };
        return;
      }
      if (command === "resource_icon") throw Error("测试无图标");
      if (command.startsWith("plugin:event|")) return 1;
      throw Error("未模拟命令 " + command);
    },
  );
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args) => window.__sceneInvoke(command, args),
      transformCallback: () => 1,
      unregisterCallback: () => {},
      metadata: {
        currentWindow: { label: "main" },
        currentWebview: { label: "main" },
      },
    };
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  });
  await page.goto(server.resolvedUrls.local[0]);
  await page
    .getByRole("button", { name: "编辑场景 旧启动清单", exact: true })
    .waitFor();
  assert.equal(captureCount, 0);
  await page
    .getByRole("button", { name: "从当前桌面捕获", exact: true })
    .click();
  const manager = page.getByRole("dialog", { name: "管理场景", exact: true });
  const capture = manager.getByRole("region", { name: "捕获预览" });
  await capture.waitFor();
  assert.equal(captureCount, 1);
  const boxes = capture.getByRole("checkbox");
  assert.equal(await boxes.count(), 3);
  assert.equal(await boxes.nth(2).isDisabled(), true);
  assert.equal(await boxes.nth(0).isChecked(), false);
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await capture
    .getByRole("button", { name: "使用选中窗口", exact: false })
    .click();
  await manager
    .getByRole("textbox", { name: "场景名称", exact: true })
    .fill("桌面测试");
  await manager
    .locator(".scene-item details")
    .first()
    .locator("summary")
    .click();
  await manager
    .getByLabel("第 1 项绑定资源", { exact: true })
    .selectOption("1");
  await manager
    .getByLabel("第 1 项工作目录", { exact: true })
    .fill("C:\\工作目录");
  await manager
    .getByRole("button", { name: "更新窗口位置", exact: true })
    .click();
  await manager.getByRole("button", { name: "保存", exact: true }).click();
  await manager.waitFor({ state: "hidden" });
  assert.equal(saved.snapshot.version, 1);
  assert.deepEqual(saved.ids, [1]);
  assert.equal(saved.snapshot.items[0].resourceId, 1);
  assert.deepEqual(saved.snapshot.items[0].args, ["绑定参数", ""]);
  assert.equal(saved.snapshot.items[0].cwd, "C:\\工作目录");
  pass(
    "主动捕获、默认不勾选、权限条目不可选、绑定资源、更新布局保留参数并保存快照",
  );
  const openSearch = async (query) => {
    await page.locator(".global-search").click();
    const input = page.getByRole("combobox", { name: "搜索资源、场景与动作" });
    await input.fill(query);
    return input;
  };
  let input = await openSearch("测试窗口 A");
  assert.equal(await page.locator(".command-result").count(), 0);
  await input.press("Escape");
  pass("窗口标题没有进入全局搜索");
  await page
    .getByRole("button", { name: "桌面测试 桌面快照", exact: false })
    .click();
  const progress = page.locator("dialog.scene-task");
  await progress
    .getByRole("button", { name: "确认恢复", exact: true })
    .waitFor();
  assert.equal(await progress.getByRole("checkbox").isChecked(), false);
  await progress.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(started.length, 0);
  await page
    .getByRole("button", { name: "桌面测试 桌面快照", exact: false })
    .click();
  await progress.getByRole("button", { name: "确认恢复", exact: true }).click();
  await progress.getByText("窗口已整理", { exact: true }).waitFor();
  assert.equal(started.length, 1);
  assert.equal(started[0].remember, false);
  await progress.getByRole("button", { name: "关闭", exact: true }).click();
  pass("首次恢复列出路径和参数，默认不记住，取消无启动，确认后显示逐项结果");
  hold = true;
  input = await openSearch("桌面测试");
  await input.press("Alt+Enter");
  await page
    .getByRole("button", { name: "仅整理已打开窗口", exact: true })
    .click();
  await progress
    .getByRole("button", { name: "取消后续任务", exact: true })
    .waitFor();
  assert.equal(started.length, 2);
  assert.equal(started[1].confirmed, false);
  await progress
    .getByRole("button", { name: "取消后续任务", exact: true })
    .click();
  await progress
    .getByText("已取消，已启动和移动的窗口保留", { exact: true })
    .waitFor();
  await progress.getByRole("button", { name: "关闭", exact: true }).click();
  hold = false;
  pass("命令面板仅整理动作接入，无启动确认，进度和取消后保留操作的提示可见");
  await page
    .getByRole("button", { name: "编辑场景 旧启动清单", exact: true })
    .click();
  await manager
    .getByRole("button", { name: "转换为桌面快照", exact: true })
    .click();
  assert.equal(await manager.locator(".scene-item").count(), 1);
  await manager.getByRole("button", { name: "取消", exact: true }).click();
  assert.equal(scenes.find((item) => item.id === 1).snapshot, undefined);
  pass("旧清单主动转换为草稿，取消不改写原记录");
  await page
    .getByRole("button", { name: "编辑场景 桌面测试", exact: true })
    .click();
  await manager
    .locator(".scene-item details")
    .first()
    .locator("summary")
    .click();
  for (const [width, height, zoom] of [
    [1280, 720, 1],
    [1920, 1080, 1],
    [960, 640, 1],
    [1280, 720, 1.25],
    [1280, 720, 1.5],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate((value) => {
      document.documentElement.style.zoom = String(value);
    }, zoom);
    await manager
      .getByRole("button", { name: "保存", exact: true })
      .scrollIntoViewIfNeeded();
    assert.ok(
      await manager
        .getByRole("button", { name: "保存", exact: true })
        .isVisible(),
    );
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      ),
      false,
    );
    await page.screenshot({ path: join(out, `scene-${width}-${zoom}.png`) });
  }
  await page.evaluate(() => {
    document.documentElement.style.zoom = "1";
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await manager.getByRole("button", { name: "取消", exact: true }).click();
  Object.assign(preferences, { theme: "dark" });
  await page.reload();
  await page
    .getByRole("button", { name: "编辑场景 桌面测试", exact: true })
    .click();
  await page.screenshot({ path: join(out, "scene-dark.png") });
  pass(
    "快照编辑三种尺寸、125%及150%页面缩放模拟，保存可达且无页面横向溢出，深色截图",
  );
  assert.deepEqual(errors, []);
  writeFileSync(
    join(out, "result.json"),
    JSON.stringify({ evidence, captureCount, started, errors }, null, 2),
  );
  console.log("EVIDENCE", out);
} finally {
  await browser?.close();
  await server.close();
}

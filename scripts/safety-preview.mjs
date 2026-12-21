import { chromium } from "playwright-core";
import { preview } from "vite";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

// 前端交互使用内存替身，原生数据一致性由 Rust 测试和 safety-native.ps1 验证。
const root = resolve(process.argv[2] || ".cache/m4-evidence");
mkdirSync(root, { recursive: true });
const out = mkdtempSync(join(root, "safety-preview-"));
const evidence = [];
const pass = (message) => {
  evidence.push(message);
  console.log("PASS", message);
};
const prefs = {
  theme: "light",
  accent: "blue",
  compact: false,
  reducedMotion: false,
  highContrast: false,
  shortcut: "Alt+Space",
  lastPage: "home",
};
let items = [
  {
    id: 1,
    kind: "file",
    title: "失效测试资源",
    target: "F:\\missing.txt",
    category: "",
    subcategory: "",
    tags: "hidden",
    aliases: "",
    note: "",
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
    lastUsedAt: 0,
    uses: 0,
    initials: "",
    websiteOrder: null,
  },
];
let scenes = [{ id: 1, name: "旧引用场景", ids: [1] }];
const issue = {
  resourceId: 1,
  sceneId: 1,
  key: "resource:1",
  name: "旧引用场景",
  reason: "路径不存在",
  fingerprint: "original",
};
let issues = [{ ...issue, sceneId: null, name: "失效测试资源" }, issue];
let failBackup = false,
  cancelBackup = false,
  failDelete = false,
  removedPolicy,
  changes,
  opens = [];
const server = await preview({
  preview: { host: "127.0.0.1", port: 1445, strictPort: true },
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
  page.on("dialog", (dialog) => dialog.accept());
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  await page.exposeBinding(
    "__safetyInvoke",
    async (_source, command, args = {}) => {
      if (command === "app_info" || command === "save_preferences") {
        if (args.preferences) Object.assign(prefs, args.preferences);
        return {
          version: "0.2.0",
          dbVersion: 4,
          dataDir: "F:\\隔离测试",
          preferences: prefs,
          shortcutError: null,
        };
      }
      if (command === "resources") return items;
      if (command === "workspaces") return scenes;
      if (command === "migration_backups")
        return ["F:\\隔离测试\\backups\\before-v4-test.db"];
      if (command === "open_data_directory") {
        opens.push(args);
        return;
      }
      if (command === "create_backup") {
        if (failBackup) throw Error("测试备份失败，请检查磁盘空间");
        return cancelBackup ? null : "F:\\中文 备份.db";
      }
      if (command === "check_integrity") return issues;
      if (command === "patch_resource") {
        changes = args.changes;
        items = items.map((item) =>
          item.id === args.id ? { ...item, ...args.changes } : item,
        );
        return;
      }
      if (command === "remove_invalid_items") {
        assert.equal(args.issues.length, 1);
        assert.equal(args.issues[0].fingerprint, "original");
        issues = issues.filter((i) => i.sceneId === null);
        scenes = scenes.map((s) => ({ ...s, ids: [] }));
        return 1;
      }
      if (command === "resource_references") return scenes;
      if (command === "remove_resource") {
        if (failDelete) throw Error("场景引用已变化，请重新打开移除确认");
        removedPolicy = args.policy;
        assert.equal(args.references.length, 1);
        items = [];
        return;
      }
      if (command.startsWith("plugin:event|")) return 1;
      throw Error("未实现的前端替身 " + command);
    },
  );
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args) => window.__safetyInvoke(command, args),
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
  const nav = (name) =>
    page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
  await nav("设置");
  await page.getByText("v0.2.0", { exact: true }).waitFor();
  await page.getByRole("button", { name: "打开数据目录", exact: true }).click();
  await page.getByRole("button", { name: "打开备份目录", exact: true }).click();
  assert.deepEqual(opens, [{ backups: false }, { backups: true }]);
  await page
    .getByRole("button", { name: "立即创建完整数据库备份", exact: true })
    .click();
  await page
    .getByText("备份已保存到 F:\\中文 备份.db", { exact: true })
    .waitFor();
  cancelBackup = true;
  await page
    .getByRole("button", { name: "立即创建完整数据库备份", exact: true })
    .click();
  await page
    .getByText("已取消备份，当前数据库未改变。", { exact: true })
    .waitFor();
  failBackup = true;
  await page
    .getByRole("button", { name: "立即创建完整数据库备份", exact: true })
    .click();
  await page.getByRole("alert").filter({ hasText: "测试备份失败" }).waitFor();
  pass("设置真实版本展示、数据目录参数、迁移备份位置、备份成功/取消/错误提示");
  await page
    .getByRole("button", { name: "检查失效路径和失效场景项", exact: true })
    .click();
  await page.locator(".integrity-list li").nth(1).waitFor();
  await page
    .locator(".integrity-list li")
    .first()
    .getByRole("button", { name: "定位并修复" })
    .click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("目标路径", { exact: true }).fill("F:\\repaired.txt");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await editor.waitFor({ state: "hidden" });
  assert.equal(changes.target, "F:\\repaired.txt");
  assert.equal(items[0].tags, "hidden");
  await page.getByRole("button", { name: "全选场景问题", exact: true }).click();
  await page
    .getByRole("button", { name: "移除选中场景项（1）", exact: true })
    .click();
  await page.getByRole("button", { name: "取消批量移除", exact: true }).click();
  assert.equal(scenes[0].ids.length, 1);
  await page
    .getByRole("button", { name: "移除选中场景项（1）", exact: true })
    .click();
  await page
    .getByRole("button", { name: "确认移除场景项", exact: true })
    .click();
  await page
    .getByRole("button", { name: "移除选中场景项（0）", exact: true })
    .waitFor();
  assert.equal(scenes[0].ids.length, 0);
  pass("路径修复提交 changes、保留隐藏字段，批量仅移除场景项并保留空场景");
  for (const theme of ["浅色", "深色"]) {
    await page.getByRole("button", { name: theme, exact: true }).click();
    for (const width of [960, 1280, 1920]) {
      await page.setViewportSize({
        width,
        height: width === 1920 ? 1080 : 720,
      });
      await page
        .getByText("备份与数据检查", { exact: true })
        .scrollIntoViewIfNeeded();
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
      await page.screenshot({
        path: join(out, `settings-${theme}-${width}.png`),
      });
    }
  }
  pass("设置页浅深主题及三种尺寸无横向溢出");
  await page.setViewportSize({ width: 1280, height: 720 });
  await nav("全部资源");
  await page.locator(".entry-menu summary").first().click();
  await page.getByRole("button", { name: "移除入口", exact: true }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByText("仍被 1 个场景引用", { exact: true }).waitFor();
  failDelete = true;
  await dialog
    .getByRole("button", { name: "移除资源并清理引用", exact: true })
    .click();
  await dialog.getByRole("alert").waitFor();
  assert.equal(items.length, 1);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.locator(".entry-menu summary").first().click();
  await page.getByRole("button", { name: "移除入口", exact: true }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByText("仍被 1 个场景引用", { exact: true }).waitFor();
  await page.screenshot({ path: join(out, "delete-confirmation.png") });
  failDelete = false;
  await dialog
    .getByRole("button", { name: "移除并保留为失效项", exact: true })
    .click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(removedPolicy, "keep");
  pass("资源删除引用计数、并发变化拒绝、取消保留原资源、显式保留失效项");
  assert.deepEqual(errors, []);
  writeFileSync(join(out, "results.json"), JSON.stringify(evidence, null, 2));
  console.log("EVIDENCE", out);
} finally {
  await browser?.close();
  server.httpServer.close();
}

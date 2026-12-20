import { chromium } from "playwright-core";
import { preview } from "vite";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";

// 此脚本验证前端交互。桌面接口使用内存替身，不证明 Rust 或系统能力。
const out = mkdtempSync(join(resolve(process.argv[2]), "experience-preview-"));
const db = new DatabaseSync(resolve(process.argv[3]), { readOnly: true });
let items = db
  .prepare("SELECT id,payload,website_order FROM resources")
  .all()
  .map((r) => ({
    ...JSON.parse(r.payload),
    id: r.id,
    websiteOrder: r.website_order,
  }));
db.close();
let preferences = {
  theme: "light",
  accent: "blue",
  compact: false,
  reducedMotion: false,
  highContrast: false,
  shortcut: "Alt+Space",
  lastPage: "home",
};
let failSort = false;
const server = await preview({
  preview: { host: "127.0.0.1", port: 1441, strictPort: true },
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
  await page.exposeBinding(
    "__experienceInvoke",
    async (_source, command, args = {}) => {
      if (command === "app_info")
        return {
          version: "0.1.0",
          dbVersion: 4,
          dataDir: "前端测试替身",
          preferences,
          shortcutError: null,
        };
      if (command === "save_preferences") {
        preferences = args.preferences;
        return { version: "0.1.0", dbVersion: 4, preferences };
      }
      if (command === "resources") return items;
      if (command === "workspaces")
        return [{ id: 1, name: "测试工作区", ids: [1, 2] }];
      if (command === "resource_icon") throw Error("测试图标读取失败");
      if (command === "inspect_path") return "app";
      if (command === "plugin:dialog|open")
        return "F:\\中文 空格\\自动名称.exe";
      if (command.startsWith("plugin:event|")) return 1;
      if (command === "patch_resource") {
        items = items.map((r) =>
          r.id === args.id ? { ...r, ...args.changes } : r,
        );
        return;
      }
      if (command === "save_resource") {
        const id = Math.max(...items.map((r) => r.id)) + 1;
        items.push({
          ...args.resource,
          id,
          createdAt: Date.now(),
          websiteOrder:
            Math.min(
              ...items
                .filter((r) => r.kind === "web")
                .map((r) => r.websiteOrder),
            ) - 1,
        });
        return id;
      }
      if (command === "reorder_website") {
        if (failSort) throw Error("测试保存失败");
        const a = items.find((r) => r.id === args.id),
          b = items.find((r) => r.id === args.neighbor);
        [a.websiteOrder, b.websiteOrder] = [b.websiteOrder, a.websiteOrder];
        return;
      }
      throw Error("未实现的前端测试接口 " + command);
    },
  );
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = {
      invoke: (command, args) => window.__experienceInvoke(command, args),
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
  const order = () =>
    page
      .getByRole("region", { name: "资料", exact: true })
      .locator(".res-main b")
      .allTextContents();
  const inside = async (locator) => {
    const r = await locator.boundingBox(),
      v = await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
      }));
    assert(
      r &&
        r.x >= 0 &&
        r.y >= 0 &&
        r.x + r.width <= v.width + 1 &&
        r.y + r.height <= v.height + 1,
      "控件必须处于可见窗口内",
    );
  };
  await nav("网站导航");
  const initial = await order();
  const first = initial[0];
  failSort = true;
  await page
    .getByRole("button", { name: "下移 " + first, exact: true })
    .click();
  await page.getByRole("status").filter({ hasText: "测试保存失败" }).waitFor();
  assert.deepEqual(await order(), initial);
  failSort = false;
  await page
    .getByRole("button", { name: "下移 " + first, exact: true })
    .click();
  await page.getByRole("status").filter({ hasText: "顺序已保存" }).waitFor();
  const moved = [initial[1], initial[0], ...initial.slice(2)];
  assert.deepEqual(await order(), moved);
  await page.getByLabel("筛选资源", { exact: true }).fill("网站");
  assert.equal(await page.locator(".order-buttons").count(), 0);
  await page.getByLabel("筛选资源", { exact: true }).fill("");
  await page.getByLabel("筛选分类", { exact: true }).selectOption("资料");
  await page.locator(".catalog-toolbar > .primary").click();
  let dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
  await dialog.getByLabel("名称", { exact: true }).fill("新网站");
  await dialog.getByLabel("网址", { exact: true }).fill("javascript:alert(1)");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await dialog.getByRole("alert").waitFor();
  assert.equal(
    await dialog.getByLabel("浏览器", { exact: true }).inputValue(),
    "",
  );
  await dialog
    .getByLabel("网址", { exact: true })
    .fill("https://example.org/new");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await order(), ["新网站", ...moved]);
  await page.reload();
  await page.locator(".res-row").first().waitFor();
  assert.deepEqual(await order(), ["新网站", ...moved]);
  console.log(
    "PASS 前端接口替身验证排序失败回滚、搜索隐藏、非法网址、新增置顶及刷新",
  );
  await nav("工具与 Agent");
  await page.locator(".app-card .resource-icon > span").first().waitFor();
  assert.equal(await page.locator(".app-card").count(), 5);
  await page.screenshot({ path: join(out, "tools-light-1280.png") });
  await page.locator(".catalog-toolbar > .primary").click();
  dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
  await dialog.getByRole("button", { name: "选择", exact: true }).click();
  await page.waitForFunction(
    () =>
      document.querySelector('input[aria-label="名称"]')?.value ===
      "自动名称.exe",
  );
  assert.equal(
    await dialog.getByLabel("名称", { exact: true }).inputValue(),
    "自动名称.exe",
  );
  await dialog.getByLabel("名称", { exact: true }).fill("可修改名称");
  await dialog.getByRole("button", { name: "选择", exact: true }).click();
  assert.equal(
    await dialog.getByLabel("名称", { exact: true }).inputValue(),
    "可修改名称",
  );
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.getByRole("button", { name: "紧凑列表", exact: true }).click();
  await page.reload();
  await page.getByRole("button", { name: "紧凑列表", exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "紧凑列表", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  console.log("PASS 前端图标异常占位、路径自动命名及修改、视图记忆");
  for (const theme of ["浅色", "深色"]) {
    await nav("设置");
    await page.getByRole("button", { name: theme, exact: true }).click();
    for (const width of [1280, 1920, 854, 640]) {
      await page.setViewportSize({
        width,
        height: width === 1920 ? 1080 : width < 1000 ? 480 : 720,
      });
      await nav("网站导航");
      await inside(
        page
          .locator(".sidebar-bottom")
          .getByRole("button", { name: "设置", exact: true }),
      );
      assert(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
        "页面不应横向溢出",
      );
      await page.locator(".catalog-toolbar > .primary").click();
      dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
      await inside(dialog.getByRole("button", { name: "保存", exact: true }));
      await inside(dialog.getByRole("button", { name: "取消", exact: true }));
      await page.screenshot({
        path: join(out, `editor-${theme}-${width}.png`),
      });
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
    }
  }
  await nav("设置");
  await page.reload();
  await page.getByRole("heading", { name: "设置", exact: true }).waitFor();
  assert.equal(await page.locator(".sidebar .version").count(), 0);
  await page.getByLabel("应用版本", { exact: true }).waitFor();
  await nav("网站导航");
  await page.goBack();
  await page.getByRole("heading", { name: "设置", exact: true }).waitFor();
  const cdp = await page.context().newCDPSession(page);
  for (const scale of [1.25, 1.5, 2]) {
    for (const physical of [
      { width: 1280, height: 720 },
      { width: 1920, height: 1080 },
    ]) {
      const viewport = {
        width: Math.floor(physical.width / scale),
        height: Math.floor(physical.height / scale),
      };
      await page.setViewportSize(viewport);
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        ...viewport,
        deviceScaleFactor: scale,
        mobile: false,
      });
      assert.equal(await page.evaluate(() => devicePixelRatio), scale);
      for (const theme of ["浅色", "深色"]) {
        await nav("设置");
        await page.getByRole("button", { name: theme, exact: true }).click();
        await nav("网站导航");
        await inside(
          page
            .locator(".sidebar-bottom")
            .getByRole("button", { name: "设置", exact: true }),
        );
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          "缩放后页面不能横向溢出",
        );
        const move = page.locator(".order-buttons button").first();
        await move.scrollIntoViewIfNeeded();
        await inside(move);
        await page.locator(".catalog-toolbar > .primary").click();
        dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
        await inside(dialog.getByRole("button", { name: "保存", exact: true }));
        await inside(dialog.getByRole("button", { name: "取消", exact: true }));
        await page.screenshot({
          path: join(out, `scale-${scale}-${physical.width}-${theme}.png`),
        });
        assert.deepEqual(
          await page.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
          })),
          viewport,
        );
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
      }
    }
  }
  await cdp.send("Emulation.clearDeviceMetricsOverride");
  console.log(
    "PASS 浏览器进程内 125%、150%、200% 显示密度与有效视口缩放，Windows 系统设置未更改",
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS 前端四种有效视口、浅深主题、设置入口、弹窗按钮、路由刷新返回",
    out,
  );
} finally {
  await browser?.close();
  server.httpServer.close();
}

import { chromium } from "playwright-core";
import { DatabaseSync } from "node:sqlite";
import { spawn, execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

// 所有测试数据和截图写入调用者指定的证据目录，不使用现有 data。
const out = mkdtempSync(join(resolve(process.argv[2]), "experience-"));
const root = join(out, "测试 数据");
const project = join(out, "中文 空格 项目");
mkdirSync(join(root, "db"), { recursive: true });
mkdirSync(project);
const program = join(process.env.SystemRoot, "System32", "notepad.exe");
const shortcut = join(out, "中文 快捷方式.lnk");
const script = join(out, "脚本 入口.cmd");
writeFileSync(script, "@echo off\r\n");
const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
execFileSync(
  "powershell",
  [
    "-NoProfile",
    "-Command",
    `$shell=New-Object -ComObject WScript.Shell; $link=$shell.CreateShortcut(${quote(shortcut)}); $link.TargetPath=${quote(program)}; $link.Save()`,
  ],
  { windowsHide: true },
);
const old = new DatabaseSync(join(root, "db", "codepivot.db"));
for (const file of ["001.sql", "002.sql", "003.sql"])
  old.exec(readFileSync(join("src-tauri", "migrations", file), "utf8"));
const resources = [
  { kind: "app", title: "旧工具", target: program, category: "开发" },
  { kind: "command", title: "旧 Agent", target: program, category: "开发" },
  {
    kind: "project",
    title: "旧项目",
    target: project,
    category: "保留项目分类",
    program,
    terminal: program,
  },
  {
    kind: "web",
    title: "网站 A",
    target: "https://example.org/a",
    category: "资料",
    createdAt: 10,
    program,
  },
  {
    kind: "web",
    title: "网站 B",
    target: "https://example.org/b",
    category: "资料",
    createdAt: 20,
  },
  {
    kind: "web",
    title: "网站 C",
    target: "https://example.org/c",
    category: "资料",
    createdAt: 20,
    favorite: true,
    uses: 90,
  },
  {
    kind: "web",
    title: "其他网站",
    target: "https://example.org/other",
    category: "其他",
    createdAt: 30,
  },
  { kind: "app", title: "快捷方式工具", target: shortcut, category: "本地" },
  { kind: "command", title: "脚本工具", target: script, category: "本地" },
  {
    kind: "app",
    title: "超长名称".repeat(24),
    target: "F:\\不存在\\" + "长路径".repeat(100) + "\\tool.exe",
    category: "本地",
  },
];
const hidden = {
  note: "原备注",
  tags: "原标签",
  aliases: "原别名",
  subcategory: "旧子分类",
  sortOrder: 0,
  args: ["--旧参数"],
  cwd: project,
  site: "https://example.org/legacy",
  icon: "",
  createdAt: 1,
  updatedAt: 2,
  lastUsedAt: 0,
  uses: 0,
  favorite: false,
  program: "",
  terminal: "",
  initials: "",
};
const original = new Map();
for (const [index, resource] of resources.entries()) {
  const value = {
    ...hidden,
    ...resource,
    id: index + 1,
    lastUsedAt: 1_767_000_000 + index,
  };
  const raw = JSON.stringify(value);
  old.prepare("INSERT INTO resources(payload) VALUES(?)").run(raw);
  original.set(index + 1, value);
}
old
  .prepare("INSERT INTO entries(name,kind,payload) VALUES(?,?,?)")
  .run("旧工作区", "workspace", Buffer.from("[1,2,3]"));
old
  .prepare("INSERT INTO entries(name,kind,payload) VALUES(?,?,?)")
  .run("旧片段", "snippet", Buffer.from("snippet-test-only"));
old.close();
console.log("证据目录", out);
const exe = resolve("src-tauri/target/release/codepivot-workbench.exe");
let expectedOrder;
async function run(restart) {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  server.close();
  await once(server, "close");
  const child = spawn(exe, [], {
    windowsHide: true,
    env: {
      ...process.env,
      CODEPIVOT_DATA_DIR: root,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
        "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
    },
  });
  let diagnostics = "";
  child.stderr.on("data", (value) => {
    diagnostics = (diagnostics + value.toString()).slice(-4000);
  });
  let browser;
  try {
    for (let attempt = 0; attempt < 80 && !browser; attempt++) {
      assert.equal(
        child.exitCode,
        null,
        "测试实例提前退出，请检查是否有其他 CodePivot 实例运行",
      );
      await delay(250);
      browser = await chromium
        .connectOverCDP("http://127.0.0.1:" + port, { timeout: 1000 })
        .catch((error) => {
          if (attempt === 25) console.log(error.message.slice(0, 500));
          return null;
        });
    }
    assert(browser, "未能连接测试 WebView2 " + diagnostics);
    const context = browser.contexts()[0];
    const page = context.pages()[0] || (await context.waitForEvent("page"));
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const invoke = (command, args = {}) =>
      page.evaluate(
        ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
        { command, args },
      );
    const nav = (name) =>
      page
        .locator(".sidebar")
        .getByRole("button", { name, exact: true })
        .click();
    const all = () => invoke("resources");
    const visibleOrder = () =>
      page
        .getByRole("region", { name: "资料", exact: true })
        .locator(".res-main b")
        .allTextContents();
    async function menu(title, action) {
      await page.getByLabel("更多操作 " + title, { exact: true }).click();
      await page
        .locator(".entry-menu[open]")
        .getByRole("button", { name: action, exact: true })
        .click();
    }
    async function inside(locator, label) {
      await locator.scrollIntoViewIfNeeded();
      const rect = await locator.boundingBox();
      const viewport = await page.evaluate(() => ({
        width: innerWidth,
        height: innerHeight,
      }));
      assert(
        rect &&
          rect.x >= 0 &&
          rect.y >= 0 &&
          rect.x + rect.width <= viewport.width + 1 &&
          rect.y + rect.height <= viewport.height + 1,
        label + "必须位于窗口内",
      );
    }
    await page.locator("h1").waitFor();
    assert.equal((await invoke("app_info")).dbVersion, 4);
    if (restart) {
      await page.locator('html[data-theme="dark"]').waitFor();
      assert.equal((await invoke("app_info")).preferences.lastPage, "settings");
      assert.equal(await page.locator("h1").textContent(), "设置");
      await nav("工具与 Agent");
      assert.equal(
        await page
          .getByRole("button", { name: "紧凑列表", exact: true })
          .getAttribute("aria-pressed"),
        "true",
      );
      await nav("网站导航");
      assert.deepEqual(await visibleOrder(), expectedOrder);
      assert(
        (await invoke("workspaces")).some((r) => r.name === "工作区已编辑"),
      );
      console.log("PASS 重启恢复网站顺序、工具视图、设置页面主题和工作区");
      assert.deepEqual(errors, []);
      return;
    }
    assert.equal((await all()).length, resources.length);
    assert.equal(await page.getByText("旧工作区", { exact: true }).count(), 1);
    assert.equal(await page.getByText("旧片段", { exact: true }).count(), 0);
    assert.equal(await page.locator(".workspace-section").count(), 1);
    const backup = readdirSync(join(root, "backups")).find((name) =>
      name.startsWith("before-v4-"),
    );
    assert(backup);
    const b = new DatabaseSync(join(root, "backups", backup), {
      readOnly: true,
    });
    assert.equal(b.prepare("PRAGMA user_version").get().user_version, 3);
    assert.equal(
      b.prepare("SELECT COUNT(*) AS count FROM resources").get().count,
      resources.length,
    );
    b.close();
    console.log("PASS v3 数据迁移、旧记录数量及升级前备份");
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.screenshot({ path: join(out, "home-light-1280.png") });
    for (const [navigation, title, fields] of [
      ["工具与 Agent", "旧工具", ["名称", "目标路径", "分类"]],
      ["工具与 Agent", "旧 Agent", ["名称", "目标路径", "分类"]],
      ["网站导航", "网站 A", ["名称", "网址", "浏览器", "分类"]],
      ["项目", "旧项目", ["名称", "目标路径"]],
    ]) {
      await nav(navigation);
      await page.locator(".catalog-toolbar > .primary").click();
      let dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
      assert.equal(await dialog.locator("label").count(), fields.length);
      for (const field of fields)
        await dialog.getByLabel(field, { exact: true }).waitFor();
      await inside(
        dialog.getByRole("button", { name: "保存", exact: true }),
        "新增保存按钮",
      );
      await dialog.getByRole("button", { name: "取消", exact: true }).click();
      await menu(title, "编辑");
      dialog = page.getByRole("dialog", { name: "编辑入口", exact: true });
      assert.equal(await dialog.locator("label").count(), fields.length);
      await dialog.getByLabel("名称", { exact: true }).fill(title + " 已编辑");
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
      const value = (await all()).find((r) => r.title === title + " 已编辑");
      const before = original.get(value.id);
      for (const key of [
        "tags",
        "aliases",
        "note",
        "subcategory",
        "sortOrder",
        "favorite",
        "createdAt",
        "args",
        "cwd",
        "terminal",
        "site",
      ])
        assert.deepEqual(value[key], before[key], title + "保留" + key);
      if (
        value.kind === "project" ||
        value.kind === "app" ||
        value.kind === "command"
      )
        assert.equal(value.program, before.program);
      if (value.kind === "project")
        assert.equal(value.category, before.category);
    }
    console.log("PASS 新增编辑字段数量和旧记录隐藏字段保留");
    await nav("网站导航");
    await page.locator(".catalog-toolbar > .primary").click();
    let dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
    await dialog.getByLabel("名称", { exact: true }).fill("非法网址");
    await dialog
      .getByLabel("网址", { exact: true })
      .fill("javascript:alert(1)");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.getByRole("alert").waitFor();
    assert.equal((await all()).length, resources.length);
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
    assert.deepEqual(await visibleOrder(), [
      "网站 C",
      "网站 B",
      "网站 A 已编辑",
    ]);
    assert(
      await page
        .getByRole("button", { name: "上移 网站 C", exact: true })
        .isDisabled(),
    );
    assert(
      await page
        .getByRole("button", { name: "下移 网站 A 已编辑", exact: true })
        .isDisabled(),
    );
    await page
      .getByRole("button", { name: "下移 网站 C", exact: true })
      .click();
    await page.getByRole("status").filter({ hasText: "顺序已保存" }).waitFor();
    assert.deepEqual(await visibleOrder(), [
      "网站 B",
      "网站 C",
      "网站 A 已编辑",
    ]);
    await page.getByLabel("筛选分类", { exact: true }).selectOption("资料");
    assert.equal(await page.getByText("其他网站", { exact: true }).count(), 0);
    await page
      .getByRole("button", { name: "上移 网站 C", exact: true })
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="资料"] .res-main b')
          ?.textContent === "网站 C",
    );
    // 注入测试故障仅作用于本测试 WebView2，用来验证真实前端回滚路径。
    await page.evaluate(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      window.__originalInvoke = invoke;
      window.__TAURI_INTERNALS__.invoke = (command, args, options) =>
        command === "reorder_website"
          ? Promise.reject("测试模拟保存失败")
          : invoke(command, args, options);
    });
    await page
      .getByRole("button", { name: "下移 网站 C", exact: true })
      .click();
    await page
      .getByRole("status")
      .filter({ hasText: "测试模拟保存失败" })
      .waitFor();
    assert.deepEqual(await visibleOrder(), [
      "网站 C",
      "网站 B",
      "网站 A 已编辑",
    ]);
    await page.evaluate(() => {
      window.__TAURI_INTERNALS__.invoke = window.__originalInvoke;
      delete window.__originalInvoke;
    });
    await page.getByLabel("筛选资源", { exact: true }).fill("网站");
    assert.equal(await page.locator(".order-buttons").count(), 0);
    await page.getByLabel("筛选资源", { exact: true }).fill("");
    await page.locator(".catalog-toolbar > .primary").click();
    dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
    await dialog.getByLabel("名称", { exact: true }).fill("新网站");
    await dialog
      .getByLabel("网址", { exact: true })
      .fill("https://example.org/new");
    assert.equal(
      await dialog.getByLabel("浏览器", { exact: true }).inputValue(),
      "",
    );
    assert.equal(
      await dialog.getByLabel("分类", { exact: true }).inputValue(),
      "资料",
    );
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    expectedOrder = ["新网站", "网站 C", "网站 B", "网站 A 已编辑"];
    assert.deepEqual(await visibleOrder(), expectedOrder);
    await page.reload();
    await page.locator("h1").waitFor();
    assert.deepEqual(await visibleOrder(), expectedOrder);
    console.log(
      "PASS 网站边界、分类内排序、搜索隐藏、失败回滚、新增置顶和刷新持久化",
    );
    await nav("工具与 Agent");
    assert.equal(await page.locator(".app-card").count(), 5);
    await page.locator(".app-card .resource-icon img").first().waitFor();
    const pixels = await invoke("resource_icon", { path: shortcut });
    assert.equal(pixels?.rgba.length, 4096);
    assert.equal(await invoke("resource_icon", { path: script }), null);
    assert(
      (await page.locator(".app-card .resource-icon > span").count()) >= 2,
    );
    await page.screenshot({ path: join(out, "tools-light-1280.png") });
    await page.getByRole("button", { name: "紧凑列表", exact: true }).click();
    await page.reload();
    await page.locator("h1").waitFor();
    assert.equal(
      await page
        .getByRole("button", { name: "紧凑列表", exact: true })
        .getAttribute("aria-pressed"),
      "true",
    );
    console.log("PASS EXE 和快捷方式本地图标、脚本占位图标及视图记忆");
    await nav("工作台");
    await page
      .getByRole("button", { name: "编辑工作区 旧工作区", exact: true })
      .click();
    dialog = page.getByRole("dialog", { name: "管理工作区", exact: true });
    await dialog.getByLabel("工作区名称", { exact: true }).fill("工作区已编辑");
    await dialog.getByRole("button", { name: "保存", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(
      await page.getByText("工作区已编辑", { exact: true }).count(),
      1,
    );
    await nav("保险箱");
    assert.equal(await page.getByText("旧工作区", { exact: true }).count(), 0);
    await page.getByRole("button", { name: "普通片段", exact: true }).click();
    await page.getByText("旧片段", { exact: true }).waitFor();
    assert.equal(
      await invoke("entry_action", { id: 2, action: "read" }),
      "snippet-test-only",
    );
    await invoke("add_entry", {
      name: "密钥测试",
      kind: "secret",
      value: "test-only-value",
    });
    const secret = (await invoke("entries")).find((r) => r[1] === "密钥测试");
    assert.equal(
      await invoke("entry_action", { id: secret[0], action: "reveal" }),
      "test-only-value",
    );
    await nav("工作台");
    assert.equal(await page.getByText("密钥测试", { exact: true }).count(), 0);
    assert.equal(
      await page.getByText("test-only-value", { exact: true }).count(),
      0,
    );
    // 使用无 IDE 的新项目验证系统默认打开，测试后只关闭这个独立测试目录的资源管理器窗口。
    const newProject = await invoke("save_resource", {
      resource: { kind: "project", title: "无配置项目", target: project },
    });
    await invoke("open_resource", { id: newProject, action: "open" });
    await delay(700);
    execFileSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `$shell=New-Object -ComObject Shell.Application; foreach($window in $shell.Windows()){try{if($window.Document.Folder.Self.Path -eq ${quote(project)}){$window.Quit()}}catch{}}`,
      ],
      { windowsHide: true },
    );
    console.log(
      "PASS 旧工作区编辑、保险箱隔离、DPAPI 兼容及无 IDE 项目打开目录",
    );
    for (const theme of ["浅色", "深色"]) {
      await nav("设置");
      await page.getByRole("button", { name: theme, exact: true }).click();
      await page
        .locator(`html[data-theme="${theme === "浅色" ? "light" : "dark"}"]`)
        .waitFor();
      for (const size of [
        { width: 1280, height: 720 },
        { width: 1920, height: 1080 },
        { width: 854, height: 480 },
        { width: 640, height: 480 },
      ]) {
        await page.setViewportSize(size);
        await nav("网站导航");
        const settings = page
          .locator(".sidebar-bottom")
          .getByRole("button", { name: "设置", exact: true });
        await inside(settings, "设置入口");
        assert.equal(await settings.getAttribute("title"), "设置");
        assert(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth + 1,
          ),
          "页面不能横向溢出",
        );
        await inside(
          page.getByRole("button", { name: "下移 新网站", exact: true }),
          "排序按钮",
        );
        await page.locator(".catalog-toolbar > .primary").click();
        dialog = page.getByRole("dialog", { name: "添加入口", exact: true });
        await inside(
          dialog.getByRole("button", { name: "保存", exact: true }),
          "弹窗保存按钮",
        );
        await inside(
          dialog.getByRole("button", { name: "取消", exact: true }),
          "弹窗取消按钮",
        );
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
        await page.screenshot({
          path: join(
            out,
            `web-${theme === "浅色" ? "light" : "dark"}-${size.width}.png`,
          ),
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await nav("工具与 Agent");
    await menu("旧工具 已编辑", "编辑");
    await page.screenshot({ path: join(out, "tool-editor-dark-1280.png") });
    await page
      .getByRole("dialog", { name: "编辑入口", exact: true })
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await nav("设置");
    await page.reload();
    await page.locator("h1").waitFor();
    assert.equal(await page.locator("h1").textContent(), "设置");
    await nav("网站导航");
    await page.goBack();
    assert.equal(await page.locator("h1").textContent(), "设置");
    await nav("工作台");
    await nav("设置");
    await page.waitForFunction(
      () => document.documentElement.dataset.theme === "dark",
    );
    await delay(500);
    assert.equal((await invoke("app_info")).preferences.lastPage, "settings");
    assert.deepEqual(errors, []);
    console.log("PASS 浅深主题、四种视口、设置入口、弹窗按钮、路由刷新和返回");
  } finally {
    await browser?.close();
    if (child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
}
if (process.argv.includes("--seed-only")) {
  console.log("SEED " + join(root, "db", "codepivot.db"));
} else {
  await run(false);
  await delay(800);
  await run(true);
  const final = new DatabaseSync(join(root, "db", "codepivot.db"), {
    readOnly: true,
  });
  assert.equal(
    final
      .prepare(
        "SELECT COUNT(*) AS count FROM resources WHERE website_order IS NOT NULL",
      )
      .get().count,
    5,
  );
  assert.equal(
    final
      .prepare("SELECT COUNT(DISTINCT website_order) AS count FROM resources")
      .get().count,
    5,
  );
  final.close();
  console.log("PASS 网站顺序唯一，体验验收完成", out);
}

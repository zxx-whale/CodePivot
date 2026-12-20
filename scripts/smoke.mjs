import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const out = mkdtempSync(join(resolve(process.argv[2]), "desktop-"));
const exe = resolve(
  process.argv[3] || "src-tauri/target/release/codepivot-workbench.exe",
);
assert(existsSync(exe));
const root = join(out, "测试 数据");
mkdirSync(root);
console.log(out);
async function run(restart) {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  server.close();
  await once(server, "close");
  const env = {
    ...process.env,
    CODEPIVOT_DATA_DIR: root,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
  };
  const child = spawn(exe, [], { env, windowsHide: false });
  let browser;
  try {
    for (let attempt = 0; attempt < 80 && !browser; attempt++) {
      assert.equal(child.exitCode, null, "应用提前退出");
      await delay(250);
      browser = await chromium
        .connectOverCDP("http://127.0.0.1:" + port, { timeout: 1500 })
        .catch((e) => {
          if (attempt === 25) console.log(e.message.slice(0, 220));
          return null;
        });
    }
    if (!browser)
      console.log(
        "database",
        existsSync(join(root, "db", "codepivot.db")),
        "webview",
        existsSync(join(root, "webview", "EBWebView")),
      );
    assert(browser, "未连接到本次 WebView2");
    const ctx = browser.contexts()[0];
    const page =
      ctx.pages()[0] || (await ctx.waitForEvent("page", { timeout: 8000 }));
    page.setDefaultTimeout(6000);
    await page.locator("h1").waitFor();
    assert.equal(new URL(page.url()).hostname, "tauri.localhost");
    const info = () =>
      page.evaluate(() => window.__TAURI_INTERNALS__.invoke("app_info"));
    assert((await info()).dataDir.endsWith(root));
    assert(existsSync(join(root, "db", "codepivot.db")));
    if (restart) {
      await page.locator('html[data-theme="dark"]').waitFor();
      assert.equal((await info()).preferences.lastPage, "settings");
      console.log("PASS 重启恢复深色主题和设置页");
      return;
    }
    await page.screenshot({ path: join(out, "home.png") });
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "设置", exact: true }).click();
    await page.getByRole("button", { name: "深色" }).click();
    await page.locator('html[data-theme="dark"]').waitFor();
    assert.equal((await info()).preferences.theme, "dark");
    await page.screenshot({ path: join(out, "settings.png") });
    console.log("PASS SQLite、主题切换和面板键盘操作");
    const second = spawn(exe, [], { env, windowsHide: true });
    try {
      const exit = await once(second, "exit", {
        signal: AbortSignal.timeout(6000),
      });
      assert.equal(exit[0], 0);
      assert.equal(child.exitCode, null);
      console.log("PASS 第二实例退出，第一实例保持运行");
    } finally {
      if (second.exitCode === null) second.kill();
    }
  } finally {
    if (browser) await browser.close();
    if (child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
  }
}
await run(false);
await delay(800);
await run(true);

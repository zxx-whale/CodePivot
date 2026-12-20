import { chromium } from "playwright-core";
import { preview } from "vite";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
const out = mkdtempSync(join(process.argv[2], "preview-"));
const server = await preview({
  preview: { host: "127.0.0.1", port: 1439, strictPort: true },
});

let browser;
try {
  browser = await chromium.launch({
    channel: "msedge",
    headless: true,
    args: ["--disable-background-networking"],
  });
  const page = await browser.newPage({
    viewport: { width: 1180, height: 780 },
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).hostname === "127.0.0.1"
      ? route.continue()
      : route.abort(),
  );
  page.setDefaultTimeout(20000);
  await page.goto(server.resolvedUrls.local[0], {
    waitUntil: "domcontentloaded",
  });
  await page.locator("h1").waitFor();
  console.log(out);
  await page.screenshot({ path: join(out, "preview-home.png") });
  await page.getByRole("navigation").getByText("资源库").click();
  await page.getByText("＋ 添加资源").click();
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder("你想打开什么？").fill("测试");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "设置", exact: true }).click();
  await page.getByRole("button", { name: "深色" }).click();
  await page.locator("html[data-theme=dark]").waitFor();
  await page.screenshot({ path: join(out, "preview-settings.png") });
  console.log("PASS Edge 预览页面与主题、添加弹窗、键盘搜索");
} finally {
  await browser?.close();
  server.httpServer.close();
}

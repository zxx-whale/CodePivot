import { createReadStream, readFileSync, statSync } from "node:fs";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const fileName = "codepivot-workbench.exe";
const downloadPath = `downloads/${fileName}`;
const executable = new URL(`../install/${fileName}`, import.meta.url);
const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  base: "./",
  publicDir: false,
  server: {
    host: "127.0.0.1",
    port: 1421,
    strictPort: true,
    fs: { allow: [root] },
  },
  build: { outDir: "dist" },
  plugins: [
    {
      name: "codepivot-download",
      transformIndexHtml(html) {
        const size = statSync(executable).size / 1_000_000;
        return html.replace("{{downloadSize}}", `${size.toFixed(1)} MB`);
      },
      configureServer(server) {
        // 只提供可执行文件，避免暴露 install 里的备份和本地配置。
        server.middlewares.use((req, res, next) => {
          if (req.url?.split("?")[0] !== `/${downloadPath}`) return next();
          if (req.method !== "GET" && req.method !== "HEAD") {
            res.writeHead(405, { Allow: "GET, HEAD" }).end();
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": statSync(executable).size,
            "Content-Disposition": `attachment; filename="${fileName}"`,
            "Cache-Control": "no-store",
          });
          if (req.method === "HEAD") res.end();
          else
            pipeline(createReadStream(executable), res, (error) => {
              if (error && !req.destroyed)
                server.config.logger.error(error.message);
            });
        });
      },
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: downloadPath,
          source: readFileSync(executable),
        });
      },
    },
  ],
});

# CodePivot / 码枢

Windows x64 本地开发者工作台。采用 Tauri 2、React、TypeScript 与 SQLite，使用系统 WebView2。

## 开发

安装 Node、pnpm、Rust MSVC、Visual Studio C++ 构建工具与 Windows SDK 后，在仓库根目录执行以下命令。

```powershell
pnpm install --frozen-lockfile --store-dir .cache/pnpm-store
New-Item -ItemType Directory -Force data
pnpm desktop:dev
```

使用 `pnpm desktop:build` 生成免安装程序。单独运行 `pnpm dev` 只能预览前端。开发脚本仅为本次进程设置工具链与数据路径。

## 数据与验收

开发时使用项目下的 `data`。免安装版首次启动选择本地可写目录，路径记录在程序旁的 `codepivot-data-dir.txt`。不要将个人数据或路径记录提交到仓库。审计日志和实机截图单独交付。

参见 [用户指南](docs/用户指南.md)、[开发进度](docs/开发进度.md)、[安全与隐私](docs/安全与隐私.md) 和 [缓存规则](docs/缓存规则.md)。

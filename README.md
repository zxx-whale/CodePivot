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

## 本机试用

直接启动 install/codepivot-workbench.exe。此目录中另有仅适用于本机的数据位置记录，已从 Git 排除。向其他机器复制免安装程序时仅复制 EXE，首次运行选择数据目录。程序未签名，需安装 WebView2。没有添加系统启动项。

工作台支持本地资源、项目、网站、程序、工作区、加密条目和只读目录统计。完整范围与限制见开发进度。首次试用请用假值验证加密条目。

## 截图

截图按项目要求与源码分离。使用 node scripts/preview.mjs 加仓库外的审计目录路径生成 preview-home.png 与 preview-settings.png。这两张图展示 Edge 预览，实机检查由 scripts/ui.ps1 单独执行。

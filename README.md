# CodePivot / 码枢

面向高频电脑工作的 Windows x64 本地优先工作台。当前提供文件、目录、网站与应用入口管理、命令面板、桌面场景快照、数据库备份，以及接入 Hermes 的需求下发、方案审核、失败重试和执行回溯。采用 Tauri 2、React、TypeScript 与 SQLite，使用系统 WebView2。

## 开发

安装 Node、pnpm、Rust MSVC、Visual Studio C++ 构建工具与 Windows SDK 后，在仓库根目录执行以下命令。

```powershell
pnpm install --frozen-lockfile --store-dir .cache/pnpm-store
New-Item -ItemType Directory -Force data
pnpm desktop:dev
```

使用 `pnpm desktop:build` 生成免安装程序，`pnpm dev` 只能预览前端。官网开发使用 `pnpm website:dev`（`http://127.0.0.1:1421`），构建使用 `pnpm website:build`，产物在 `website/dist`。官网构建会读取 `install/codepivot-workbench.exe` 作为下载包；该 EXE 不随源码提交，新克隆仓库需先准备此文件。开发脚本仅为本次进程设置工具链与数据路径。

## 数据与验收

开发时使用项目下的 `data`。免安装版首次启动选择本地可写目录，路径记录在程序旁的 `codepivot-data-dir.txt`。不要将个人数据或路径记录提交到仓库。需求下发的任务、方案、审核意见和执行记录保存在 `data/workflow/jobs`，可能包含本地路径与项目信息，同样不要公开。审计日志和实机截图单独交付。

参见 [用户指南](docs/用户指南.md)、[开发进度](docs/开发进度.md)、[安全与隐私](docs/安全与隐私.md) 和 [缓存规则](docs/缓存规则.md)。

## 本机试用

桌面免安装构建位于 `src-tauri/target/release/codepivot-workbench.exe`；官网下载入口读取 `install/codepivot-workbench.exe`。程序未签名，需安装 WebView2，没有添加系统启动项。

首页通过「需求下发」「场景布置」「常用收藏」「最近使用」四个页签切换。需求下发支持方案审核、带意见驳回、失败重试和执行回溯；实际派发与验收由本机 Hermes / pivot 脚本完成。Ctrl+K 搜索资源、场景及动作。场景支持启动清单、主动选择窗口后捕获桌面快照、恢复和仅整理。快照保存路径、标题、参数及布局，无法恢复未保存文档或应用内部状态。首次试用请用假值验证加密条目。

设置提供打开数据目录、一致性数据库备份和失效路径检查。删除资源前明确处理场景引用，清空后的场景保留。数据库版本仍为 4，旧数组清单继续兼容，旧版数据库升级前自动备份。配置导入导出留到后续版本。

完整功能和边界见[用户指南](docs/用户指南.md)、[更新记录](CHANGELOG.md)和[M4 验收记录](docs/v0.2.0-M4验收.md)。

## 截图

截图按项目要求与源码分离，不嵌入用户桌面或个人数据。M4 使用 `scripts/safety-preview.mjs` 生成设置与引用删除的浏览器截图，使用 `scripts/safety-native.ps1` 对隔离合成数据生成真实桌面证据。每次输出的实际目录和测试结果记录在 M4 验收文档中。M3 桌面快照证据见其阶段验收记录。

本机 M4 浏览器截图位于 `.cache/m4-evidence/safety-preview-tNZHIW`，原生成功证据位于 `.cache/m4-evidence/safety-native-b4e4994c32654ed68fe82c024eb3c92d`。原生目录中的 `backup-native.png` 显示真实备份成功结果，`restored-copy-native.png` 显示备份副本启动后的检查结果。截图未提交 Git，原始数据库和日志请勿公开分享。

# CodePivot 体验迭代交付记录

## 使用变化

- 工具和 Agent 的新增、编辑表单仅保留名称、目标路径、分类。
- 网站表单仅保留名称、网址、浏览器、分类，默认使用系统浏览器。
- 项目表单仅保留名称、目标路径，旧 IDE、终端等配置继续保留。
- 路径选择后，名称为空时自动填写文件或目录名，用户可以修改。
- 工具默认按分类显示图标网格，可切换紧凑列表并记住选择。更多菜单保留打开、编辑、定位、复制、收藏、创建副本和删除入口等操作。
- 网站同分类内提供上移、下移，搜索时隐藏排序按钮。
- 工作区位于工作台顶部，管理窗口支持全部工作区的新建、编辑、启动和删除。
- 保险箱为独立导航入口，工作台仅查询工作区，不读取密钥或片段。
- 设置固定在侧栏底部，窄视口保留齿轮图标和悬停提示。
- 侧栏不再显示版本号，应用版本统一放在设置页的“关于 CodePivot”中。

## 主要文件

| 范围                     | 文件                                                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| 共享表单与图标           | `src/components/ResourceEditor.tsx`、`ResourceIcon.tsx`                                                    |
| 资源页面、分组和网站排序 | `src/pages/Catalog.tsx`、`src/catalog.ts`                                                                  |
| 工作区和保险箱           | `src/components/Workspaces.tsx`、`src/pages/Home.tsx`、`src/pages/Desk.tsx`、`src-tauri/src/workspaces.rs` |
| 导航、设置、布局         | `src/App.tsx`、`src/pages/Settings.tsx`、`src/styles/app.css`、`library.css`                               |
| 数据和启动兼容           | `src-tauri/src/resources.rs`、`src-tauri/src/db.rs`、`src-tauri/src/lib.rs`                                |
| 本地图标                 | `src-tauri/src/icons.rs`                                                                                   |
| 数据迁移                 | `src-tauri/migrations/004.sql`                                                                             |
| 测试与验收               | `src/catalog.test.ts`、Rust 模块测试、`scripts/experience*.mjs`、`scripts/experience-native.ps1`           |

## 数据迁移与兼容

数据库升级至 v4，仅新增可空的 `resources.website_order INTEGER` 和部分唯一索引，所有原列及 JSON 字段保留。

旧库升级前沿用 `VACUUM INTO` 生成 `backups/before-v4-*.db`。网站排序迁移在事务中执行，失败时回滚并报告错误，不删除、重建数据库。迁移失败和备份保留均有测试。

工具、Agent、网站、项目编辑调用 `patch_resource`，从原 JSON 合并本次展示字段，保留标签、别名、备注、收藏、旧排序、启动参数、工作目录和项目启动配置。名称首字母与更新时间作为派生信息更新。启动统计也使用 JSON 局部更新。

工作区继续使用原 `entries` 数据结构。专用工作区接口仅查询或修改 `kind='workspace'`，保险箱 DPAPI 和剪贴板保护逻辑沿用现有实现。

本地图标通过 Windows API 读取，不上传路径或名称。无法提取时显示名称首字，图标异常不会阻止保存、列表显示或启动。

正式 `data/db/codepivot.db` 仅作只读核对，仍为 v3，工具、项目、网站各一条。验收数据库均为独立生成或复制的测试数据。

## 网站最终排序规则

1. v3 旧数据按照原 `sortOrder` 升序、`createdAt` 降序、`id` 降序初始化唯一顺序。保留旧排序值的优先级，同值记录保持稳定。
2. 新增网站分配当前最小顺序减一，插入分类最前，不改变其他网站的相对顺序。连续新增自然按添加时间从新到旧排列。
3. 上移、下移仅交换相同规范化分类中的真实相邻网站。后端校验客户端相邻编号，防止过时列表误排。
4. 顺序交换在事务中持久化，唯一索引防止重复。前端先更新显示，保存失败恢复原顺序并提示原因。
5. 分类第一项禁用上移，最后一项禁用下移，搜索结果隐藏排序按钮。

## 实际验证结果

| 命令或检查                                                             | 结果                                                                                                                  |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm.cmd typecheck`                                                   | 通过                                                                                                                  |
| `pnpm.cmd test`                                                        | 2 个文件，9 项测试全部通过                                                                                            |
| `powershell -NoProfile -File scripts/desktop.ps1 check`                | 通过                                                                                                                  |
| `powershell -NoProfile -File scripts/desktop.ps1 test`                 | 25 项 Rust 测试全部通过                                                                                               |
| `powershell -NoProfile -File scripts/desktop.ps1 clippy`               | 通过，警告按错误处理                                                                                                  |
| `powershell -NoProfile -File scripts/desktop.ps1 fmt`                  | 通过                                                                                                                  |
| `pnpm.cmd build`                                                       | 通过                                                                                                                  |
| `pnpm.cmd desktop:build`                                               | 通过，生成 release 桌面程序                                                                                           |
| 对本次修改的 TS、TSX、CSS、MJS 执行 `pnpm.cmd exec prettier --check`   | 通过                                                                                                                  |
| `git diff --check -- src src-tauri`                                    | 通过                                                                                                                  |
| `node scripts/preview.mjs <证据目录>`                                  | 既有 Edge 预览回归通过                                                                                                |
| 以 UTF-8 读取执行 `scripts/native.ps1 -Evidence <证据目录>`            | 既有窗口、关闭隐藏、单实例恢复通过                                                                                    |
| 以 UTF-8 读取执行 `scripts/experience-native.ps1 -Evidence <证据目录>` | 真实桌面表单、隐藏字段保留、分类排序、边界状态、工作区编辑、保险箱入口、无 IDE 项目打开目录、浅深主题、重启持久化通过 |
| `node scripts/experience-preview.mjs <证据目录> <隔离数据库路径>`      | 前端排序失败回滚、搜索隐藏、网址校验、新增置顶、刷新、图标错误占位、路径自动命名、视图记忆、路由返回和刷新通过        |

Rust 测试包含真实本地 EXE 与中文快捷方式图标提取、DPAPI 往返、迁移事务失败回滚、备份保留、排序唯一与重启持久化。

原生窗口实测为 96 DPI，覆盖 1280×720、1920×1080、960×640。浏览器覆盖 1280×720、1920×1080、854×480、640×480。

根据用户选择，未调整 Windows 系统显示比例。在浏览器进程内通过显示密度和有效视口模拟 125%、150%、200%，覆盖 1280×720 与 1920×1080 两种目标物理尺寸、浅深主题。检查了真实 `devicePixelRatio`、有效视口、横向溢出、设置入口、排序按钮和弹窗保存/取消按钮。200% 下网站表单内容可在弹窗内滚动，操作按钮保持可见。

## 验证限制与环境问题

- 现有 `scripts/smoke.mjs` 和新增 `scripts/experience.mjs` 的 WebView2 CDP 连接均失败，调试端口未启用。不能将其视为通过。真实桌面能力使用 Windows 无障碍接口和原生窗口脚本另行验证。
- 前端失败回滚与高密度缩放测试使用明确的内存接口替身，证明前端交互与布局。数据库事务、系统打开和本地图标另由真实 Rust 测试及原生桌面测试验证。
- Windows PowerShell 直接读取无 BOM 的中文原生脚本出现编码解析错误，实际通过 `[scriptblock]::Create([IO.File]::ReadAllText(...))` 以 UTF-8 读取执行，没有改变系统编码配置。
- 未实测修改 Windows 全局缩放或多显示器跨屏移动，用户已要求保持系统显示比例不变。
- 测试覆盖中文、空格、长名称和长路径校验。没有验证所有第三方脚本关联或所有超过 260 字符的外部程序启动组合。
- 全仓 `git diff --check` 会报告原有 `README.md` 合并冲突标记。本次未处理或覆盖该文件。
- 未新增依赖，未修改项目配置文件，未覆盖 `install` 中的旧可执行文件。

## 构建产物与证据

最终桌面程序位于 `src-tauri/target/release/codepivot-workbench.exe`。

本次证据根目录为 `C:\Users\徐\.codex\visualizations\2026\12\20\01a29232-289f-7422-99d9-71ed7424b718`。

- 最终原生体验验收记录及截图位于 `experience-native-37419f8ccc244d6292f90e57cda2bd73`。
- 最终前端缩放与回滚截图位于 `experience-preview-Vx7uxx`。
- 原有预览回归证据位于 `preview-AMDssz`。
- 原有原生窗口回归数据位于 `native-201ea5fe80de4047bc4a2ac7e5bd28a9`。

## 重跑隔离验收

在项目目录中先完成 `pnpm.cmd desktop:build`，然后执行下列命令。所有生成数据均放入指定证据目录，正式数据库不会被用作测试。

```powershell
$evidence = 'C:\Users\徐\.codex\visualizations\2026\12\20\01a29232-289f-7422-99d9-71ed7424b718'
& ([scriptblock]::Create([IO.File]::ReadAllText((Join-Path (Get-Location) 'scripts/experience-native.ps1')))) -Evidence $evidence
```

原生脚本会生成独立 v3 测试库并输出新的证据目录。随后可用该目录中的 `测试 数据/db/codepivot.db` 执行前端测试。

```powershell
node scripts/experience-preview.mjs $evidence '<新证据目录>/测试 数据/db/codepivot.db'
```

import type { Item } from "./catalog";
import { runLaunch } from "./launch";
import { call } from "./services/api";
import { readableError } from "./utils";

export type Rect = { x: number; y: number; width: number; height: number };
export type Monitor = {
  name: string;
  work: Rect;
  dpi: number;
  primary: boolean;
};
export type Layout = { rect: Rect; monitor: Monitor; maximized: boolean };
export type SceneItem = {
  key: string;
  enabled: boolean;
  resourceId: number | null;
  exe: string;
  title: string;
  args: string[];
  cwd: string;
  behavior: "moveExisting" | "alwaysLaunch" | "arrangeOnly";
  timeoutMs: number;
  layout: Layout | null;
};
export type Snapshot = {
  version: 1;
  items: SceneItem[];
  timeoutMs: number;
  updatedAt: number;
  confirmedPlan?: string | null;
};
export type Workspace = {
  id: number;
  name: string;
  ids: number[];
  snapshot?: Snapshot;
};
export type Candidate = {
  key: string;
  exe: string;
  title: string;
  layout: Layout;
  unsupported: string | null;
};
export const sceneLimits =
  "可恢复应用和窗口位置。不保证未保存文档、浏览器标签、终端历史、聊天及应用内部状态。特定文件、项目或网页需绑定资源或可靠参数。不恢复虚拟桌面及精确 Snap/FancyZones。管理员、最小化及工具窗口可能无法捕获或移动，应用也可能拒绝操作。码枢不请求管理员权限、不注入进程、不读取文档内容，不保证完全恢复。";
export function withSnapshot(
  workspace: Workspace,
  snapshot: Snapshot,
): Workspace {
  return {
    ...workspace,
    ids: [
      ...new Set(
        snapshot.items.flatMap((item) =>
          item.resourceId ? [item.resourceId] : [],
        ),
      ),
    ],
    snapshot,
  };
}
export function capturedItem(candidate: Candidate): SceneItem {
  return {
    key: crypto.randomUUID(),
    enabled: true,
    resourceId: null,
    exe: candidate.exe,
    title: candidate.title,
    args: [],
    cwd: "",
    behavior: "moveExisting",
    timeoutMs: 15000,
    layout: structuredClone(candidate.layout),
  };
}
export function resourceItem(item: Item): SceneItem {
  return {
    key: crypto.randomUUID(),
    enabled: true,
    resourceId: item.id,
    exe:
      ["app", "command"].includes(item.kind) &&
      item.target.toLowerCase().endsWith(".exe")
        ? item.target
        : "",
    title: "",
    args: ["app", "command"].includes(item.kind) ? [...item.args] : [],
    cwd: ["app", "command"].includes(item.kind) ? item.cwd : "",
    behavior: "moveExisting",
    timeoutMs: 15000,
    layout: null,
  };
}
export function removeReference(workspace: Workspace, id: number): Workspace {
  return workspace.snapshot
    ? withSnapshot(workspace, {
        ...workspace.snapshot,
        items: workspace.snapshot.items.filter(
          (item) => item.resourceId !== id,
        ),
      })
    : { ...workspace, ids: workspace.ids.filter((value) => value !== id) };
}
export function updateLayouts(workspace: Workspace, candidates: Candidate[]) {
  let updated = 0;
  const used = new Set<string>();
  if (!workspace.snapshot) return { workspace, updated };
  const items = workspace.snapshot.items.map((item) => {
    const same = candidates.filter(
      (w) => !w.unsupported && w.exe.toLowerCase() === item.exe.toLowerCase(),
    );
    const exact = same.filter((w) => item.title && w.title === item.title);
    const matches = item.title ? exact : same;
    if (matches.length !== 1 || used.has(matches[0].key)) return item;
    used.add(matches[0].key);
    updated++;
    return { ...item, layout: structuredClone(matches[0].layout) };
  });
  return {
    workspace: withSnapshot(workspace, { ...workspace.snapshot, items }),
    updated,
  };
}

// 首页和命令面板共用此锁，路由切换不会释放正在执行的任务。
export async function launchWorkspace(
  workspace: Workspace,
  items: Item[],
  reload: () => Promise<void>,
  notify: (message: string) => void,
  mode: "restore" | "arrange" = "restore",
) {
  if (
    workspace.snapshot
      ? !workspace.snapshot.items.length
      : !workspace.ids.length
  ) {
    notify("场景暂无启动项，请编辑场景后再运行");
    return;
  }
  if (workspace.snapshot) {
    window.dispatchEvent(
      new CustomEvent("scene-run", { detail: { workspace, mode } }),
    );
    return;
  }
  const started = await runLaunch("workspace", async () => {
    const sequence = workspace.ids.map((id) => items.find((r) => r.id === id));
    if (
      !window.confirm(
        `按顺序启动场景「${workspace.name}」？\n这是启动清单，不包含窗口布局。外部程序拥有当前用户权限。\n` +
          sequence
            .map((r) => (r ? `${r.title} · ${r.target}` : "入口已移除，将跳过"))
            .join("\n"),
      )
    )
      return;
    notify(`正在启动场景「${workspace.name}」`);
    const failed: string[] = [];
    let opened = 0;
    for (const item of sequence) {
      if (!item) continue;
      try {
        const launched = await runLaunch(
          `resource:${item.id}:open`,
          async () => {
            await call("open_resource", { id: item.id, action: "open" });
          },
        );
        if (launched) opened++;
        else failed.push(`${item.title}（已在启动中，已跳过）`);
      } catch (error) {
        failed.push(`${item.title}（${readableError(error)}）`);
      }
    }
    await reload();
    const message = failed.length
      ? "部分入口启动失败，" + failed.join("、")
      : opened
        ? "场景已启动"
        : "场景中的入口已移除，请编辑场景";
    notify(message);
    if (failed.length) throw new Error(message);
  });
  if (!started) notify("场景正在启动，请稍候");
}

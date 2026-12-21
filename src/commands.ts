import { kinds, type Item } from "./catalog";
import type { Page } from "./types";
import type { Workspace } from "./workspaces";

export const commands = [
  { id: "home", title: "工作台", keywords: "首页 home gzt", page: "home" },
  {
    id: "resources",
    title: "全部资源",
    keywords: "资源 qbzy",
    page: "resources",
  },
  {
    id: "projects",
    title: "文件与目录",
    keywords: "文件夹 项目 wj ml",
    page: "projects",
  },
  {
    id: "websites",
    title: "网站与资料",
    keywords: "网址 wz zl",
    page: "websites",
  },
  { id: "tools", title: "应用与命令", keywords: "程序 yy ml", page: "tools" },
  {
    id: "desk",
    title: "片段与保险箱",
    keywords: "片段 保险箱 pd bxx",
    page: "desk",
  },
  {
    id: "storage",
    title: "磁盘与清理",
    keywords: "磁盘分析 空间分析 清理 cpfx cp ql",
    page: "storage",
  },
  { id: "settings", title: "设置", keywords: "settings sz", page: "settings" },
  {
    id: "create-scene",
    title: "创建场景",
    keywords: "新建场景 cjcj xjcj",
    page: "home",
  },
  {
    id: "import-bookmarks",
    title: "导入浏览器收藏",
    keywords: "书签 收藏 dr llq sc",
    page: "websites",
  },
] satisfies { id: string; title: string; keywords: string; page: Page }[];

export type CommandResult =
  | { type: "resource"; key: string; title: string; detail: string; item: Item }
  | {
      type: "scene";
      key: string;
      title: string;
      detail: string;
      scene: Workspace;
    }
  | {
      type: "command";
      key: string;
      title: string;
      detail: string;
      command: (typeof commands)[number];
    };

function nameScore(name: string, query: string) {
  const value = name.toLowerCase();
  return !query
    ? 1
    : value === query
      ? 100
      : value.startsWith(query)
        ? 80
        : value.includes(query)
          ? 60
          : 0;
}

function fuzzyName(name: string, query: string) {
  if (!query) return 0;
  let index = 0;
  for (const char of name.toLowerCase()) {
    if (char === query[index] && ++index === query.length) return 10;
  }
  return 0;
}

export function commandResults(
  items: Item[],
  scenes: Workspace[],
  query: string,
  kind = "",
) {
  const mode = query.trimStart().startsWith(">");
  const q = (mode ? query.trimStart().slice(1) : query).trim().toLowerCase();
  const ranked: {
    result: CommandResult;
    score: number;
    favorite: number;
    uses: number;
    recent: number;
  }[] = [];
  const add = (result: CommandResult, score: number, item?: Item) => {
    if (score)
      ranked.push({
        result,
        score,
        favorite: Number(item?.favorite ?? false),
        uses: item?.uses ?? 0,
        recent: item?.lastUsedAt ?? 0,
      });
  };
  if (!mode) {
    for (const item of items) {
      if (kind && kind !== item.kind) continue;
      const score =
        nameScore(item.title, q) ||
        (item.initials.toLowerCase().includes(q) ? 50 : 0) ||
        ([
          item.aliases,
          item.tags,
          item.note,
          item.category,
          item.subcategory,
          item.target,
          item.site,
        ]
          .join(" ")
          .toLowerCase()
          .includes(q)
          ? 30
          : 0) ||
        fuzzyName(item.title, q);
      add(
        {
          type: "resource",
          key: `resource-${item.id}`,
          title: item.title,
          detail: `${kinds[item.kind]} · ${item.target}`,
          item,
        },
        score,
        item,
      );
    }
    if (!kind)
      for (const scene of scenes) {
        // 仅显式读取名称和资源名称，未来快照中的窗口标题不得参与索引。
        const names = scene.ids
          .map((id) => items.find((r) => r.id === id)?.title ?? "")
          .join(" ")
          .toLowerCase();
        add(
          {
            type: "scene",
            key: `scene-${scene.id}`,
            title: scene.name,
            detail: scene.snapshot
              ? `桌面快照 · ${scene.snapshot.items.length} 项 · 恢复或仅整理`
              : `启动清单 · ${scene.ids.length} 个入口 · 不含窗口布局`,
            scene,
          },
          nameScore(scene.name, q) || (names.includes(q) ? 30 : 0),
        );
      }
  }
  if (mode || !kind)
    for (const command of commands) {
      add(
        {
          type: "command",
          key: `command-${command.id}`,
          title: command.title,
          detail:
            command.id === "create-scene" || command.id === "import-bookmarks"
              ? "操作"
              : "前往页面",
          command,
        },
        nameScore(command.title, q) || (command.keywords.includes(q) ? 30 : 0),
      );
    }
  return ranked
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.favorite - a.favorite ||
        b.uses - a.uses ||
        b.recent - a.recent,
    )
    .map((r) => r.result)
    .slice(0, 60);
}

export function resourceActions(item: Item) {
  const directory = ["folder", "project"].includes(item.kind);
  return [
    { id: "open", title: "打开" },
    ...(directory ? [{ id: "default", title: "系统默认打开" }] : []),
    ...(directory && item.program ? [{ id: "ide", title: "用 IDE 打开" }] : []),
    ...(directory && item.terminal
      ? [{ id: "terminal", title: "在终端打开" }]
      : []),
    ...(item.kind !== "web"
      ? [{ id: "locate", title: "在资源管理器中定位" }]
      : []),
    { id: "copy", title: item.kind === "web" ? "复制网址" : "复制路径" },
    { id: "favorite", title: item.favorite ? "取消收藏" : "收藏" },
    { id: "edit", title: "编辑" },
    { id: "references", title: "管理场景引用" },
  ];
}

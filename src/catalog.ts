export const kinds = {
  file: "文件",
  folder: "目录",
  project: "项目",
  web: "网站",
  app: "程序",
  command: "命令",
};
export type Kind = keyof typeof kinds;
export function fresh(kind: Kind = "file") {
  return {
    id: 0,
    kind,
    title: "",
    target: "",
    note: "",
    category: "",
    subcategory: "",
    aliases: "",
    tags: "",
    sortOrder: 0,
    icon: "",
    favorite: false,
    program: "",
    cwd: "",
    terminal: "",
    site: "",
    args: [] as string[],
    createdAt: 0,
    updatedAt: 0,
    lastUsedAt: 0,
    uses: 0,
    initials: "",
    websiteOrder: null as number | null,
  };
}
export type Item = ReturnType<typeof fresh>;
export function categoryName(value: string) {
  return value.trim() || "未分类";
}
export function pathName(value: string) {
  return (
    value
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() || ""
  );
}
export function suggestedName(value: string, kind?: Kind) {
  const name = pathName(value);
  return kind === "app" || kind === "command"
    ? name.replace(/\.(exe|lnk)$/i, "")
    : name;
}
export function validWebsite(value: string) {
  if (/[\\\r\n\0]/.test(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}
export function pageIncludes(page: string, kind: Kind) {
  return (
    page === "resources" ||
    (page === "projects" && ["file", "folder", "project"].includes(kind)) ||
    (page === "tools" && ["app", "command"].includes(kind)) ||
    (page === "websites" && kind === "web")
  );
}
export function relativeTime(timestamp: number, now = Date.now()) {
  const seconds = Math.max(0, Math.floor(now / 1000 - timestamp));
  if (seconds < 60) return "刚刚";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  if (seconds < 86400 * 30) return `${Math.floor(seconds / 86400)} 天前`;
  return new Date(timestamp * 1000).toLocaleDateString();
}
export function parseArgs(text: string, original: string[], edited = false) {
  if (!edited && text === original.join("\n")) return original;
  return text === "" ? [] : text.split(/\r?\n/);
}
export function formPatch(item: Item, original?: Item) {
  const common = {
    title: item.title.trim(),
    target: item.target.trim(),
    initials: item.initials,
  };
  const changed = (fields: Record<string, string | string[]>) =>
    Object.fromEntries(
      Object.entries(fields).filter(([key, value]) => {
        if (!original) return true;
        const previous = original[key as keyof Item];
        return (
          JSON.stringify(value) !==
          JSON.stringify(
            typeof previous === "string" ? previous.trim() : previous,
          )
        );
      }),
    );
  if (item.kind === "project" || item.kind === "folder")
    return {
      ...common,
      ...changed({
        program: item.program.trim(),
        terminal: item.terminal.trim(),
        site: item.site.trim(),
      }),
    };
  if (item.kind === "web")
    return {
      ...common,
      category: item.category.trim(),
      ...changed({ program: item.program.trim() }),
    };
  if (item.kind === "app" || item.kind === "command")
    return {
      ...common,
      category: item.category.trim(),
      ...changed({ cwd: item.cwd.trim(), args: item.args }),
    };
  return common;
}
export function websiteSort(items: Item[]) {
  return [...items].sort(
    (a, b) =>
      (a.websiteOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.websiteOrder ?? Number.MAX_SAFE_INTEGER) ||
      b.createdAt - a.createdAt ||
      b.id - a.id,
  );
}
export async function initials(s: string) {
  const { pinyin } = await import("pinyin-pro");
  return pinyin(s, {
    pattern: "first",
    toneType: "none",
    separator: "",
  }).toLowerCase();
}
function score(r: Item, q: string) {
  const name = r.title.toLowerCase();
  if (!q) return 1;
  if (name === q) return 100;
  if (name.startsWith(q)) return 80;
  if (name.includes(q) || r.initials.includes(q)) return 60;
  if (
    [r.aliases, r.note, r.category, r.subcategory, r.target, r.tags, r.site]
      .join(" ")
      .toLowerCase()
      .includes(q)
  )
    return 40;
  let i = 0;
  for (const ch of name) if (ch === q[i] && ++i === q.length) return 10;
  return 0;
}
export function search(items: Item[], query: string) {
  const q = query.trim().toLowerCase();
  return items
    .map((r) => ({ r, s: score(r, q) }))
    .filter((a) => a.s)
    .sort(
      (a, b) =>
        b.s - a.s ||
        Number(b.r.favorite) - Number(a.r.favorite) ||
        a.r.sortOrder - b.r.sortOrder ||
        b.r.uses - a.r.uses ||
        b.r.lastUsedAt - a.r.lastUsedAt ||
        b.r.id - a.r.id,
    )
    .map((a) => a.r);
}

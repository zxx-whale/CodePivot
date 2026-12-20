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
export function formPatch(item: Item) {
  const common = {
    title: item.title.trim(),
    target: item.target.trim(),
    initials: item.initials,
  };
  if (item.kind === "project") return common;
  if (item.kind === "web")
    return {
      ...common,
      category: item.category.trim(),
      program: item.program.trim(),
    };
  return { ...common, category: item.category.trim() };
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

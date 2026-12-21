import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Star,
  Folder,
  Globe,
  File,
  Terminal,
  ArrowUpRight,
  MoreHorizontal,
  LayoutGrid,
  List,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { call, desktop } from "../services/api";
import {
  fresh,
  initials,
  kinds,
  search,
  categoryName,
  suggestedName,
  formPatch,
  websiteSort,
  pageIncludes,
  type Kind,
  type Item,
} from "../catalog";
import { readableError } from "../utils";
import ResourceEditor from "../components/ResourceEditor";
import ResourceDelete from "../components/ResourceDelete";
import ResourceIcon from "../components/ResourceIcon";
import BrowserBookmarkImport, {
  type BrowserBookmark,
} from "../components/BrowserBookmarkImport";

const icons = {
  project: Folder,
  app: Terminal,
  command: Terminal,
  file: File,
  folder: Folder,
  web: Globe,
};
function positionMenu(event: React.SyntheticEvent<HTMLDetailsElement>) {
  const menu = event.currentTarget;
  if (!menu.open) return;
  document
    .querySelectorAll<HTMLDetailsElement>(".entry-menu[open]")
    .forEach((other) => {
      if (other !== menu) other.open = false;
    });
  const panel = menu.querySelector<HTMLElement>(".entry-menu-items");
  if (!panel) return;
  const anchor = menu.getBoundingClientRect();
  const height = panel.getBoundingClientRect().height;
  panel.style.left =
    Math.max(8, Math.min(anchor.right - 185, window.innerWidth - 193)) + "px";
  panel.style.top =
    Math.max(
      8,
      anchor.bottom + height < window.innerHeight - 8
        ? anchor.bottom
        : anchor.top - height,
    ) + "px";
}
function contextMenu(event: React.MouseEvent<HTMLElement>) {
  const menu =
    event.currentTarget.querySelector<HTMLDetailsElement>(".entry-menu");
  if (menu) {
    event.preventDefault();
    menu.open = true;
    menu.querySelector("summary")?.focus();
  }
}
export function Row({
  item,
  launch,
  children,
  active = false,
  onAction,
  notify,
}: {
  item: Item;
  launch: () => void;
  children?: React.ReactNode;
  active?: boolean;
  onAction?: (action: string) => void;
  notify?: (message: string) => void;
}) {
  const Icon = icons[item.kind];
  return (
    <div
      className={"res-row " + (active ? "chosen" : "")}
      onContextMenu={contextMenu}
    >
      <button
        className="res-main"
        title={item.title + "\n" + item.target}
        onClick={launch}
      >
        {["app", "command"].includes(item.kind) ? (
          <ResourceIcon path={item.target} name={item.title} />
        ) : (
          <Icon size={18} />
        )}
        <span>
          <b>{item.title}</b>
          <small>{item.target}</small>
        </span>
        <em>{categoryName(item.category)}</em>
        <ArrowUpRight size={14} />
      </button>
      {children}
      {onAction && (
        <details
          className="entry-menu"
          onToggle={positionMenu}
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null))
              e.currentTarget.open = false;
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.currentTarget.open = false;
              e.currentTarget.querySelector("summary")?.focus();
            }
          }}
        >
          <summary title="更多操作" aria-label={"更多操作 " + item.title}>
            <MoreHorizontal size={18} />
          </summary>
          <div
            className="entry-menu-items"
            onClick={(e) =>
              e.currentTarget.closest("details")?.removeAttribute("open")
            }
          >
            <button
              onClick={() =>
                onAction(
                  ["folder", "project"].includes(item.kind)
                    ? "default"
                    : "open",
                )
              }
            >
              默认打开
            </button>
            {["folder", "project"].includes(item.kind) && item.program && (
              <button onClick={() => onAction("open")}>用 IDE 打开</button>
            )}
            {["folder", "project"].includes(item.kind) && item.terminal && (
              <button onClick={() => onAction("terminal")}>在终端打开</button>
            )}
            {item.kind !== "web" && (
              <button onClick={() => onAction("locate")}>
                在资源管理器中定位
              </button>
            )}
            <button
              onClick={() =>
                void navigator.clipboard.writeText(item.target).then(
                  () => notify?.("已复制"),
                  () => notify?.("无法访问剪贴板"),
                )
              }
            >
              复制{item.kind === "web" ? "网址" : "路径"}
            </button>
          </div>
        </details>
      )}
    </div>
  );
}
type Props = {
  items: Item[];
  page: string;
  reload: () => Promise<void>;
  launch: (item: Item, action?: string) => void;
  notify: (message: string) => void;
  importRequested?: boolean;
  onImportHandled?: () => void;
};
export default function Catalog({
  items,
  page,
  reload,
  launch,
  notify,
  importRequested,
  onImportHandled,
}: Props) {
  const base: Kind =
    page === "projects"
      ? "project"
      : page === "websites"
        ? "web"
        : page === "tools"
          ? "app"
          : "file";
  const [draft, setDraft] = useState<Item | null>(null);
  const [deleting, setDeleting] = useState<Item | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [limit, setLimit] = useState(40);
  const [addKind, setAddKind] = useState<Kind>(base);
  const [tools, setTools] = useState<string[][]>([]);
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem("codepivot.toolsView") === "list"
        ? "list"
        : "grid";
    } catch {
      return "grid";
    }
  });
  const [optimistic, setOptimistic] = useState<Item[] | null>(null);
  const [sorting, setSorting] = useState(false);
  const [importingBookmarks, setImportingBookmarks] = useState(false);
  useEffect(() => {
    if (page === "websites" && importRequested) {
      setImportingBookmarks(true);
      onImportHandled?.();
    }
  }, [page, importRequested, onImportHandled]);
  const [missing, setMissing] = useState<number[]>([]);
  const list = (optimistic || items).filter((r) => pageIncludes(page, r.kind));
  const filtered = list.filter(
    (r) => !category || categoryName(r.category) === category,
  );
  const results =
    page === "websites" && !query.trim()
      ? websiteSort(filtered)
      : search(filtered, query);
  const shown = results.slice(0, limit);
  const categories = [
    ...new Set(list.map((r) => categoryName(r.category))),
  ].sort((a, b) => a.localeCompare(b, "zh-CN"));
  const groups =
    page === "tools" || page === "websites"
      ? [...new Set(shown.map((r) => categoryName(r.category)))]
      : [""];
  const ids = shown.map((r) => r.id + ":" + r.target).join();
  useEffect(() => {
    setLimit(40);
  }, [query, category]);
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    void Promise.all(
      shown
        .filter((r) => r.kind !== "web")
        .map(async (r) =>
          (await call<string>("inspect_path", { path: r.target }).catch(
            () => "unknown",
          )) === "missing"
            ? r.id
            : 0,
        ),
    ).then((ids) => {
      if (alive) setMissing(ids);
    });
    return () => {
      alive = false;
    };
  }, [ids]);
  useEffect(() => {
    if (!desktop) return;
    const sub = getCurrentWebview().onDragDropEvent(async ({ payload }) => {
      if (payload.type !== "drop") return;
      if (payload.paths.length !== 1) {
        notify("请每次拖入一个文件或目录");
        return;
      }
      if (base === "web") {
        notify("请通过添加网站填写网址");
        return;
      }
      const target = payload.paths[0];
      try {
        const kind = await call<Kind>("inspect_path", { path: target });
        if (!(kind in kinds)) {
          notify("目标不存在，请检查路径");
          return;
        }
        const chosen = base === "app" ? "app" : kind;
        setDraft({
          ...fresh(chosen),
          target,
          title: suggestedName(target, chosen),
          category: category || "",
        });
      } catch (e) {
        notify(readableError(e));
      }
    });
    return () => {
      void sub.then((fn) => fn());
    };
  }, [base, category]);
  async function save(item: Item) {
    const updated = {
      ...item,
      title: item.title.trim(),
      target: item.target.trim(),
      initials: await initials(item.title.trim()),
    };
    if (item.id)
      await call("patch_resource", {
        id: item.id,
        changes: formPatch(
          updated,
          items.find((r) => r.id === item.id),
        ),
      });
    else await call("save_resource", { resource: updated });
    setDraft(null);
    notify("已保存");
    await reload().catch((e) =>
      notify("已保存，但刷新失败，" + readableError(e)),
    );
  }
  async function importBookmarks(bookmarks: BrowserBookmark[]) {
    let imported = 0;
    let failed = 0;
    for (const bookmark of bookmarks) {
      try {
        const item = {
          ...fresh("web"),
          title:
            bookmark.title.trim() ||
            (() => {
              try {
                return new URL(bookmark.url).hostname.replace(/^www\./i, "");
              } catch {
                return bookmark.url;
              }
            })(),
          target: bookmark.url,
          category: bookmark.category,
          initials: await initials(bookmark.title),
        };
        await call("save_resource", { resource: item });
        imported++;
      } catch {
        failed++;
      }
    }
    await reload();
    setImportingBookmarks(false);
    notify(
      failed
        ? `已导入 ${imported} 个，${failed} 个失败`
        : `已导入 ${imported} 个网站收藏`,
    );
  }
  async function remove(item: Item) {
    setDeleting(item);
  }
  async function move(item: Item, direction: number) {
    const peers = websiteSort(
      list.filter(
        (r) =>
          r.kind === "web" &&
          categoryName(r.category) === categoryName(item.category),
      ),
    );
    const index = peers.findIndex((r) => r.id === item.id),
      other = peers[index + direction];
    if (!other || sorting) return;
    setSorting(true);
    setOptimistic(
      items.map((r) =>
        r.id === item.id
          ? { ...r, websiteOrder: other.websiteOrder }
          : r.id === other.id
            ? { ...r, websiteOrder: item.websiteOrder }
            : r,
      ),
    );
    try {
      await call("reorder_website", {
        id: item.id,
        direction,
        neighbor: other.id,
      });
      notify("顺序已保存");
      await reload().catch((e) =>
        notify("顺序已保存，但刷新失败，" + readableError(e)),
      );
    } catch (e) {
      notify("排序未完成，已恢复原顺序。" + readableError(e));
    } finally {
      setOptimistic(null);
      setSorting(false);
    }
  }
  function menu(item: Item) {
    return (
      <details
        className="entry-menu"
        onToggle={positionMenu}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null))
            e.currentTarget.open = false;
        }}
      >
        <summary title="更多操作" aria-label={"更多操作 " + item.title}>
          <MoreHorizontal size={18} />
        </summary>
        <div
          className="entry-menu-items"
          onClick={(e) => {
            e.currentTarget.closest("details")?.removeAttribute("open");
          }}
        >
          <button onClick={() => launch(item)}>打开</button>
          <button onClick={() => setDraft(item)}>编辑</button>
          <button
            onClick={() =>
              void navigator.clipboard.writeText(item.target).then(
                () => notify("已复制路径或网址"),
                () => notify("无法访问剪贴板"),
              )
            }
          >
            复制{item.kind === "web" ? "网址" : "路径"}
          </button>
          {item.kind !== "web" && (
            <button onClick={() => launch(item, "locate")}>
              在资源管理器中定位
            </button>
          )}
          {["project", "folder"].includes(item.kind) && (
            <button onClick={() => launch(item, "default")}>
              系统默认打开
            </button>
          )}
          {["project", "folder"].includes(item.kind) && item.terminal && (
            <button onClick={() => launch(item, "terminal")}>打开终端</button>
          )}
          {["project", "folder"].includes(item.kind) && item.site && (
            <button onClick={() => launch(item, "site")}>打开常用网站</button>
          )}
          <button
            onClick={() =>
              void call("patch_resource", {
                id: item.id,
                changes: { favorite: !item.favorite },
              })
                .then(reload)
                .then(() => notify(item.favorite ? "已取消收藏" : "已收藏"))
                .catch((e) => notify(readableError(e)))
            }
          >
            {item.favorite ? "取消收藏" : "收藏"}
          </button>
          <button
            onClick={() =>
              setDraft({ ...item, id: 0, title: item.title + " 副本" })
            }
          >
            创建副本
          </button>
          <button className="danger" onClick={() => void remove(item)}>
            移除入口
          </button>
        </div>
      </details>
    );
  }
  function controls(item: Item) {
    const peers = websiteSort(
      list.filter(
        (r) =>
          r.kind === "web" &&
          categoryName(r.category) === categoryName(item.category),
      ),
    );
    const index = peers.findIndex((r) => r.id === item.id);
    return (
      <>
        {missing.includes(item.id) && (
          <span className="danger entry-status">已失效</span>
        )}
        {item.favorite && (
          <Star size={14} className="favorite-mark" fill="currentColor" />
        )}
        {page === "websites" && !query.trim() && (
          <span className="order-buttons">
            <button
              title="上移"
              aria-label={"上移 " + item.title}
              disabled={sorting || index <= 0}
              onClick={() => void move(item, -1)}
            >
              <ArrowUp size={16} />
            </button>
            <button
              title="下移"
              aria-label={"下移 " + item.title}
              disabled={sorting || index === peers.length - 1}
              onClick={() => void move(item, 1)}
            >
              <ArrowDown size={16} />
            </button>
          </span>
        )}
        {menu(item)}
      </>
    );
  }
  return (
    <section className="surface library">
      <div className="tools-bar catalog-toolbar">
        <input
          placeholder="搜索名称、拼音、路径、标签"
          aria-label="筛选资源"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="筛选分类"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="">全部分类</option>
          {categories.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        {page === "tools" && (
          <div className="segmented view-switch" aria-label="展示方式">
            {[
              { value: "grid", label: "分类网格", Icon: LayoutGrid },
              { value: "list", label: "紧凑列表", Icon: List },
            ].map(({ value, label, Icon }) => (
              <button
                key={value}
                title={label}
                aria-label={label}
                aria-pressed={view === value}
                className={view === value ? "selected" : ""}
                onClick={() => {
                  setView(value);
                  try {
                    localStorage.setItem("codepivot.toolsView", value);
                  } catch {
                    notify("显示方式已切换，本次无法记住选择");
                  }
                }}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
        )}
        {page === "websites" && (
          <button
            className="button"
            onClick={() => setImportingBookmarks(true)}
          >
            导入浏览器收藏
          </button>
        )}
        {["resources", "projects", "tools"].includes(page) && (
          <select
            aria-label="添加类型"
            value={pageIncludes(page, addKind) ? addKind : base}
            onChange={(e) => setAddKind(e.target.value as Kind)}
          >
            {Object.entries(kinds)
              .filter(([kind]) => pageIncludes(page, kind as Kind))
              .map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
          </select>
        )}
        <button
          className="button primary"
          onClick={() =>
            setDraft({
              ...fresh(pageIncludes(page, addKind) ? addKind : base),
              category: category || "",
            })
          }
        >
          ＋ 添加
          {page === "resources"
            ? "资源"
            : page === "tools"
              ? "应用与命令"
              : kinds[pageIncludes(page, addKind) ? addKind : base]}
        </button>
      </div>
      {!results.length && (
        <p className="blank">
          {query || category ? "没有匹配项" : "点击添加，整理你的常用入口"}
        </p>
      )}
      {groups.map((name) => {
        const entries = name
          ? shown.filter((r) => categoryName(r.category) === name)
          : shown;
        return (
          <section
            key={name}
            className="catalog-group"
            aria-label={name || "资源列表"}
          >
            {name && (
              <h2 className="category-heading">
                {name}
                <small>
                  {
                    filtered.filter((r) => categoryName(r.category) === name)
                      .length
                  }
                </small>
              </h2>
            )}
            <div
              className={
                page === "tools" && view === "grid" ? "app-grid" : "entry-list"
              }
            >
              {entries.map((item) =>
                page === "tools" && view === "grid" ? (
                  <article
                    key={item.id}
                    className="app-card"
                    onContextMenu={contextMenu}
                  >
                    <button
                      className="app-launch"
                      title={item.title + "\n" + item.target}
                      onClick={() => launch(item)}
                    >
                      <ResourceIcon path={item.target} name={item.title} />
                      <strong>{item.title}</strong>
                    </button>
                    <div className="card-actions">{controls(item)}</div>
                  </article>
                ) : (
                  <Row key={item.id} item={item} launch={() => launch(item)}>
                    {controls(item)}
                  </Row>
                ),
              )}
            </div>
          </section>
        );
      })}
      {limit < results.length && (
        <button
          className="button load-more"
          onClick={() => setLimit(limit + 40)}
        >
          加载更多
        </button>
      )}
      {page === "tools" && (
        <details className="usage">
          <summary>检测开发工具</summary>
          <p>仅检查 PATH 和安装目录，不执行程序或读取配置。</p>
          <button
            className="button"
            onClick={() =>
              void call<string[][]>("detect_tools")
                .then((value) => {
                  setTools(value);
                  if (!value.length) notify("未发现工具，请手动添加");
                })
                .catch((e) => notify(readableError(e)))
            }
          >
            检测开发工具
          </button>
          {tools.map(([name, target]) => (
            <div className="tools-bar" key={name}>
              <b>{name}</b>
              <small className="detected-path" title={target}>
                {target}
              </small>
              {/\.(exe|lnk)$/i.test(target) ? (
                <button
                  className="button"
                  onClick={() =>
                    setDraft({
                      ...fresh("app"),
                      title: suggestedName(target, "app") || name,
                      target,
                    })
                  }
                >
                  添加入口
                </button>
              ) : (
                <small>脚本入口，请选择其程序或快捷方式</small>
              )}
            </div>
          ))}
        </details>
      )}
      {deleting && (
        <ResourceDelete
          item={deleting}
          reload={reload}
          notify={notify}
          onClose={() => setDeleting(null)}
        />
      )}
      {draft && (
        <ResourceEditor
          key={draft.id + ":" + draft.kind}
          item={draft}
          items={items}
          onSave={save}
          onClose={() => setDraft(null)}
        />
      )}
      {importingBookmarks && (
        <BrowserBookmarkImport
          existingUrls={items
            .filter((item) => item.kind === "web")
            .map((item) => item.target)}
          onImport={importBookmarks}
          onClose={() => setImportingBookmarks(false)}
        />
      )}
    </section>
  );
}

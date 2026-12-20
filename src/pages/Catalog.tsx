import { useEffect, useState, useRef } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Star,
  Folder,
  Globe,
  File,
  Terminal,
  ArrowUpRight,
  Copy,
} from "lucide-react";
import { call, desktop } from "../services/api";
import {
  fresh,
  initials,
  kinds,
  search,
  type Kind,
  type Item,
} from "../catalog";
import { readableError } from "../utils";
const icon = {
  project: Folder,
  app: Terminal,
  command: Terminal,
  file: File,
  folder: Folder,
  web: Globe,
};
export function Row({
  item: r,
  launch,
  children,
  active = false,
}: {
  item: Item;
  launch: () => void;
  children?: React.ReactNode;
  active?: boolean;
}) {
  const Icon = icon[r.kind];
  return (
    <div className={"res-row " + (active ? "chosen" : "")}>
      <button className="res-main" title={r.target} onClick={launch}>
        <Icon size={18} />
        <span>
          <b>{r.title}</b>
          <small>{r.target}</small>
        </span>
        <em>
          {[r.category, r.subcategory].filter(Boolean).join(" / ") ||
            kinds[r.kind]}
        </em>
        <ArrowUpRight size={14} />
      </button>
      {children}
    </div>
  );
}
type Props = {
  items: Item[];
  page: string;
  reload: () => Promise<void>;
  launch: (r: Item, action?: string) => void;
  notify: (s: string) => void;
};
export default function Catalog({
  items,
  page,
  reload,
  launch,
  notify,
}: Props) {
  const [tools, found] = useState<string[][]>([]);
  const base: Kind =
    page === "projects"
      ? "project"
      : page === "websites"
        ? "web"
        : page === "tools"
          ? "app"
          : "file";
  const [draft, set] = useState<Item | null>(null);
  const [error, fail] = useState("");
  const [q, query] = useState("");
  const [group, filter] = useState("");
  const [limit, more] = useState(40);
  const [missing, mark] = useState<number[]>([]);
  const modal = useRef<HTMLDialogElement>(null);
  const list = items.filter(
    (r) =>
      page === "resources" ||
      r.kind === base ||
      (base === "app" && r.kind === "command"),
  );
  const results = search(
    list.filter((r) => !group || r.category === group),
    q,
  );
  const shown = results.slice(0, limit);
  const ids = shown.map((x) => x.id + ":" + x.updatedAt).join();
  useEffect(() => {
    let alive = true;
    void Promise.all(
      shown
        .filter((x) => x.kind !== "web")
        .map(async (x) =>
          (await call<string>("inspect_path", { path: x.target }).catch(
            () => "missing",
          )) === "missing"
            ? x.id
            : 0,
        ),
    ).then((v) => {
      if (alive) mark(v);
    });
    return () => {
      alive = false;
    };
  }, [ids, items]);
  useEffect(() => {
    if (draft) modal.current?.showModal();
    else modal.current?.close();
    fail("");
  }, [!!draft]);
  useEffect(() => {
    if (!desktop) return;
    const sub = getCurrentWebview().onDragDropEvent(async ({ payload }) => {
      if (payload.type !== "drop") return;
      if (payload.paths.length !== 1) {
        notify("请每次拖入一个文件或目录");
        return;
      }
      const target = payload.paths[0];
      try {
        const kind = await call<Kind>("inspect_path", { path: target });
        if (kind in kinds)
          set({
            ...fresh(kind === "folder" && base === "project" ? base : kind),
            target,
            title: target.split("\\").pop() || "",
          });
      } catch (e) {
        notify(readableError(e));
      }
    });
    return () => {
      void sub.then((fn) => fn());
    };
  }, [base]);
  async function save(item: Item) {
    try {
      await call("save_resource", {
        resource: { ...item, initials: await initials(item.title) },
      });
      await reload();
      set(null);
      notify("已保存");
    } catch (e) {
      (draft ? fail : notify)(readableError(e));
    }
  }
  async function remove(item: Item) {
    if (
      !window.confirm(
        "仅移除快捷入口「" +
          item.title +
          "」？\n" +
          item.target +
          "\n不会删除源文件。",
      )
    )
      return;
    try {
      await call("remove_resource", { id: item.id });
      await reload();
      set(null);
    } catch (e) {
      fail(readableError(e));
    }
  }
  function field(key: keyof Item, label: string, pick?: "file" | "folder") {
    if (!draft) return null;
    return (
      <label>
        {label}
        <span className="input-group">
          <input
            value={String(draft[key])}
            onChange={(e) => set({ ...draft, [key]: e.target.value })}
          />
          {pick && (
            <button
              type="button"
              className="button"
              onClick={async () => {
                try {
                  const path = await open({
                    directory: pick === "folder",
                    multiple: false,
                  });
                  if (path)
                    set({
                      ...draft,
                      [key]: path,
                      title:
                        draft.title ||
                        (key === "target" ? path.split("\\").pop() || "" : ""),
                    });
                } catch (e) {
                  fail(readableError(e));
                }
              }}
            >
              选择
            </button>
          )}
        </span>
      </label>
    );
  }
  return (
    <section className="surface library">
      {page === "tools" && (
        <details className="usage">
          <summary>查找开发工具 · 仅检查路径，不执行程序或读取配置</summary>
          <button
            className="button"
            onClick={() =>
              void call<string[][]>("detect_tools")
                .then((v) => {
                  found(v);
                  if (!v.length) notify("未发现工具，请手动添加");
                })
                .catch((e) => notify(readableError(e)))
            }
          >
            探测 PATH 和安装目录
          </button>
          {tools.map(([name, target]) => (
            <div key={name} className="tools-bar">
              <b>{name}</b>
              <small>{target}</small>
              {target.toLowerCase().endsWith(".exe") ? (
                <button
                  className="button"
                  onClick={() => set({ ...fresh("app"), title: name, target })}
                >
                  配置启动
                </button>
              ) : (
                <small>脚本入口，请手选可执行程序</small>
              )}
            </div>
          ))}
        </details>
      )}
      <div className="tools-bar">
        <input
          placeholder="搜索名称、拼音、路径、标签"
          aria-label="筛选资源"
          value={q}
          onChange={(e) => query(e.target.value)}
        />
        <select
          aria-label="分类"
          value={group}
          onChange={(e) => filter(e.target.value)}
        >
          <option value="">全部分类</option>
          {[...new Set(list.map((x) => x.category).filter(Boolean))].map(
            (s) => (
              <option key={s}>{s}</option>
            ),
          )}
        </select>
        <button className="button primary" onClick={() => set(fresh(base))}>
          ＋ 添加{kinds[base] === "文件" ? "资源" : kinds[base]}
        </button>
      </div>
      {!results.length && (
        <p className="blank">
          {q || group ? "没有匹配项" : "点击添加，或将文件和目录拖入窗口"}
        </p>
      )}
      {shown.map((r) => (
        <Row key={r.id} item={r} launch={() => launch(r)}>
          {missing.includes(r.id) && <strong className="danger">已失效</strong>}
          {r.kind === "project" && r.terminal && (
            <button onClick={() => launch(r, "terminal")}>终端</button>
          )}
          {r.kind === "project" && r.site && (
            <button onClick={() => launch(r, "site")}>网站</button>
          )}
          <button
            aria-label="收藏"
            aria-pressed={r.favorite}
            onClick={() => void save({ ...r, favorite: !r.favorite })}
          >
            <Star size={16} fill={r.favorite ? "currentColor" : "none"} />
          </button>
          <button
            aria-label="复制地址"
            onClick={() =>
              void navigator.clipboard.writeText(r.target).then(
                () => notify("已复制"),
                () => notify("无法访问剪贴板"),
              )
            }
          >
            <Copy size={15} />
          </button>
          {r.kind !== "web" && (
            <button onClick={() => launch(r, "locate")}>定位</button>
          )}
          <button onClick={() => set(r)}>编辑</button>
        </Row>
      ))}
      {limit < results.length && (
        <button className="button" onClick={() => more(limit + 40)}>
          加载更多
        </button>
      )}
      <dialog className="editor" ref={modal} onCancel={() => set(null)}>
        {draft && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save(draft);
            }}
          >
            <h2>{draft.id ? "编辑入口" : "添加入口"}</h2>
            <label>
              类型
              <select
                value={draft.kind}
                onChange={(e) =>
                  set({
                    ...fresh(e.target.value as Kind),
                    id: draft.id,
                    title: draft.title,
                    category: draft.category,
                  })
                }
              >
                {Object.entries(kinds).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            {field("title", "名称")}
            {field(
              "target",
              draft.kind === "web" ? "网址（HTTP / HTTPS）" : "目标路径",
              draft.kind === "web"
                ? undefined
                : ["project", "folder"].includes(draft.kind)
                  ? "folder"
                  : "file",
            )}
            {draft.kind === "project" && (
              <>
                {field("program", "IDE 程序（可选）", "file")}
                {field("terminal", "终端程序（可选）", "file")}
                {field("site", "常用网址")}
              </>
            )}
            {draft.kind === "web" &&
              field("program", "浏览器（留空使用系统默认）", "file")}
            {["command", "app"].includes(draft.kind) && (
              <>
                {field("cwd", "工作目录（必选）", "folder")}
                <label>
                  启动参数，每行一个
                  <textarea
                    value={draft.args.join("\n")}
                    onChange={(e) =>
                      set({
                        ...draft,
                        args: e.target.value ? e.target.value.split("\n") : [],
                      })
                    }
                  />
                </label>
                <p>
                  仅启动可信程序。外部应用可能拥有当前用户权限，工作目录不能限制其访问范围。
                </p>
              </>
            )}
            <div className="pair">
              {field("category", "分类")}
              {field("subcategory", "子分类")}
              {field("tags", "标签")}
              {field("aliases", "别名")}
            </div>
            {field("note", "备注")}
            <label>
              排序值（较小优先）
              <input
                type="number"
                value={draft.sortOrder}
                onChange={(e) =>
                  set({ ...draft, sortOrder: Number(e.target.value) })
                }
              />
            </label>
            <small>以下内容均以明文保存，请勿填写凭据。文件只记录路径。</small>
            {error && (
              <p role="alert" className="danger">
                {error}
              </p>
            )}
            <div className="tools-bar">
              {!!draft.id && (
                <>
                  <button
                    type="button"
                    className="button danger"
                    onClick={() => void remove(draft)}
                  >
                    移除
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() =>
                      set({ ...draft, id: 0, title: draft.title + " 副本" })
                    }
                  >
                    创建副本
                  </button>
                </>
              )}
              <button
                type="button"
                className="button"
                onClick={() => set(null)}
              >
                取消
              </button>
              <button className="button primary">保存</button>
            </div>
          </form>
        )}
      </dialog>
    </section>
  );
}

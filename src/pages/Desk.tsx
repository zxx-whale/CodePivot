import { useEffect, useState } from "react";
import { call, desktop } from "../services/api";
import { readableError } from "../utils";
import type { Item } from "../catalog";
import { open } from "@tauri-apps/plugin-dialog";
type Entry = [number, string, string];
const labels = { workspace: "工作区", secret: "加密密钥", snippet: "普通片段" };
export default function Desk({
  items,
  reload,
}: {
  items: Item[];
  reload: () => Promise<void>;
}) {
  const [kind, choose] = useState<keyof typeof labels>("workspace");
  const [list, show] = useState<Entry[]>([]);
  const [name, title] = useState("");
  const [value, set] = useState("");
  const [ids, select] = useState<number[]>([]);
  const [msg, report] = useState("");
  const [secret, display] = useState<[number, string]>();
  const [busy, wait] = useState(false);
  const [q, query] = useState("");
  const [hits, results] = useState<string[][]>([]);
  async function load() {
    show(await call<Entry[]>("entries"));
  }
  useEffect(() => {
    if (desktop) void load().catch((e) => report(readableError(e)));
  }, []);
  useEffect(() => {
    const hide = () => display(undefined);
    const timer = setTimeout(hide, 12000);
    window.addEventListener("blur", hide);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", hide);
    };
  }, [secret]);
  async function run(fn: () => Promise<void>) {
    wait(true);
    report("");
    try {
      await fn();
    } catch (e) {
      report(readableError(e));
    } finally {
      wait(false);
    }
  }
  async function add() {
    await call("add_entry", {
      kind,
      name,
      value: kind === "workspace" ? JSON.stringify(ids) : value,
    });
    set("");
    title("");
    select([]);
    await load();
  }
  async function act([id, name, type]: Entry, action: string) {
    if (
      action === "remove" &&
      !window.confirm("确定移除「" + name + "」的本地记录？无法撤销。")
    )
      return;
    const text = await call<string>("entry_action", { id, action });
    if (action === "remove") {
      display(undefined);
      await load();
      return;
    }
    if (action === "copy") {
      report("已复制，应用运行时将在 25 秒后检查并清空未改变的剪贴板");
      return;
    }
    if (type === "secret") {
      display([id, text]);
      return;
    }
    if (type === "snippet") {
      await navigator.clipboard.writeText(text);
      report("已复制片段");
      return;
    }
    const sequence = (JSON.parse(text) as number[]).map((n) =>
      items.find((x) => x.id === n),
    );
    if (
      !window.confirm(
        "按顺序启动以下入口？外部程序拥有当前用户权限。\n" +
          sequence
            .map((r) => (r ? r.title + " · " + r.target : "入口已移除，将跳过"))
            .join("\n"),
      )
    )
      return;
    const failed: string[] = [];
    for (const item of sequence) {
      if (!item) continue;
      try {
        await call("open_resource", { id: item.id, action: "open" });
      } catch {
        failed.push(item.title);
      }
    }
    await reload();
    report(failed.length ? "启动失败：" + failed.join("、") : "工作区已启动");
  }
  return (
    <section className="surface library">
      <div className="tools-bar">
        {(Object.keys(labels) as (keyof typeof labels)[]).map((k) => (
          <button
            key={k}
            className={"button " + (kind === k ? "primary" : "")}
            onClick={() => {
              choose(k);
              set("");
              title("");
              display(undefined);
              report("");
            }}
          >
            {labels[k]}
          </button>
        ))}
      </div>
      <form
        className="usage"
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void run(add);
        }}
      >
        <div className="tools-bar">
          <input
            required
            aria-label="名称"
            placeholder="名称（明文）"
            value={name}
            onChange={(e) => title(e.target.value)}
          />
          {kind === "workspace" ? (
            <select
              aria-label="添加动作"
              value=""
              onChange={(e) => select([...ids, Number(e.target.value)])}
            >
              <option value="" disabled>
                依次选择启动入口
              </option>
              {items
                .filter((i) => !ids.includes(i.id))
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title}
                  </option>
                ))}
            </select>
          ) : kind === "secret" ? (
            <input
              required
              type="password"
              autoComplete="new-password"
              placeholder="敏感值 · DPAPI 加密"
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          ) : (
            <textarea
              required
              placeholder="普通片段 · 明文"
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          )}
          <button disabled={busy} className="button primary">
            保存
          </button>
        </div>
        {kind === "workspace" ? (
          ids.map((id) => (
            <button
              key={id}
              type="button"
              className="button"
              onClick={() => select(ids.filter((i) => i !== id))}
            >
              {items.find((i) => i.id === id)?.title} ×
            </button>
          ))
        ) : (
          <small>
            {kind === "secret"
              ? "复制后请保持应用运行 25 秒，剪贴板历史可能保留副本。仅当前 Windows 用户可解密。同一用户下的其他程序仍有访问风险。"
              : "普通片段不会加密，请勿填写敏感信息。"}
          </small>
        )}
      </form>
      {list
        .filter((r) => r[2] === kind)
        .map((r) => (
          <div className="tools-bar" key={r[0]}>
            <b>{r[1]}</b>
            {kind === "secret" && (
              <>
                <span style={{ overflowWrap: "anywhere" }}>
                  {secret?.[0] === r[0] ? secret[1] : "••••••••"}
                </span>
                <button
                  className="button"
                  onClick={() => void run(() => act(r, "reveal"))}
                >
                  显示 12 秒
                </button>
              </>
            )}
            <button
              className="button"
              disabled={busy}
              onClick={() =>
                void run(() => act(r, kind === "secret" ? "copy" : "read"))
              }
            >
              {kind === "workspace" ? "启动" : "复制"}
            </button>
            <button
              className="button danger"
              onClick={() => void run(() => act(r, "remove"))}
            >
              移除
            </button>
          </div>
        ))}
      {msg && (
        <div role="status" className="usage">
          {msg}
        </div>
      )}
      <details className="usage">
        <summary>正文检索 · 仅索引已确认的非敏感文档和源码</summary>
        <p>
          仅选择公开或非敏感资料。索引会在本机保存正文，单文件最多 2
          MB。每次重建替换旧索引。
        </p>
        <div className="tools-bar">
          <button
            className="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const path = await open({ directory: true });
                if (
                  path &&
                  window.confirm(
                    "确认仅包含非敏感资料，并替换已有索引？\n" + path,
                  )
                ) {
                  report("正在索引…");
                  results([]);
                  const n = await call<number>("index_folder", { path });
                  report("已索引 " + n + " 个文件");
                }
              })
            }
          >
            选择并重建
          </button>
          <button
            className="button danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                if (window.confirm("清空本地正文索引？源文件将保留。")) {
                  await call("index_folder", { path: "" });
                  results([]);
                  report("已清空");
                }
              })
            }
          >
            清空索引
          </button>
          <input
            value={q}
            placeholder="正文关键词"
            onChange={(e) => query(e.target.value)}
          />
          <button
            className="button"
            disabled={busy || !q.trim()}
            onClick={() =>
              void run(async () =>
                results(await call<string[][]>("search_text", { query: q })),
              )
            }
          >
            查找
          </button>
        </div>
        {hits.map(([p, s]) => (
          <div key={p} className="usage">
            <b>{p}</b>
            <p>{s}</p>
          </div>
        ))}
      </details>
    </section>
  );
}

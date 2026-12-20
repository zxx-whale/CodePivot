import { useEffect, useState } from "react";
import { call, desktop } from "../services/api";
import { readableError } from "../utils";
import { open } from "@tauri-apps/plugin-dialog";
type Entry = [number, string, string];
const labels = { secret: "加密密钥", snippet: "普通片段" };
export default function Desk() {
  const [kind, choose] = useState<keyof typeof labels>("secret");
  const [list, show] = useState<Entry[]>([]);
  const [name, title] = useState("");
  const [value, set] = useState("");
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
    await call("add_entry", { kind, name, value });
    set("");
    title("");
    await load();
    report("已保存");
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
    await navigator.clipboard.writeText(text);
    report("已复制片段");
  }
  return (
    <section className="surface library" aria-label="保险箱">
      <div className="tools-bar">
        {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
          <button
            key={key}
            className={"button " + (kind === key ? "primary" : "")}
            onClick={() => {
              choose(key);
              set("");
              title("");
              display(undefined);
              report("");
            }}
          >
            {labels[key]}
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
          {kind === "secret" ? (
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
        <small>
          {kind === "secret"
            ? "复制后请保持应用运行 25 秒，剪贴板历史可能保留副本。仅当前 Windows 用户可解密。同一用户下的其他程序仍有访问风险。"
            : "普通片段不会加密，请勿填写敏感信息。"}
        </small>
      </form>
      {list
        .filter((entry) => entry[2] === kind)
        .map((entry) => (
          <div className="tools-bar vault-row" key={entry[0]}>
            <b>{entry[1]}</b>
            {kind === "secret" && (
              <>
                <span>{secret?.[0] === entry[0] ? secret[1] : "••••••••"}</span>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => void run(() => act(entry, "reveal"))}
                >
                  显示 12 秒
                </button>
              </>
            )}
            <button
              className="button"
              disabled={busy}
              onClick={() =>
                void run(() => act(entry, kind === "secret" ? "copy" : "read"))
              }
            >
              复制
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() => void run(() => act(entry, "remove"))}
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

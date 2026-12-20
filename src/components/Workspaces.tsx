import { useEffect, useRef, useState } from "react";
import { Layers, Play, Plus, Pencil } from "lucide-react";
import type { Item } from "../catalog";
import { call, desktop } from "../services/api";
import { readableError } from "../utils";

type Workspace = { id: number; name: string; ids: number[] };
const empty = (): Workspace => ({ id: 0, name: "", ids: [] });
export default function Workspaces({
  items,
  reload,
  notify,
}: {
  items: Item[];
  reload: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [list, setList] = useState<Workspace[]>([]);
  const [draft, setDraft] = useState<Workspace | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const modal = useRef<HTMLDialogElement>(null);
  async function load() {
    setList(await call<Workspace[]>("workspaces"));
  }
  useEffect(() => {
    if (desktop) void load().catch((e) => notify(readableError(e)));
  }, []);
  useEffect(() => {
    if (draft) modal.current?.showModal();
    else modal.current?.close();
    setError("");
  }, [!!draft]);
  async function launch(workspace: Workspace) {
    const sequence = workspace.ids.map((id) => items.find((r) => r.id === id));
    if (
      !window.confirm(
        "按顺序启动工作区「" +
          workspace.name +
          "」？\n外部程序拥有当前用户权限。\n" +
          sequence
            .map((r) => (r ? r.title + " · " + r.target : "入口已移除，将跳过"))
            .join("\n"),
      )
    )
      return;
    setBusy(true);
    const failed: string[] = [];
    let opened = 0;
    try {
      for (const item of sequence) {
        if (!item) continue;
        try {
          await call("open_resource", { id: item.id, action: "open" });
          opened++;
        } catch (e) {
          failed.push(item.title + "（" + readableError(e) + "）");
        }
      }
      await reload();
      notify(
        failed.length
          ? "部分入口启动失败，" + failed.join("、")
          : opened
            ? "工作区已启动"
            : "工作区中的入口已移除，请编辑工作区",
      );
    } catch (e) {
      notify(readableError(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="surface workspace-section" aria-label="工作区">
      <div className="section-heading">
        <h2>
          <Layers size={17} />
          工作区<small className="muted small">{list.length || ""}</small>
        </h2>
        <button className="text-button" onClick={() => setDraft(empty())}>
          <Plus size={14} />
          {list.length ? "管理工作区" : "添加工作区"}
        </button>
      </div>
      {list.length ? (
        <div className="workspace-grid">
          {list.slice(0, 6).map((workspace) => (
            <article className="workspace-card" key={workspace.id}>
              <button
                className="workspace-launch"
                disabled={busy}
                title={workspace.name}
                onClick={() => void launch(workspace)}
              >
                <Play size={16} />
                <span>
                  <strong>{workspace.name}</strong>
                  <small>{workspace.ids.length} 个启动入口</small>
                </span>
              </button>
              <button
                className="workspace-edit"
                aria-label={"编辑工作区 " + workspace.name}
                title="编辑工作区"
                onClick={() =>
                  setDraft({ ...workspace, ids: [...workspace.ids] })
                }
              >
                <Pencil size={14} />
              </button>
            </article>
          ))}
        </div>
      ) : (
        <p className="workspace-empty">把常用入口组合起来，一次启动。</p>
      )}
      <dialog
        className="editor library workspace-manager"
        ref={modal}
        aria-labelledby="workspace-manager-title"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else setDraft(null);
        }}
      >
        {draft && (
          <>
            <h2 id="workspace-manager-title">管理工作区</h2>
            <div className="workspace-tabs">
              <button
                className="button"
                disabled={busy}
                onClick={() => {
                  setDraft(empty());
                  setError("");
                }}
              >
                新建工作区
              </button>
              {list.map((r) => (
                <button
                  className={"button " + (draft.id === r.id ? "primary" : "")}
                  disabled={busy}
                  title={r.name}
                  key={r.id}
                  onClick={() => {
                    setDraft({ ...r, ids: [...r.ids] });
                    setError("");
                  }}
                >
                  {r.name}
                </button>
              ))}
            </div>
            <form
              onSubmit={async (event) => {
                event.preventDefault();
                setBusy(true);
                setError("");
                try {
                  await call("save_workspace", { workspace: draft });
                  await load();
                  setDraft(null);
                  notify("工作区已保存");
                } catch (e) {
                  setError(readableError(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              <fieldset className="editor-fields" disabled={busy}>
                <label>
                  名称
                  <input
                    aria-label="工作区名称"
                    required
                    value={draft.name}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  启动入口
                  <select
                    aria-label="添加启动入口"
                    value=""
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        ids: [...draft.ids, Number(e.target.value)],
                      })
                    }
                  >
                    <option value="" disabled>
                      按启动顺序选择入口
                    </option>
                    {items
                      .filter((r) => !draft.ids.includes(r.id))
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.title}
                        </option>
                      ))}
                  </select>
                </label>
                <ol className="workspace-sequence">
                  {draft.ids.map((id, index) => (
                    <li key={index}>
                      <span title={items.find((r) => r.id === id)?.target}>
                        {items.find((r) => r.id === id)?.title || "入口已移除"}
                      </span>
                      <button
                        type="button"
                        className="text-button"
                        aria-label={"移除启动入口 " + (index + 1)}
                        onClick={() =>
                          setDraft({
                            ...draft,
                            ids: draft.ids.filter((_, i) => i !== index),
                          })
                        }
                      >
                        移除
                      </button>
                    </li>
                  ))}
                </ol>
              </fieldset>
              {error && (
                <p className="danger" role="alert">
                  {error}
                </p>
              )}
              <div className="editor-actions">
                {!!draft.id && (
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    title="启动此工作区已保存的入口"
                    onClick={() => {
                      const workspace = list.find((r) => r.id === draft.id);
                      if (workspace) void launch(workspace);
                    }}
                  >
                    启动工作区
                  </button>
                )}
                {!!draft.id && (
                  <button
                    className="button danger"
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      if (
                        !window.confirm(
                          "移除工作区「" +
                            draft.name +
                            "」？资源入口仍会保留。",
                        )
                      )
                        return;
                      setBusy(true);
                      try {
                        await call("remove_workspace", { id: draft.id });
                        await load();
                        setDraft(empty());
                        notify("工作区已移除");
                      } catch (e) {
                        setError(readableError(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    删除工作区
                  </button>
                )}
                <button
                  className="button"
                  type="button"
                  disabled={busy}
                  onClick={() => setDraft(null)}
                >
                  取消
                </button>
                <button className="button primary" disabled={busy}>
                  {busy ? "保存中…" : "保存"}
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>
    </section>
  );
}

import { useEffect, useRef, useState } from "react";
import { Layers, Play, Plus, Pencil } from "lucide-react";
import type { Item } from "../catalog";
import { call, desktop } from "../services/api";
import { readableError } from "../utils";
import {
  capturedItem,
  resourceItem,
  sceneLimits,
  updateLayouts,
  withSnapshot,
  launchWorkspace,
  type Workspace,
  type Candidate,
  type Monitor,
} from "../workspaces";
import SnapshotFields from "./SnapshotFields";
import "../styles/scenes.css";
const empty = (): Workspace => ({ id: 0, name: "", ids: [] });
export default function Workspaces({
  items,
  reload,
  notify,
  onCount,
  request,
  managerOnly = false,
}: {
  items: Item[];
  reload: () => Promise<void>;
  notify: (message: string) => void;
  onCount?: (count: number) => void;
  request?: Workspace | null;
  managerOnly?: boolean;
}) {
  const [list, setList] = useState<Workspace[]>([]);
  const [draft, setDraft] = useState<Workspace | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [capture, setCapture] = useState<Candidate[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const modal = useRef<HTMLDialogElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!request) return;
    setDraft({ ...request, ids: [...request.ids] });
    if (desktop) void load().catch((e) => notify(readableError(e)));
  }, [request]);
  async function load() {
    const scenes = await call<Workspace[]>("workspaces");
    setList(scenes);
    onCount?.(scenes.length);
  }
  useEffect(() => {
    if (desktop) void load().catch((e) => notify(readableError(e)));
    else onCount?.(0);
    const refresh = () => {
      if (desktop) void load().catch((e) => notify(readableError(e)));
    };
    window.addEventListener("workspaces-changed", refresh);
    return () => window.removeEventListener("workspaces-changed", refresh);
  }, []);
  useEffect(() => {
    if (draft) {
      previous.current = document.activeElement as HTMLElement;
      modal.current?.showModal();
    } else if (modal.current?.open) {
      modal.current.close();
      if (previous.current?.isConnected) previous.current.focus();
    }
    setError("");
    if (!draft) setCapture(null);
  }, [!!draft]);
  useEffect(() => {
    if (draft?.snapshot && desktop)
      void call<Monitor[]>("scene_monitors")
        .then(setMonitors)
        .catch((e) => setError(readableError(e)));
  }, [!!draft?.snapshot]);
  useEffect(() => {
    setCapture(null);
  }, [draft?.id]);
  async function captureWindows(replace = false) {
    if (
      replace &&
      !window.confirm(
        "重新捕获将替换当前草稿的全部启动项、参数和资源绑定。是否继续？保存前不会改变原场景。",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      setCapture(await call<Candidate[]>("capture_desktop"));
      setSelected([]);
    } catch (e) {
      setError(readableError(e));
    } finally {
      setBusy(false);
    }
  }
  async function launch(
    workspace: Workspace,
    mode: "restore" | "arrange" = "restore",
  ) {
    setBusy(true);
    setError("");
    try {
      await launchWorkspace(workspace, items, reload, notify, mode);
    } catch (error) {
      setError(readableError(error));
      notify(readableError(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {!managerOnly && (
        <section className="surface workspace-section" aria-label="场景">
          <div className="section-heading">
            <h2>
              <Layers size={17} />
              场景<small className="muted small">{list.length || ""}</small>
            </h2>
            <div className="scene-order">
              <button
                className="text-button"
                onClick={() => {
                  setDraft(empty());
                  void captureWindows();
                }}
              >
                从当前桌面捕获
              </button>
              <button className="text-button" onClick={() => setDraft(empty())}>
                <Plus size={14} />
                {list.length ? "管理场景" : "创建场景"}
              </button>
            </div>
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
                      <small>
                        {workspace.snapshot
                          ? `桌面快照 · ${workspace.snapshot.items.length} 项`
                          : `启动清单 · ${workspace.ids.length} 个入口`}
                      </small>
                    </span>
                  </button>
                  {workspace.snapshot && (
                    <button
                      className="workspace-edit"
                      title="仅整理已打开窗口"
                      aria-label={"仅整理场景 " + workspace.name}
                      disabled={busy}
                      onClick={() => void launch(workspace, "arrange")}
                    >
                      整理
                    </button>
                  )}
                  <button
                    className="workspace-edit"
                    aria-label={"编辑场景 " + workspace.name}
                    title="编辑场景"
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
          {error && !draft && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
        </section>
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
            <h2 id="workspace-manager-title">管理场景</h2>
            <div className="scene-toolbar">
              <button
                className="button"
                disabled={busy}
                onClick={() =>
                  void captureWindows(!!draft.snapshot || !!draft.ids.length)
                }
              >
                {draft.snapshot ? "重新捕获全部窗口" : "从当前桌面捕获"}
              </button>
              {draft.snapshot ? (
                <button
                  className="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const result = updateLayouts(
                        draft,
                        await call<Candidate[]>("capture_desktop"),
                      );
                      setDraft(result.workspace);
                      notify(
                        `已更新 ${result.updated} 项可靠匹配布局，参数与资源绑定保留。请保存。`,
                      );
                    } catch (e) {
                      setError(readableError(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  更新窗口位置
                </button>
              ) : (
                !!draft.ids.length && (
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          "将当前启动清单转换为桌面快照草稿？原资源顺序保留，需主动更新布局并保存。",
                        )
                      )
                        setDraft(
                          withSnapshot(draft, {
                            version: 1,
                            items: draft.ids.map((id) => {
                              const item = items.find((r) => r.id === id);
                              return item
                                ? resourceItem(item)
                                : {
                                    key: crypto.randomUUID(),
                                    enabled: true,
                                    resourceId: id,
                                    exe: "",
                                    title: "",
                                    args: [],
                                    cwd: "",
                                    behavior: "moveExisting" as const,
                                    timeoutMs: 15000,
                                    layout: null,
                                  };
                            }),
                            timeoutMs: 60000,
                            updatedAt: 0,
                          }),
                        );
                    }}
                  >
                    转换为桌面快照
                  </button>
                )
              )}
            </div>
            {capture !== null && (
              <section className="scene-capture" aria-label="捕获预览">
                <h3>选择要保存的窗口</h3>
                <p>{sceneLimits}</p>
                <p className="scene-private">
                  标题可能包含隐私。仅勾选的窗口会写入场景，保存前仍可修改。
                </p>
                <ul>
                  {capture.map((item) => (
                    <li key={item.key}>
                      <label className="scene-check">
                        <input
                          type="checkbox"
                          disabled={!!item.unsupported || busy}
                          checked={selected.includes(item.key)}
                          onChange={(event) =>
                            setSelected(
                              event.target.checked
                                ? [...selected, item.key]
                                : selected.filter((key) => key !== item.key),
                            )
                          }
                        />
                        <span>
                          <strong>{item.title}</strong>
                          <code>{item.exe || "程序路径不可用"}</code>
                          <small>
                            {item.unsupported ||
                              `${item.layout.monitor.name} · ${item.layout.rect.x}, ${item.layout.rect.y} · ${item.layout.rect.width} × ${item.layout.rect.height}${item.layout.maximized ? " · 最大化" : ""}`}
                          </small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                {!capture.length && <p>没有可捕获的受支持窗口。</p>}
                <div className="scene-toolbar">
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() => setCapture(null)}
                  >
                    放弃捕获
                  </button>
                  <button
                    className="button primary"
                    disabled={busy || !selected.length || selected.length > 30}
                    onClick={() => {
                      setDraft(
                        withSnapshot(draft, {
                          version: 1,
                          items: capture
                            .filter((item) => selected.includes(item.key))
                            .map(capturedItem),
                          timeoutMs: 60000,
                          updatedAt: 0,
                        }),
                      );
                      setCapture(null);
                    }}
                  >
                    使用选中窗口（{selected.length}/30）
                  </button>
                </div>
              </section>
            )}
            <div className="workspace-tabs">
              <button
                className="button"
                disabled={busy}
                onClick={() => {
                  setDraft(empty());
                  setError("");
                }}
              >
                新建场景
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
                  window.dispatchEvent(new Event("workspaces-changed"));
                  await load();
                  setDraft(null);
                  notify("场景已保存");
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
                    aria-label="场景名称"
                    required
                    value={draft.name}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                  />
                </label>
                {draft.snapshot ? (
                  <SnapshotFields
                    value={draft.snapshot}
                    items={items}
                    monitors={monitors}
                    onChange={(snapshot) =>
                      setDraft(withSnapshot(draft, snapshot))
                    }
                  />
                ) : (
                  <>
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
                            {items.find((r) => r.id === id)?.title ||
                              "入口已移除"}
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
                  </>
                )}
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
                    title="启动此场景已保存的入口"
                    onClick={() => {
                      const workspace = list.find((r) => r.id === draft.id);
                      if (workspace) void launch(workspace);
                    }}
                  >
                    {draft.snapshot ? "恢复场景" : "启动场景"}
                  </button>
                )}
                {!!draft.id && draft.snapshot && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => {
                      const saved = list.find((r) => r.id === draft.id);
                      if (saved) void launch(saved, "arrange");
                    }}
                  >
                    仅整理已打开窗口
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
                          "移除场景「" + draft.name + "」？资源入口仍会保留。",
                        )
                      )
                        return;
                      setBusy(true);
                      try {
                        await call("remove_workspace", { id: draft.id });
                        window.dispatchEvent(new Event("workspaces-changed"));
                        await load();
                        setDraft(empty());
                        notify("场景已移除");
                      } catch (e) {
                        setError(readableError(e));
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    删除场景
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
                <button
                  className="button primary"
                  disabled={busy || capture !== null}
                >
                  {busy ? "保存中…" : "保存"}
                </button>
              </div>
            </form>
          </>
        )}
      </dialog>
    </>
  );
}

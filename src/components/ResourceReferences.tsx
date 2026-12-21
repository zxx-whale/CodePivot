import { useEffect, useRef, useState } from "react";
import type { Item } from "../catalog";
import { call } from "../services/api";
import { readableError } from "../utils";
import { removeReference, type Workspace } from "../workspaces";

export default function ResourceReferences({
  item,
  onClose,
  notify,
}: {
  item: Item;
  onClose: () => void;
  notify: (message: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [scenes, setScenes] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    const previous = document.activeElement as HTMLElement;
    node.showModal();
    let alive = true;
    void call<Workspace[]>("workspaces")
      .then(
        (value) => {
          if (alive) setScenes(value);
        },
        (reason) => {
          if (alive) setError(readableError(reason));
        },
      )
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
      node.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  const references = scenes.filter((scene) => scene.ids.includes(item.id));
  return (
    <dialog
      ref={dialog}
      className="editor library"
      aria-labelledby="resource-references-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <h2 id="resource-references-title">管理场景引用</h2>
      <p className="command-hint">{item.title}。移除引用会保留资源及源文件。</p>
      {loading ? (
        <p>正在读取场景…</p>
      ) : !error && !references.length ? (
        <p>此资源暂无场景引用。</p>
      ) : null}
      <ul className="reference-list">
        {references.map((scene) => {
          const remaining = scene.ids.filter((id) => id !== item.id);
          const nextScene = removeReference(scene, item.id);
          const hasRemaining = scene.snapshot
            ? !!nextScene.snapshot?.items.length
            : !!remaining.length;
          return (
            <li key={scene.id}>
              <span>
                {scene.name}
                <small>
                  {hasRemaining
                    ? scene.snapshot
                      ? "桌面快照，移除绑定启动项"
                      : "启动清单"
                    : "移除后保留空场景，可稍后添加入口"}
                </small>
              </span>
              <button
                className="button"
                disabled={busy}
                onClick={async () => {
                  if (
                    !window.confirm(
                      `从场景「${scene.name}」中移除「${item.title}」？资源和源文件会保留。`,
                    )
                  )
                    return;
                  setBusy(true);
                  setError("");
                  try {
                    const current = (
                      await call<Workspace[]>("workspaces")
                    ).find((value) => value.id === scene.id);
                    if (!current)
                      throw new Error("场景已不存在，请重新打开引用管理");
                    const updated = removeReference(current, item.id);
                    await call("save_workspace", {
                      workspace: updated,
                    });
                    window.dispatchEvent(new Event("workspaces-changed"));
                    setScenes(await call<Workspace[]>("workspaces"));
                    notify("已移除场景引用，资源仍保留");
                  } catch (reason) {
                    setError(readableError(reason));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                移除引用
              </button>
            </li>
          );
        })}
      </ul>
      {error && (
        <p role="alert" className="danger">
          {error}
        </p>
      )}
      <div className="editor-actions">
        <button className="button" disabled={busy} onClick={onClose}>
          关闭
        </button>
      </div>
    </dialog>
  );
}

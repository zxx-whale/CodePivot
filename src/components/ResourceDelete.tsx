import { useEffect, useRef, useState } from "react";
import type { Item } from "../catalog";
import type { Workspace } from "../workspaces";
import { call } from "../services/api";
import { readableError } from "../utils";

export default function ResourceDelete({
  item,
  reload,
  notify,
  onClose,
}: {
  item: Item;
  reload: () => Promise<void>;
  notify: (message: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [references, setReferences] = useState<Workspace[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    const previous = document.activeElement as HTMLElement;
    node.showModal();
    let active = true;
    void call<Workspace[]>("resource_references", { id: item.id }).then(
      (value) => {
        if (active) setReferences(value);
      },
      (reason) => {
        if (active) setError(readableError(reason));
      },
    );
    return () => {
      active = false;
      node.close();
      if (previous?.isConnected) previous.focus();
    };
  }, [item.id]);
  async function remove(policy: "remove" | "keep") {
    if (!references || busy) return;
    setBusy(true);
    setError("");
    try {
      await call("remove_resource", { id: item.id, references, policy });
      window.dispatchEvent(new Event("workspaces-changed"));
      await reload();
      notify(
        policy === "keep" && references.length
          ? "已移除资源，场景引用已明确保留为失效项"
          : "已移除资源并同步处理场景引用",
      );
      onClose();
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="editor library"
      aria-labelledby="resource-delete-title"
      onCancel={(event) => {
        if (busy) event.preventDefault();
        else onClose();
      }}
    >
      <h2 id="resource-delete-title">移除资源「{item.title}」</h2>
      <p className="path">{item.target}</p>
      <p>仅移除快捷入口，源文件会保留。</p>
      {references ? (
        <>
          <p role="status">仍被 {references.length} 个场景引用</p>
          {references.length > 0 && (
            <>
              <ul className="reference-list">
                {references.map((scene) => (
                  <li key={scene.id}>{scene.name}</li>
                ))}
              </ul>
              <p>
                同时移除引用会移除绑定的启动项，清空后的场景仍保留。保留为失效项后，恢复时会报告错误。
              </p>
            </>
          )}
        </>
      ) : (
        !error && <p>正在核对场景引用…</p>
      )}
      {error && (
        <p role="alert" className="danger">
          {error}
        </p>
      )}
      <div className="editor-actions">
        <button className="button" disabled={busy} onClick={onClose}>
          取消
        </button>
        {!!references?.length && (
          <button
            className="button"
            disabled={busy}
            onClick={() => void remove("keep")}
          >
            移除并保留为失效项
          </button>
        )}
        <button
          className="button danger"
          disabled={busy || !references}
          onClick={() => void remove("remove")}
        >
          {busy
            ? "正在移除…"
            : references?.length
              ? "移除资源并清理引用"
              : "确认移除资源"}
        </button>
      </div>
    </dialog>
  );
}

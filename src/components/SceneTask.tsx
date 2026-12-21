import { useEffect, useRef, useState } from "react";
import { call, desktop } from "../services/api";
import { runLaunch } from "../launch";
import { readableError } from "../utils";
import type { Workspace } from "../workspaces";
import "../styles/scenes.css";

type Preview = {
  token: string;
  requiresConfirmation: boolean;
  launches: {
    name: string;
    target: string;
    args: string[];
    cwd: string;
    enabled: boolean;
    behavior: string;
  }[];
};
type Task = {
  id: string;
  name: string;
  running: boolean;
  cancelled: boolean;
  items: { key: string; title: string; state: string; message: string }[];
};
export default function SceneTask({
  reload,
  notify,
}: {
  reload: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const approval = useRef<
    ((value: { confirmed: boolean; remember: boolean }) => void) | null
  >(null);
  const occupied = useRef(false);
  const [visible, show] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [error, setError] = useState("");
  const [remember, setRemember] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [name, setName] = useState("");
  useEffect(() => {
    if (visible) {
      previous.current = document.activeElement as HTMLElement;
      modal.current?.showModal();
    } else {
      modal.current?.close();
      if (previous.current?.isConnected) previous.current.focus();
    }
  }, [visible]);
  useEffect(() => {
    const listener = (event: Event) => {
      const { workspace, mode } = (
        event as CustomEvent<{
          workspace: Workspace;
          mode: "restore" | "arrange";
        }>
      ).detail;
      if (occupied.current) {
        show(true);
        notify("场景任务正在进行，请等待或取消");
        return;
      }
      occupied.current = true;
      setTask(null);
      setPreview(null);
      setError("");
      setRemember(false);
      setName(workspace.name);
      setPreparing(true);
      show(true);
      void runLaunch("workspace", async () => {
        try {
          const value = await call<Preview>("prepare_workspace", {
            id: workspace.id,
            mode,
          });
          setPreparing(false);
          let answer = { confirmed: false, remember: false };
          if (value.requiresConfirmation) {
            setPreview(value);
            answer = await new Promise((resolve) => {
              approval.current = resolve;
            });
            approval.current = null;
            if (!answer.confirmed) return;
          }
          setPreview(null);
          let current = await call<Task>("start_workspace", {
            token: value.token,
            ...answer,
          });
          setTask(current);
          while (current.running) {
            await new Promise((resolve) => setTimeout(resolve, 200));
            current = await call<Task>("workspace_task");
            setTask(current);
          }
          await reload();
          window.dispatchEvent(new Event("workspaces-changed"));
          notify(
            current.cancelled
              ? "场景任务已取消，已完成的操作保留"
              : "场景任务结束，请查看逐项结果",
          );
        } catch (reason) {
          setError(readableError(reason));
        } finally {
          occupied.current = false;
          setPreparing(false);
        }
      }).then((started) => {
        if (!started) {
          occupied.current = false;
          setPreparing(false);
          setError("已有场景正在启动，请稍后重试");
        }
      });
    };
    if (desktop) window.addEventListener("scene-run", listener);
    return () => window.removeEventListener("scene-run", listener);
  }, [reload, notify]);
  function close() {
    approval.current?.({ confirmed: false, remember: false });
    setPreview(null);
    show(false);
  }
  return (
    <dialog
      ref={modal}
      className="editor library scene-task"
      aria-labelledby="scene-task-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!task?.running && !preparing) close();
      }}
    >
      <h2 id="scene-task-title">
        {preview ? "确认恢复场景" : "场景进度"} · {name}
      </h2>
      {preparing && <p role="status">正在核对已保存的场景…</p>}
      {preview && (
        <>
          <p className="notice">
            外部程序拥有当前用户权限。以下为本次配置，缺失的应用将按逐项行为启动。请勿在参数中保存密码或
            Token。
          </p>
          <ol className="scene-launches">
            {preview.launches.map((item, index) => (
              <li key={index}>
                <strong>{item.name}</strong>
                <small>{item.enabled ? item.behavior : "未勾选，跳过"}</small>
                <code>{item.target}</code>
                <code>{JSON.stringify(item.args)}</code>
                {item.cwd && <code>{item.cwd}</code>}
              </li>
            ))}
          </ol>
          <label className="scene-check">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            以后启动此场景不再重复确认，清单变化后重新确认
          </label>
        </>
      )}
      {task && (
        <>
          <p role="status">
            {task.running
              ? task.cancelled
                ? "正在取消后续任务…"
                : "正在恢复，请勿重复启动"
              : task.cancelled
                ? "已取消，已启动和移动的窗口保留"
                : "任务结束"}
          </p>
          <ol className="scene-results">
            {task.items.map((item) => (
              <li key={item.key}>
                <strong>{item.title}</strong>
                <span
                  role="status"
                  aria-label={`${item.title} · ${item.state}`}
                >
                  {item.state}
                </span>
                <small>{item.message}</small>
              </li>
            ))}
          </ol>
        </>
      )}
      {error && (
        <p role="alert" className="danger">
          {error}
        </p>
      )}
      <div className="editor-actions">
        {task?.running ? (
          <button
            className="button danger"
            disabled={task.cancelled}
            onClick={() =>
              void call("cancel_workspace", { id: task.id }).catch((reason) =>
                setError(readableError(reason)),
              )
            }
          >
            取消后续任务
          </button>
        ) : (
          <button className="button" disabled={preparing} onClick={close}>
            {preview ? "取消" : "关闭"}
          </button>
        )}
        {preview && (
          <button
            className="button primary"
            onClick={() => {
              approval.current?.({ confirmed: true, remember });
              setPreview(null);
            }}
          >
            确认恢复
          </button>
        )}
      </div>
    </dialog>
  );
}

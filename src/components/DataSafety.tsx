import { useEffect, useState } from "react";
import type { Item } from "../catalog";
import type { Workspace } from "../workspaces";
import { call } from "../services/api";
import { readableError } from "../utils";
import {
  issueKey,
  selectedSceneIssues,
  type IntegrityIssue,
} from "../integrity";
import Workspaces from "./Workspaces";
import ResourceEditor from "./ResourceEditor";
import { formPatch } from "../catalog";

export default function DataSafety({
  items,
  reload,
}: {
  items: Item[];
  reload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [backups, setBackups] = useState<string[] | null>(null);
  const [issues, setIssues] = useState<IntegrityIssue[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [resource, setResource] = useState<Item | null>(null);
  const [scene, setScene] = useState<Workspace | null>(null);
  const [confirmPrune, setConfirmPrune] = useState(false);
  useEffect(() => setConfirmPrune(false), [selected]);
  useEffect(() => {
    let active = true;
    void call<string[]>("migration_backups").then(
      (value) => {
        if (active) setBackups(value);
      },
      (reason) => {
        if (active) setError(readableError(reason));
      },
    );
    return () => {
      active = false;
    };
  }, []);
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await task();
    } catch (reason) {
      setError(readableError(reason));
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    const result = await call<IntegrityIssue[]>("check_integrity");
    setIssues(result);
    setSelected([]);
    setConfirmPrune(false);
    setStatus(
      result.length
        ? `发现 ${result.length} 个问题。暂不可访问的磁盘也会列出，请核对后处理。`
        : "检查完成，未发现失效路径或失效场景项。",
    );
  }
  const selection = selectedSceneIssues(issues ?? [], selected);
  return (
    <section className="surface settings-section" aria-label="备份与数据检查">
      <h2>备份与数据检查</h2>
      <div className="setting-row">
        <div>
          <strong>完整数据库备份</strong>
          <p>
            备份包含明文资源、窗口标题、参数、正文索引和 DPAPI 条目。DPAPI
            密文仅同一 Windows 用户可解密，请妥善保管。
          </p>
        </div>
        <button
          className="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              const path = await call<string | null>("create_backup");
              setStatus(
                path
                  ? `备份已保存到 ${path}`
                  : "已取消备份，当前数据库未改变。",
              );
            })
          }
        >
          立即创建完整数据库备份
        </button>
      </div>
      <div className="setting-row">
        <div>
          <strong>迁移前自动备份</strong>
          <p>
            备份目录为数据目录下的
            backups。已有旧版数据库升级前自动创建一致性备份。
          </p>
          {backups === null ? (
            <p>正在读取备份位置…</p>
          ) : backups.length ? (
            <ul className="backup-paths">
              {backups.map((path) => (
                <li className="path" key={path}>
                  {path}
                </li>
              ))}
            </ul>
          ) : (
            <p>暂无迁移前备份。</p>
          )}
        </div>
        <button
          className="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await call("open_data_directory", { backups: true });
            })
          }
        >
          打开备份目录
        </button>
      </div>
      <p className="command-hint">
        恢复前请从托盘完全退出应用，先保留当前数据库及其 WAL、SHM
        文件，再从备份副本恢复。详细步骤见用户指南。
      </p>
      <div className="setting-row">
        <div>
          <strong>失效路径与场景项</strong>
          <p>
            只检查本地路径是否可访问，不启动程序，不请求网站。批量移除仅影响选中的场景项，资源及源文件会保留。
          </p>
        </div>
        <button
          className="button"
          disabled={busy}
          onClick={() => void run(check)}
        >
          检查失效路径和失效场景项
        </button>
      </div>
      {issues && issues.length > 0 && (
        <>
          <div className="editor-actions">
            <button
              className="button"
              disabled={busy}
              onClick={() =>
                setSelected(
                  issues.filter((i) => i.sceneId !== null).map(issueKey),
                )
              }
            >
              全选场景问题
            </button>
            <button
              className="button"
              disabled={busy || !selected.length}
              onClick={() => setSelected([])}
            >
              清空选择
            </button>
            <button
              className="button danger"
              disabled={busy || !selection.length}
              onClick={() => setConfirmPrune(true)}
            >
              移除选中场景项（{selection.length}）
            </button>
          </div>
          {confirmPrune && (
            <div
              className="surface settings-section"
              role="group"
              aria-label="确认批量移除"
            >
              <p>
                将移除选中的 {selection.length}{" "}
                个失效场景项。资源、源文件和清空后的场景均会保留。
              </p>
              <div className="editor-actions">
                <button
                  className="button"
                  disabled={busy}
                  onClick={() => setConfirmPrune(false)}
                >
                  取消批量移除
                </button>
                <button
                  className="button danger"
                  disabled={busy || !selection.length}
                  onClick={() => {
                    void run(async () => {
                      await call("remove_invalid_items", { issues: selection });
                      window.dispatchEvent(new Event("workspaces-changed"));
                      await reload();
                      await check();
                    });
                  }}
                >
                  确认移除场景项
                </button>
              </div>
            </div>
          )}
          <ul className="integrity-list">
            {issues.map((issue) => (
              <li key={issueKey(issue)}>
                {issue.sceneId !== null && (
                  <input
                    type="checkbox"
                    aria-label={`选择场景 ${issue.name} 的问题 ${issue.key}`}
                    disabled={busy}
                    checked={selected.includes(issueKey(issue))}
                    onChange={(event) =>
                      setSelected(
                        event.target.checked
                          ? [...selected, issueKey(issue)]
                          : selected.filter((key) => key !== issueKey(issue)),
                      )
                    }
                  />
                )}
                <span>
                  <strong>{issue.name}</strong>
                  <small>
                    {issue.sceneId === null ? "资源" : "场景"} · {issue.reason}
                  </small>
                </span>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      if (issue.sceneId !== null) {
                        const value = (
                          await call<Workspace[]>("workspaces")
                        ).find((w) => w.id === issue.sceneId);
                        if (!value) throw new Error("场景已不存在，请重新检查");
                        setScene({ ...value });
                      } else {
                        const value = items.find(
                          (item) => item.id === issue.resourceId,
                        );
                        if (!value)
                          throw new Error(
                            "资源无法读取，请保留数据库并检查备份",
                          );
                        setResource(value);
                      }
                    })
                  }
                >
                  定位并修复
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && (
        <p className="danger" role="alert">
          {error}
        </p>
      )}
      {status && (
        <p className="path" role="status">
          {status}
        </p>
      )}
      <Workspaces
        items={items}
        reload={reload}
        notify={(message) => {
          setStatus(message);
          setIssues(null);
          setSelected([]);
        }}
        request={scene}
        managerOnly
      />
      {resource && (
        <ResourceEditor
          item={resource}
          items={items}
          onClose={() => setResource(null)}
          onSave={async (value) => {
            await call("patch_resource", {
              id: value.id,
              changes: formPatch(value, resource),
            });
            await reload();
            setResource(null);
            await check();
          }}
        />
      )}
    </section>
  );
}

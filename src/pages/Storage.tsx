import Cleanup from "../components/Cleanup";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { call, desktop } from "../services/api";
import { formatBytes as fmt, readableError } from "../utils";
type Disk = { drive: string; free: number; total: number };
type Entry = { path: string; size: number; count: number };
type Report = {
  size: number;
  count: number;
  skipped: number;
  cancelled: boolean;
  folders: Entry[];
  files: Entry[];
  exceptions: string[];
};
export default function Storage() {
  const [disks, set] = useState<Disk[]>([]);
  const [report, show] = useState<Report>();
  const [status, state] = useState("");
  const [error, fail] = useState("");
  const [path, select] = useState("");
  useEffect(() => {
    if (!desktop) return;
    void call<Disk[]>("disks")
      .then(set)
      .catch((e) => fail(readableError(e)));
    const listener = listen<[number, number, number]>("scan-progress", (e) => {
      const [count, size, skipped] = e.payload;
      show({
        count,
        size,
        skipped,
        cancelled: false,
        folders: [],
        files: [],
        exceptions: [],
      });
    });
    return () => {
      void listener.then((fn) => fn());
      void call("scan_control", { action: "cancel" }).catch(() => {});
    };
  }, []);
  async function start() {
    try {
      const path = await open({ directory: true });
      if (!path) return;
      fail("");
      show(undefined);
      select(path);
      state("正在扫描");
      show(await call<Report>("scan", { path }));
    } catch (e) {
      fail(readableError(e));
    } finally {
      state("");
    }
  }
  async function control(action: string) {
    try {
      await call("scan_control", { action });
      state(
        action === "pause"
          ? "已暂停"
          : action === "resume"
            ? "正在扫描"
            : "取消中",
      );
    } catch (e) {
      fail(readableError(e));
    }
  }
  return (
    <section className="surface">
      {disks.map((d) => (
        <div key={d.drive} className="usage">
          <b>{d.drive}</b>　已用 {fmt(d.total - d.free)} / {fmt(d.total)}　剩余{" "}
          {fmt(d.free)}
          <progress value={d.total - d.free} max={d.total} />
        </div>
      ))}
      <div className="tools-bar">
        {status ? (
          <>
            <button
              className="button"
              onClick={() =>
                void control(status === "已暂停" ? "resume" : "pause")
              }
            >
              {status === "已暂停" ? "继续" : "暂停"}
            </button>
            <button className="button" onClick={() => void control("cancel")}>
              取消
            </button>
          </>
        ) : (
          <button className="button primary" onClick={() => void start()}>
            选择目录分析
          </button>
        )}
        <small>仅统计文件大小，跳过目录联接。离开页面会取消扫描。</small>
      </div>
      {path && (
        <div className="usage">
          {path}　
          {status || (report?.cancelled ? "已取消" : report ? "扫描完成" : "")}
        </div>
      )}
      {error && (
        <p role="alert" className="usage danger">
          {error}
        </p>
      )}
      {report && (
        <>
          <div className="usage">
            {report.count} 个文件　{fmt(report.size)}　跳过 {report.skipped} 项
          </div>
          {!status &&
            [report.folders, report.files].map((entries, i) => (
              <div key={i}>
                <h3 className="usage">
                  {i
                    ? "大文件 · 前 20"
                    : "一、二级目录 · 前 200（父目录含子目录）"}
                </h3>
                {entries.length === 0 && <p className="usage">暂无记录</p>}
                {entries.map((v) => (
                  <div key={v.path} className="usage">
                    <strong>
                      {fmt(v.size)} · {v.count} 个文件
                    </strong>
                    　未知　{v.path}
                  </div>
                ))}
              </div>
            ))}
          {!!report.skipped && (
            <details className="usage">
              <summary>无法访问或已跳过的路径（最多 30 条）</summary>
              {report.exceptions.map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </details>
          )}
        </>
      )}
      <Cleanup />
    </section>
  );
}

import { useState } from "react";
import { call } from "../services/api";
import { formatBytes, readableError } from "../utils";
type Plan = {
  root: string;
  id: string;
  files: { name: string; size: number }[];
  skipped: string[];
};
export default function Cleanup() {
  const [p, set] = useState<Plan>();
  const [message, show] = useState("");
  const [busy, wait] = useState(false);
  const total = formatBytes(p?.files.reduce((a, b) => a + b.size, 0) || 0);
  async function clean() {
    if (
      !p ||
      !window.confirm(
        "确定永久删除预演清单的 " +
          p.files.length +
          " 项（" +
          total +
          "）？\n" +
          p.root +
          "\n" +
          p.files.map((x) => x.name).join("\n") +
          "\n不能撤销。",
      )
    )
      return;
    wait(true);
    try {
      show(await call<string>("clean_temp", { id: p.id }));
    } catch (e) {
      show(readableError(e));
    } finally {
      wait(false);
      set(undefined);
    }
  }
  return (
    <details className="usage">
      <summary>码枢临时文件 · L1 手动清理</summary>
      <p>
        仅专用 temp 目录中超过 7
        天、符合码枢临时文件命名的普通文件。跳过占用项，无需关闭第三方工具。不自动执行。
      </p>
      <button
        className="button"
        disabled={busy}
        onClick={() =>
          void call<Plan>("dry_run")
            .then((v) => {
              show("");
              set(v);
            })
            .catch((e) => show(readableError(e)))
        }
      >
        生成预演清单
      </button>
      {p && (
        <>
          <p>
            {p.root} · {p.files.length} 项 · 预计 {total}
          </p>
          {p.files.map((x) => (
            <div key={x.name}>
              {x.name} · {formatBytes(x.size)}
            </div>
          ))}
          <p>
            跳过 {p.skipped.length} 项　{p.skipped.join("、")}
          </p>
          {busy ? (
            <button
              className="button"
              onClick={() =>
                void call("cancel_clean").catch((e) => show(readableError(e)))
              }
            >
              取消清理
            </button>
          ) : (
            <button
              disabled={!p.files.length}
              className="button danger"
              onClick={() => void clean()}
            >
              确认永久删除清单项
            </button>
          )}
        </>
      )}
      <p role="status">{message}</p>
    </details>
  );
}

import { useEffect, useState } from "react";
import { Send, ShieldCheck, Workflow as WorkflowIcon } from "lucide-react";
import type { Item } from "../catalog";
import type { WorkflowJob } from "../types";
import { api, desktop } from "../services/api";
import { readableError } from "../utils";
import "../styles/workflow.css";

function stateClass(state: string) {
  if (["awaiting_approval", "pending_decision", "deciding"].includes(state))
    return "workflow-state wait";
  if (state === "done") return "workflow-state ok";
  if (["failed", "rejected"].includes(state)) return "workflow-state bad";
  return "workflow-state";
}

export default function Workflow({
  items,
  notify,
}: {
  items: Item[];
  notify: (message: string) => void;
}) {
  const [jobs, setJobs] = useState<WorkflowJob[]>([]);
  const [text, setText] = useState("");
  const [target, setTarget] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState("");
  const [openVerify, setOpenVerify] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const projects = items.filter(
    (item) => item.kind === "project",
  );

  async function load() {
    if (!desktop) return;
    try {
      setJobs(await api.workflowJobs());
    } catch (e) {
      setError(readableError(e));
    }
  }
  useEffect(() => {
    void load();
    if (!desktop) return;
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!target && projects.length) setTarget(projects[0].id);
  }, [projects.length]);

  async function submit() {
    if (!target) {
      setError("请先选择一个目标项目或目录");
      return;
    }
    if (text.trim().length < 4) {
      setError("请把需求写清楚一点");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await api.workflowCreate(text, target);
      setText("");
      notify("需求已提交，等待 Hermes 读取");
      await load();
    } catch (e) {
      setError(readableError(e));
    } finally {
      setBusy(false);
    }
  }

  async function review(id: string, approved: boolean) {
    const note = notes[id] || "";
    if (!approved && !note.trim()) {
      setError("驳回请写明原因，Claude 会按你的意见重出方案");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await (approved
        ? api.workflowApprove(id, note)
        : api.workflowReject(id, note));
      setNotes((prev) => ({ ...prev, [id]: "" }));
      notify(approved ? "已同意，Hermes 将开始执行" : "已驳回，Claude 将重出方案");
      await load();
    } catch (e) {
      setError(readableError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="surface">
      <div className="section-heading">
        <h2>
          <WorkflowIcon size={17} />
          需求下发
        </h2>
        <span className="muted small">
          Hermes 读取 · Claude 决策 · 你审核 · Hermes 验收
        </span>
      </div>
      <div className="workflow-form">
        <div className="workflow-row">
          <select
            aria-label="目标项目"
            value={target}
            onChange={(e) => setTarget(Number(e.target.value))}
          >
            {projects.length ? (
              projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))
            ) : (
              <option value={0}>先在资源中添加项目或目录</option>
            )}
          </select>
        </div>
        <textarea
          aria-label="需求内容"
          rows={3}
          placeholder="描述你要做的事：目标、现象、约束。提交后由 Hermes 交给 Claude 出方案，方案会回到这里等你同意。"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="workflow-row">
          <button
            className="button primary"
            disabled={busy || !projects.length}
            onClick={() => void submit()}
          >
            <Send size={15} />
            提交需求
          </button>
          <span className="muted small">
            只派发到所选项目目录，执行产物不会散落到别处
          </span>
        </div>
        {error && <div className="workflow-error">{error}</div>}
      </div>
      {jobs.length > 0 && (
        <div className="workflow-list" style={{ marginTop: 14 }}>
          {jobs.slice(0, 8).map((job) => (
            <div className="workflow-card" key={job.id}>
              <div className="workflow-head">
                <strong>{job.title}</strong>
                <span className={stateClass(job.state)}>{job.stateLabel}</span>
                <span className="muted small">
                  {job.targetTitle} ·{" "}
                  {new Date(job.createdAt * 1000).toLocaleString()}
                </span>
              </div>
              <div className="workflow-req">{job.requirement}</div>
              {job.state === "failed" ? (
                <div className="workflow-fail">
                  <strong>失败环节：{job.stage || "未标注"}</strong>
                  <span>{job.message || "未提供失败原因"}</span>
                </div>
              ) : (
                job.message && (
                  <div className="muted small">Hermes：{job.message}</div>
                )
              )}
              <div className="workflow-actions">
                {job.state === "awaiting_approval" && (
                  <div className="workflow-review">
                    <textarea
                      className="workflow-note"
                      rows={2}
                      placeholder="审核意见：同意可留空；驳回必须写原因（Claude 会据此重出方案）"
                      value={notes[job.id] || ""}
                      onChange={(e) =>
                        setNotes((prev) => ({
                          ...prev,
                          [job.id]: e.target.value,
                        }))
                      }
                    />
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => void review(job.id, true)}
                    >
                      <ShieldCheck size={15} />
                      同意
                    </button>
                    <button
                      className="button"
                      disabled={busy}
                      onClick={() => void review(job.id, false)}
                    >
                      驳回
                    </button>
                  </div>
                )}
                <div className="workflow-toggles">
                  {job.approvalDecision === "approved" && (
                    <span className="muted small">
                      已于{" "}
                      {new Date(job.updatedAt * 1000).toLocaleString()} 同意
                    </span>
                  )}
                  {job.decision && (
                    <button
                      className="button"
                      onClick={() => setOpen(open === job.id ? "" : job.id)}
                    >
                      {open === job.id ? "收起方案" : "查看方案"}
                    </button>
                  )}
                  {job.verify && (
                    <button
                      className="button"
                      onClick={() =>
                        setOpenVerify(openVerify === job.id ? "" : job.id)
                      }
                    >
                      {openVerify === job.id ? "收起验收报告" : "查看验收报告"}
                    </button>
                  )}
                </div>
              </div>
              {open === job.id && job.decision && (
                <pre className="workflow-doc">{job.decision}</pre>
              )}
              {openVerify === job.id && job.verify && (
                <pre className="workflow-doc">{job.verify}</pre>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

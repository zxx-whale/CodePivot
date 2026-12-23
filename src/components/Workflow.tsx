import { useEffect, useState } from "react";
import {
  Clock,
  FolderOpen,
  History,
  RotateCcw,
  Send,
  ShieldCheck,
} from "lucide-react";
import type { Item } from "../catalog";
import type { WorkflowJob } from "../types";
import { api, desktop } from "../services/api";
import { readableError } from "../utils";
import "../styles/workflow.css";

const workflowStates: Record<
  string,
  { label: string; actor: string; step: number }
> = {
  pending_decision: { label: "待执行", actor: "Hermes", step: 0 },
  deciding: { label: "进行中", actor: "Claude", step: 1 },
  awaiting_approval: { label: "待审核", actor: "你", step: 2 },
  approved: { label: "待执行", actor: "Hermes", step: 3 },
  executing: { label: "进行中", actor: "Hermes", step: 3 },
  verifying: { label: "待检验", actor: "Hermes", step: 4 },
  done: { label: "成功", actor: "Hermes", step: 5 },
  failed: { label: "失败", actor: "当前执行者", step: 3 },
  rejected: { label: "待执行", actor: "Claude", step: 0 },
};

const workflowSteps = ["待执行", "出方案", "待审核", "执行", "待检验", "成功"];

function stateInfo(state: string, stage = "") {
  const info = workflowStates[state] || {
    label: "进行中",
    actor: "当前执行者",
    step: 0,
  };
  if (state !== "failed") return info;
  const text = stage.toLowerCase();
  const step = text.includes("验收")
    ? 4
    : text.includes("执行")
      ? 3
      : text.includes("审核")
        ? 2
        : text.includes("方案") || text.includes("决策")
          ? 1
          : info.step;
  return { ...info, step };
}

function stateClass(state: string) {
  if (["awaiting_approval", "pending_decision", "deciding"].includes(state))
    return "workflow-state wait";
  if (state === "done") return "workflow-state ok";
  if (["failed", "rejected"].includes(state)) return "workflow-state bad";
  return "workflow-state";
}

function ageText(updatedAt: number) {
  if (!updatedAt) return "";
  const minutes = Math.max(0, Math.floor((Date.now() / 1000 - updatedAt) / 60));
  if (minutes < 1) return "不到 1 分钟";
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

/** 告诉用户当前谁在推进、多久没更新、下一步会怎样。 */
function followUp(job: WorkflowJob) {
  const age = ageText(job.updatedAt);
  const updated = age ? `，已 ${age}未更新` : "";
  switch (job.state) {
    case "pending_decision":
      return "等待 Hermes 交给 Claude 出方案；决策守护掉线时 watchdog 会自动拉起。";
    case "deciding":
      return `Claude 正在出方案${updated}；超过 20 分钟会重新排队。`;
    case "awaiting_approval":
      return "方案已就绪，等你审核；驳回会要求 Claude 按原因修订。";
    case "approved":
      return `等待 Hermes 派发${updated}；超过 5 分钟会在巡检中重复提醒。`;
    case "executing":
      return `执行者正在工作${updated}；超过 30 分钟会判超时，进程消失会被 watchdog 标记中断。`;
    case "verifying":
      return `等待 Hermes 独立验收${updated}；超过 10 分钟会重复跟进，不会只信执行自述。`;
    case "failed":
      return "可先查看执行回溯；重试会保留现有未提交改动并从断点继续，同一方案最多回炉 2 次。";
    case "rejected":
      return "等待 Claude 按驳回意见修订方案。";
    default:
      return "";
  }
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
  const [openTrace, setOpenTrace] = useState("");
  const [trace, setTrace] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const projects = items.filter((item) => item.kind === "project");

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
      notify(
        approved ? "已同意，Hermes 将开始执行" : "已驳回，Claude 将重出方案",
      );
      await load();
    } catch (e) {
      setError(readableError(e));
    } finally {
      setBusy(false);
    }
  }

  async function retry(id: string) {
    setBusy(true);
    setError("");
    try {
      await api.workflowRetry(id);
      notify("已重新排队，Hermes 会保留现场并从断点继续");
      await load();
    } catch (e) {
      setError(readableError(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleTrace(id: string) {
    if (openTrace === id) {
      setOpenTrace("");
      return;
    }
    setOpenTrace(id);
    if (trace[id]) return;
    try {
      const detail = await api.workflowTrace(id);
      setTrace((prev) => ({ ...prev, [id]: detail }));
    } catch (e) {
      setError(readableError(e));
    }
  }

  return (
    <div className="workflow">
      <div className="workflow-form">
        <div className="workflow-project">
          <label htmlFor="workflow-target">
            <FolderOpen size={17} aria-hidden="true" />
            目标项目
          </label>
          <select
            id="workflow-target"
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
          <span className="muted small">
            Hermes 读取 · Claude 决策 · 你审核 · Hermes 验收
          </span>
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
        <div className="workflow-list">
          {jobs.slice(0, 8).map((job) => (
            <div className="workflow-card" key={job.id}>
              {(() => {
                const info = stateInfo(job.state, job.stage);
                const follow = followUp(job);
                return (
                  <>
                    <div className="workflow-head">
                      <strong>{job.title}</strong>
                      <span className={stateClass(job.state)}>
                        {info.label}
                      </span>
                      <span className="muted small">
                        {job.targetTitle} ·{" "}
                        {new Date(job.createdAt * 1000).toLocaleString()}
                      </span>
                    </div>
                    <div className="workflow-progress-wrap">
                      <div
                        className={
                          "workflow-progress " +
                          (job.state === "failed" ? "failed" : "")
                        }
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={workflowSteps.length}
                        aria-valuenow={info.step + 1}
                        aria-label={`当前阶段：${workflowSteps[info.step]}`}
                      >
                        <span
                          style={{
                            width: `${((info.step + 1) / workflowSteps.length) * 100}%`,
                          }}
                        />
                      </div>
                      <div className="workflow-progress-labels">
                        {workflowSteps.map((step) => (
                          <span key={step}>{step}</span>
                        ))}
                      </div>
                      <span className="workflow-actor">
                        执行者：{info.actor}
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
                    {follow && (
                      <div className="workflow-followup">
                        <Clock size={14} aria-hidden="true" />
                        <span>{follow}</span>
                        {job.attemptCount > 0 && (
                          <span className="workflow-attempts">
                            已记录 {job.attemptCount} 次尝试
                          </span>
                        )}
                      </div>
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
                            {new Date(
                              (job.approvalAt || job.updatedAt) * 1000,
                            ).toLocaleString()}{" "}
                            同意
                          </span>
                        )}
                        {job.state === "failed" && (
                          <button
                            className="button primary"
                            disabled={busy}
                            onClick={() => void retry(job.id)}
                          >
                            <RotateCcw size={15} />
                            {job.approvalDecision === "approved"
                              ? "重新执行"
                              : "重新出方案"}
                          </button>
                        )}
                        {(job.attemptCount > 0 ||
                          job.state === "failed" ||
                          job.state === "verifying") && (
                          <button
                            className="button"
                            onClick={() => void toggleTrace(job.id)}
                          >
                            <History size={15} />
                            {openTrace === job.id ? "收起回溯" : "执行回溯"}
                          </button>
                        )}
                        {job.decision && (
                          <button
                            className="button"
                            onClick={() =>
                              setOpen(open === job.id ? "" : job.id)
                            }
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
                            {openVerify === job.id
                              ? "收起验收报告"
                              : "查看验收报告"}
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
                    {openTrace === job.id && (
                      <pre className="workflow-doc workflow-trace">
                        {trace[job.id] || "正在读取执行现场…"}
                      </pre>
                    )}
                  </>
                );
              })()}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

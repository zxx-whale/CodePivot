use crate::{data::Result, resources, verify_window, AppState};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{State, WebviewWindow};

fn now() -> i64 {
    std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_secs() as i64
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct JobFile {
    id: String,
    title: String,
    requirement: String,
    target_title: String,
    target_path: String,
    resource_id: Option<i64>,
    created_at: i64,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct StateFile {
    state: String,
    message: String,
    stage: String,
    updated_at: i64,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct ApprovalFile {
    decision: String,
    note: String,
    at: i64,
}

/// 一次执行尝试的现场信息，由 Hermes 的 pivot_run.py 写入。
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct RunFile {
    attempt: u32,
    status: String,
    reason: String,
    session_id: String,
    executor: String,
    pid: Option<u32>,
    started_at: i64,
    ended_at: i64,
    exit_code: Option<i32>,
}

/// 驳回意见：写给 Hermes 守护（Claude）据此重出方案
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct RejectFile {
    note: String,
    at: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowJob {
    id: String,
    title: String,
    requirement: String,
    target_title: String,
    target_path: String,
    created_at: i64,
    state: String,
    state_label: String,
    message: String,
    stage: String,
    updated_at: i64,
    decision: String,
    verify: String,
    approval_decision: String,
    approval_note: String,
    approval_at: i64,
    attempt_count: u32,
}

fn label(state: &str) -> &'static str {
    match state {
        "pending_decision" => "待执行",
        "deciding" => "进行中",
        "awaiting_approval" => "待审核",
        "approved" => "待执行",
        "rejected" => "待执行",
        "executing" => "进行中",
        "verifying" => "待检验",
        "done" => "成功",
        "failed" => "失败",
        _ => "状态未知",
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 48
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn jobs_dir(root: &Path) -> PathBuf {
    root.join("workflow").join("jobs")
}

/// 下一个任务号：zxx_001、zxx_002…（扫描已有目录里最大的序号 +1）
fn next_id(base: &Path) -> String {
    let mut max = 0u32;
    if let Ok(entries) = fs::read_dir(base) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if let Some(rest) = name.strip_prefix("zxx_") {
                if !rest.is_empty() && rest.chars().all(|c| c.is_ascii_digit()) {
                    if let Ok(value) = rest.parse::<u32>() {
                        max = max.max(value);
                    }
                }
            }
        }
    }
    format!("zxx_{:03}", max + 1)
}

fn job_dir(root: &Path, id: &str) -> Result<PathBuf> {
    if !valid_id(id) {
        return Err("任务编号无效".into());
    }
    let dir = jobs_dir(root).join(id);
    if !dir.is_dir() {
        return Err("任务不存在".into());
    }
    Ok(dir)
}

fn text(path: &Path) -> String {
    fs::read_to_string(path)
        .unwrap_or_default()
        .trim()
        .to_string()
}

/// 只取日志末尾，避免把几百 KB 的执行记录塞进每 2 秒一次的列表轮询。
fn tail(path: &Path, max_chars: usize) -> String {
    let body = text(path);
    let chars: Vec<char> = body.chars().collect();
    if chars.len() <= max_chars {
        return body;
    }
    format!(
        "…（仅显示末尾 {} 字）\n{}",
        max_chars,
        chars[chars.len() - max_chars..].iter().collect::<String>()
    )
}

fn attempt_dirs(dir: &Path) -> Vec<PathBuf> {
    let base = dir.join("attempts");
    let mut rows: Vec<PathBuf> = fs::read_dir(base)
        .map(|entries| {
            entries
                .flatten()
                .map(|entry| entry.path())
                .filter(|path| path.is_dir())
                .collect()
        })
        .unwrap_or_default();
    rows.sort();
    rows
}

fn log(dir: &Path, event: &str, extra: &str) {
    use std::io::Write;
    let line = format!(
        "{{\"at\":{},\"event\":\"{}\",\"note\":\"{}\"}}\n",
        now(),
        event,
        extra
            .replace('\\', " ")
            .replace('"', "'")
            .replace('\n', " ")
    );
    if let Ok(mut file) = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("log.jsonl"))
    {
        let _ = file.write_all(line.as_bytes());
    }
}

fn write_state(dir: &Path, state: &str, message: &str) -> Result<()> {
    let value = StateFile {
        state: state.into(),
        message: message.into(),
        stage: String::new(),
        updated_at: now(),
    };
    let raw = serde_json::to_string_pretty(&value).map_err(|_| "状态写入失败")?;
    fs::write(dir.join("state.json"), raw).map_err(|_| "状态写入失败，请检查数据目录权限")?;
    Ok(())
}

fn load_job(dir: &Path) -> Option<WorkflowJob> {
    let job: JobFile =
        serde_json::from_str(&fs::read_to_string(dir.join("job.json")).ok()?).ok()?;
    let state: StateFile =
        serde_json::from_str(&fs::read_to_string(dir.join("state.json")).unwrap_or_default())
            .unwrap_or_default();
    let approval: ApprovalFile =
        serde_json::from_str(&fs::read_to_string(dir.join("approval.json")).unwrap_or_default())
            .unwrap_or_default();
    let state_name = if state.state.is_empty() {
        "pending_decision".to_string()
    } else {
        state.state.clone()
    };
    Some(WorkflowJob {
        id: job.id,
        title: job.title,
        requirement: job.requirement,
        target_title: job.target_title,
        target_path: job.target_path,
        created_at: job.created_at,
        state_label: label(&state_name).to_string(),
        state: state_name,
        message: state.message,
        stage: state.stage,
        updated_at: state.updated_at,
        decision: text(&dir.join("decision.md")),
        verify: text(&dir.join("verify.md")),
        approval_decision: approval.decision,
        approval_note: approval.note,
        approval_at: approval.at,
        attempt_count: attempt_dirs(&dir).len() as u32,
    })
}

pub(crate) fn list_by_job(root: &Path) -> Vec<WorkflowJob> {
    let mut jobs: Vec<WorkflowJob> = fs::read_dir(jobs_dir(root))
        .map(|dir| {
            dir.flatten()
                .filter(|entry| entry.path().is_dir())
                .filter_map(|entry| load_job(&entry.path()))
                .collect()
        })
        .unwrap_or_default();
    jobs.sort_by_key(|job| std::cmp::Reverse(job.created_at));
    jobs
}

#[tauri::command]
pub fn workflow_jobs(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<WorkflowJob>> {
    verify_window(&window)?;
    Ok(list_by_job(&state.root))
}

#[tauri::command]
pub fn workflow_create(
    window: WebviewWindow,
    state: State<'_, AppState>,
    requirement: String,
    resource_id: i64,
) -> Result<WorkflowJob> {
    verify_window(&window)?;
    let requirement = requirement.trim().to_string();
    if requirement.chars().count() < 4 {
        return Err("需求描述太短，请写清楚要做什么".into());
    }
    if requirement.chars().count() > 4000 {
        return Err("需求描述超过 4000 字，请精简".into());
    }
    let resource = {
        let conn = state.conn.lock().map_err(|_| "数据库忙")?;
        resources::read(&conn, resource_id)?
    };
    if !["project", "folder"].contains(&resource.kind.as_str()) {
        return Err("只能把需求交给项目或目录".into());
    }
    let target = Path::new(&resource.target);
    if !target.is_dir() {
        return Err("目标项目目录不存在，请重新选择".into());
    }
    let base = jobs_dir(&state.root);
    fs::create_dir_all(&base).map_err(|_| "无法创建 workflow 目录，请检查数据目录权限")?;
    let id = next_id(&base);
    let dir = base.join(&id);
    fs::create_dir(&dir).map_err(|_| "无法创建任务目录")?;
    let title: String = requirement
        .lines()
        .next()
        .unwrap_or("")
        .chars()
        .take(28)
        .collect();
    let job = JobFile {
        id: id.clone(),
        title: if title.is_empty() {
            "未命名需求".into()
        } else {
            title
        },
        requirement: requirement.clone(),
        target_title: resource.title.clone(),
        target_path: resource.target.clone(),
        resource_id: Some(resource_id),
        created_at: now(),
    };
    let raw = serde_json::to_string_pretty(&job).map_err(|_| "需求保存失败")?;
    fs::write(dir.join("job.json"), raw).map_err(|_| "需求保存失败")?;
    write_state(&dir, "pending_decision", "已提交，等待 Hermes 读取")?;
    log(&dir, "created", "codepivot");
    load_job(&dir).ok_or_else(|| "任务创建后读取失败".into())
}

fn review(state: &AppState, id: &str, decision: &str, note: &str) -> Result<WorkflowJob> {
    let dir = job_dir(&state.root, id)?;
    let current: StateFile =
        serde_json::from_str(&fs::read_to_string(dir.join("state.json")).unwrap_or_default())
            .unwrap_or_default();
    if current.state != "awaiting_approval" {
        return Err("方案还没准备好，或已经审核过了".into());
    }
    let note_text: String = note.trim().chars().take(1000).collect();
    if decision == "rejected" && note_text.is_empty() {
        return Err("驳回请写明原因：Claude 会按你的意见重出新方案".into());
    }
    let approval = ApprovalFile {
        decision: decision.into(),
        note: note_text,
        at: now(),
    };
    let raw = serde_json::to_string_pretty(&approval).map_err(|_| "审核结果保存失败")?;
    fs::write(dir.join("approval.json"), raw).map_err(|_| "审核结果保存失败")?;
    match decision {
        "approved" => write_state(&dir, "approved", "你已同意，等待 Hermes 分派执行")?,
        _ => {
            // 驳回 = 打回重做：留下意见交 Claude 修订，状态回到待决策
            let reject = RejectFile {
                note: approval.note.clone(),
                at: approval.at,
            };
            let raw = serde_json::to_string_pretty(&reject).map_err(|_| "驳回意见保存失败")?;
            fs::write(dir.join("reject.json"), raw).map_err(|_| "驳回意见保存失败")?;
            write_state(
                &dir,
                "pending_decision",
                "已驳回，Claude 将按你的意见重出方案",
            )?;
        }
    }
    log(&dir, decision, &approval.note);
    load_job(&dir).ok_or_else(|| "审核后读取失败".into())
}

#[tauri::command]
pub fn workflow_approve(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    note: String,
) -> Result<WorkflowJob> {
    verify_window(&window)?;
    review(&state, &id, "approved", &note)
}

#[tauri::command]
pub fn workflow_reject(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    note: String,
) -> Result<WorkflowJob> {
    verify_window(&window)?;
    review(&state, &id, "rejected", &note)
}

fn retry_dir(dir: &Path) -> Result<WorkflowJob> {
    let current: StateFile =
        serde_json::from_str(&fs::read_to_string(dir.join("state.json")).unwrap_or_default())
            .unwrap_or_default();
    if current.state != "failed" {
        return Err("只有失败任务可以重试".into());
    }
    let approval: ApprovalFile =
        serde_json::from_str(&fs::read_to_string(dir.join("approval.json")).unwrap_or_default())
            .unwrap_or_default();
    let has_decision = !text(&dir.join("decision.md")).is_empty();
    let (next, message) = if approval.decision == "approved" && has_decision {
        (
            "approved",
            "已请求重新执行，Hermes 会先检查现有改动再从断点继续",
        )
    } else {
        ("pending_decision", "已请求重新生成方案，等待 Hermes 决策")
    };
    write_state(dir, next, message)?;
    log(
        dir,
        "retry_requested",
        &format!(
            "{} -> {}；上次原因：{}",
            current.state, next, current.message
        ),
    );
    load_job(dir).ok_or_else(|| "重试后读取任务失败".into())
}

#[tauri::command]
pub fn workflow_retry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<WorkflowJob> {
    verify_window(&window)?;
    let dir = job_dir(&state.root, &id)?;
    retry_dir(&dir)
}

fn trace_dir(dir: &Path) -> String {
    let mut out = String::from("执行回溯（按尝试顺序）\n");
    let attempts = attempt_dirs(dir);
    if attempts.is_empty() {
        out.push_str("\n暂无独立尝试记录；下方保留最近一次执行输出。\n");
    }
    for path in attempts {
        let name = path
            .file_name()
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_else(|| "unknown".into());
        let run: RunFile =
            serde_json::from_str(&fs::read_to_string(path.join("run.json")).unwrap_or_default())
                .unwrap_or_default();
        out.push_str(&format!("\n## {}\n", name));
        if !run.status.is_empty() {
            out.push_str(&format!("状态：{}\n", run.status));
        }
        if let Some(code) = run.exit_code {
            out.push_str(&format!("退出码：{}\n", code));
        }
        if !run.reason.is_empty() {
            out.push_str(&format!("中断/失败原因：{}\n", run.reason));
        }
        if !run.session_id.is_empty() {
            out.push_str(&format!(
                "Codex 会话：{}（可用 codex exec resume {} 续跑）\n",
                run.session_id, run.session_id
            ));
        }
        let log = tail(&path.join("exec.log"), 2500);
        if !log.is_empty() {
            out.push_str("\n--- 该次日志末尾 ---\n");
            out.push_str(&log);
            out.push('\n');
        }
    }
    let result = tail(&dir.join("result.md"), 6000);
    if !result.is_empty() {
        out.push_str("\n## 最近一次执行结果\n\n");
        out.push_str(&result);
        out.push('\n');
    }
    let current_log = tail(&dir.join("exec.log"), 10000);
    if !current_log.is_empty() {
        out.push_str("\n## 最近一次原始日志末尾\n\n");
        out.push_str(&current_log);
        out.push('\n');
    }
    let events = tail(&dir.join("log.jsonl"), 4000);
    if !events.is_empty() {
        out.push_str("\n## 状态事件\n\n");
        out.push_str(&events);
    }
    out
}

#[tauri::command]
pub fn workflow_trace(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<String> {
    verify_window(&window)?;
    let dir = job_dir(&state.root, &id)?;
    Ok(trace_dir(&dir))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_ids() {
        assert!(!valid_id("../x"));
        assert!(!valid_id("a/b"));
        assert!(!valid_id(""));
        assert!(valid_id("J20261222"));
    }

    #[test]
    fn reads_job_and_state() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let dir = jobs_dir(root).join("J1");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("job.json"),
            r#"{"id":"J1","title":"t","requirement":"req","targetTitle":"p","targetPath":"F:/p","createdAt":1}"#,
        )
        .unwrap();
        fs::write(
            dir.join("state.json"),
            r#"{"state":"awaiting_approval","message":"m","updatedAt":2}"#,
        )
        .unwrap();
        fs::write(dir.join("decision.md"), "方案内容").unwrap();
        let jobs = list_by_job(root);
        assert_eq!(jobs.len(), 1);
        assert_eq!(jobs[0].state_label, "待审核");
        assert_eq!(jobs[0].decision, "方案内容");
    }

    #[test]
    fn next_id_increments_sequence() {
        let tmp = tempfile::tempdir().unwrap();
        let base = tmp.path();
        assert_eq!(next_id(base), "zxx_001");
        fs::create_dir_all(base.join("zxx_001")).unwrap();
        fs::create_dir_all(base.join("zxx_007")).unwrap();
        fs::create_dir_all(base.join("J900001")).unwrap();
        assert_eq!(next_id(base), "zxx_008");
    }

    #[test]
    fn exposes_failure_stage() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = jobs_dir(tmp.path()).join("zxx_001");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("job.json"),
            r#"{"id":"zxx_001","title":"t","requirement":"req","targetTitle":"p","targetPath":"F:/p","createdAt":1}"#,
        )
        .unwrap();
        fs::write(
            dir.join("state.json"),
            r#"{"state":"failed","message":"执行者返回 1","stage":"执行（codex）","updatedAt":2}"#,
        )
        .unwrap();
        let jobs = list_by_job(tmp.path());
        assert_eq!(jobs[0].stage, "执行（codex）");
    }

    #[test]
    fn missing_state_defaults_to_pending() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = jobs_dir(tmp.path()).join("J2");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("job.json"),
            r#"{"id":"J2","title":"t","requirement":"req","targetTitle":"p","targetPath":"F:/p","createdAt":1}"#,
        )
        .unwrap();
        let jobs = list_by_job(tmp.path());
        assert_eq!(jobs[0].state, "pending_decision");
    }

    #[test]
    fn retry_requeues_failed_job_and_trace_reads_attempt() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = jobs_dir(tmp.path()).join("zxx_009");
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("job.json"),
            r#"{"id":"zxx_009","title":"t","requirement":"req","targetTitle":"p","targetPath":"F:/p","createdAt":1}"#,
        )
        .unwrap();
        fs::write(
            dir.join("state.json"),
            r#"{"state":"failed","message":"沙箱中断","stage":"执行阶段（codex）","updatedAt":2}"#,
        )
        .unwrap();
        fs::write(
            dir.join("approval.json"),
            r#"{"decision":"approved","note":"","at":2}"#,
        )
        .unwrap();
        fs::write(dir.join("decision.md"), "已批准方案").unwrap();

        let job = retry_dir(&dir).unwrap();
        assert_eq!(job.state, "approved");
        assert!(job.message.contains("断点"));
        assert!(fs::read_to_string(dir.join("log.jsonl"))
            .unwrap()
            .contains("retry_requested"));

        let attempt = dir.join("attempts").join("001-interrupted");
        fs::create_dir_all(&attempt).unwrap();
        fs::write(
            attempt.join("run.json"),
            r#"{"attempt":1,"status":"interrupted","sessionId":"session-abc"}"#,
        )
        .unwrap();
        fs::write(attempt.join("exec.log"), "最后的执行输出").unwrap();
        let trace = trace_dir(&dir);
        assert!(trace.contains("session-abc"));
        assert!(trace.contains("最后的执行输出"));
        assert!(trace.contains("retry_requested"));
    }
}

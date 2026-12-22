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
}

fn label(state: &str) -> &'static str {
    match state {
        "pending_decision" => "等待 Hermes 决策",
        "deciding" => "Claude 正在出方案",
        "awaiting_approval" => "待你审核",
        "approved" => "已批准，等待执行",
        "rejected" => "已驳回",
        "executing" => "执行中",
        "verifying" => "验收中",
        "done" => "已完成",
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

fn log(dir: &Path, event: &str, extra: &str) {
    use std::io::Write;
    let line = format!(
        "{{\"at\":{},\"event\":\"{}\",\"note\":\"{}\"}}\n",
        now(),
        event,
        extra.replace('\\', " ").replace('"', "'")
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
            write_state(&dir, "pending_decision", "已驳回，Claude 将按你的意见重出方案")?;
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
        assert_eq!(jobs[0].state_label, "待你审核");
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
}

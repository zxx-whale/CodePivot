use crate::{
    data::Result, desktop_windows as windows, resources, verify_window, workspaces, AppState,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Manager, State, WebviewWindow};

pub fn now() -> u64 {
    std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_secs()
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Behavior {
    MoveExisting,
    AlwaysLaunch,
    ArrangeOnly,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SceneItem {
    pub key: String,
    pub enabled: bool,
    pub resource_id: Option<i64>,
    pub exe: String,
    pub title: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub behavior: Behavior,
    pub timeout_ms: u64,
    pub layout: Option<windows::Layout>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snapshot {
    pub version: u32,
    pub items: Vec<SceneItem>,
    pub timeout_ms: u64,
    pub updated_at: u64,
    #[serde(default)]
    pub confirmed_plan: Option<String>,
}
impl Snapshot {
    pub fn ids(&self) -> Vec<i64> {
        let mut ids = vec![];
        for id in self.items.iter().filter_map(|i| i.resource_id) {
            if !ids.contains(&id) {
                ids.push(id);
            }
        }
        ids
    }
    pub fn validate(&self) -> Result<()> {
        if self.version != 1 {
            return Err("快照版本不支持，原记录已保留".into());
        }
        if self.items.len() > 30 || !(1000..=300_000).contains(&self.timeout_ms) {
            return Err("快照最多 30 项，总超时需为 1 至 300 秒".into());
        }
        let mut keys = std::collections::HashSet::new();
        for i in &self.items {
            if i.key.is_empty()
                || i.key.len() > 80
                || !keys.insert(&i.key)
                || i.resource_id.is_some_and(|id| id <= 0)
                || (i.resource_id.is_none() && !resources::exe(&i.exe))
                || (!i.exe.is_empty() && !resources::exe(&i.exe))
                || i.title.len() > 8192
                || i.title.contains('\0')
                || i.args.len() > 64
                || i.args
                    .iter()
                    .any(|a| a.len() > 8192 || a.contains(['\0', '\r', '\n']))
                || (!i.cwd.is_empty() && !resources::local(&i.cwd))
                || !(500..=120_000).contains(&i.timeout_ms)
                || i.layout.as_ref().is_some_and(|l| !l.valid())
                || (i.layout.is_some() && i.exe.is_empty())
            {
                return Err("场景条目无效，请检查程序路径、参数、工作目录、布局及超时".into());
            }
        }
        let mut content = self.clone();
        content.confirmed_plan = None;
        if serde_json::to_vec(&content).map_or(true, |v| v.len() > 1_000_000)
            || self
                .confirmed_plan
                .as_ref()
                .is_some_and(|plan| plan.len() > 2_000_000)
        {
            return Err("场景内容过大".into());
        }
        Ok(())
    }
}
#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Restore,
    Arrange,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchDescription {
    pub name: String,
    pub target: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub enabled: bool,
    pub behavior: String,
}
#[derive(Clone)]
struct PreparedItem {
    item: SceneItem,
    resource: Option<resources::Resource>,
    error: Option<String>,
}
struct Prepared {
    token: String,
    id: i64,
    raw: Vec<u8>,
    snapshot: Snapshot,
    mode: Mode,
    items: Vec<PreparedItem>,
    plan: String,
    needs_confirmation: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    token: String,
    pub launches: Vec<LaunchDescription>,
    pub requires_confirmation: bool,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemStatus {
    key: String,
    title: String,
    state: String,
    message: String,
}
#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    pub name: String,
    pub running: bool,
    pub cancelled: bool,
    pub items: Vec<ItemStatus>,
}
#[derive(Default)]
pub struct Runtime {
    sequence: u64,
    prepared: Option<Prepared>,
    task: Task,
}

fn raw(conn: &Connection, id: i64) -> Result<Vec<u8>> {
    conn.query_row(
        "SELECT payload FROM entries WHERE id=?1 AND kind='workspace'",
        [id],
        |r| r.get(0),
    )
    .map_err(|_| "场景不存在".into())
}
pub(crate) fn resolve(conn: &Connection, item: &SceneItem) -> Result<resources::Resource> {
    let resource = if let Some(id) = item.resource_id {
        let mut r = resources::read(conn, id)?;
        if ["app", "command"].contains(&r.kind.as_str()) {
            r.args = item.args.clone();
            r.cwd = item.cwd.clone();
        } else if !item.args.is_empty() || !item.cwd.is_empty() {
            return Err(
                "文件、目录和网站请在资源中配置启动方式，场景参数只适用于应用和命令".into(),
            );
        }
        r
    } else {
        resources::Resource::scene_app(
            "场景应用".into(),
            item.exe.clone(),
            item.args.clone(),
            item.cwd.clone(),
        )
    };
    resources::validate(&resource)?;
    Ok(resource)
}
fn plan(
    conn: &Connection,
    snapshot: &Snapshot,
) -> (Vec<PreparedItem>, Vec<LaunchDescription>, String) {
    let mut prepared = vec![];
    let mut descriptions = vec![];
    let mut fingerprints = vec![];
    for item in &snapshot.items {
        let result = resolve(conn, item);
        let (resource, error) = match result {
            Ok(r) => (Some(r), None),
            Err(e) => (None, Some(e)),
        };
        // 包含完整资源配置，绑定资源修改后也会使已记住的确认失效。
        fingerprints.push(serde_json::json!({"item":item,"resource":resource,"error":error}));
        descriptions.push(LaunchDescription {
            name: resource
                .as_ref()
                .map(|r| r.title.clone())
                .unwrap_or_else(|| "资源不可用".into()),
            target: resource
                .as_ref()
                .map(|r| r.target.clone())
                .unwrap_or_else(|| item.exe.clone()),
            args: resource
                .as_ref()
                .map(|r| r.args.clone())
                .unwrap_or_default(),
            cwd: resource.as_ref().map(|r| r.cwd.clone()).unwrap_or_default(),
            enabled: item.enabled,
            behavior: match item.behavior {
                Behavior::MoveExisting => "已运行时移动",
                Behavior::AlwaysLaunch => "总是启动新实例",
                Behavior::ArrangeOnly => "仅整理",
            }
            .into(),
        });
        prepared.push(PreparedItem {
            item: item.clone(),
            resource,
            error,
        });
    }
    // 去除只影响统计的资源字段，最近使用变化不会导致确认意外失效。
    for value in &mut fingerprints {
        if let Some(r) = value.get_mut("resource").and_then(|r| r.as_object_mut()) {
            for key in ["uses", "lastUsedAt", "updatedAt"] {
                r.remove(key);
            }
        }
    }
    (
        prepared,
        descriptions,
        serde_json::to_string(&fingerprints).unwrap_or_default(),
    )
}
#[tauri::command]
pub async fn capture_desktop(window: WebviewWindow) -> Result<Vec<windows::Candidate>> {
    verify_window(&window)?;
    tauri::async_runtime::spawn_blocking(windows::enumerate)
        .await
        .map_err(|_| "捕获中断")?
}
#[tauri::command]
pub fn scene_monitors(window: WebviewWindow) -> Result<Vec<windows::Monitor>> {
    verify_window(&window)?;
    windows::monitors()
}
#[tauri::command]
pub fn prepare_workspace(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    mode: Mode,
) -> Result<Preview> {
    verify_window(&window)?;
    let conn = state.conn.lock().map_err(|_| "数据库忙")?;
    let workspace = workspaces::list(&conn)?
        .into_iter()
        .find(|w| w.id == id)
        .ok_or("场景不存在")?;
    let snapshot = workspace
        .snapshot
        .ok_or("启动清单不含布局，请先主动转换为快照")?;
    snapshot.validate()?;
    let (items, launches, plan) = plan(&conn, &snapshot);
    let needs_confirmation =
        mode == Mode::Restore && snapshot.confirmed_plan.as_deref() != Some(&plan);
    let mut runtime = state.scenes.lock().map_err(|_| "场景状态不可用")?;
    if runtime.task.running {
        return Err("已有场景任务在运行，请等待或取消".into());
    }
    runtime.sequence += 1;
    let token = format!("prepare-{}", runtime.sequence);
    runtime.prepared = Some(Prepared {
        token: token.clone(),
        id,
        raw: raw(&conn, id)?,
        snapshot,
        mode,
        items,
        plan,
        needs_confirmation,
    });
    Ok(Preview {
        token,
        launches,
        requires_confirmation: needs_confirmation,
    })
}
#[tauri::command]
pub fn start_workspace(
    window: WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    token: String,
    confirmed: bool,
    remember: bool,
) -> Result<Task> {
    verify_window(&window)?;
    let conn = state.conn.lock().map_err(|_| "数据库忙")?;
    let mut runtime = state.scenes.lock().map_err(|_| "场景状态不可用")?;
    if runtime.task.running {
        return Err("已有场景任务在运行".into());
    }
    let prepared = runtime
        .prepared
        .as_ref()
        .ok_or("确认已过期，请重新恢复场景")?;
    if prepared.token != token || raw(&conn, prepared.id)? != prepared.raw {
        return Err("场景已变化，请重新确认".into());
    }
    if prepared.needs_confirmation && !confirmed {
        return Err("请先确认启动清单".into());
    }
    let (_, _, current) = plan(&conn, &prepared.snapshot);
    if current != prepared.plan {
        return Err("绑定资源已变化，请重新确认".into());
    }
    if prepared.mode == Mode::Restore && remember && confirmed {
        let mut snapshot = prepared.snapshot.clone();
        snapshot.confirmed_plan = Some(prepared.plan.clone());
        conn.execute(
            "UPDATE entries SET payload=?1 WHERE id=?2 AND kind='workspace'",
            params![
                serde_json::to_vec(&snapshot).map_err(|_| "确认编码失败")?,
                prepared.id
            ],
        )
        .map_err(|_| "保存启动确认失败")?;
    }
    let prepared = runtime.prepared.take().ok_or("确认已过期")?;
    let name = conn
        .query_row("SELECT name FROM entries WHERE id=?1", [prepared.id], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_default();
    runtime.sequence += 1;
    runtime.task = Task {
        id: format!("task-{}", runtime.sequence),
        name,
        running: true,
        cancelled: false,
        items: prepared
            .items
            .iter()
            .map(|p| ItemStatus {
                key: p.item.key.clone(),
                title: if p.item.title.is_empty() {
                    p.resource
                        .as_ref()
                        .map(|r| r.title.clone())
                        .unwrap_or_else(|| "场景项".into())
                } else {
                    p.item.title.clone()
                },
                state: "等待启动".into(),
                message: String::new(),
            })
            .collect(),
    };
    let task = runtime.task.clone();
    let shared = state.scenes.clone();
    std::thread::spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            run(prepared, &shared, &app)
        }));
        if let Ok(mut runtime) = shared.lock() {
            for item in &mut runtime.task.items {
                if ["等待启动", "启动中", "正在调整窗口"].contains(&item.state.as_str())
                {
                    item.state = if result.is_err() { "失败" } else { "跳过" }.into();
                    item.message = if result.is_err() {
                        "任务意外中断"
                    } else {
                        "任务已取消或总超时"
                    }
                    .into();
                }
            }
            runtime.task.running = false;
        }
    });
    Ok(task)
}
#[tauri::command]
pub fn workspace_task(window: WebviewWindow, state: State<'_, AppState>) -> Result<Task> {
    verify_window(&window)?;
    Ok(state
        .scenes
        .lock()
        .map_err(|_| "场景状态不可用")?
        .task
        .clone())
}
#[tauri::command]
pub fn cancel_workspace(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<()> {
    verify_window(&window)?;
    let mut runtime = state.scenes.lock().map_err(|_| "场景状态不可用")?;
    if runtime.task.id != id {
        return Err("场景任务已变化".into());
    }
    runtime.task.cancelled = true;
    Ok(())
}
fn status(runtime: &Arc<Mutex<Runtime>>, index: usize, state: &str, message: &str) {
    if let Ok(mut r) = runtime.lock() {
        if let Some(item) = r.task.items.get_mut(index) {
            item.state = state.into();
            item.message = message.into();
        }
    }
}
fn stopped(runtime: &Arc<Mutex<Runtime>>, deadline: Instant) -> bool {
    Instant::now() >= deadline || runtime.lock().map_or(true, |r| r.task.cancelled)
}
fn run(prepared: Prepared, runtime: &Arc<Mutex<Runtime>>, app: &tauri::AppHandle) {
    let deadline = Instant::now() + Duration::from_millis(prepared.snapshot.timeout_ms);
    let mut used = vec![];
    for (index, p) in prepared.items.iter().enumerate() {
        if stopped(runtime, deadline) {
            for remaining in index..prepared.items.len() {
                status(
                    runtime,
                    remaining,
                    if Instant::now() >= deadline {
                        "超时"
                    } else {
                        "跳过"
                    },
                    if Instant::now() >= deadline {
                        "总超时，未执行后续项"
                    } else {
                        "已取消，未执行后续项"
                    },
                );
            }
            break;
        }
        if !p.item.enabled {
            status(runtime, index, "跳过", "此项未勾选");
            continue;
        }
        let arrange_only =
            prepared.mode == Mode::Arrange || p.item.behavior == Behavior::ArrangeOnly;
        if let Err(e) = run_item(p, arrange_only, &mut used, runtime, index, deadline, app) {
            status(runtime, index, "失败", &e);
        }
    }
}
fn run_item(
    p: &PreparedItem,
    arrange_only: bool,
    used: &mut Vec<usize>,
    runtime: &Arc<Mutex<Runtime>>,
    index: usize,
    deadline: Instant,
    app: &tauri::AppHandle,
) -> Result<()> {
    let start = Instant::now();
    let item_deadline = deadline.min(start + Duration::from_millis(p.item.timeout_ms));
    let mut windows = windows::enumerate()?;
    let initial = windows::matching(&windows, &p.item.exe, &p.item.title, &[]);
    let mut target = None;
    if arrange_only || p.item.behavior != Behavior::AlwaysLaunch {
        match initial {
            windows::Match::Unique(handle) if !used.contains(&handle) => target = Some(handle),
            windows::Match::Unique(_) => {
                status(runtime, index, "跳过", "匹配窗口已被其他条目使用");
                return Ok(());
            }
            windows::Match::Ambiguous => {
                status(
                    runtime,
                    index,
                    "跳过",
                    "需要手动选择，同一应用存在多个无法区分的窗口",
                );
                return Ok(());
            }
            windows::Match::Missing => {}
        }
    }
    if arrange_only && (target.is_none() || p.item.layout.is_none()) {
        status(runtime, index, "跳过", "未运行或没有保存布局，已跳过");
        return Ok(());
    }
    if target.is_none() {
        if stopped(runtime, item_deadline) {
            status(runtime, index, "超时", "启动前已取消或超时");
            return Ok(());
        }
        let resource = p
            .resource
            .as_ref()
            .ok_or_else(|| p.error.clone().unwrap_or_else(|| "启动项不可用".into()))?;
        status(runtime, index, "启动中", "");
        let before: Vec<_> = windows.iter().map(|w| w.handle).collect();
        // 每项至多启动一次，后续仅等待窗口，不重试启动。
        resources::launch(resource, "open")?;
        if let Some(id) = p.item.resource_id {
            let state = app.state::<AppState>();
            if let Ok(conn) = state.conn.lock() {
                let _=conn.execute("UPDATE resources SET payload=json_set(payload,'$.uses',MIN(COALESCE(json_extract(payload,'$.uses'),0)+1,4294967295),'$.lastUsedAt',?1) WHERE id=?2",params![now(),id]);
            };
        }
        if p.item.layout.is_none() {
            status(runtime, index, "成功", "已发出启动请求，此项没有布局");
            return Ok(());
        }
        loop {
            if stopped(runtime, item_deadline) {
                status(
                    runtime,
                    index,
                    if Instant::now() >= item_deadline {
                        "超时"
                    } else {
                        "跳过"
                    },
                    "已启动，窗口未出现或任务已取消，不再重复启动",
                );
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(150));
            windows = windows::enumerate()?;
            match windows::matching(&windows, &p.item.exe, &p.item.title, &before) {
                windows::Match::Unique(h) => {
                    target = Some(h);
                    break;
                }
                windows::Match::Ambiguous => {
                    status(runtime, index, "跳过", "新窗口存在歧义，需要手动选择");
                    return Ok(());
                }
                windows::Match::Missing => {}
            }
        }
    }
    if let (Some(handle), Some(layout)) = (target, &p.item.layout) {
        if stopped(runtime, item_deadline) {
            status(runtime, index, "超时", "调整前已取消或超时");
            return Ok(());
        }
        let target = windows
            .iter()
            .find(|w| w.handle == handle)
            .ok_or("窗口已关闭")?;
        status(runtime, index, "正在调整窗口", "");
        windows::arrange(target, layout)?;
        used.push(handle);
        status(runtime, index, "成功", "窗口已整理");
    } else {
        status(runtime, index, "成功", "应用已运行，此项没有布局");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Snapshot {
        Snapshot {
            version: 1,
            items: vec![SceneItem {
                key: "one".into(),
                enabled: true,
                resource_id: None,
                exe: r"C:\test.exe".into(),
                title: "测试".into(),
                args: vec!["中文 参数".into(), "".into()],
                cwd: "".into(),
                behavior: Behavior::MoveExisting,
                timeout_ms: 1000,
                layout: None,
            }],
            timeout_ms: 2000,
            updated_at: 0,
            confirmed_plan: None,
        }
    }
    #[test]
    fn validates_version_args_paths_timeouts_and_duplicate_keys() {
        let s = sample();
        assert!(s.validate().is_ok());
        let mut bad = s.clone();
        bad.version = 2;
        assert!(bad.validate().is_err());
        let mut bad = s.clone();
        bad.items[0].exe = "cmd.exe".into();
        assert!(bad.validate().is_err());
        let mut bad = s.clone();
        bad.items[0].args = vec!["a\nb".into()];
        assert!(bad.validate().is_err());
        let mut bad = s.clone();
        bad.items[0].cwd = r"C:\a\..\b".into();
        assert!(bad.validate().is_err());
        let mut bad = s.clone();
        bad.timeout_ms = 0;
        assert!(bad.validate().is_err());
        let mut bad = s.clone();
        bad.items.push(s.items[0].clone());
        assert!(bad.validate().is_err());
        let json = serde_json::to_string(&s).unwrap();
        assert!(serde_json::from_str::<Snapshot>(&json)
            .unwrap()
            .validate()
            .is_ok());
        assert!(serde_json::from_str::<Snapshot>(
            &json.replace("\"version\":1", "\"unknown\":1,\"version\":1")
        )
        .is_err());
    }
    #[test]
    fn save_roundtrip_keeps_legacy_and_clears_untrusted_confirmation() {
        let d = tempfile::tempdir().unwrap();
        crate::data::prepare(d.path()).unwrap();
        let c = crate::db::open(d.path()).unwrap();
        let mut s = sample();
        s.confirmed_plan = Some("forged".into());
        workspaces::put(
            &c,
            workspaces::Workspace {
                id: 0,
                name: "快照".into(),
                ids: vec![],
                snapshot: Some(s),
            },
        )
        .unwrap();
        let scenes = workspaces::list(&c).unwrap();
        assert_eq!(scenes.len(), 1);
        assert!(scenes[0]
            .snapshot
            .as_ref()
            .unwrap()
            .confirmed_plan
            .is_none());
        assert!(scenes[0].ids.is_empty());
    }
    #[test]
    fn confirmation_changes_with_arguments_and_bound_resource_but_not_usage() {
        let d = tempfile::tempdir().unwrap();
        crate::data::prepare(d.path()).unwrap();
        let c = crate::db::open(d.path()).unwrap();
        let resource = resources::Resource::scene_app(
            "绑定程序".into(),
            r"C:\test.exe".into(),
            vec![],
            String::new(),
        );
        c.execute(
            "INSERT INTO resources(id,payload) VALUES(1,?1)",
            [serde_json::to_string(&resource).unwrap()],
        )
        .unwrap();
        let mut s = sample();
        s.items[0].resource_id = Some(1);
        let (_, _, first) = plan(&c, &s);
        c.execute(
            "UPDATE resources SET payload=json_set(payload,'$.uses',5,'$.lastUsedAt',100)",
            [],
        )
        .unwrap();
        assert_eq!(first, plan(&c, &s).2);
        s.items[0].args.push("新参数".into());
        assert_ne!(first, plan(&c, &s).2);
        s.items[0].args.pop();
        c.execute(
            "UPDATE resources SET payload=json_set(payload,'$.target','C:\\changed.exe')",
            [],
        )
        .unwrap();
        assert_ne!(first, plan(&c, &s).2);
    }
    #[test]
    fn invalid_layout_and_inconsistent_ids_leave_snapshot_unchanged() {
        let d = tempfile::tempdir().unwrap();
        crate::data::prepare(d.path()).unwrap();
        let c = crate::db::open(d.path()).unwrap();
        let s = sample();
        let id = workspaces::put(
            &c,
            workspaces::Workspace {
                id: 0,
                name: "原记录".into(),
                ids: vec![],
                snapshot: Some(s.clone()),
            },
        )
        .unwrap();
        let before = raw(&c, id).unwrap();
        assert!(workspaces::put(
            &c,
            workspaces::Workspace {
                id,
                name: "错误引用".into(),
                ids: vec![7],
                snapshot: Some(s)
            }
        )
        .is_err());
        assert_eq!(before, raw(&c, id).unwrap());
        let rect = windows::Rect {
            x: i32::MIN,
            y: 0,
            width: 0,
            height: 10,
        };
        assert!(!rect.valid());
    }
}

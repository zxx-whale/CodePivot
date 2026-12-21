use crate::{data::Result, resources, scenes, verify_window, workspaces, AppState};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{State, WebviewWindow};

pub(crate) fn references(conn: &Connection, id: i64) -> Result<Vec<workspaces::Workspace>> {
    Ok(workspaces::list(conn)?
        .into_iter()
        .filter(|w| w.ids.contains(&id))
        .collect())
}
pub(crate) fn remove(
    conn: &mut Connection,
    id: i64,
    expected: Vec<workspaces::Workspace>,
    policy: &str,
) -> Result<()> {
    if !["remove", "keep"].contains(&policy) {
        return Err("请选择引用处理方式".into());
    }
    let tx = conn.transaction().map_err(|_| "无法开始移除事务")?;
    resources::read(&tx, id)?;
    let current = references(&tx, id)?;
    if serde_json::to_value(&current).ok() != serde_json::to_value(&expected).ok() {
        return Err("场景引用已变化，请重新打开移除确认".into());
    }
    if policy == "remove" {
        for mut workspace in current {
            workspace.ids.retain(|value| *value != id);
            if let Some(snapshot) = &mut workspace.snapshot {
                snapshot.items.retain(|item| item.resource_id != Some(id));
            }
            workspaces::put(&tx, workspace)?;
        }
    }
    tx.execute("DELETE FROM resources WHERE id=?1", [id])
        .map_err(|_| "资源移除失败，已保留原数据")?;
    tx.commit().map_err(|_| "移除事务失败，已保留原数据".into())
}
#[tauri::command]
pub fn resource_references(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
) -> Result<Vec<workspaces::Workspace>> {
    verify_window(&window)?;
    references(&*state.conn.lock().map_err(|_| "数据库忙")?, id)
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Issue {
    pub resource_id: Option<i64>,
    pub scene_id: Option<i64>,
    pub key: String,
    pub name: String,
    pub reason: String,
    pub fingerprint: String,
}
fn check_path(path: &str, directory: bool) -> Result<()> {
    if !resources::local(path) {
        return Err("本地路径无效".into());
    }
    match std::fs::metadata(path) {
        Ok(meta)
            if if directory {
                meta.is_dir()
            } else {
                meta.is_file()
            } =>
        {
            Ok(())
        }
        Ok(_) => Err("路径类型不匹配".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err("路径不存在".into()),
        Err(_) => Err("路径暂不可访问，请检查权限或磁盘".into()),
    }
}
fn resource_problem(resource: &resources::Resource) -> Result<()> {
    resources::validate(resource)?;
    if resource.kind != "web" {
        check_path(
            &resource.target,
            ["folder", "project"].contains(&resource.kind.as_str()),
        )?;
    }
    for path in [&resource.program, &resource.terminal] {
        if !path.is_empty() {
            check_path(path, false)?;
        }
    }
    if !resource.cwd.is_empty() {
        check_path(&resource.cwd, true)?;
    }
    Ok(())
}
pub(crate) fn inspect(conn: &Connection) -> Result<Vec<Issue>> {
    let mut issues = vec![];
    let mut stmt = conn
        .prepare("SELECT id,payload FROM resources ORDER BY id")
        .map_err(|_| "无法读取资源")?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))
        .map_err(|_| "无法读取资源")?;
    for row in rows {
        let (id, raw) = row.map_err(|_| "资源记录异常")?;
        match resources::read(conn, id).and_then(|r| resource_problem(&r).map(|_| r)) {
            Ok(_) => (),
            Err(reason) => issues.push(Issue {
                resource_id: Some(id),
                scene_id: None,
                key: format!("resource:{id}"),
                name: resources::read(conn, id)
                    .map(|r| r.title)
                    .unwrap_or_else(|_| format!("资源 {id}")),
                reason,
                fingerprint: raw,
            }),
        }
    }
    for workspace in workspaces::list(conn)? {
        let fingerprint = serde_json::to_string(&workspace).map_err(|_| "场景编码失败")?;
        if let Some(snapshot) = &workspace.snapshot {
            for item in &snapshot.items {
                if let Err(reason) = scenes::resolve(conn, item).and_then(|r| resource_problem(&r))
                {
                    issues.push(Issue {
                        resource_id: item.resource_id,
                        scene_id: Some(workspace.id),
                        key: item.key.clone(),
                        name: workspace.name.clone(),
                        reason,
                        fingerprint: bound_fingerprint(conn, &fingerprint, item.resource_id),
                    });
                }
            }
        } else {
            for id in &workspace.ids {
                if let Err(reason) = resources::read(conn, *id).and_then(|r| resource_problem(&r)) {
                    issues.push(Issue {
                        resource_id: Some(*id),
                        scene_id: Some(workspace.id),
                        key: format!("resource:{id}"),
                        name: workspace.name.clone(),
                        reason,
                        fingerprint: bound_fingerprint(conn, &fingerprint, Some(*id)),
                    });
                }
            }
        }
    }
    Ok(issues)
}
fn bound_fingerprint(conn: &Connection, scene: &str, id: Option<i64>) -> String {
    let raw: Option<String> = id.and_then(|id| {
        conn.query_row("SELECT payload FROM resources WHERE id=?1", [id], |r| {
            r.get(0)
        })
        .ok()
    });
    serde_json::json!([scene, raw]).to_string()
}
#[tauri::command]
pub async fn check_integrity(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<Issue>> {
    verify_window(&window)?;
    inspect(&*state.conn.lock().map_err(|_| "数据库忙")?)
}
pub(crate) fn prune(conn: &mut Connection, issues: Vec<Issue>) -> Result<usize> {
    if issues.is_empty() || issues.iter().any(|issue| issue.scene_id.is_none()) {
        return Err("请选择失效场景项".into());
    }
    let tx = conn.transaction().map_err(|_| "无法开始修复事务")?;
    let current = inspect(&tx)?;
    if issues.iter().any(|issue| !current.contains(issue)) {
        return Err("检查结果已变化，请重新检查后操作".into());
    }
    for mut workspace in workspaces::list(&tx)? {
        let selected: Vec<_> = issues
            .iter()
            .filter(|i| i.scene_id == Some(workspace.id))
            .collect();
        if selected.is_empty() {
            continue;
        }
        if let Some(snapshot) = &mut workspace.snapshot {
            snapshot
                .items
                .retain(|item| !selected.iter().any(|i| i.key == item.key));
            workspace.ids = snapshot.ids();
        } else {
            workspace
                .ids
                .retain(|id| !selected.iter().any(|i| i.resource_id == Some(*id)));
        }
        workspaces::put(&tx, workspace)?;
    }
    tx.commit().map_err(|_| "修复保存失败，已保留原数据")?;
    Ok(issues.len())
}
#[tauri::command]
pub fn remove_invalid_items(
    window: WebviewWindow,
    state: State<'_, AppState>,
    issues: Vec<Issue>,
) -> Result<usize> {
    verify_window(&window)?;
    prune(&mut *state.conn.lock().map_err(|_| "数据库忙")?, issues)
}

pub(crate) fn backup(conn: &Connection, destination: &Path) -> Result<()> {
    if !destination.is_absolute() || destination.exists() || destination.is_symlink() {
        return Err("请选择新的备份文件，不会覆盖现有文件".into());
    }
    crate::data::safe_path(destination.parent().ok_or("备份目录无效")?)?;
    conn.execute("VACUUM INTO ?1", [destination.to_string_lossy().as_ref()])
        .map_err(|_| "备份失败，请检查保存目录、空间和权限。未完成文件不可用于恢复")?;
    Ok(())
}
#[tauri::command]
pub async fn create_backup(window: WebviewWindow, app: tauri::AppHandle) -> Result<Option<String>> {
    verify_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        let Some(path) = rfd::FileDialog::new()
            .set_title("保存完整数据库备份（请选择新文件名）")
            .set_file_name(format!("codepivot-{}.db", scenes::now()))
            .add_filter("SQLite 数据库", &["db"])
            .save_file()
        else {
            return Ok(None);
        };
        let state = app.state::<AppState>();
        backup(&*state.conn.lock().map_err(|_| "数据库忙")?, &path)?;
        Ok(Some(path.display().to_string()))
    })
    .await
    .map_err(|_| "备份任务中断")?
}
#[tauri::command]
pub fn open_data_directory(
    window: WebviewWindow,
    state: State<'_, AppState>,
    backups: bool,
) -> Result<()> {
    verify_window(&window)?;
    let path = if backups {
        state.root.join("backups")
    } else {
        state.root.clone()
    };
    resources::open_default(&path.to_string_lossy())
}
#[tauri::command]
pub fn migration_backups(window: WebviewWindow, state: State<'_, AppState>) -> Result<Vec<String>> {
    verify_window(&window)?;
    let mut paths = vec![];
    for entry in
        std::fs::read_dir(state.root.join("backups")).map_err(|_| "无法读取迁移备份目录")?
    {
        let entry = entry.map_err(|_| "无法读取迁移备份")?;
        if entry.file_type().map_err(|_| "无法检查迁移备份")?.is_file()
            && entry.file_name().to_string_lossy().starts_with("before-v")
        {
            paths.push(entry.path().display().to_string());
        }
    }
    paths.sort();
    Ok(paths)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn database() -> (tempfile::TempDir, Connection) {
        let root = tempfile::tempdir().unwrap();
        crate::data::prepare(root.path()).unwrap();
        let conn = crate::db::open(root.path()).unwrap();
        conn.execute(
            "INSERT INTO resources(payload) VALUES(?1)",
            [r#"{"kind":"web","title":"测试资源","target":"https://example.org"}"#],
        )
        .unwrap();
        (root, conn)
    }
    fn legacy(conn: &Connection) {
        conn.execute(
            "INSERT INTO entries(name,kind,payload) VALUES('旧场景','workspace',?1)",
            [b"[1]".as_slice()],
        )
        .unwrap();
    }
    fn snapshot(conn: &Connection) {
        let value = serde_json::json!({"version":1,"items":[{"key":"bound","enabled":true,"resourceId":1,"exe":"","title":"合成标题","args":[],"cwd":"","behavior":"moveExisting","timeoutMs":1000,"layout":null}],"timeoutMs":10000,"updatedAt":1,"confirmedPlan":"old"});
        conn.execute(
            "INSERT INTO entries(name,kind,payload) VALUES('快照','workspace',?1)",
            [serde_json::to_vec(&value).unwrap()],
        )
        .unwrap();
    }
    #[test]
    fn deletes_references_atomically_and_keeps_empty_scenes_after_restart() {
        let (root, mut conn) = database();
        legacy(&conn);
        snapshot(&conn);
        let expected = references(&conn, 1).unwrap();
        assert_eq!(expected.len(), 2);
        remove(&mut conn, 1, expected, "remove").unwrap();
        drop(conn);
        let conn = crate::db::open(root.path()).unwrap();
        let scenes = workspaces::list(&conn).unwrap();
        assert_eq!(scenes.len(), 2);
        assert!(scenes.iter().all(|w| w.ids.is_empty()));
        assert!(scenes
            .iter()
            .find_map(|w| w.snapshot.as_ref())
            .unwrap()
            .items
            .is_empty());
        assert!(inspect(&conn).unwrap().is_empty());
    }
    #[test]
    fn stale_confirmation_and_failed_delete_keep_every_record() {
        let (_root, mut conn) = database();
        legacy(&conn);
        assert!(remove(&mut conn, 1, vec![], "remove").is_err());
        let expected = references(&conn, 1).unwrap();
        conn.execute_batch("CREATE TRIGGER prevent_delete BEFORE DELETE ON resources BEGIN SELECT RAISE(ABORT,'test'); END;").unwrap();
        assert!(remove(&mut conn, 1, expected, "remove").is_err());
        assert!(resources::read(&conn, 1).is_ok());
        assert_eq!(workspaces::list(&conn).unwrap()[0].ids, vec![1]);
    }
    #[test]
    fn explicit_keep_reports_both_formats_and_batch_prune_preserves_scenes() {
        let (_root, mut conn) = database();
        legacy(&conn);
        snapshot(&conn);
        let expected = references(&conn, 1).unwrap();
        remove(&mut conn, 1, expected, "keep").unwrap();
        let issues = inspect(&conn).unwrap();
        assert_eq!(issues.len(), 2);
        assert_eq!(prune(&mut conn, issues).unwrap(), 2);
        assert!(inspect(&conn).unwrap().is_empty());
        assert_eq!(workspaces::list(&conn).unwrap().len(), 2);
    }
    #[test]
    fn batch_refuses_changed_scene_and_resource_only_issues() {
        let (_root, mut conn) = database();
        legacy(&conn);
        conn.execute("DELETE FROM resources", []).unwrap();
        let issues = inspect(&conn).unwrap();
        conn.execute("UPDATE entries SET name='changed'", [])
            .unwrap();
        assert!(prune(&mut conn, issues.clone()).is_err());
        let mut bad = issues;
        bad[0].scene_id = None;
        assert!(prune(&mut conn, bad).is_err());
        assert_eq!(workspaces::list(&conn).unwrap()[0].ids, vec![1]);
    }
    #[test]
    fn consistent_backup_includes_wal_vault_and_unknown_fields_without_overwrite() {
        let (root, conn) = database();
        conn.execute(
            "INSERT INTO entries(name,kind,payload) VALUES('synthetic','secret',?1)",
            [b"opaque-dpapi-test".as_slice()],
        )
        .unwrap();
        conn.execute(
            "UPDATE resources SET payload=json_set(payload,'$.future','preserved')",
            [],
        )
        .unwrap();
        let destination = root.path().join("backups/中文 备份.db");
        backup(&conn, &destination).unwrap();
        assert!(backup(&conn, &destination).is_err());
        let copy = Connection::open(&destination).unwrap();
        assert_eq!(
            copy.pragma_query_value(None, "integrity_check", |r| r.get::<_, String>(0))
                .unwrap(),
            "ok"
        );
        assert_eq!(
            copy.pragma_query_value(None, "user_version", |r| r.get::<_, i32>(0))
                .unwrap(),
            4
        );
        assert_eq!(
            copy.query_row("SELECT payload FROM entries", [], |r| r
                .get::<_, Vec<u8>>(0))
                .unwrap(),
            b"opaque-dpapi-test"
        );
        assert_eq!(
            copy.query_row(
                "SELECT json_extract(payload,'$.future') FROM resources",
                [],
                |r| r.get::<_, String>(0)
            )
            .unwrap(),
            "preserved"
        );
        assert!(backup(&conn, Path::new("relative.db")).is_err());
    }
    #[test]
    fn batch_rejects_changed_bound_resource_and_offline_paths_are_visible() {
        let (_root, mut conn) = database();
        legacy(&conn);
        conn.execute(
            "UPDATE resources SET payload=json_set(payload,'$.kind','file','$.target',?1)",
            [r"F:\CodePivot-fixture-missing.txt"],
        )
        .unwrap();
        let issues = inspect(&conn).unwrap();
        assert_eq!(issues.len(), 2);
        let scene: Vec<_> = issues
            .into_iter()
            .filter(|issue| issue.scene_id.is_some())
            .collect();
        conn.execute(
            "UPDATE resources SET payload=json_set(payload,'$.target',?1)",
            [r"F:\CodePivot-fixture-also-missing.txt"],
        )
        .unwrap();
        assert!(prune(&mut conn, scene).is_err());
        assert_eq!(workspaces::list(&conn).unwrap()[0].ids, vec![1]);
    }
}

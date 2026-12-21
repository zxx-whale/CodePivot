use crate::{data::Result, verify_window, AppState};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Workspace {
    pub id: i64,
    pub name: String,
    pub ids: Vec<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<crate::scenes::Snapshot>,
}
pub(crate) fn list(conn: &Connection) -> Result<Vec<Workspace>> {
    let mut stmt = conn
        .prepare("SELECT id,name,payload FROM entries WHERE kind=?1 ORDER BY id DESC")
        .map_err(|_| "读取工作区失败")?;
    let rows = stmt
        .query_map(["workspace"], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, Vec<u8>>(2)?,
            ))
        })
        .map_err(|_| "读取工作区失败")?;
    rows.map(|row| {
        let (id, name, bytes) = row.map_err(|_| "工作区记录异常")?;
        let (ids, snapshot) = decode(&bytes)?;
        Ok(Workspace {
            id,
            name,
            ids,
            snapshot,
        })
    })
    .collect()
}
fn decode(bytes: &[u8]) -> Result<(Vec<i64>, Option<crate::scenes::Snapshot>)> {
    if bytes.iter().find(|b| !b.is_ascii_whitespace()) == Some(&b'[') {
        let ids = serde_json::from_slice(bytes).map_err(|_| "启动清单内容异常，原记录已保留")?;
        Ok((ids, None))
    } else {
        let snapshot: crate::scenes::Snapshot =
            serde_json::from_slice(bytes).map_err(|_| "快照内容异常或版本不支持，原记录已保留")?;
        snapshot.validate()?;
        Ok((snapshot.ids(), Some(snapshot)))
    }
}
pub(crate) fn put(conn: &Connection, mut workspace: Workspace) -> Result<i64> {
    if workspace.name.trim().is_empty()
        || workspace.name.len() > 160
        || workspace.id < 0
        || workspace.ids.len() > 30
        || workspace.ids.iter().any(|id| *id <= 0)
    {
        return Err("请填写名称，启动入口最多 30 个".into());
    }
    let bytes = if let Some(snapshot) = &mut workspace.snapshot {
        snapshot.validate()?;
        if snapshot.ids() != workspace.ids {
            return Err("快照资源引用不一致，请重新打开场景".into());
        }
        // 确认状态只由后端运行入口写入，普通保存不能伪造。
        snapshot.confirmed_plan = None;
        snapshot.updated_at = crate::scenes::now();
        serde_json::to_vec(snapshot)
    } else {
        serde_json::to_vec(&workspace.ids)
    }
    .map_err(|_| "场景编码失败")?;
    if workspace.id == 0 {
        conn.execute(
            "INSERT INTO entries(name,kind,payload) VALUES(?1,?2,?3)",
            params![workspace.name, "workspace", bytes],
        )
        .map_err(|_| "新增工作区失败")?;
        Ok(conn.last_insert_rowid())
    } else {
        let count = conn
            .execute(
                "UPDATE entries SET name=?1,payload=?2 WHERE id=?3 AND kind=?4",
                params![workspace.name, bytes, workspace.id, "workspace"],
            )
            .map_err(|_| "保存工作区失败")?;
        if count == 0 {
            return Err("工作区不存在，未修改其他记录".into());
        }
        Ok(workspace.id)
    }
}
#[tauri::command]
pub fn workspaces(window: WebviewWindow, state: State<'_, AppState>) -> Result<Vec<Workspace>> {
    verify_window(&window)?;
    let conn = state.conn.lock().map_err(|_| "数据库忙")?;
    list(&conn)
}
#[tauri::command]
pub fn save_workspace(
    window: WebviewWindow,
    state: State<'_, AppState>,
    workspace: Workspace,
) -> Result<i64> {
    verify_window(&window)?;
    let conn = state.conn.lock().map_err(|_| "数据库忙")?;
    put(&conn, workspace)
}
#[tauri::command]
pub fn remove_workspace(window: WebviewWindow, state: State<'_, AppState>, id: i64) -> Result<()> {
    verify_window(&window)?;
    state
        .conn
        .lock()
        .map_err(|_| "数据库忙")?
        .execute(
            "DELETE FROM entries WHERE id=?1 AND kind=?2",
            params![id, "workspace"],
        )
        .map_err(|_| "删除工作区失败")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_legacy_workspaces_and_vault_separate() {
        let d = tempfile::tempdir().unwrap();
        crate::data::prepare(d.path()).unwrap();
        let c = crate::db::open(d.path()).unwrap();
        c.execute(
            "INSERT INTO entries(name,kind,payload) VALUES(?1,?2,?3)",
            params!["旧工作区", "workspace", b"[1,2]".as_slice()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO entries(name,kind,payload) VALUES(?1,?2,?3)",
            params!["私有条目", "secret", b"opaque".as_slice()],
        )
        .unwrap();
        assert_eq!(list(&c).unwrap().len(), 1);
        put(
            &c,
            Workspace {
                id: 1,
                name: "更新".into(),
                ids: vec![2, 1],
                snapshot: None,
            },
        )
        .unwrap();
        assert_eq!(list(&c).unwrap()[0].ids, vec![2, 1]);
        assert!(put(
            &c,
            Workspace {
                id: 2,
                name: "错误".into(),
                ids: vec![1],
                snapshot: None,
            }
        )
        .is_err());
        let bytes: Vec<u8> = c
            .query_row("SELECT payload FROM entries WHERE id=?1", [2], |r| r.get(0))
            .unwrap();
        assert_eq!(bytes, b"opaque");
    }
    #[test]
    fn unknown_snapshot_and_failed_save_keep_original_bytes() {
        let d = tempfile::tempdir().unwrap();
        crate::data::prepare(d.path()).unwrap();
        let c = crate::db::open(d.path()).unwrap();
        let id = put(
            &c,
            Workspace {
                id: 0,
                name: "旧清单".into(),
                ids: vec![7],
                snapshot: None,
            },
        )
        .unwrap();
        let before: Vec<u8> = c
            .query_row("SELECT payload FROM entries WHERE id=?1", [id], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(before, b"[7]");
        assert!(decode(br#"{"version":999}"#).is_err());
        assert!(put(
            &c,
            Workspace {
                id,
                name: "".into(),
                ids: vec![8],
                snapshot: None
            }
        )
        .is_err());
        let after: Vec<u8> = c
            .query_row("SELECT payload FROM entries WHERE id=?1", [id], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(before, after);
    }
}

use crate::{data::Result, verify_window, AppState};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Workspace {
    id: i64,
    name: String,
    ids: Vec<i64>,
}
fn list(conn: &Connection) -> Result<Vec<Workspace>> {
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
        let ids = serde_json::from_slice(&bytes).map_err(|_| "工作区内容异常，原记录已保留")?;
        Ok(Workspace { id, name, ids })
    })
    .collect()
}
fn put(conn: &Connection, workspace: Workspace) -> Result<i64> {
    if workspace.name.trim().is_empty()
        || workspace.name.len() > 160
        || workspace.ids.is_empty()
        || workspace.ids.len() > 30
        || workspace.ids.iter().any(|id| *id <= 0)
    {
        return Err("请填写名称并选择 1 至 30 个启动入口".into());
    }
    let bytes = serde_json::to_vec(&workspace.ids).map_err(|_| "工作区编码失败")?;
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
            },
        )
        .unwrap();
        assert_eq!(list(&c).unwrap()[0].ids, vec![2, 1]);
        assert!(put(
            &c,
            Workspace {
                id: 2,
                name: "错误".into(),
                ids: vec![1]
            }
        )
        .is_err());
        let bytes: Vec<u8> = c
            .query_row("SELECT payload FROM entries WHERE id=?1", [2], |r| r.get(0))
            .unwrap();
        assert_eq!(bytes, b"opaque");
    }
}

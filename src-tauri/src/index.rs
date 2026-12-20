use crate::{
    data::{safe_path, Result},
    resources::local,
    verify_window, AppState,
};
use rusqlite::{params, Connection};
use std::{
    fs,
    io::Read,
    os::windows::fs::{MetadataExt, OpenOptionsExt},
    path::Path,
};
use tauri::{State, WebviewWindow};
fn excluded(name: &str) -> bool {
    let s = name.to_lowercase();
    s.starts_with('.')
        || [
            "target",
            "build",
            "dist",
            "node_modules",
            "venv",
            "vendor",
            "__pycache__",
            "bin",
            "obj",
            "appdata",
            "site-packages",
            "webview",
            "sessions",
            "skills",
            "memories",
        ]
        .contains(&s.as_str())
        || [
            "hermes",
            "claude",
            "codex",
            "agent",
            "config",
            "auth",
            "key",
            "token",
            "secret",
            "password",
            "credential",
            "cert",
            "private",
            "settings",
            "密钥",
            "密码",
            "凭据",
        ]
        .iter()
        .any(|p| s.contains(p))
}
fn allowed(p: &Path) -> bool {
    !excluded(&p.file_name().unwrap_or_default().to_string_lossy())
        && matches!(
            p.extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase()
                .as_str(),
            "md" | "rs" | "tsx" | "ts" | "java" | "go" | "kt" | "vue" | "py" | "js" | "sql"
        )
}
fn populate(c: &Connection, path: &Path, depth: u32, count: &mut usize) -> Result<()> {
    if depth > 64 || safe_path(path).is_err() {
        return Ok(());
    }
    let Ok(dir) = fs::read_dir(path) else {
        return Ok(());
    };
    for e in dir.flatten() {
        let p = e.path();
        if excluded(&e.file_name().to_string_lossy()) {
            continue;
        }
        let Ok(m) = fs::symlink_metadata(&p) else {
            continue;
        };
        if m.file_attributes() & 0x4400 != 0 {
            continue;
        }
        if m.is_dir() {
            populate(c, &p, depth + 1, count)?;
            continue;
        }
        if !allowed(&p) || !m.is_file() || m.len() > 2_097_152 {
            continue;
        }
        let Ok(file) = fs::OpenOptions::new()
            .read(true)
            .custom_flags(0x00200000)
            .open(&p)
        else {
            continue;
        };
        if !file
            .metadata()
            .is_ok_and(|m| m.file_attributes() & 0x4400 == 0)
        {
            continue;
        }
        let mut text = String::new();
        if file.take(2_097_153).read_to_string(&mut text).is_err()
            || text.len() > 2_097_152
            || text.contains('\0')
        {
            continue;
        }
        c.execute(
            "INSERT INTO incoming VALUES(?1,?2)",
            params![p.display().to_string(), text],
        )
        .map_err(|_| "索引暂存失败")?;
        *count += 1;
    }
    Ok(())
}
fn rebuild(root: &Path, path: &str) -> Result<usize> {
    let mut c = Connection::open(root.join("db/codepivot.db")).map_err(|_| "数据库不可用")?;
    c.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|_| "数据库忙")?;
    c.execute_batch("CREATE TEMP TABLE incoming(path TEXT,body TEXT)")
        .map_err(|_| "无法准备索引")?;
    let mut count = 0;
    if !path.is_empty() {
        if !local(path)
            || Path::new(path)
                .iter()
                .skip(1)
                .any(|s| excluded(&s.to_string_lossy()))
        {
            return Err("目录包含排除项，请选择普通源码或文档目录".into());
        }
        let p = safe_path(Path::new(path))?;
        if p.starts_with(root) || root.starts_with(&p) {
            return Err("请将索引目录与应用数据分开".into());
        }
        fs::read_dir(&p).map_err(|_| "无法访问索引目录")?;
        populate(&c, &p, 0, &mut count)?;
    }
    let tx = c.transaction().map_err(|_| "数据库忙")?;
    tx.execute_batch(
        "DELETE FROM documents;INSERT INTO documents(path,body) SELECT path,body FROM incoming;",
    )
    .map_err(|_| "重建失败")?;
    tx.commit().map_err(|_| "索引提交失败")?;
    Ok(count)
}
#[tauri::command]
pub async fn index_folder(
    window: WebviewWindow,
    state: State<'_, AppState>,
    path: String,
) -> Result<usize> {
    verify_window(&window)?;
    let root = state.root.clone();
    tauri::async_runtime::spawn_blocking(move || rebuild(&root, &path))
        .await
        .map_err(|_| "索引中断")?
}
fn lookup(c: &Connection, q: &str) -> Result<Vec<(String, String)>> {
    if q.trim().is_empty() || q.len() > 256 {
        return Err("请输入有效关键词".into());
    }
    let (sql, key) = if q.chars().count() >= 3 {
        ("SELECT path,snippet(documents,1,'[',']','…',32) FROM documents WHERE documents MATCH ?1 LIMIT 50",format!("\"{}\"",q.replace('"',"\"\"")))
    } else {
        ("SELECT path,substr(body,max(1,instr(body,?1)-32),80) FROM documents WHERE instr(body,?1)>0 LIMIT 50",q.to_string())
    };
    let mut stmt = c.prepare(sql).map_err(|_| "无法查询索引")?;
    let rows = stmt
        .query_map([key], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|_| "查询失败")?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(|_| "检索失败".into())
}
#[tauri::command]
pub async fn search_text(
    window: WebviewWindow,
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<(String, String)>> {
    verify_window(&window)?;
    let root = state.root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let c = Connection::open(root.join("db/codepivot.db")).map_err(|_| "数据库不可用")?;
        lookup(&c, &query)
    })
    .await
    .map_err(|_| "查询中断")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exclusion_and_search() {
        for s in [
            "settings.json",
            ".env",
            "api_key.md",
            "credentials.py",
            "agent.ts",
            "config.rs",
            "token.txt",
        ] {
            assert!(!allowed(Path::new(s)))
        }
        let d = tempfile::tempdir().unwrap();
        let root = crate::data::prepare(d.path()).unwrap();
        let c = crate::db::open(&root).unwrap();
        let docs = tempfile::tempdir().unwrap();
        fs::write(docs.path().join("readme.md"), "开发文档检索").unwrap();
        c.execute_batch("CREATE TEMP TABLE incoming(path TEXT,body TEXT)")
            .unwrap();
        let mut n = 0;
        populate(&c, docs.path(), 0, &mut n).unwrap();
        assert_eq!(n, 1);
        c.execute_batch("INSERT INTO documents SELECT * FROM incoming")
            .unwrap();
        assert_eq!(lookup(&c, "开发").unwrap().len(), 1);
        assert_eq!(lookup(&c, "文档检索").unwrap().len(), 1);
    }
}

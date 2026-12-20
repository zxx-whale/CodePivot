use crate::{data::Result, verify_window, AppState};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{
    path::{Component, Path, Prefix},
    process::Command,
};
use tauri::{State, WebviewWindow};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Resource {
    id: i64,
    kind: String,
    title: String,
    target: String,
    note: String,
    category: String,
    subcategory: String,
    tags: String,
    aliases: String,
    favorite: bool,
    sort_order: i32,
    icon: String,
    created_at: i64,
    updated_at: i64,
    last_used_at: i64,
    uses: u32,
    program: String,
    args: Vec<String>,
    cwd: String,
    terminal: String,
    site: String,
    initials: String,
}
fn now() -> i64 {
    std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn local(s: &str) -> bool {
    let p = Path::new(s);
    matches!(p.components().next(),Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_)))
        && p.is_absolute()
        && !p.components().any(|x| matches!(x, Component::ParentDir))
        && !s[2..].contains([':', '"', '\0', '\n', '\r'])
}
fn url(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://"))
        && !s.contains(['\\', '\r', '\n', '\0'])
        && tauri::Url::parse(s).is_ok_and(|u| {
            u.host_str().is_some() && u.username().is_empty() && u.password().is_none()
        })
}
fn exe(s: &str) -> bool {
    let name = Path::new(s)
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_lowercase();
    local(s)
        && name.ends_with(".exe")
        && ![
            "cmd.exe",
            "powershell.exe",
            "pwsh.exe",
            "wscript.exe",
            "cscript.exe",
            "mshta.exe",
            "rundll32.exe",
            "regsvr32.exe",
            "bash.exe",
            "wsl.exe",
        ]
        .contains(&name.as_str())
}
fn validate(r: &Resource) -> Result<()> {
    if r.title.trim().is_empty()
        || r.title.len() > 512
        || r.args.len() > 64
        || serde_json::to_vec(r).map_or(true, |s| s.len() > 100_000)
    {
        return Err("检查名称和参数长度".into());
    }
    match r.kind.as_str() {
        "web" if url(&r.target) => {}
        "file" | "folder" | "project" if local(&r.target) => {}
        "app" | "command" if exe(&r.target) && local(&r.cwd) => {}
        _ => return Err("请检查本地绝对路径、工作目录或 HTTP(S) 网址".into()),
    }
    if [&r.program, &r.terminal]
        .iter()
        .any(|s| !s.is_empty() && !exe(s))
        || (!r.site.is_empty() && !url(&r.site))
        || r.args.iter().any(|s| s.contains(['\0', '\r', '\n']))
    {
        return Err("请选择有效程序或网址，每行一个参数".into());
    }
    Ok(())
}
fn read(conn: &Connection, id: i64) -> Result<Resource> {
    let raw: String = conn
        .query_row("SELECT payload FROM resources WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .map_err(|_| "入口不存在")?;
    let mut r: Resource = serde_json::from_str(&raw).map_err(|_| "入口格式错误")?;
    r.id = id;
    Ok(r)
}
fn put(conn: &Connection, mut r: Resource) -> Result<i64> {
    validate(&r)?;
    r.updated_at = now();
    if r.id == 0 {
        r.created_at = r.updated_at;
        r.uses = 0;
        r.last_used_at = 0
    }
    let json = serde_json::to_string(&r).map_err(|_| "编码失败")?;
    if r.id == 0 {
        conn.execute("INSERT INTO resources(payload) VALUES(?1)", [json])
            .map_err(|_| "新增失败")?;
        Ok(conn.last_insert_rowid())
    } else {
        if conn
            .execute(
                "UPDATE resources SET payload=?1 WHERE id=?2",
                params![json, r.id],
            )
            .map_err(|_| "保存失败")?
            == 0
        {
            return Err("入口不存在".into());
        }
        Ok(r.id)
    }
}
#[tauri::command]
pub async fn resources(window: WebviewWindow, state: State<'_, AppState>) -> Result<Vec<Resource>> {
    verify_window(&window)?;
    let conn = state.conn.lock().map_err(|_| "数据库忙")?;
    let mut stmt = conn
        .prepare("SELECT id,payload FROM resources")
        .map_err(|_| "无法读取资源")?;
    let mut rows = stmt.query([]).map_err(|_| "读取失败")?;
    let mut list = vec![];
    while let Some(row) = rows.next().map_err(|_| "读取失败")? {
        let s: String = row.get(1).map_err(|_| "格式错误")?;
        let mut r: Resource = serde_json::from_str(&s).map_err(|_| "格式错误")?;
        r.id = row.get(0).map_err(|_| "编号错误")?;
        list.push(r)
    }
    Ok(list)
}
#[tauri::command]
pub fn save_resource(
    window: WebviewWindow,
    state: State<'_, AppState>,
    resource: Resource,
) -> Result<i64> {
    verify_window(&window)?;
    let conn = state.conn.lock().map_err(|_| "数据库忙")?;
    put(&conn, resource)
}
#[tauri::command]
pub fn remove_resource(window: WebviewWindow, state: State<'_, AppState>, id: i64) -> Result<()> {
    verify_window(&window)?;
    state
        .conn
        .lock()
        .map_err(|_| "数据库忙")?
        .execute("DELETE FROM resources WHERE id=?1", [id])
        .map_err(|_| "移除失败")?;
    Ok(())
}

fn open_default(target: &str) -> Result<()> {
    #[link(name = "shell32")]
    extern "system" {
        fn ShellExecuteW(
            hwnd: isize,
            op: *const u16,
            file: *const u16,
            args: *const u16,
            dir: *const u16,
            show: i32,
        ) -> isize;
    }
    let wide: Vec<u16> = target.encode_utf16().chain([0]).collect();
    let nil = std::ptr::null();
    // 已验证的文件或 HTTP(S) URL，不使用命令解释器。
    if unsafe { ShellExecuteW(0, nil, wide.as_ptr(), nil, nil, 1) } <= 32 {
        return Err("系统没有可用的打开方式".into());
    }
    Ok(())
}
fn launch(r: &Resource, action: &str) -> Result<()> {
    validate(r)?;
    let target = Path::new(&r.target);
    if r.kind != "web" && !target.exists() {
        return Err("已失效，请检查路径".into());
    }
    if action == "locate" && r.kind != "web" {
        let explorer = Path::new(&std::env::var_os("SystemRoot").ok_or("找不到系统目录")?)
            .join("explorer.exe");
        return Command::new(explorer)
            .arg("/select,")
            .arg(target)
            .spawn()
            .map(|_| ())
            .map_err(|_| "定位失败".into());
    }
    let mut command = match (r.kind.as_str(), action) {
        ("web", "open") if r.program.is_empty() => return open_default(&r.target),
        ("web", "open") => {
            let mut c = Command::new(&r.program);
            c.arg(&r.target);
            c
        }
        ("folder" | "project", "open") if target.is_dir() && r.program.is_empty() => {
            return open_default(&r.target)
        }
        ("file", "open") if target.is_file() => {
            let ext = target
                .extension()
                .unwrap_or_default()
                .to_string_lossy()
                .to_lowercase();
            if ![
                "txt",
                "md",
                "json",
                "yaml",
                "yml",
                "toml",
                "ini",
                "properties",
                "xml",
                "pdf",
                "doc",
                "docx",
                "xlsx",
                "csv",
                "png",
                "jpg",
                "jpeg",
                "webp",
                "gif",
                "rs",
                "ts",
                "tsx",
                "java",
                "go",
                "css",
                "log",
                "zip",
            ]
            .contains(&ext.as_str())
            {
                return Err("此文件类型请先定位，在资源管理器中选择打开方式".into());
            }
            return open_default(&r.target);
        }
        ("project", "site") if url(&r.site) => return open_default(&r.site),
        ("project", "terminal") if exe(&r.terminal) => {
            let mut c = Command::new(&r.terminal);
            c.current_dir(target);
            c
        }
        ("project", "open") if exe(&r.program) => {
            let mut c = Command::new(&r.program);
            c.current_dir(target).arg(target);
            c
        }
        ("app" | "command", "open") => {
            let mut c = Command::new(target);
            c.current_dir(&r.cwd).args(&r.args);
            c
        }
        _ => return Err("请检查启动方式".into()),
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|_| "无法启动，请检查程序和工作目录".into())
}
#[tauri::command]
pub async fn open_resource(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    action: String,
) -> Result<()> {
    verify_window(&window)?;
    let r = {
        let c = state.conn.lock().map_err(|_| "数据库忙")?;
        read(&c, id)?
    };
    let track = action != "locate";
    tauri::async_runtime::spawn_blocking(move || launch(&r, &action))
        .await
        .map_err(|_| "启动中断")??;
    if track {
        let c = state.conn.lock().map_err(|_| "数据库忙")?;
        let mut item = read(&c, id)?;
        item.uses = item.uses.saturating_add(1);
        item.last_used_at = now();
        put(&c, item)?;
    }
    Ok(())
}
#[tauri::command]
pub async fn inspect_path(window: WebviewWindow, path: String) -> Result<String> {
    verify_window(&window)?;
    if !local(&path) {
        return Err("请选择本地绝对路径".into());
    }
    let p = Path::new(&path);
    Ok(if p.is_dir() {
        "folder"
    } else if p.is_file() {
        if exe(&path) {
            "app"
        } else {
            "file"
        }
    } else {
        "missing"
    }
    .into())
}
#[tauri::command]
pub async fn detect_tools(window: WebviewWindow) -> Result<Vec<(String, String)>> {
    verify_window(&window)?;
    let mut dirs: Vec<_> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
        .filter(|p| local(&p.to_string_lossy()))
        .collect();
    for name in [
        "JAVA_HOME",
        "MAVEN_HOME",
        "GRADLE_HOME",
        "GOROOT",
        "FLUTTER_ROOT",
        "CARGO_HOME",
        "ANDROID_HOME",
    ] {
        if let Some(root) = std::env::var_os(name) {
            let bin = Path::new(&root).join("bin");
            if local(&bin.to_string_lossy()) {
                dirs.push(bin)
            }
        }
    }
    for key in ["ProgramFiles", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(key) {
            for sub in [
                r"Programs\Microsoft VS Code",
                r"Microsoft VS Code",
                r"Android\Android Studio\bin",
                r"Git\cmd",
                r"nodejs",
                r"Docker\Docker\resources\bin",
            ] {
                let dir = Path::new(&base).join(sub);
                if local(&dir.to_string_lossy()) {
                    dirs.push(dir)
                }
            }
        }
    }
    let mut found = Vec::new();
    for name in [
        "java", "mvn", "gradle", "node", "npm", "pnpm", "python", "pip", "uv", "git", "docker",
        "idea64", "Code", "studio64", "flutter", "rustc", "cargo", "go", "hermes", "claude",
        "codex",
    ] {
        if let Some(file) = dirs
            .iter()
            .flat_map(|d| ["exe", "cmd", "bat"].map(|ext| d.join(format!("{name}.{ext}"))))
            .find(|p| p.is_file())
        {
            found.push((name.to_owned(), file.display().to_string()))
        }
    }
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn protocols() {
        assert!(url("https://example.org/文档"));
        for s in [
            "javascript:alert(1)",
            "file:///c:/a",
            "custom://site",
            "https://a:b@example.org",
            "http://",
        ] {
            assert!(!url(s))
        }
    }
    #[test]
    fn paths() {
        assert!(local(r"F:\中文 路径\目录"));
        assert!(!local(r"F:\test\..\外部"));
        assert!(!exe(r"C:\Windows\System32\cmd.exe"));
        assert!(!exe(r"C:\test.exe & calc"));
    }
    #[test]
    fn crud() {
        let d = tempfile::tempdir().unwrap();
        crate::data::prepare(d.path()).unwrap();
        let c = crate::db::open(d.path()).unwrap();
        let item = Resource {
            title: "'; DROP TABLE resources;--".into(),
            kind: "web".into(),
            category: "资料".into(),
            target: "https://example.org".into(),
            ..Default::default()
        };
        let id = put(&c, item).unwrap();
        let mut r = read(&c, id).unwrap();
        assert_eq!(r.category, "资料");
        r.favorite = true;
        put(&c, r).unwrap();
        assert!(read(&c, id).unwrap().favorite);
        c.execute("DELETE FROM resources WHERE id=?1", [id])
            .unwrap();
        assert!(read(&c, id).is_err())
    }
}

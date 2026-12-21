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
    pub(crate) id: i64,
    pub(crate) kind: String,
    pub(crate) title: String,
    pub(crate) target: String,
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
    pub(crate) program: String,
    pub(crate) args: Vec<String>,
    pub(crate) cwd: String,
    pub(crate) terminal: String,
    site: String,
    initials: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    website_order: Option<i64>,
}
impl Resource {
    pub(crate) fn scene_app(title: String, target: String, args: Vec<String>, cwd: String) -> Self {
        Self {
            kind: "app".into(),
            title,
            target,
            args,
            cwd,
            ..Default::default()
        }
    }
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
pub(crate) fn exe(s: &str) -> bool {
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
fn shortcut(s: &str) -> bool {
    local(s) && s.to_ascii_lowercase().ends_with(".lnk")
}
fn script(s: &str) -> bool {
    local(s)
        && Path::new(s).extension().is_some_and(|ext| {
            ["cmd", "bat", "ps1", "py", "js", "sh"]
                .contains(&ext.to_string_lossy().to_ascii_lowercase().as_str())
        })
}
fn validate_entry(r: &Resource) -> Result<()> {
    if r.title.trim().is_empty() || r.title.len() > 512 {
        return Err("请填写名称，最多 512 字节".into());
    }
    match r.kind.as_str() {
        "web" if url(&r.target) => Ok(()),
        "file" | "folder" | "project" if local(&r.target) => Ok(()),
        "app" | "command" if exe(&r.target) || shortcut(&r.target) || script(&r.target) => Ok(()),
        "web" => Err("网址无效，请使用不含账号密码的 HTTP 或 HTTPS 网址".into()),
        _ => Err("请选择有效的本地程序、快捷方式或脚本路径".into()),
    }
}
pub(crate) fn validate(r: &Resource) -> Result<()> {
    if r.title.trim().is_empty()
        || r.title.len() > 512
        || r.args.len() > 64
        || serde_json::to_vec(r).map_or(true, |s| s.len() > 100_000)
    {
        return Err("检查名称和参数长度".into());
    }
    validate_entry(r)?;
    if !r.cwd.is_empty() && !local(&r.cwd) {
        return Err("工作目录必须为本地绝对路径".into());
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
pub(crate) fn read(conn: &Connection, id: i64) -> Result<Resource> {
    let (raw, order): (String, Option<i64>) = conn
        .query_row(
            "SELECT payload,website_order FROM resources WHERE id=?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| "入口不存在")?;
    let mut r: Resource = serde_json::from_str(&raw).map_err(|_| "入口格式错误")?;
    r.id = id;
    r.website_order = order;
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
    r.website_order = None;
    let json = serde_json::to_string(&r).map_err(|_| "编码失败")?;
    if r.id == 0 {
        conn.execute("INSERT INTO resources(payload,website_order) VALUES(?1,CASE WHEN ?2='web' THEN (SELECT COALESCE(MIN(website_order),1)-1 FROM resources) ELSE NULL END)", params![json,r.kind])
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
        .prepare("SELECT id,payload,website_order FROM resources")
        .map_err(|_| "无法读取资源")?;
    let mut rows = stmt.query([]).map_err(|_| "读取失败")?;
    let mut list = vec![];
    while let Some(row) = rows.next().map_err(|_| "读取失败")? {
        let s: String = row.get(1).map_err(|_| "格式错误")?;
        let mut r: Resource = serde_json::from_str(&s).map_err(|_| "格式错误")?;
        r.id = row.get(0).map_err(|_| "编号错误")?;
        r.website_order = row.get(2).map_err(|_| "网站顺序错误")?;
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

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourcePatch {
    title: Option<String>,
    target: Option<String>,
    category: Option<String>,
    program: Option<String>,
    args: Option<Vec<String>>,
    cwd: Option<String>,
    terminal: Option<String>,
    site: Option<String>,
    initials: Option<String>,
    favorite: Option<bool>,
}
fn patch(conn: &Connection, id: i64, changes: ResourcePatch) -> Result<()> {
    let mut item = read(conn, id)?;
    let raw: String = conn
        .query_row("SELECT payload FROM resources WHERE id=?1", [id], |r| {
            r.get(0)
        })
        .map_err(|_| "读取入口失败")?;
    let mut json: serde_json::Value = serde_json::from_str(&raw).map_err(|_| "入口格式错误")?;
    if let Some(value) = changes.title {
        item.title = value.clone();
        json["title"] = value.into();
    }
    if let Some(value) = changes.target {
        item.target = value.clone();
        json["target"] = value.into();
    }
    if let Some(value) = changes.category {
        json["category"] = value.into();
    }
    if let Some(value) = changes.program {
        if item.kind == "web" && !value.is_empty() && !exe(&value) {
            return Err("请选择有效的浏览器 EXE 程序，或使用系统默认浏览器".into());
        }
        if ["project", "folder"].contains(&item.kind.as_str()) && !value.is_empty() && !exe(&value)
        {
            return Err("IDE 路径必须是有效的 EXE 程序".into());
        }
        if !["web", "project", "folder"].contains(&item.kind.as_str()) {
            return Err("当前入口不支持此启动程序设置".into());
        }
        item.program = value.clone();
        json["program"] = value.into();
    }
    if let Some(value) = changes.args {
        if !["app", "command"].contains(&item.kind.as_str()) {
            return Err("启动参数仅适用于应用和命令".into());
        }
        if value.len() > 64 || value.iter().any(|s| s.contains(['\0', '\r', '\n'])) {
            return Err("启动参数最多 64 项，参数内不能包含换行或空字符".into());
        }
        item.args = value.clone();
        json["args"] = serde_json::to_value(value).map_err(|_| "启动参数编码失败")?;
    }
    if let Some(value) = changes.cwd {
        if !["app", "command"].contains(&item.kind.as_str()) {
            return Err("工作目录仅适用于应用和命令".into());
        }
        if !value.is_empty() && !local(&value) {
            return Err("工作目录必须为本地绝对路径".into());
        }
        item.cwd = value.clone();
        json["cwd"] = value.into();
    }
    if let Some(value) = changes.terminal {
        if !["project", "folder"].contains(&item.kind.as_str()) {
            return Err("终端设置仅适用于项目目录".into());
        }
        if !value.is_empty() && !exe(&value) {
            return Err("终端路径必须是有效的 EXE 程序".into());
        }
        item.terminal = value.clone();
        json["terminal"] = value.into();
    }
    if let Some(value) = changes.site {
        if !["project", "folder"].contains(&item.kind.as_str()) {
            return Err("项目网址仅适用于项目目录".into());
        }
        if !value.is_empty() && !url(&value) {
            return Err("常用网站必须是有效的 HTTP 或 HTTPS 网址".into());
        }
        item.site = value.clone();
        json["site"] = value.into();
    }
    if let Some(value) = changes.initials {
        json["initials"] = value.into();
    }
    if let Some(value) = changes.favorite {
        json["favorite"] = value.into();
    }
    // 只校验本次提供的启动设置，隐藏的旧配置在实际启动时仍会校验。
    validate_entry(&item)?;
    json["updatedAt"] = now().into();
    let encoded = serde_json::to_string(&json).map_err(|_| "编码失败")?;
    if encoded.len() > 100_000 {
        return Err("入口内容过长".into());
    }
    conn.execute(
        "UPDATE resources SET payload=?1 WHERE id=?2",
        params![encoded, id],
    )
    .map_err(|_| "保存失败，原数据已保留")?;
    Ok(())
}
#[tauri::command]
pub fn patch_resource(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    changes: ResourcePatch,
) -> Result<()> {
    verify_window(&window)?;
    let conn = state.conn.lock().map_err(|_| "数据库忙")?;
    patch(&conn, id, changes)
}
fn move_website(conn: &mut Connection, id: i64, direction: i32, neighbor: i64) -> Result<()> {
    if ![-1, 1].contains(&direction) {
        return Err("排序方向无效".into());
    }
    let tx = conn.transaction().map_err(|_| "无法开始排序事务")?;
    let item = read(&tx, id)?;
    if item.kind != "web" {
        return Err("只能调整网站顺序".into());
    }
    let category = if item.category.trim().is_empty() {
        "未分类"
    } else {
        item.category.trim()
    };
    let rows: Vec<(i64, i64)> = {
        let mut stmt = tx.prepare("SELECT id,website_order FROM resources WHERE json_extract(payload,'$.kind')=?1 AND COALESCE(NULLIF(TRIM(json_extract(payload,'$.category')),''),'未分类')=?2 ORDER BY website_order").map_err(|_| "读取网站顺序失败")?;
        let values = stmt
            .query_map(params!["web", category], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|_| "读取网站顺序失败")?;
        values
            .collect::<rusqlite::Result<_>>()
            .map_err(|_| "网站顺序无效")?
    };
    let index = rows.iter().position(|r| r.0 == id).ok_or("网站不存在")?;
    let next = index as i64 + i64::from(direction);
    if next < 0 || next as usize >= rows.len() {
        return Err("已到达分类边界".into());
    }
    let other = rows[next as usize];
    if other.0 != neighbor {
        return Err("网站列表已变化，请刷新后重试".into());
    }
    tx.execute("UPDATE resources SET website_order=NULL WHERE id=?1", [id])
        .map_err(|_| "排序失败")?;
    tx.execute(
        "UPDATE resources SET website_order=?1 WHERE id=?2",
        params![rows[index].1, other.0],
    )
    .map_err(|_| "排序失败")?;
    tx.execute(
        "UPDATE resources SET website_order=?1 WHERE id=?2",
        params![other.1, id],
    )
    .map_err(|_| "排序失败")?;
    tx.commit().map_err(|_| "保存顺序失败，已保留原顺序".into())
}
#[tauri::command]
pub fn reorder_website(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    direction: i32,
    neighbor: i64,
) -> Result<()> {
    verify_window(&window)?;
    let mut conn = state.conn.lock().map_err(|_| "数据库忙")?;
    move_website(&mut conn, id, direction, neighbor)
}
#[tauri::command]
pub fn remove_resource(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    references: Vec<crate::workspaces::Workspace>,
    policy: String,
) -> Result<()> {
    verify_window(&window)?;
    let mut conn = state.conn.lock().map_err(|_| "数据库忙")?;
    crate::maintenance::remove(&mut conn, id, references, &policy)
}

pub(crate) fn open_default(target: &str) -> Result<()> {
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
pub(crate) fn launch(r: &Resource, action: &str) -> Result<()> {
    validate_entry(r)?;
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
        ("folder" | "project", "default") if target.is_dir() => return open_default(&r.target),
        ("web", "open") if r.program.is_empty() => return open_default(&r.target),
        ("web", "open") if exe(&r.program) => {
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
        ("project" | "folder", "site") if url(&r.site) => return open_default(&r.site),
        ("project" | "folder", "terminal") if exe(&r.terminal) => {
            let mut c = Command::new(&r.terminal);
            c.current_dir(target);
            c
        }
        ("project" | "folder", "open") if exe(&r.program) => {
            let mut c = Command::new(&r.program);
            c.current_dir(target).arg(target);
            c
        }
        ("app" | "command", "open") => {
            if shortcut(&r.target) || script(&r.target) {
                return open_default(&r.target);
            }
            let mut c = Command::new(target);
            if !r.cwd.is_empty() {
                if !local(&r.cwd) {
                    return Err("原工作目录无效，请检查目录".into());
                }
                c.current_dir(&r.cwd);
            } else if let Some(parent) = target.parent() {
                c.current_dir(parent);
            }
            if r.args.iter().any(|s| s.contains(['\0', '\r', '\n'])) {
                return Err("原启动参数无效".into());
            }
            c.args(&r.args);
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
        c.execute("UPDATE resources SET payload=json_set(payload,'$.uses',MIN(COALESCE(json_extract(payload,'$.uses'),0)+1,4294967295),'$.lastUsedAt',?1) WHERE id=?2",params![now(),id]).map_err(|_| "已启动，但使用记录保存失败")?;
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
        if exe(&path) || shortcut(&path) {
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
    fn database() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        crate::data::prepare(dir.path()).unwrap();
        let conn = crate::db::open(dir.path()).unwrap();
        (dir, conn)
    }
    #[test]
    fn patches_keep_hidden_fields_for_all_three_forms() {
        let (_dir, conn) = database();
        for kind in ["app", "command", "project", "web"] {
            let item = Resource {
                title: "原名称".into(),
                kind: kind.into(),
                target: if kind == "web" {
                    "https://example.org".into()
                } else if kind == "project" {
                    r"F:\中文 路径\项目".into()
                } else {
                    r"F:\中文 路径\tool.exe".into()
                },
                tags: "标签".into(),
                aliases: "别名".into(),
                note: "旧备注".into(),
                category: "旧分类".into(),
                subcategory: "子分类".into(),
                sort_order: 17,
                favorite: true,
                program: r"F:\apps\editor.exe".into(),
                cwd: r"F:\旧工作目录".into(),
                args: vec!["--旧参数".into()],
                terminal: r"F:\apps\terminal.exe".into(),
                site: "https://example.org/old".into(),
                ..Default::default()
            };
            let id = put(&conn, item).unwrap();
            let before = read(&conn, id).unwrap();
            patch(
                &conn,
                id,
                ResourcePatch {
                    title: Some("新名称".into()),
                    ..Default::default()
                },
            )
            .unwrap();
            let after = read(&conn, id).unwrap();
            assert_eq!(after.title, "新名称");
            assert_eq!(
                (
                    after.tags,
                    after.aliases,
                    after.note,
                    after.subcategory,
                    after.category
                ),
                (
                    before.tags,
                    before.aliases,
                    before.note,
                    before.subcategory,
                    before.category
                )
            );
            assert_eq!(
                (
                    after.sort_order,
                    after.favorite,
                    after.created_at,
                    after.program,
                    after.cwd,
                    after.args,
                    after.terminal,
                    after.site
                ),
                (
                    before.sort_order,
                    before.favorite,
                    before.created_at,
                    before.program,
                    before.cwd,
                    before.args,
                    before.terminal,
                    before.site
                )
            );
        }
    }
    #[test]
    fn patches_launch_settings_and_reject_invalid_values() {
        let (_dir, conn) = database();
        let app_id = put(
            &conn,
            Resource {
                title: "常用程序".into(),
                target: r"F:\apps\editor.exe".into(),
                kind: "app".into(),
                tags: "旧标签".into(),
                aliases: "旧别名".into(),
                note: "旧备注".into(),
                args: vec!["--旧参数".into()],
                ..Default::default()
            },
        )
        .unwrap();
        patch(
            &conn,
            app_id,
            ResourcePatch {
                cwd: Some(r"F:\项目 数据".into()),
                args: Some(vec!["--open".into(), "文档.txt".into()]),
                ..Default::default()
            },
        )
        .unwrap();
        let app = read(&conn, app_id).unwrap();
        assert_eq!(app.cwd, r"F:\项目 数据");
        assert_eq!(app.args, ["--open", "文档.txt"]);
        assert_eq!(app.tags, "旧标签");
        assert_eq!(app.aliases, "旧别名");
        assert_eq!(app.note, "旧备注");
        assert!(patch(
            &conn,
            app_id,
            ResourcePatch {
                cwd: Some("relative".into()),
                ..Default::default()
            }
        )
        .is_err());
        assert!(patch(
            &conn,
            app_id,
            ResourcePatch {
                args: Some(vec!["--secret\nnext".into()]),
                ..Default::default()
            }
        )
        .is_err());
        assert!(patch(
            &conn,
            app_id,
            ResourcePatch {
                terminal: Some(r"F:\apps\terminal.exe".into()),
                ..Default::default()
            }
        )
        .is_err());

        let project_id = put(
            &conn,
            Resource {
                title: "项目目录".into(),
                target: r"F:\项目 数据".into(),
                kind: "project".into(),
                tags: "保留标签".into(),
                ..Default::default()
            },
        )
        .unwrap();
        patch(
            &conn,
            project_id,
            ResourcePatch {
                program: Some(r"F:\apps\editor.exe".into()),
                terminal: Some(r"F:\apps\terminal.exe".into()),
                site: Some("https://example.org/docs".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let project = read(&conn, project_id).unwrap();
        assert_eq!(project.program, r"F:\apps\editor.exe");
        assert_eq!(project.terminal, r"F:\apps\terminal.exe");
        assert_eq!(project.site, "https://example.org/docs");
        assert_eq!(project.tags, "保留标签");
        assert!(patch(
            &conn,
            project_id,
            ResourcePatch {
                site: Some("javascript:alert(1)".into()),
                ..Default::default()
            }
        )
        .is_err());
    }
    #[test]
    fn metadata_patch_preserves_invalid_legacy_settings() {
        let (_dir, conn) = database();
        let id = put(
            &conn,
            Resource {
                title: "旧入口".into(),
                kind: "app".into(),
                target: r"F:\apps\tool.exe".into(),
                ..Default::default()
            },
        )
        .unwrap();
        conn.execute("UPDATE resources SET payload=json_set(payload,'$.cwd','relative','$.program','old-invalid','$.note','keep') WHERE id=?1", [id]).unwrap();
        patch(
            &conn,
            id,
            ResourcePatch {
                title: Some("新名称".into()),
                ..Default::default()
            },
        )
        .unwrap();
        let after = read(&conn, id).unwrap();
        assert_eq!(after.cwd, "relative");
        assert_eq!(after.program, "old-invalid");
        let extra: String = conn
            .query_row(
                "SELECT json_extract(payload,'$.note') FROM resources WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(extra, "keep");
        assert!(patch(
            &conn,
            id,
            ResourcePatch {
                cwd: Some("relative".into()),
                ..Default::default()
            }
        )
        .is_err());
    }
    #[test]
    fn folder_settings_and_empty_arguments_survive_patch() {
        let (_dir, conn) = database();
        let id = put(
            &conn,
            Resource {
                title: "目录".into(),
                kind: "folder".into(),
                target: r"F:\资料".into(),
                ..Default::default()
            },
        )
        .unwrap();
        patch(
            &conn,
            id,
            ResourcePatch {
                program: Some(r"F:\apps\editor.exe".into()),
                terminal: Some(r"F:\apps\terminal.exe".into()),
                site: Some("https://example.org".into()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(read(&conn, id).unwrap().terminal, r"F:\apps\terminal.exe");
        let id = put(
            &conn,
            Resource {
                title: "命令".into(),
                kind: "command".into(),
                target: r"F:\apps\tool.exe".into(),
                ..Default::default()
            },
        )
        .unwrap();
        patch(
            &conn,
            id,
            ResourcePatch {
                args: Some(vec!["".into(), "中文 参数".into(), "".into()]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(read(&conn, id).unwrap().args, ["", "中文 参数", ""]);
        assert!(patch(
            &conn,
            id,
            ResourcePatch {
                args: Some(vec!["x".into(); 65]),
                ..Default::default()
            }
        )
        .is_err());
    }
    #[test]
    fn tool_without_working_directory_and_scripts_can_be_saved() {
        let (_dir, conn) = database();
        for path in [
            r"F:\中文 路径\tool.exe",
            r"F:\中文 路径\tool.lnk",
            r"F:\中文 路径\tool.cmd",
            r"F:\中文 路径\tool.ps1",
        ] {
            assert!(put(
                &conn,
                Resource {
                    title: "工具".into(),
                    target: path.into(),
                    kind: "app".into(),
                    ..Default::default()
                }
            )
            .is_ok());
        }
        let path = format!("F:\\{}\\tool.exe", "长目录".repeat(120));
        assert!(validate_entry(&Resource {
            title: "长路径".into(),
            target: path,
            kind: "app".into(),
            ..Default::default()
        })
        .is_ok());
    }
    #[test]
    fn sorting_is_atomic_category_scoped_and_persistent() {
        let (dir, mut conn) = database();
        let mut ids = vec![];
        for (name, category) in [("旧网站", "资料"), ("其他分类", "其他"), ("新网站", "资料")]
        {
            ids.push(
                put(
                    &conn,
                    Resource {
                        title: name.into(),
                        category: category.into(),
                        target: "https://example.org".into(),
                        kind: "web".into(),
                        ..Default::default()
                    },
                )
                .unwrap(),
            );
        }
        let before: Vec<_> = ids
            .iter()
            .map(|id| read(&conn, *id).unwrap().website_order)
            .collect();
        assert!(before[2] < before[1] && before[1] < before[0]);
        assert!(move_website(&mut conn, ids[2], -1, ids[0]).is_err());
        assert!(move_website(&mut conn, ids[2], 1, ids[1]).is_err());
        assert_eq!(read(&conn, ids[2]).unwrap().website_order, before[2]);
        // 在交换的第二步注入真实 SQLite 写入错误，确认第一步也随事务回滚。
        conn.execute_batch("CREATE TEMP TRIGGER fail_website_update BEFORE UPDATE OF website_order ON resources WHEN NEW.id=1 BEGIN SELECT RAISE(ABORT,'test write failure'); END;").unwrap();
        assert!(move_website(&mut conn, ids[2], 1, ids[0]).is_err());
        for (index, id) in ids.iter().enumerate() {
            assert_eq!(read(&conn, *id).unwrap().website_order, before[index]);
        }
        conn.execute_batch("DROP TRIGGER fail_website_update;")
            .unwrap();
        move_website(&mut conn, ids[2], 1, ids[0]).unwrap();
        assert_eq!(read(&conn, ids[0]).unwrap().website_order, before[2]);
        assert_eq!(read(&conn, ids[1]).unwrap().website_order, before[1]);
        let old_order = read(&conn, ids[0]).unwrap().website_order;
        let new = put(
            &conn,
            Resource {
                title: "刚添加".into(),
                category: "资料".into(),
                kind: "web".into(),
                target: "https://example.org".into(),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(read(&conn, new).unwrap().website_order < old_order);
        drop(conn);
        let conn = crate::db::open(dir.path()).unwrap();
        assert_eq!(read(&conn, ids[0]).unwrap().website_order, old_order);
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM resources", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            4
        );
    }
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

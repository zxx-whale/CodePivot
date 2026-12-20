use crate::{data::Result, verify_window, AppState};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{State, WebviewWindow};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
    pub browser: String,
    pub title: String,
    pub url: String,
    pub category: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookmarkResult {
    pub bookmarks: Vec<Bookmark>,
    pub errors: Vec<String>,
}

fn valid_url(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    (lower.starts_with("http://") || lower.starts_with("https://"))
        && !value.contains(['\\', '\r', '\n', '\0'])
        && tauri::Url::parse(value).is_ok_and(|url| {
            url.host_str().is_some() && url.username().is_empty() && url.password().is_none()
        })
}

fn clean_title(title: &str, url: &str) -> String {
    if !title.trim().is_empty() {
        return title.trim().to_string();
    }
    tauri::Url::parse(url)
        .ok()
        .and_then(|value| {
            value
                .host_str()
                .map(|host| host.trim_start_matches("www.").to_string())
        })
        .unwrap_or_else(|| url.to_string())
}

fn push_bookmark(out: &mut Vec<Bookmark>, browser: &str, title: &str, url: &str, category: &str) {
    let url = url.trim();
    if !valid_url(url) {
        return;
    }
    out.push(Bookmark {
        browser: browser.to_string(),
        title: clean_title(title, url),
        url: url.to_string(),
        category: category.trim().to_string(),
    });
}

fn parse_chromium_node(node: &Value, browser: &str, category: &str, out: &mut Vec<Bookmark>) {
    let Some(kind) = node.get("type").and_then(Value::as_str) else {
        return;
    };
    match kind {
        "url" => {
            let title = node.get("name").and_then(Value::as_str).unwrap_or_default();
            let url = node.get("url").and_then(Value::as_str).unwrap_or_default();
            push_bookmark(out, browser, title, url, category);
        }
        "folder" => {
            let name = node.get("name").and_then(Value::as_str).unwrap_or_default();
            let next = if category.is_empty() {
                name.to_string()
            } else if name.is_empty() {
                category.to_string()
            } else {
                format!("{category} / {name}")
            };
            if let Some(children) = node.get("children").and_then(Value::as_array) {
                for child in children {
                    parse_chromium_node(child, browser, &next, out);
                }
            }
        }
        _ => {}
    }
}

fn parse_chromium_file(path: &Path, browser: &str, out: &mut Vec<Bookmark>) -> Result<()> {
    let raw = fs::read_to_string(path).map_err(|_| "无法读取浏览器收藏文件")?;
    let value: Value = serde_json::from_str(&raw).map_err(|_| "浏览器收藏文件格式无效")?;
    if let Some(roots) = value.get("roots").and_then(Value::as_object) {
        for root in roots.values() {
            parse_chromium_node(root, browser, "", out);
        }
    }
    Ok(())
}

fn chromium_files(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .filter_map(|entry| entry.ok().map(|value| value.path()))
        .filter(|path| path.is_dir())
        .map(|profile| profile.join("Bookmarks"))
        .filter(|path| path.is_file())
        .collect()
}

fn firefox_files(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .filter_map(|entry| entry.ok().map(|value| value.path()))
        .filter(|path| path.is_dir())
        .map(|profile| profile.join("places.sqlite"))
        .filter(|path| path.is_file())
        .collect()
}

fn parse_firefox_file(path: &Path, browser: &str, out: &mut Vec<Bookmark>) -> Result<()> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| "无法读取 Firefox 收藏数据库")?;
    let mut statement = conn
        .prepare(
            "SELECT COALESCE(b.title,''), p.url, COALESCE(parent.title,'')
             FROM moz_bookmarks b
             JOIN moz_places p ON p.id=b.fk
             LEFT JOIN moz_bookmarks parent ON parent.id=b.parent
             WHERE b.type=1 AND (p.url LIKE 'http://%' OR p.url LIKE 'https://%')
             ORDER BY b.id",
        )
        .map_err(|_| "Firefox 收藏数据库结构不兼容")?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
            ))
        })
        .map_err(|_| "无法读取 Firefox 收藏")?;
    for row in rows {
        let (title, url, category) = row.map_err(|_| "无法读取 Firefox 收藏")?;
        push_bookmark(out, browser, &title, &url, &category);
    }
    Ok(())
}

fn local_app_data() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
}

fn roaming_app_data() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(PathBuf::from)
}

fn chromium_roots(local: &Path, roaming: Option<&Path>) -> Vec<(&'static str, PathBuf)> {
    let mut roots = vec![
        (
            "Chrome",
            local.join("Google").join("Chrome").join("User Data"),
        ),
        (
            "Edge",
            local.join("Microsoft").join("Edge").join("User Data"),
        ),
        (
            "Brave",
            local
                .join("BraveSoftware")
                .join("Brave-Browser")
                .join("User Data"),
        ),
        ("Vivaldi", local.join("Vivaldi").join("User Data")),
        ("Chromium", local.join("Chromium").join("User Data")),
    ];
    if let Some(base) = roaming {
        roots.push(("Opera", base.join("Opera Software").join("Opera Stable")));
    }
    roots
}

fn firefox_root(roaming: &Path) -> PathBuf {
    roaming.join("Mozilla").join("Firefox").join("Profiles")
}

fn collect_from_roots(chromium: &[(&str, PathBuf)], firefox: Option<&Path>) -> BookmarkResult {
    let mut bookmarks = Vec::new();
    let mut errors = Vec::new();
    for (browser, root) in chromium {
        for file in chromium_files(root) {
            if let Err(error) = parse_chromium_file(&file, browser, &mut bookmarks) {
                errors.push(format!("{browser}：{error}"));
            }
        }
        let direct = root.join("Bookmarks");
        if direct.is_file() {
            if let Err(error) = parse_chromium_file(&direct, browser, &mut bookmarks) {
                errors.push(format!("{browser}：{error}"));
            }
        }
    }
    if let Some(root) = firefox {
        for file in firefox_files(root) {
            if let Err(error) = parse_firefox_file(&file, "Firefox", &mut bookmarks) {
                errors.push(format!("Firefox：{error}"));
            }
        }
    }
    BookmarkResult { bookmarks, errors }
}

fn collect_bookmarks() -> BookmarkResult {
    let local = local_app_data();
    let roaming = roaming_app_data();
    let chromium = local
        .as_deref()
        .map(|base| chromium_roots(base, roaming.as_deref()))
        .unwrap_or_default();
    let firefox = roaming.as_deref().map(firefox_root);
    collect_from_roots(&chromium, firefox.as_deref())
}

#[tauri::command]
pub async fn browser_bookmarks(
    window: WebviewWindow,
    _state: State<'_, AppState>,
) -> Result<BookmarkResult> {
    verify_window(&window)?;
    tauri::async_runtime::spawn_blocking(collect_bookmarks)
        .await
        .map_err(|_| "读取浏览器收藏中断".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_nested_chromium_bookmarks_and_filters_unsafe_urls() {
        let value: Value = serde_json::from_str(
            r#"{"roots":{"bookmark_bar":{"type":"folder","name":"开发","children":[{"type":"url","name":"CodePivot","url":"https://example.org/docs"},{"type":"url","name":"脚本","url":"javascript:alert(1)"}]}}}"#,
        )
        .unwrap();
        let mut out = Vec::new();
        parse_chromium_node(&value["roots"]["bookmark_bar"], "Chrome", "", &mut out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].category, "开发");
        assert_eq!(out[0].title, "CodePivot");
    }

    #[test]
    fn empty_title_uses_clean_host_name() {
        assert_eq!(clean_title("", "https://www.example.org/a"), "example.org");
    }

    #[test]
    fn browser_profile_paths_keep_each_directory_segment() {
        let local = Path::new(r"C:\Users\Test\AppData\Local");
        let roaming = Path::new(r"C:\Users\Test\AppData\Roaming");
        let roots = chromium_roots(local, Some(roaming));
        assert!(roots.contains(&(
            "Edge",
            local.join("Microsoft").join("Edge").join("User Data")
        )));
        assert!(roots.contains(&("Opera", roaming.join("Opera Software").join("Opera Stable"))));
        assert_eq!(
            firefox_root(roaming),
            roaming.join("Mozilla").join("Firefox").join("Profiles")
        );
    }
}

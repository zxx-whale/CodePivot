mod bookmarks;
mod cache;
mod data;
mod db;
mod desktop_windows;
mod icons;
mod index;
mod maintenance;
mod resources;
mod scenes;
mod storage;
mod vault;
mod window;
mod workflow;
mod workspaces;
use data::Result;
use db::Preferences;
use serde::Serialize;
use std::{path::PathBuf, sync::Mutex};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

pub struct AppState {
    root: PathBuf,
    conn: Mutex<rusqlite::Connection>,
    shortcut_error: Mutex<Option<String>>,
    scenes: std::sync::Arc<Mutex<scenes::Runtime>>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    data_dir: String,
    db_version: i32,
    version: String,
    preferences: Preferences,
    shortcut_error: Option<String>,
}
fn verify_window(w: &tauri::WebviewWindow) -> Result<()> {
    let url = w.url().map_err(|_| "无法验证调用来源")?;
    let host = url.host_str().unwrap_or("");
    let trusted = (url.scheme() == "tauri" && host == "localhost")
        || (url.scheme() == "http" && host == "tauri.localhost")
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && host == "127.0.0.1"
            && url.port() == Some(1420));
    if w.label() != "main" || !trusted {
        return Err("拒绝不受信任的调用来源".into());
    }
    Ok(())
}
fn info(state: &AppState) -> Result<AppInfo> {
    let conn = state.conn.lock().map_err(|_| "数据库暂不可用")?;
    Ok(AppInfo {
        data_dir: state.root.display().to_string(),
        db_version: 4,
        version: env!("CARGO_PKG_VERSION").into(),
        preferences: db::preferences(&conn)?,
        shortcut_error: state
            .shortcut_error
            .lock()
            .map_err(|_| "快捷键状态不可用")?
            .clone(),
    })
}
#[tauri::command]
fn app_info(window: tauri::WebviewWindow, state: tauri::State<'_, AppState>) -> Result<AppInfo> {
    verify_window(&window)?;
    info(&state)
}
#[tauri::command]
fn save_preferences(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    preferences: Preferences,
) -> Result<AppInfo> {
    verify_window(&window)?;
    db::validate_preferences(&preferences)?;
    let conn = state.conn.lock().map_err(|_| "数据库暂不可用")?;
    let current = db::preferences(&conn)?;
    if current.shortcut != preferences.shortcut {
        let new_key: Shortcut = preferences
            .shortcut
            .parse()
            .map_err(|_| "快捷键格式无效，例如 Alt+Space")?;
        app.global_shortcut()
            .register(new_key)
            .map_err(|_| "快捷键已被占用，请选择其他组合键")?;
        if let Err(e) = db::save(&conn, &preferences) {
            let _ = app.global_shortcut().unregister(new_key);
            return Err(e);
        }
        if let Ok(old_key) = current.shortcut.parse::<Shortcut>() {
            let _ = app.global_shortcut().unregister(old_key);
        }
        *state
            .shortcut_error
            .lock()
            .map_err(|_| "快捷键状态不可用")? = None;
    } else {
        db::save(&conn, &preferences)?;
    }
    drop(conn);
    info(&state)
}
fn reveal(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
fn save_window(w: &tauri::WebviewWindow) {
    if let Some(state) = w.try_state::<AppState>() {
        if let Ok(conn) = state.conn.lock() {
            let _ = window::save(w, &conn);
        }
    }
}
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let handle = app.clone();
            std::thread::spawn(move || reveal(&handle));
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        if let Some(w) = app.get_webview_window("main") {
                            let focused =
                                w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false);
                            if !focused {
                                reveal(app);
                            }
                            let _ = app.emit_to("main", "command-panel", focused);
                        }
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            app_info,
            save_preferences,
            maintenance::resource_references,
            maintenance::check_integrity,
            maintenance::remove_invalid_items,
            maintenance::create_backup,
            maintenance::open_data_directory,
            maintenance::migration_backups,
            resources::resources,
            resources::save_resource,
            resources::patch_resource,
            resources::reorder_website,
            icons::resource_icon,
            workspaces::workspaces,
            workspaces::save_workspace,
            workspaces::remove_workspace,
            scenes::capture_desktop,
            scenes::scene_monitors,
            scenes::prepare_workspace,
            scenes::start_workspace,
            scenes::workspace_task,
            scenes::cancel_workspace,
            resources::remove_resource,
            resources::open_resource,
            resources::inspect_path,
            resources::detect_tools,
            bookmarks::browser_bookmarks,
            storage::disks,
            storage::scan,
            storage::scan_control,
            vault::entries,
            vault::add_entry,
            vault::entry_action,
            index::index_folder,
            index::search_text,
            cache::dry_run,
            cache::cancel_clean,
            cache::clean_temp,
            workflow::workflow_jobs,
            workflow::workflow_create,
            workflow::workflow_approve,
            workflow::workflow_reject,
            workflow::workflow_retry,
            workflow::workflow_trace
        ])
        .setup(|app| {
            let init = || -> Result<(PathBuf, rusqlite::Connection, Preferences)> {
                let root = data::resolve()?;
                let conn = db::open(&root)?;
                let p = db::preferences(&conn)?;
                Ok((root, conn, p))
            };
            let (root, conn, p) = match init() {
                Ok(v) => v,
                Err(e) => {
                    rfd::MessageDialog::new()
                        .set_title("CodePivot 无法启动")
                        .set_description(&e)
                        .show();
                    return Err(e.into());
                }
            };
            app.manage(AppState {
                root: root.clone(),
                conn: Mutex::new(conn),
                shortcut_error: Mutex::new(None),
                scenes: Default::default(),
            });
            let w = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("CodePivot / 码枢")
            .inner_size(1180.0, 780.0)
            .min_inner_size(820.0, 560.0)
            .visible(false)
            .data_directory(root.join("webview"))
            .build()?;
            let icon = Image::from_bytes(include_bytes!("../icons/icon.png"))?;
            w.set_icon(icon.clone())?;
            let open = MenuItem::with_id(app, "show", "打开 CodePivot", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出 CodePivot", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            TrayIconBuilder::with_id("main-tray")
                .icon(icon)
                .tooltip("CodePivot / 码枢")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => reveal(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(event, tauri::tray::TrayIconEvent::DoubleClick { .. }) {
                        reveal(tray.app_handle());
                    }
                })
                .build(app)?;
            let state = app.state::<AppState>();
            let error = match p.shortcut.parse::<Shortcut>() {
                Ok(key) => app
                    .global_shortcut()
                    .register(key)
                    .err()
                    .map(|_| "全局快捷键被占用，请在设置中更换".to_string()),
                Err(_) => Some("保存的快捷键格式无效，请在设置中更换".into()),
            };
            *state
                .shortcut_error
                .lock()
                .map_err(|_| "快捷键状态不可用")? = error;
            if let Ok(conn) = state.conn.lock() {
                window::restore(&w, &conn);
            }
            w.show()?;
            Ok(())
        })
        .on_window_event(|w, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if let Some(main) = w.get_webview_window("main") {
                    save_window(&main);
                }
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|handle, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                if let Some(w) = handle.get_webview_window("main") {
                    save_window(&w);
                }
            }
        }),
        Err(_) => {
            rfd::MessageDialog::new()
                .set_title("CodePivot 启动失败")
                .set_description(
                    "应用未启动，数据不会自动迁移。请检查数据目录、数据库与 WebView2。",
                )
                .show();
        }
    }
}

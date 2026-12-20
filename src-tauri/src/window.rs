use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{PhysicalPosition, PhysicalSize};
#[derive(Serialize, Deserialize)]
struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    maximized: bool,
}
pub fn save(w: &tauri::WebviewWindow, conn: &Connection) -> std::result::Result<(), String> {
    if w.is_minimized().unwrap_or(false) {
        return Ok(());
    }
    let position = w.outer_position().map_err(|_| "无法保存窗口位置")?;
    let size = w.inner_size().map_err(|_| "无法保存窗口大小")?;
    let mut value = Bounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: w.is_maximized().unwrap_or(false),
    };
    if value.maximized {
        let previous = conn
            .query_row("SELECT value FROM settings WHERE key=?1", ["window"], |r| {
                r.get::<_, String>(0)
            })
            .ok()
            .and_then(|s| serde_json::from_str::<Bounds>(&s).ok());
        value = Bounds {
            maximized: true,
            ..previous.unwrap_or(Bounds {
                x: 50,
                y: 50,
                width: 1180,
                height: 780,
                maximized: false,
            })
        };
    }
    conn.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params!["window",serde_json::to_string(&value).map_err(|_|"窗口编码失败")?]).map_err(|_|"保存窗口失败")?;
    Ok(())
}
pub fn restore(w: &tauri::WebviewWindow, conn: &Connection) {
    let raw = conn.query_row("SELECT value FROM settings WHERE key=?1", ["window"], |r| {
        r.get::<_, String>(0)
    });
    if let Ok(raw) = raw {
        if let Ok(b) = serde_json::from_str::<Bounds>(&raw) {
            if !(820..=12000).contains(&b.width) || !(560..=8000).contains(&b.height) {
                return;
            }
            if let Ok(monitors) = w.available_monitors() {
                let visible = monitors.iter().any(|m| {
                    let p = m.position();
                    let s = m.size();
                    i64::from(b.x) >= i64::from(p.x)
                        && i64::from(b.y) >= i64::from(p.y)
                        && i64::from(b.x) + 100 < i64::from(p.x) + i64::from(s.width)
                        && i64::from(b.y) + 100 < i64::from(p.y) + i64::from(s.height)
                });
                if visible {
                    let _ = w.set_size(PhysicalSize::new(b.width, b.height));
                    let _ = w.set_position(PhysicalPosition::new(b.x, b.y));
                    if b.maximized {
                        let _ = w.maximize();
                    }
                }
            }
        }
    }
}

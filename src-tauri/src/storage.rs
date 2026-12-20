use crate::{
    data::{safe_path, Result},
    verify_window,
};
use serde::Serialize;
use std::{
    fs,
    os::windows::fs::MetadataExt,
    path::Path,
    sync::atomic::{AtomicU8, Ordering::SeqCst},
    time::{Duration, Instant},
};
use tauri::{Emitter, WebviewWindow};

#[derive(Serialize)]
pub struct Disk {
    drive: String,
    total: u64,
    free: u64,
}
#[tauri::command]
pub async fn disks(window: WebviewWindow) -> Result<Vec<Disk>> {
    verify_window(&window)?;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetLogicalDrives() -> u32;
        fn GetDriveTypeW(root: *const u16) -> u32;
        fn GetDiskFreeSpaceExW(
            root: *const u16,
            available: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let mut out = vec![];
    // 只访问本地固定或可移动卷，不探测网络盘。
    let mask = unsafe { GetLogicalDrives() };
    for n in 0..26 {
        if mask & (1 << n) == 0 {
            continue;
        }
        let drive = format!("{}:\\", (b'A' + n) as char);
        let wide: Vec<_> = drive.encode_utf16().chain([0]).collect();
        let mut d = Disk {
            drive,
            total: 0,
            free: 0,
        };
        unsafe {
            if matches!(GetDriveTypeW(wide.as_ptr()), 2 | 3)
                && GetDiskFreeSpaceExW(
                    wide.as_ptr(),
                    std::ptr::null_mut(),
                    &mut d.total,
                    &mut d.free,
                ) != 0
            {
                out.push(d)
            }
        }
    }
    Ok(out)
}
#[derive(Default, Serialize, Clone)]
pub struct Entry {
    path: String,
    size: u64,
    count: u64,
}
#[derive(Default, Serialize, Clone)]
pub struct Report {
    size: u64,
    count: u64,
    skipped: u64,
    cancelled: bool,
    folders: Vec<Entry>,
    files: Vec<Entry>,
    exceptions: Vec<String>,
}
impl Report {
    fn skip(&mut self, path: &Path) {
        self.skipped += 1;
        if self.exceptions.len() < 30 {
            self.exceptions.push(path.display().to_string())
        }
    }
}
struct Walker<'a> {
    state: &'a AtomicU8,
    report: Report,
    last: Instant,
    progress: &'a dyn Fn(u64, u64, u64),
}
impl Walker<'_> {
    fn visit(&mut self, path: &Path, depth: u32) {
        let before = (self.report.size, self.report.count);
        if depth > 160 || safe_path(path).is_err() {
            self.report.skip(path);
            return;
        }
        let Ok(dir) = fs::read_dir(path) else {
            self.report.skip(path);
            return;
        };
        for entry in dir {
            while self.state.load(SeqCst) == 2 {
                std::thread::sleep(Duration::from_millis(75))
            }
            if self.state.load(SeqCst) == 3 {
                self.report.cancelled = true;
                break;
            }
            if self.last.elapsed() > Duration::from_millis(160) {
                (self.progress)(self.report.count, self.report.size, self.report.skipped);
                self.last = Instant::now()
            }
            let Ok(entry) = entry else {
                self.report.skip(path);
                continue;
            };
            let p = entry.path();
            let Ok(meta) = fs::symlink_metadata(&p) else {
                self.report.skip(&p);
                continue;
            };
            if meta.file_attributes() & 0x400 != 0 {
                self.report.skip(&p);
                continue;
            }
            if meta.is_dir() {
                self.visit(&p, depth + 1)
            } else if meta.is_file() {
                self.report.count += 1;
                self.report.size = self.report.size.saturating_add(meta.len());
                if self.report.files.len() < 20
                    || self
                        .report
                        .files
                        .last()
                        .is_some_and(|x| x.size < meta.len())
                {
                    self.report.files.push(Entry {
                        path: p.display().to_string(),
                        size: meta.len(),
                        count: 1,
                    });
                    self.report.files.sort_by_key(|x| std::cmp::Reverse(x.size));
                    self.report.files.truncate(20)
                }
            }
        }
        if (1..=2).contains(&depth) {
            self.report.folders.push(Entry {
                path: path.display().to_string(),
                size: self.report.size - before.0,
                count: self.report.count - before.1,
            });
            if self.report.folders.len() > 400 {
                self.report
                    .folders
                    .sort_by_key(|x| std::cmp::Reverse(x.size));
                self.report.folders.truncate(200)
            }
        }
    }
}
static STATE: AtomicU8 = AtomicU8::new(0);
#[tauri::command]
pub fn scan_control(window: WebviewWindow, action: String) -> Result<()> {
    verify_window(&window)?;
    let (from, to) = match action.as_str() {
        "pause" => (1, 2),
        "resume" => (2, 1),
        "cancel" => (STATE.load(SeqCst), 3),
        _ => return Err("操作无效".into()),
    };
    if from == 0 {
        return Err("扫描已结束".into());
    }
    STATE
        .compare_exchange(from, to, SeqCst, SeqCst)
        .map_err(|_| "扫描状态已更新")?;
    Ok(())
}
#[tauri::command]
pub async fn scan(window: WebviewWindow, path: String) -> Result<Report> {
    verify_window(&window)?;
    if !crate::resources::local(&path) {
        return Err("请使用本地绝对路径".into());
    }
    let root = safe_path(Path::new(&path))?;
    STATE
        .compare_exchange(0, 1, SeqCst, SeqCst)
        .map_err(|_| "已有分析任务")?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut w = Walker {
            state: &STATE,
            report: Report::default(),
            last: Instant::now(),
            progress: &|count, size, skipped| {
                let _ = window.emit("scan-progress", (count, size, skipped));
            },
        };
        w.visit(&root, 0);
        w.report.folders.sort_by_key(|x| std::cmp::Reverse(x.size));
        w.report.folders.truncate(200);
        w.report
    })
    .await;
    STATE.store(0, SeqCst);
    result.map_err(|_| "扫描中断".into())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn size_and_cancel() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("中文 文件夹");
        fs::create_dir(&p).unwrap();
        fs::write(p.join("fake.txt"), b"1234").unwrap();
        for state in [1, 3] {
            let atomic = AtomicU8::new(state);
            let mut walker = Walker {
                report: Report::default(),
                progress: &|_, _, _| {},
                state: &atomic,
                last: Instant::now(),
            };
            walker.visit(dir.path(), 0);
            if state == 3 {
                assert!(walker.report.cancelled);
                assert_eq!(walker.report.count, 0)
            } else {
                assert_eq!(walker.report.size, 4);
                assert_eq!(walker.report.folders[0].count, 1)
            }
        }
    }
    #[test]
    fn junction() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("dummy"), b"safe").unwrap();
        let link = root.path().join("test-junction");
        let status=std::process::Command::new("powershell.exe").args(["-NoProfile","-NonInteractive","-Command","New-Item -ItemType Junction -Path $env:CP_LINK -Target $env:CP_DEST -ErrorAction Stop | Out-Null"]).env("CP_LINK",&link).env("CP_DEST",outside.path()).status().unwrap();
        assert!(status.success());
        assert!(safe_path(&link).is_err());
        let mut walker = Walker {
            report: Report::default(),
            progress: &|_, _, _| {},
            state: &AtomicU8::new(1),
            last: Instant::now(),
        };
        walker.visit(root.path(), 0);
        assert_eq!(walker.report.count, 0);
        assert_eq!(walker.report.skipped, 1);
    }
}

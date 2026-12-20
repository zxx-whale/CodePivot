use crate::{
    data::{safe_path, Result},
    verify_window, AppState,
};
use serde::Serialize;
use std::{
    fs::{self, Metadata},
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering::SeqCst},
        Mutex,
    },
    time::UNIX_EPOCH,
};
use tauri::{State, WebviewWindow};
#[derive(Clone, Serialize, Debug, PartialEq)]
pub struct Candidate {
    name: String,
    size: u64,
    #[serde(skip)]
    stamp: u64,
    #[serde(skip)]
    created: u64,
}
#[derive(Clone, Serialize)]
pub struct Plan {
    id: String,
    root: String,
    files: Vec<Candidate>,
    skipped: Vec<String>,
}
static PLAN: Mutex<Option<Plan>> = Mutex::new(None);
static CANCEL: AtomicBool = AtomicBool::new(false);
fn candidate(name: &str, m: &Metadata) -> Option<Candidate> {
    let suffix = name.strip_prefix("codepivot-")?.strip_suffix(".tmp")?;
    if suffix.len() != 32
        || !suffix.bytes().all(|b| b.is_ascii_hexdigit())
        || !m.is_file()
        || m.file_attributes() & 0x4401 != 0
        || m.modified().ok()?.elapsed().ok()?.as_secs() < 604800
    {
        return None;
    }
    Some(Candidate {
        name: name.to_owned(),
        size: m.len(),
        stamp: m.last_write_time(),
        created: m.creation_time(),
    })
}
fn plan(root: &Path) -> Result<Plan> {
    let dir = safe_path(&root.join("temp"))?;
    let mut p = Plan {
        id: format!(
            "cp-temp-v1-{}",
            UNIX_EPOCH.elapsed().unwrap_or_default().as_nanos()
        ),
        root: dir.display().to_string(),
        files: vec![],
        skipped: vec![],
    };
    for entry in fs::read_dir(dir).map_err(|_| "无法读取临时目录")? {
        let e = entry.map_err(|_| "读取临时项失败")?;
        let name = e.file_name().to_string_lossy().to_string();
        if let Some(item) = fs::symlink_metadata(e.path())
            .ok()
            .and_then(|m| candidate(&name, &m))
        {
            p.files.push(item)
        } else {
            p.skipped.push(name)
        }
    }
    Ok(p)
}
#[tauri::command]
pub fn dry_run(window: WebviewWindow, state: State<'_, AppState>) -> Result<Plan> {
    verify_window(&window)?;
    let p = plan(&state.root)?;
    *PLAN.lock().map_err(|_| "清单不可用")? = Some(p.clone());
    Ok(p)
}
fn apply_one(root: &Path, item: &Candidate) -> bool {
    let Ok(dir) = safe_path(&root.join("temp")) else {
        return false;
    };
    let path = dir.join(&item.name);
    if !fs::symlink_metadata(&path).is_ok_and(|m| candidate(&item.name, &m).as_ref() == Some(item))
    {
        return false;
    }
    let Ok(file) = fs::OpenOptions::new()
        .access_mode(0x10080)
        .custom_flags(0x00200000)
        .share_mode(0)
        .open(&path)
    else {
        return false;
    };
    if !file
        .metadata()
        .is_ok_and(|m| candidate(&item.name, &m).as_ref() == Some(item))
    {
        return false;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn SetFileInformationByHandle(
            h: *mut std::ffi::c_void,
            class: i32,
            buf: *const i32,
            len: u32,
        ) -> i32;
    }
    // FileDispositionInfo 作用于重新校验且独占打开的同一个句柄。
    unsafe { SetFileInformationByHandle(file.as_raw_handle(), 4, &1, 4) != 0 }
}
#[tauri::command]
pub fn cancel_clean(window: WebviewWindow) -> Result<()> {
    verify_window(&window)?;
    CANCEL.store(true, SeqCst);
    Ok(())
}
#[tauri::command]
pub async fn clean_temp(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<String> {
    verify_window(&window)?;
    let p = PLAN
        .lock()
        .map_err(|_| "清单不可用")?
        .take()
        .filter(|p| p.id == id)
        .ok_or("清单过期，请重新预演")?;
    let details = p
        .files
        .iter()
        .map(|x| format!("{}  {} 字节", x.name, x.size))
        .collect::<Vec<_>>()
        .join("\n");
    let confirm = rfd::AsyncMessageDialog::new()
        .set_title("永久删除码枢临时文件")
        .set_description(format!("{}\n{}\n操作不可撤销。", p.root, details))
        .set_buttons(rfd::MessageButtons::YesNo)
        .set_level(rfd::MessageLevel::Warning)
        .show()
        .await;
    if !matches!(confirm, rfd::MessageDialogResult::Yes) {
        return Ok("已取消，未删除文件".into());
    }
    let root = state.root.clone();
    CANCEL.store(false, SeqCst);
    tauri::async_runtime::spawn_blocking(move || {
        let mut n = 0;
        let mut bytes = 0;
        let log = safe_path(&root.join("logs"))?.join(format!("{}.log", p.id));
        use std::io::Write;
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(log)
            .map_err(|_| "无法新建审计日志，未执行")?;
        for item in &p.files {
            if CANCEL.load(SeqCst) {
                break;
            }
            let ok = apply_one(&root, item);
            if ok {
                n += 1;
                bytes += item.size
            }
            writeln!(
                f,
                "{} {} {}",
                item.name,
                item.size,
                if ok { "removed" } else { "skipped" }
            )
            .map_err(|_| "日志写入中断，已停止")?;
        }
        Ok(format!(
            "已删除 {n} 项（逻辑大小 {bytes} 字节），未处理 {} 项",
            p.files.len() - n
        ))
    })
    .await
    .map_err(|_| "清理中断")?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn approved_only() {
        let d = tempfile::tempdir().unwrap();
        let root = crate::data::prepare(d.path()).unwrap();
        let file = root.join("temp/codepivot-0123456789abcdef0123456789abcdef.tmp");
        fs::write(&file, b"dummy").unwrap();
        fs::write(root.join("temp/config.yaml"), b"dummy").unwrap();
        assert!(plan(&root).unwrap().files.is_empty());
        let handle = fs::File::options().write(true).open(&file).unwrap();
        handle
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(700000))
            .unwrap();
        let p = plan(&root).unwrap();
        assert_eq!(p.files.len(), 1);
        assert_eq!(p.skipped.len(), 1);
        assert!(file.exists());
        assert!(!apply_one(&root, &p.files[0]));
        drop(handle);
        fs::write(&file, b"changed").unwrap();
        assert!(!apply_one(&root, &p.files[0]));
        assert!(file.exists());
        fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(700000))
            .unwrap();
        let p = plan(&root).unwrap();
        assert!(apply_one(&root, &p.files[0]));
        assert!(!file.exists());
        assert!(root.join("temp/config.yaml").exists());
    }
}

use crate::{data::Result, verify_window, AppState};
use rusqlite::params;
use std::ptr::{null, null_mut};
use tauri::{State, WebviewWindow};
#[repr(C)]
struct Blob {
    len: u32,
    ptr: *mut u8,
}
#[link(name = "crypt32")]
extern "system" {
    fn CryptProtectData(
        input: *const Blob,
        desc: *const u16,
        extra: *const Blob,
        reserved: usize,
        prompt: usize,
        flags: u32,
        out: *mut Blob,
    ) -> i32;
    fn CryptUnprotectData(
        input: *const Blob,
        desc: usize,
        extra: *const Blob,
        reserved: usize,
        prompt: usize,
        flags: u32,
        out: *mut Blob,
    ) -> i32;
}
#[link(name = "kernel32")]
extern "system" {
    fn LocalFree(data: *mut u8) -> usize;
    fn GlobalAlloc(flags: u32, size: usize) -> usize;
    fn GlobalLock(handle: usize) -> *mut u16;
    fn GlobalUnlock(handle: usize) -> i32;
    fn GlobalFree(handle: usize) -> usize;
}
#[link(name = "user32")]
extern "system" {
    fn OpenClipboard(hwnd: isize) -> i32;
    fn EmptyClipboard() -> i32;
    fn CloseClipboard() -> i32;
    fn SetClipboardData(format: u32, handle: usize) -> usize;
    fn GetClipboardSequenceNumber() -> u32;
}
fn crypt(bytes: &[u8], protect: bool) -> Result<Vec<u8>> {
    let input = Blob {
        len: bytes.len().try_into().map_err(|_| "内容过长")?,
        ptr: bytes.as_ptr().cast_mut(),
    };
    let mut out = Blob {
        len: 0,
        ptr: null_mut(),
    };
    // DPAPI 使用当前用户上下文。仅使用系统分配的返回缓冲区，复制后擦除并释放。
    unsafe {
        let ok = if protect {
            CryptProtectData(&input, null(), null(), 0, 0, 1, &mut out)
        } else {
            CryptUnprotectData(&input, 0, null(), 0, 0, 1, &mut out)
        };
        if ok == 0 || out.ptr.is_null() {
            return Err("DPAPI 操作失败，检查 Windows 用户身份".into());
        }
        let buf = std::slice::from_raw_parts_mut(out.ptr, out.len as usize);
        let value = buf.to_vec();
        for b in buf {
            std::ptr::write_volatile(b, 0)
        }
        LocalFree(out.ptr);
        Ok(value)
    }
}
fn copy(hwnd: isize, value: &str) -> Result<()> {
    let mut wide: Vec<_> = value.encode_utf16().chain([0]).collect();
    // CF_UNICODETEXT 使用可移动内存。成功后所有权转交系统。
    let seq = unsafe {
        let h = GlobalAlloc(2, wide.len() * 2);
        if h == 0 {
            return Err("分配内存失败".into());
        }
        let p = GlobalLock(h);
        if p.is_null() {
            GlobalFree(h);
            return Err("复制失败".into());
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr(), p, wide.len());
        wide.fill(0);
        GlobalUnlock(h);
        if OpenClipboard(hwnd) == 0 {
            GlobalFree(h);
            return Err("剪贴板忙".into());
        }
        let ok = EmptyClipboard() != 0 && SetClipboardData(13, h) != 0;
        let n = GetClipboardSequenceNumber();
        CloseClipboard();
        if !ok {
            GlobalFree(h);
            return Err("复制失败".into());
        }
        n
    };
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(25));
        for _ in 0..15 {
            // 在独占打开后验证序号，避免清除用户之后复制的内容。
            unsafe {
                if OpenClipboard(0) != 0 {
                    if seq != 0 && seq == GetClipboardSequenceNumber() {
                        EmptyClipboard();
                    }
                    CloseClipboard();
                    break;
                }
            }
            std::thread::sleep(std::time::Duration::from_millis(100))
        }
    });
    Ok(())
}
#[tauri::command]
pub fn entries(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<(i64, String, String)>> {
    verify_window(&window)?;
    let c = state.conn.lock().map_err(|_| "数据库忙")?;
    let mut s = c
        .prepare("SELECT id,name,kind FROM entries ORDER BY id DESC")
        .map_err(|_| "读取失败")?;
    let rows = s
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|_| "读取失败")?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(|_| "列表异常".into())
}
#[tauri::command]
pub fn add_entry(
    window: WebviewWindow,
    state: State<'_, AppState>,
    name: String,
    kind: String,
    value: String,
) -> Result<()> {
    verify_window(&window)?;
    if name.trim().is_empty()
        || name.len() > 160
        || value.is_empty()
        || value.len() > 65536
        || value.contains('\0')
    {
        return Err("请检查名称和内容".into());
    }
    let bytes = match kind.as_str() {
        "secret" => crypt(value.as_bytes(), true)?,
        "snippet" => value.into_bytes(),
        "workspace" => {
            let ids: Vec<i64> = serde_json::from_str(&value).map_err(|_| "工作区格式无效")?;
            if ids.is_empty() || ids.len() > 30 {
                return Err("请选择 1 至 30 个入口".into());
            }
            value.into_bytes()
        }
        _ => return Err("类型错误".into()),
    };
    state
        .conn
        .lock()
        .map_err(|_| "数据库忙")?
        .execute(
            "INSERT INTO entries(name,kind,payload) VALUES(?1,?2,?3)",
            params![name, kind, bytes],
        )
        .map_err(|_| "保存失败")?;
    Ok(())
}
#[tauri::command]
pub fn entry_action(
    window: WebviewWindow,
    state: State<'_, AppState>,
    id: i64,
    action: String,
) -> Result<String> {
    verify_window(&window)?;
    let c = state.conn.lock().map_err(|_| "数据库忙")?;
    if action == "remove" {
        c.execute("DELETE FROM entries WHERE id=?1", [id])
            .map_err(|_| "移除失败")?;
        return Ok(String::new());
    }
    let (kind, bytes): (String, Vec<u8>) = c
        .query_row(
            "SELECT kind,payload FROM entries WHERE id=?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|_| "记录不存在")?;
    drop(c);
    if kind == "secret" && !["reveal", "copy"].contains(&action.as_str()) {
        return Err("请明确选择显示或复制".into());
    }
    let decoded = if kind == "secret" {
        crypt(&bytes, false)?
    } else {
        bytes
    };
    let value = String::from_utf8(decoded).map_err(|_| "编码异常")?;
    if action == "copy" {
        copy(window.hwnd().map_err(|_| "窗口不可用")?.0 as isize, &value)?;
        return Ok(String::new());
    }
    Ok(value)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dpapi_round_trip() {
        let fake = b"unit-test-only-placeholder";
        let blob = crypt(fake, true).unwrap();
        assert!(!blob.windows(fake.len()).any(|x| x == fake));
        assert_eq!(crypt(&blob, false).unwrap(), fake);
    }
}

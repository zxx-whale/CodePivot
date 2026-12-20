use crate::{data::Result, resources::local, verify_window};
use serde::Serialize;
use std::ffi::c_void;
use tauri::WebviewWindow;

#[derive(Serialize)]
pub struct IconPixels {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}
#[repr(C)]
struct FileInfo {
    icon: isize,
    index: i32,
    attributes: u32,
    name: [u16; 260],
    kind: [u16; 80],
}
#[repr(C)]
struct Guid {
    a: u32,
    b: u16,
    c: u16,
    d: [u8; 8],
}
#[link(name = "ole32")]
extern "system" {
    fn CoInitializeEx(reserved: *mut c_void, mode: u32) -> i32;
    fn CoUninitialize();
    fn CoCreateInstance(
        class: *const Guid,
        outer: *mut c_void,
        context: u32,
        interface: *const Guid,
        result: *mut *mut c_void,
    ) -> i32;
}
struct ComApartment;
impl ComApartment {
    fn new() -> Option<Self> {
        if unsafe { CoInitializeEx(std::ptr::null_mut(), 2) } >= 0 {
            Some(Self)
        } else {
            None
        }
    }
}
impl Drop for ComApartment {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}
struct ComObject(*mut c_void);
impl ComObject {
    unsafe fn method(&self, index: usize) -> *const c_void {
        *(*(self.0 as *const *const *const c_void)).add(index)
    }
}
impl Drop for ComObject {
    fn drop(&mut self) {
        unsafe {
            let release: unsafe extern "system" fn(*mut c_void) -> u32 =
                std::mem::transmute(self.method(2));
            release(self.0);
        }
    }
}
// 只加载快捷方式并读取原始本地路径，不调用 Resolve，也不访问网络目标或远程图标。
fn shortcut_icon(path: &str) -> Option<String> {
    const CLASS: Guid = Guid {
        a: 0x00021401,
        b: 0,
        c: 0,
        d: [0xc0, 0, 0, 0, 0, 0, 0, 0x46],
    };
    const LINK: Guid = Guid {
        a: 0x000214f9,
        b: 0,
        c: 0,
        d: [0xc0, 0, 0, 0, 0, 0, 0, 0x46],
    };
    const FILE: Guid = Guid {
        a: 0x0000010b,
        b: 0,
        c: 0,
        d: [0xc0, 0, 0, 0, 0, 0, 0, 0x46],
    };
    let mut pointer = std::ptr::null_mut();
    unsafe {
        if CoCreateInstance(&CLASS, std::ptr::null_mut(), 1, &LINK, &mut pointer) < 0
            || pointer.is_null()
        {
            return None;
        }
        let link = ComObject(pointer);
        let query: unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32 =
            std::mem::transmute(link.method(0));
        let mut pointer = std::ptr::null_mut();
        if query(link.0, &FILE, &mut pointer) < 0 || pointer.is_null() {
            return None;
        }
        let file = ComObject(pointer);
        let load: unsafe extern "system" fn(*mut c_void, *const u16, u32) -> i32 =
            std::mem::transmute(file.method(5));
        let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
        if load(file.0, wide.as_ptr(), 0) < 0 {
            return None;
        }
        let mut text = vec![0u16; 32768];
        let mut icon_index = 0;
        let get_icon: unsafe extern "system" fn(*mut c_void, *mut u16, i32, *mut i32) -> i32 =
            std::mem::transmute(link.method(16));
        if get_icon(
            link.0,
            text.as_mut_ptr(),
            text.len() as i32,
            &mut icon_index,
        ) >= 0
        {
            let value = String::from_utf16_lossy(
                &text[..text.iter().position(|c| *c == 0).unwrap_or(text.len())],
            );
            if local(&value) && std::path::Path::new(&value).is_file() {
                return Some(value);
            }
        }
        text.fill(0);
        let get_path: unsafe extern "system" fn(
            *mut c_void,
            *mut u16,
            i32,
            *mut c_void,
            u32,
        ) -> i32 = std::mem::transmute(link.method(3));
        if get_path(
            link.0,
            text.as_mut_ptr(),
            text.len() as i32,
            std::ptr::null_mut(),
            4,
        ) < 0
        {
            return None;
        }
        let value = String::from_utf16_lossy(
            &text[..text.iter().position(|c| *c == 0).unwrap_or(text.len())],
        );
        if local(&value) {
            Some(value)
        } else {
            None
        }
    }
}
#[repr(C)]
struct BitmapInfo {
    size: u32,
    width: i32,
    height: i32,
    planes: u16,
    bits: u16,
    compression: u32,
    image_size: u32,
    x: i32,
    y: i32,
    used: u32,
    important: u32,
    colors: [u32; 1],
}
#[link(name = "shell32")]
extern "system" {
    fn SHGetFileInfoW(
        path: *const u16,
        attributes: u32,
        info: *mut FileInfo,
        size: u32,
        flags: u32,
    ) -> usize;
}
#[link(name = "user32")]
extern "system" {
    fn DestroyIcon(icon: isize) -> i32;
    fn DrawIconEx(
        dc: isize,
        x: i32,
        y: i32,
        icon: isize,
        width: i32,
        height: i32,
        step: u32,
        brush: isize,
        flags: u32,
    ) -> i32;
}
#[link(name = "gdi32")]
extern "system" {
    fn CreateCompatibleDC(dc: isize) -> isize;
    fn CreateDIBSection(
        dc: isize,
        info: *const BitmapInfo,
        usage: u32,
        pixels: *mut *mut c_void,
        section: isize,
        offset: u32,
    ) -> isize;
    fn SelectObject(dc: isize, object: isize) -> isize;
    fn DeleteObject(object: isize) -> i32;
    fn DeleteDC(dc: isize) -> i32;
}
fn extract(path: &str) -> Option<IconPixels> {
    if !local(path) || !std::path::Path::new(path).is_file() {
        return None;
    }
    let _apartment = ComApartment::new()?;
    let resolved;
    let path = if path.to_ascii_lowercase().ends_with(".lnk") {
        resolved = shortcut_icon(path)?;
        resolved.as_str()
    } else {
        path
    };
    let ext = std::path::Path::new(path)
        .extension()?
        .to_str()?
        .to_ascii_lowercase();
    if !["exe", "dll", "ico"].contains(&ext.as_str()) {
        return None;
    }
    let wide: Vec<u16> = path.encode_utf16().chain([0]).collect();
    // Windows Shell 只读取本地目标图标，不执行程序。所有 GDI 句柄在返回前释放。
    unsafe {
        let mut file: FileInfo = std::mem::zeroed();
        if SHGetFileInfoW(
            wide.as_ptr(),
            0,
            &mut file,
            std::mem::size_of::<FileInfo>() as u32,
            0x100,
        ) == 0
            || file.icon == 0
        {
            return None;
        }
        let dc = CreateCompatibleDC(0);
        if dc == 0 {
            DestroyIcon(file.icon);
            return None;
        }
        let info = BitmapInfo {
            size: 40,
            width: 32,
            height: -32,
            planes: 1,
            bits: 32,
            compression: 0,
            image_size: 4096,
            x: 0,
            y: 0,
            used: 0,
            important: 0,
            colors: [0],
        };
        let mut pointer = std::ptr::null_mut();
        let bitmap = CreateDIBSection(dc, &info, 0, &mut pointer, 0, 0);
        if bitmap == 0 || pointer.is_null() {
            if bitmap != 0 {
                DeleteObject(bitmap);
            }
            DeleteDC(dc);
            DestroyIcon(file.icon);
            return None;
        }
        let previous = SelectObject(dc, bitmap);
        std::ptr::write_bytes(pointer.cast::<u8>(), 0, 4096);
        let ok = DrawIconEx(dc, 0, 0, file.icon, 32, 32, 0, 0, 3) != 0;
        let mut rgba = std::slice::from_raw_parts(pointer.cast::<u8>(), 4096).to_vec();
        SelectObject(dc, previous);
        DeleteObject(bitmap);
        DeleteDC(dc);
        DestroyIcon(file.icon);
        if !ok {
            return None;
        }
        let alpha = rgba.as_chunks::<4>().0.iter().any(|p| p[3] != 0);
        for pixel in rgba.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
            if !alpha {
                pixel[3] = 255;
            } else if pixel[3] > 0 {
                // GDI 返回预乘 Alpha，Canvas 使用普通 RGBA。
                for i in 0..3 {
                    pixel[i] = ((u32::from(pixel[i]) * 255 / u32::from(pixel[3])).min(255)) as u8;
                }
            }
        }
        Some(IconPixels {
            width: 32,
            height: 32,
            rgba,
        })
    }
}
#[tauri::command]
pub async fn resource_icon(window: WebviewWindow, path: String) -> Result<Option<IconPixels>> {
    verify_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || extract(&path))
        .await
        .map_err(|_| "图标读取中断".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_icon_is_optional() {
        assert!(extract(r"F:\missing\没有程序.exe").is_none());
        assert!(extract("https://example.org/icon").is_none());
    }
    #[test]
    fn local_executable_and_shortcut_have_icons() {
        let directory = tempfile::tempdir().unwrap();
        let target = std::path::Path::new(&std::env::var("SystemRoot").unwrap())
            .join("System32")
            .join("notepad.exe");
        let link = directory.path().join("中文 快捷方式.lnk");
        let command = format!("$shell=New-Object -ComObject WScript.Shell; $link=$shell.CreateShortcut('{}'); $link.TargetPath='{}'; $link.Save()", link.display(),target.display());
        let status = std::process::Command::new("powershell")
            .args(["-NoProfile", "-Command", &command])
            .status()
            .unwrap();
        assert!(status.success());
        assert!(extract(target.to_str().unwrap()).is_some());
        assert!(
            extract(link.to_str().unwrap()).is_some(),
            "快捷方式图标读取失败"
        );
    }
}

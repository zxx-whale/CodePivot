//! 仅通过公开 Win32 API 读取窗口元数据和调整窗口。句柄不跨 IPC、不落盘。
use crate::data::Result;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}
impl Rect {
    pub fn valid(&self) -> bool {
        self.x.abs_diff(0) <= 100_000
            && self.y.abs_diff(0) <= 100_000
            && (1..=32_768).contains(&self.width)
            && (1..=32_768).contains(&self.height)
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Monitor {
    pub name: String,
    pub work: Rect,
    pub dpi: u32,
    pub primary: bool,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Layout {
    pub rect: Rect,
    pub monitor: Monitor,
    pub maximized: bool,
}
impl Layout {
    pub fn valid(&self) -> bool {
        self.rect.valid()
            && self.monitor.work.valid()
            && (48..=960).contains(&self.monitor.dpi)
            && self.monitor.name.len() <= 256
            && !self.monitor.name.contains('\0')
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    /// 句柄仅供 Rust 当次枚举、可靠匹配和移动使用。
    #[serde(skip)]
    pub handle: usize,
    #[serde(skip)]
    pub pid: u32,
    pub key: String,
    pub exe: String,
    pub title: String,
    pub layout: Layout,
    pub unsupported: Option<String>,
}
pub fn eligible(
    own: bool,
    visible: bool,
    minimized: bool,
    tool: bool,
    title: &str,
    class: &str,
) -> bool {
    !own && visible
        && !minimized
        && !tool
        && !title.trim().is_empty()
        && ![
            "Progman",
            "WorkerW",
            "Shell_TrayWnd",
            "Shell_SecondaryTrayWnd",
            "Windows.UI.Core.CoreWindow",
            "ApplicationFrameWindow",
            "MultitaskingViewFrame",
            "XamlExplorerHostIslandWindow",
            "TaskManagerWindow",
        ]
        .contains(&class)
}
pub enum Match {
    Missing,
    Unique(usize),
    Ambiguous,
}
pub fn matching(windows: &[Candidate], exe: &str, title: &str, excluded: &[usize]) -> Match {
    let all: Vec<_> = windows
        .iter()
        .filter(|w| {
            w.unsupported.is_none()
                && w.exe.eq_ignore_ascii_case(exe)
                && !excluded.contains(&w.handle)
        })
        .collect();
    let exact: Vec<_> = all
        .iter()
        .filter(|w| !title.is_empty() && w.title == title)
        .collect();
    if !title.is_empty() && exact.is_empty() && !all.is_empty() {
        // 标题变化时无法证明它是原文档，保守报告歧义，避免移动其他文档或重复启动。
        return Match::Ambiguous;
    }
    let candidates: Vec<_> = if exact.is_empty() {
        all.iter().collect()
    } else {
        exact
    };
    match candidates.as_slice() {
        [] => Match::Missing,
        [w] => Match::Unique(w.handle),
        _ => Match::Ambiguous,
    }
}
/// 相对于旧工作区的比例同时映射位置与尺寸，再限制到当前工作区。
pub fn mapped(layout: &Layout, monitors: &[Monitor]) -> Result<Rect> {
    if !layout.valid() {
        return Err("窗口布局无效".into());
    }
    let monitor = monitors
        .iter()
        .find(|m| m.name == layout.monitor.name)
        .or_else(|| monitors.iter().find(|m| m.primary))
        .or_else(|| monitors.first())
        .ok_or("没有可用显示器")?;
    let old = &layout.monitor.work;
    let work = &monitor.work;
    if !work.valid() {
        return Err("显示器工作区无效".into());
    }
    let sx = f64::from(work.width) / f64::from(old.width);
    let sy = f64::from(work.height) / f64::from(old.height);
    let width =
        ((f64::from(layout.rect.width) * sx).round() as i32).clamp(160.min(work.width), work.width);
    let height = ((f64::from(layout.rect.height) * sy).round() as i32)
        .clamp(100.min(work.height), work.height);
    Ok(Rect {
        x: (work.x + (f64::from(layout.rect.x - old.x) * sx).round() as i32)
            .clamp(work.x, work.x + work.width - width),
        y: (work.y + (f64::from(layout.rect.y - old.y) * sy).round() as i32)
            .clamp(work.y, work.y + work.height - height),
        width,
        height,
    })
}

#[cfg(windows)]
mod native {
    use super::*;
    use std::{ffi::c_void, mem::size_of};
    type Handle = *mut c_void;
    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct RawRect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Point {
        x: i32,
        y: i32,
    }
    #[repr(C)]
    #[derive(Default)]
    struct Placement {
        length: u32,
        flags: u32,
        show: u32,
        min: Point,
        max: Point,
        normal: RawRect,
    }
    #[repr(C)]
    struct MonitorInfo {
        size: u32,
        monitor: RawRect,
        work: RawRect,
        flags: u32,
        device: [u16; 32],
    }
    #[link(name = "user32")]
    unsafe extern "system" {
        fn EnumWindows(
            callback: unsafe extern "system" fn(Handle, isize) -> i32,
            data: isize,
        ) -> i32;
        fn EnumDisplayMonitors(
            dc: Handle,
            clip: *const RawRect,
            callback: unsafe extern "system" fn(Handle, Handle, *mut RawRect, isize) -> i32,
            data: isize,
        ) -> i32;
        fn GetMonitorInfoW(monitor: Handle, info: *mut MonitorInfo) -> i32;
        fn MonitorFromWindow(window: Handle, flags: u32) -> Handle;
        fn GetWindowThreadProcessId(window: Handle, pid: *mut u32) -> u32;
        fn IsWindowVisible(window: Handle) -> i32;
        fn IsIconic(window: Handle) -> i32;
        fn IsZoomed(window: Handle) -> i32;
        fn GetWindowLongPtrW(window: Handle, index: i32) -> isize;
        fn GetWindowTextW(window: Handle, text: *mut u16, max: i32) -> i32;
        fn GetClassNameW(window: Handle, text: *mut u16, max: i32) -> i32;
        fn GetWindowPlacement(window: Handle, placement: *mut Placement) -> i32;
        fn GetWindowRect(window: Handle, rect: *mut RawRect) -> i32;
        fn GetDpiForWindow(window: Handle) -> u32;
        fn ShowWindowAsync(window: Handle, show: i32) -> i32;
        fn SetWindowPos(
            window: Handle,
            after: Handle,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            flags: u32,
        ) -> i32;
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> Handle;
        fn QueryFullProcessImageNameW(
            process: Handle,
            flags: u32,
            path: *mut u16,
            size: *mut u32,
        ) -> i32;
        fn CloseHandle(handle: Handle) -> i32;
    }
    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmGetWindowAttribute(window: Handle, attr: u32, value: *mut u32, size: u32) -> i32;
    }
    #[link(name = "shcore")]
    unsafe extern "system" {
        fn GetDpiForMonitor(monitor: Handle, kind: i32, x: *mut u32, y: *mut u32) -> i32;
    }
    fn rect(r: RawRect) -> Rect {
        Rect {
            x: r.left,
            y: r.top,
            width: r.right - r.left,
            height: r.bottom - r.top,
        }
    }
    fn monitor(handle: Handle) -> Option<Monitor> {
        let mut info = MonitorInfo {
            size: size_of::<MonitorInfo>() as u32,
            monitor: RawRect::default(),
            work: RawRect::default(),
            flags: 0,
            device: [0; 32],
        };
        // SAFETY: 系统句柄由枚举产生，输出缓冲区结构与 Win32 ABI 一致。
        unsafe {
            if GetMonitorInfoW(handle, &mut info) == 0 {
                return None;
            }
            let (mut x, mut y) = (96, 96);
            let _ = GetDpiForMonitor(handle, 0, &mut x, &mut y);
            Some(Monitor {
                name: String::from_utf16_lossy(
                    &info.device[..info.device.iter().position(|c| *c == 0).unwrap_or(32)],
                ),
                work: rect(info.work),
                dpi: x.clamp(48, 960),
                primary: info.flags & 1 != 0,
            })
        }
    }
    unsafe extern "system" fn monitor_callback(
        h: Handle,
        _: Handle,
        _: *mut RawRect,
        data: isize,
    ) -> i32 {
        if let Some(m) = monitor(h) {
            // SAFETY: data 是同步 EnumDisplayMonitors 调用期间的独占 Vec 指针。
            unsafe {
                (&mut *(data as *mut Vec<Monitor>)).push(m);
            }
        }
        1
    }
    pub fn monitors() -> Result<Vec<Monitor>> {
        let mut result: Vec<Monitor> = vec![];
        // SAFETY: 回调仅在同步调用期间使用 result。
        if unsafe {
            EnumDisplayMonitors(
                std::ptr::null_mut(),
                std::ptr::null(),
                monitor_callback,
                &mut result as *mut _ as isize,
            )
        } == 0
        {
            return Err("无法读取显示器工作区".into());
        }
        Ok(result)
    }
    unsafe extern "system" fn callback(h: Handle, data: isize) -> i32 {
        // SAFETY: 所有调用使用系统枚举的有效 HWND 和固定长度缓冲区，句柄只在本模块使用。
        unsafe {
            let mut pid = 0;
            GetWindowThreadProcessId(h, &mut pid);
            if pid == std::process::id() || IsWindowVisible(h) == 0 || IsIconic(h) != 0 {
                return 1;
            }
            let mut title = [0u16; 2048];
            let n = GetWindowTextW(h, title.as_mut_ptr(), 2048).max(0) as usize;
            let title = String::from_utf16_lossy(&title[..n]);
            let mut class = [0u16; 256];
            let n = GetClassNameW(h, class.as_mut_ptr(), 256).max(0) as usize;
            let class = String::from_utf16_lossy(&class[..n]);
            let exstyle = GetWindowLongPtrW(h, -20);
            if !eligible(false, true, false, exstyle & 0x80 != 0, &title, &class) {
                return 1;
            }
            let mut cloaked = 0;
            if DwmGetWindowAttribute(h, 14, &mut cloaked, 4) == 0 && cloaked != 0 {
                return 1;
            }
            let mut placement = Placement {
                length: size_of::<Placement>() as u32,
                ..Default::default()
            };
            if GetWindowPlacement(h, &mut placement) == 0 {
                return 1;
            }
            let Some(mut monitor) = monitor(MonitorFromWindow(h, 2)) else {
                return 1;
            };
            let dpi = GetDpiForWindow(h);
            if dpi != 0 {
                monitor.dpi = dpi;
            }
            let mut normal = rect(placement.normal);
            // WINDOWPLACEMENT 使用工作区坐标。转换为屏幕坐标，与 SetWindowPos 对应。
            let mut info = MonitorInfo {
                size: size_of::<MonitorInfo>() as u32,
                monitor: RawRect::default(),
                work: RawRect::default(),
                flags: 0,
                device: [0; 32],
            };
            if GetMonitorInfoW(MonitorFromWindow(h, 2), &mut info) != 0 {
                normal.x += info.work.left - info.monitor.left;
                normal.y += info.work.top - info.monitor.top;
            }
            let layout = Layout {
                rect: normal,
                monitor,
                maximized: IsZoomed(h) != 0,
            };
            if !layout.valid() {
                return 1;
            }
            let process = OpenProcess(0x1000, 0, pid);
            let mut path = vec![0u16; 32768];
            let mut length = path.len() as u32;
            let found = !process.is_null()
                && QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut length) != 0;
            if !process.is_null() {
                CloseHandle(process);
            }
            let exe = if found {
                String::from_utf16_lossy(&path[..length as usize])
            } else {
                String::new()
            };
            let unsupported = if !found {
                Some("不支持，无法获取程序路径或权限不足".into())
            } else if !crate::resources::exe(&exe) {
                Some("不支持，此程序受启动安全限制".into())
            } else {
                None
            };
            let list = &mut *(data as *mut Vec<Candidate>);
            if list.len() < 200 {
                list.push(Candidate {
                    handle: h as usize,
                    pid,
                    key: format!("window-{}", list.len() + 1),
                    exe,
                    title,
                    layout,
                    unsupported,
                });
            }
            1
        }
    }
    pub fn enumerate() -> Result<Vec<Candidate>> {
        let mut result: Vec<Candidate> = vec![];
        // SAFETY: result 在整个同步枚举期间存活且独占。
        if unsafe { EnumWindows(callback, &mut result as *mut _ as isize) } == 0 {
            return Err("无法枚举桌面窗口".into());
        }
        Ok(result)
    }
    pub fn arrange(window: &Candidate, layout: &Layout) -> Result<()> {
        // 移动前重新枚举，防止窗口已退出、句柄被系统复用或变成系统窗口。
        let fresh = enumerate()?
            .into_iter()
            .find(|w| {
                w.handle == window.handle
                    && w.pid == window.pid
                    && w.exe.eq_ignore_ascii_case(&window.exe)
            })
            .ok_or("窗口已关闭或不可操作")?;
        let target = mapped(layout, &monitors()?)?;
        let h = fresh.handle as Handle;
        // SAFETY: HWND 来自刚刚重新验证的枚举，坐标来自经验证的保存布局和当前显示器。
        unsafe {
            ShowWindowAsync(h, 9);
            std::thread::sleep(std::time::Duration::from_millis(80));
            if SetWindowPos(
                h,
                std::ptr::null_mut(),
                target.x,
                target.y,
                target.width,
                target.height,
                0x4000 | 0x4 | 0x10,
            ) == 0
            {
                return Err("窗口移动失败，可能权限不足或应用拒绝".into());
            }
            std::thread::sleep(std::time::Duration::from_millis(180));
            if layout.maximized {
                ShowWindowAsync(h, 3);
                std::thread::sleep(std::time::Duration::from_millis(100));
                if IsZoomed(h) == 0 {
                    return Err("应用未接受最大化操作".into());
                }
            } else {
                let mut current = RawRect::default();
                if GetWindowRect(h, &mut current) == 0 {
                    return Err("无法确认窗口位置".into());
                }
                let current = rect(current);
                if current.x.abs_diff(target.x) > 24
                    || current.y.abs_diff(target.y) > 24
                    || current.width.abs_diff(target.width) > 32
                    || current.height.abs_diff(target.height) > 32
                {
                    return Err("应用未接受保存的位置或尺寸".into());
                }
            }
        }
        Ok(())
    }
}
#[cfg(windows)]
pub use native::{arrange, enumerate, monitors};

#[cfg(test)]
mod tests {
    use super::*;
    pub fn sample() -> Layout {
        Layout {
            rect: Rect {
                x: 900,
                y: 600,
                width: 800,
                height: 500,
            },
            monitor: Monitor {
                name: "removed".into(),
                work: Rect {
                    x: 0,
                    y: 0,
                    width: 1920,
                    height: 1080,
                },
                dpi: 144,
                primary: false,
            },
            maximized: false,
        }
    }
    #[test]
    fn filters_system_own_hidden_and_tool_windows() {
        assert!(eligible(false, true, false, false, "测试", "普通窗口"));
        for class in [
            "Progman",
            "WorkerW",
            "Shell_TrayWnd",
            "Shell_SecondaryTrayWnd",
        ] {
            assert!(!eligible(false, true, false, false, "桌面", class));
        }
        assert!(!eligible(true, true, false, false, "自己", "App"));
        assert!(!eligible(false, false, false, false, "隐藏", "App"));
        assert!(!eligible(false, true, true, false, "最小化", "App"));
        assert!(!eligible(false, true, false, true, "工具", "App"));
        assert!(!eligible(false, true, false, false, " ", "App"));
    }
    #[test]
    fn maps_missing_monitor_and_clamps_negative_and_oversize() {
        let mut l = sample();
        l.rect = Rect {
            x: -8000,
            y: -8000,
            width: 30000,
            height: 30000,
        };
        let m = Monitor {
            name: "primary".into(),
            work: Rect {
                x: 0,
                y: 40,
                width: 1280,
                height: 680,
            },
            dpi: 96,
            primary: true,
        };
        assert_eq!(mapped(&l, std::slice::from_ref(&m)).unwrap(), m.work);
        assert!(mapped(&l, &[]).is_err());
        l.rect.width = 0;
        assert!(mapped(&l, &[m]).is_err());
    }
    #[test]
    fn matching_requires_unique_application_or_unique_exact_title() {
        let make = |handle, title: &str| Candidate {
            handle,
            pid: 1,
            key: "test".into(),
            exe: r"C:\test.exe".into(),
            title: title.into(),
            layout: sample(),
            unsupported: None,
        };
        let windows = vec![make(1, "A"), make(2, "B")];
        assert!(matches!(
            matching(&windows, r"C:\TEST.exe", "", &[]),
            Match::Ambiguous
        ));
        assert!(matches!(
            matching(&windows, r"C:\test.exe", "B", &[]),
            Match::Unique(2)
        ));
        assert!(matches!(
            matching(&windows, r"C:\test.exe", "B", &[1, 2]),
            Match::Missing
        ));
        let json = serde_json::to_string(&windows[0]).unwrap();
        assert!(!json.contains("handle"));
        assert!(!json.contains("pid"));
    }
}

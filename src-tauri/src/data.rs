use std::path::{Component, Path, PathBuf};

pub type Result<T> = std::result::Result<T, String>;

pub fn safe_path(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() || path.parent().is_none() {
        return Err("请选择本地磁盘中已存在的文件夹，不能选择磁盘根目录".into());
    }
    let mut current = PathBuf::new();
    for part in path.components() {
        if matches!(part, Component::ParentDir) {
            return Err("目录不能包含 ..".into());
        }
        current.push(part);
        if current.exists() {
            let meta = std::fs::symlink_metadata(&current).map_err(|_| "无法检查目录权限")?;
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err("为避免越界，数据目录不能包含符号链接或目录联接".into());
                }
            }
            if meta.file_type().is_symlink() {
                return Err("数据目录不能包含符号链接".into());
            }
        }
    }
    if !path.is_dir() {
        return Err("数据目录不存在或不可访问，请重新选择".into());
    }
    std::fs::canonicalize(path).map_err(|_| "无法解析数据目录".into())
}

pub fn prepare(path: &Path) -> Result<PathBuf> {
    let root = safe_path(path)?;
    for name in [
        "db", "indexes", "cache", "logs", "backups", "temp", "webview",
    ] {
        let child = root.join(name);
        if child.exists() {
            safe_path(&child)?;
        } else {
            std::fs::create_dir(&child)
                .map_err(|_| format!("无法创建 {name} 目录，请选择可写目录"))?;
        }
    }
    for file in [
        "codepivot.db",
        "codepivot.db-wal",
        "codepivot.db-shm",
        "codepivot.db-journal",
    ] {
        let db = root.join("db").join(file);
        if db.is_symlink() {
            return Err("拒绝数据库链接".into());
        }
        if db.exists() {
            let meta = std::fs::symlink_metadata(db).map_err(|_| "无法检查数据库")?;
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if meta.file_attributes() & 0x400 != 0 {
                    return Err("数据库不能是目录联接或符号链接".into());
                }
            }
            if !meta.is_file() || meta.file_type().is_symlink() {
                return Err("数据库路径不是普通文件".into());
            }
        }
    }
    Ok(root)
}

pub fn resolve() -> Result<PathBuf> {
    if let Some(value) = std::env::var_os("CODEPIVOT_DATA_DIR") {
        return prepare(Path::new(&value));
    }
    let exe = std::env::current_exe().map_err(|_| "无法获取安装目录")?;
    let locator = exe
        .parent()
        .ok_or("无法获取安装目录")?
        .join("codepivot-data-dir.txt");
    if locator.is_file() {
        let stored = std::fs::read_to_string(&locator).map_err(|_| "数据目录记录不可读")?;
        if let Ok(path) = prepare(Path::new(stored.trim())) {
            return Ok(path);
        }
        rfd::MessageDialog::new()
            .set_title("CodePivot 数据目录不可用")
            .set_description("原数据目录无法访问。不会自动改用其他磁盘，请重新选择。")
            .show();
    }
    let selected = rfd::FileDialog::new()
        .set_title("选择 CodePivot 数据目录（建议非 C 盘）")
        .pick_folder()
        .ok_or("已取消选择数据目录，应用未启动")?;
    let root = prepare(&selected)?;
    std::fs::write(locator, root.to_string_lossy().as_bytes())
        .map_err(|_| "安装目录不可写，无法记住数据目录。请使用当前用户可写的安装位置")?;
    Ok(root)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_relative_paths() {
        assert!(safe_path(Path::new("../private")).is_err());
    }
    #[test]
    fn prepares_only_selected_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let root = prepare(tmp.path()).unwrap();
        assert!(root.join("db").is_dir());
        assert!(root.join("webview").is_dir());
    }
    #[test]
    fn rejects_missing_directory() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(prepare(&tmp.path().join("missing")).is_err());
        assert!(!tmp.path().join("missing").exists());
    }
    #[test]
    fn rejects_parent_components() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(safe_path(&tmp.path().join("..")).is_err());
    }
}

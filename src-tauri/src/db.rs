use crate::data::Result;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub theme: String,
    pub accent: String,
    pub compact: bool,
    pub reduced_motion: bool,
    pub high_contrast: bool,
    pub shortcut: String,
    pub last_page: String,
}
impl Default for Preferences {
    fn default() -> Self {
        Self {
            theme: "system".into(),
            accent: "blue".into(),
            compact: false,
            reduced_motion: false,
            high_contrast: false,
            shortcut: "Alt+Space".into(),
            last_page: "home".into(),
        }
    }
}
pub fn validate_preferences(p: &Preferences) -> Result<()> {
    if !["system", "light", "dark"].contains(&p.theme.as_str())
        || !["blue", "green", "orange"].contains(&p.accent.as_str())
        || ![
            "home",
            "resources",
            "projects",
            "websites",
            "tools",
            "desk",
            "storage",
            "settings",
        ]
        .contains(&p.last_page.as_str())
        || p.shortcut.len() > 64
        || p.shortcut.is_empty()
    {
        return Err("设置参数不合法".into());
    }
    Ok(())
}
pub fn open(root: &Path) -> Result<Connection> {
    let mut conn = Connection::open(root.join("db/codepivot.db")).map_err(|_| "无法打开数据库")?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|_| "数据库忙等待设置失败")?;
    conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;")
        .map_err(|_| "数据库初始化失败")?;
    let version: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|_| "数据库版本读取失败")?;
    if version > 4 {
        return Err("数据库来自更新的应用版本，请使用新版 CodePivot".into());
    }
    if version == 0 {
        let tx = conn.transaction().map_err(|_| "数据库事务失败")?;
        tx.execute_batch(include_str!("../migrations/001.sql"))
            .map_err(|_| "数据库迁移失败")?;
        tx.commit().map_err(|_| "数据库事务提交失败")?;
    }
    if version > 0 && version < 4 {
        let dest = root.join("backups").join(format!(
            "before-v4-{}.db",
            std::time::UNIX_EPOCH
                .elapsed()
                .unwrap_or_default()
                .as_nanos()
        ));
        conn.execute("VACUUM INTO ?1", [dest.to_string_lossy().as_ref()])
            .map_err(|_| "升级前备份失败")?;
    }
    if version < 2 {
        conn.execute_batch(concat!(
            "BEGIN IMMEDIATE;",
            include_str!("../migrations/002.sql"),
            "COMMIT;"
        ))
        .map_err(|_| "资源数据库升级失败")?;
    }
    if version < 3 {
        conn.execute_batch(concat!(
            "BEGIN IMMEDIATE;",
            include_str!("../migrations/003.sql"),
            "COMMIT;"
        ))
        .map_err(|_| "工作区数据库升级失败")?;
    }
    if version < 4 {
        let tx = conn.transaction().map_err(|_| "网站排序迁移事务失败")?;
        tx.execute_batch(include_str!("../migrations/004.sql"))
            .map_err(|_| "网站排序迁移失败，原数据已保留")?;
        tx.commit().map_err(|_| "网站排序迁移提交失败")?;
    }
    Ok(conn)
}
pub fn preferences(conn: &Connection) -> Result<Preferences> {
    let raw = conn.query_row(
        "SELECT value FROM settings WHERE key=?1",
        ["preferences"],
        |row| row.get::<_, String>(0),
    );
    match raw {
        Ok(value) => {
            serde_json::from_str(&value).map_err(|_| "保存的设置无法读取，请从备份恢复".into())
        }
        Err(rusqlite::Error::QueryReturnedNoRows) => Ok(Preferences::default()),
        Err(_) => Err("无法读取设置".into()),
    }
}
pub fn save(conn: &Connection, p: &Preferences) -> Result<()> {
    validate_preferences(p)?;
    conn.execute("INSERT INTO settings(key,value) VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        params!["preferences", serde_json::to_string(p).map_err(|_| "设置编码失败")?])
        .map_err(|_| "设置保存失败")?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn v4_migration_preserves_payloads_and_stable_unique_order() {
        let dir = tempfile::tempdir().unwrap();
        crate::data::prepare(dir.path()).unwrap();
        let c = Connection::open(dir.path().join("db/codepivot.db")).unwrap();
        c.execute_batch(concat!(
            include_str!("../migrations/001.sql"),
            include_str!("../migrations/002.sql"),
            include_str!("../migrations/003.sql")
        ))
        .unwrap();
        let payloads = [
            r#"{"kind":"web","title":"A","createdAt":12,"sortOrder":0,"tags":"保留"}"#,
            r#"{"kind":"web","title":"B","createdAt":12,"sortOrder":0}"#,
            r#"{"kind":"web","title":"C","createdAt":5,"sortOrder":-1}"#,
            r#"{"kind":"app","title":"工具"}"#,
        ];
        for raw in payloads {
            c.execute("INSERT INTO resources(payload) VALUES(?1)", [raw])
                .unwrap();
        }
        drop(c);
        let c = open(dir.path()).unwrap();
        let ids: Vec<i64> = c
            .prepare(
                "SELECT id FROM resources WHERE website_order IS NOT NULL ORDER BY website_order",
            )
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(ids, vec![3, 2, 1]);
        for (index, raw) in payloads.iter().enumerate() {
            assert_eq!(
                &c.query_row(
                    "SELECT payload FROM resources WHERE id=?1",
                    [index + 1],
                    |r| r.get::<_, String>(0)
                )
                .unwrap(),
                raw
            );
        }
        assert_eq!(
            c.query_row(
                "SELECT COUNT(DISTINCT website_order) FROM resources",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            3
        );
        let backup = std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let b = Connection::open(backup).unwrap();
        assert_eq!(
            b.pragma_query_value(None, "user_version", |r| r.get::<_, i32>(0))
                .unwrap(),
            3
        );
        drop(c);
        let c = open(dir.path()).unwrap();
        assert_eq!(
            c.query_row(
                "SELECT website_order FROM resources WHERE id=?1",
                [3],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
    }
    #[test]
    fn failed_v4_migration_rolls_back_and_keeps_backup() {
        let dir = tempfile::tempdir().unwrap();
        crate::data::prepare(dir.path()).unwrap();
        let c = Connection::open(dir.path().join("db/codepivot.db")).unwrap();
        c.execute_batch(concat!(
            include_str!("../migrations/001.sql"),
            include_str!("../migrations/002.sql"),
            include_str!("../migrations/003.sql")
        ))
        .unwrap();
        c.execute(
            "INSERT INTO resources(payload) VALUES(?1)",
            [r#"{"kind":"web","title":"保留"}"#],
        )
        .unwrap();
        c.execute_batch("CREATE INDEX website_order_unique ON resources(id);")
            .unwrap();
        drop(c);
        assert!(open(dir.path()).is_err());
        let c = Connection::open(dir.path().join("db/codepivot.db")).unwrap();
        assert_eq!(
            c.pragma_query_value(None, "user_version", |r| r.get::<_, i32>(0))
                .unwrap(),
            3
        );
        assert_eq!(
            c.query_row("SELECT COUNT(*) FROM resources", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
        assert!(c.prepare("SELECT website_order FROM resources").is_err());
        assert_eq!(
            std::fs::read_dir(dir.path().join("backups"))
                .unwrap()
                .count(),
            1
        );
    }
    fn db() -> (tempfile::TempDir, Connection) {
        let dir = tempfile::tempdir().unwrap();
        crate::data::prepare(dir.path()).unwrap();
        let c = open(dir.path()).unwrap();
        (dir, c)
    }
    #[test]
    fn migrates_database() {
        let (_d, c) = db();
        assert_eq!(
            c.pragma_query_value(None, "user_version", |r| r.get::<_, i32>(0))
                .unwrap(),
            4
        );
        c.execute("CREATE VIRTUAL TABLE temp.test_fts USING fts5(text)", [])
            .unwrap();
    }
    #[test]
    fn persists_preferences_after_restart() {
        let (d, c) = db();
        let p = Preferences {
            theme: "dark".into(),
            ..Preferences::default()
        };
        save(&c, &p).unwrap();
        drop(c);
        assert_eq!(preferences(&open(d.path()).unwrap()).unwrap(), p);
    }
    #[test]
    fn rejects_invalid_preferences() {
        let (_d, c) = db();
        let p = Preferences {
            theme: "x'; DROP TABLE settings; --".into(),
            ..Preferences::default()
        };
        assert!(save(&c, &p).is_err());
        assert_eq!(preferences(&c).unwrap(), Preferences::default());
    }
    #[test]
    fn migration_keeps_backup() {
        let dir = tempfile::tempdir().unwrap();
        let root = crate::data::prepare(dir.path()).unwrap();
        let old = Connection::open(root.join("db/codepivot.db")).unwrap();
        old.execute_batch(include_str!("../migrations/001.sql"))
            .unwrap();
        save(&old, &Preferences::default()).unwrap();
        drop(old);
        let c = open(&root).unwrap();
        assert_eq!(preferences(&c).unwrap(), Preferences::default());
        let backup = std::fs::read_dir(root.join("backups"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        let b = Connection::open(backup).unwrap();
        assert_eq!(
            b.pragma_query_value(None, "user_version", |row| row.get::<_, i32>(0))
                .unwrap(),
            1
        );
    }
    #[test]
    fn reopening_is_idempotent() {
        let (d, c) = db();
        drop(c);
        assert!(open(d.path()).is_ok());
    }
}

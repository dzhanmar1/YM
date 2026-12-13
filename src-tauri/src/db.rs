use anyhow::Result;
use rusqlite::{params, Connection};
use std::path::PathBuf;
use std::sync::Mutex;

static DB_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);

pub fn init_db(data_dir: &str) -> Result<()> {
    let dir = PathBuf::from(data_dir);
    std::fs::create_dir_all(&dir)?;
    let db_path = dir.join("ym_desktop.db");

    let conn = Connection::open(&db_path)?;

    // Create auth table
    conn.execute(
        "CREATE TABLE IF NOT EXISTS auth (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )",
        [],
    )?;

    // Create settings table
    conn.execute(
        "CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )",
        [],
    )?;

    // Create tracks cache index
    conn.execute(
        "CREATE TABLE IF NOT EXISTS track_cache (
            track_id TEXT PRIMARY KEY,
            file_path TEXT NOT NULL,
            file_size INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            pinned INTEGER NOT NULL DEFAULT 0,
            last_accessed INTEGER NOT NULL DEFAULT 0
        )",
        [],
    )?;

    // Idempotent schema migrations for existing installs
    let _ = conn.execute(
        "ALTER TABLE track_cache ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
        [],
    );
    let _ = conn.execute(
        "ALTER TABLE track_cache ADD COLUMN last_accessed INTEGER NOT NULL DEFAULT 0",
        [],
    );
    let _ = conn.execute(
        "UPDATE track_cache SET last_accessed = created_at WHERE last_accessed = 0",
        [],
    );

    let mut guard = DB_PATH.lock().unwrap();
    *guard = Some(db_path);

    // Ensure default cache settings exist (liked_only + 2 GB limit so cache never balloons to 10+ GB)
    drop(guard);
    if get_setting("cache_mode").unwrap_or(None).is_none() {
        let _ = set_setting("cache_mode", "liked_only");
    }
    if get_setting("cache_limit_mb").unwrap_or(None).is_none() {
        let _ = set_setting("cache_limit_mb", "2048");
    }

    Ok(())
}

fn get_connection() -> Result<Connection> {
    let guard = DB_PATH.lock().unwrap();
    let path = guard
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Database not initialized"))?;
    Ok(Connection::open(path)?)
}

pub fn save_token(token: &str) -> Result<()> {
    let conn = get_connection()?;
    conn.execute(
        "INSERT OR REPLACE INTO auth (key, value) VALUES ('token', ?1)",
        params![token],
    )?;
    Ok(())
}

pub fn load_token() -> Result<Option<String>> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare("SELECT value FROM auth WHERE key = 'token'")?;
    let mut rows = stmt.query([])?;
    if let Some(row) = rows.next()? {
        Ok(Some(row.get(0)?))
    } else {
        Ok(None)
    }
}

pub fn clear_token() -> Result<()> {
    let conn = get_connection()?;
    conn.execute("DELETE FROM auth WHERE key = 'token'", [])?;
    Ok(())
}

#[allow(dead_code)]
pub fn get_setting(key: &str) -> Result<Option<String>> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare("SELECT value FROM settings WHERE key = ?1")?;
    let mut rows = stmt.query(params![key])?;
    if let Some(row) = rows.next()? {
        Ok(Some(row.get(0)?))
    } else {
        Ok(None)
    }
}

#[allow(dead_code)]
pub fn set_setting(key: &str, value: &str) -> Result<()> {
    let conn = get_connection()?;
    conn.execute(
        "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, ?2)",
        params![key, value],
    )?;
    Ok(())
}

pub fn get_cache_settings() -> (String, u64) {
    let mode = get_setting("cache_mode")
        .unwrap_or(None)
        .filter(|m| matches!(m.as_str(), "liked_only" | "all" | "manual"))
        .unwrap_or_else(|| "liked_only".to_string());
    let limit_mb = get_setting("cache_limit_mb")
        .unwrap_or(None)
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(2048);
    (mode, limit_mb)
}

pub fn set_cache_settings(mode: &str, limit_mb: u64) -> Result<()> {
    let normalized_mode = match mode {
        "all" => "all",
        "manual" => "manual",
        _ => "liked_only",
    };
    set_setting("cache_mode", normalized_mode)?;
    set_setting("cache_limit_mb", &limit_mb.to_string())?;
    let _ = enforce_cache_limit();
    Ok(())
}

pub fn extract_raw_track_id(cache_key: &str) -> String {
    if let Some(rest) = cache_key.strip_prefix("fck_") {
        return rest.split('_').next().unwrap_or(rest).to_string();
    }
    cache_key.split('_').next().unwrap_or(cache_key).to_string()
}

pub fn record_cached_track(cache_key: &str, file_path: &str, file_size: u64, pinned: bool) -> Result<()> {
    let conn = get_connection()?;
    let now = chrono::Utc::now().timestamp();
    let pin_val: i64 = if pinned { 1 } else { 0 };
    conn.execute(
        "INSERT INTO track_cache (track_id, file_path, file_size, created_at, pinned, last_accessed)
         VALUES (?1, ?2, ?3, ?4, ?5, ?4)
         ON CONFLICT(track_id) DO UPDATE SET
           file_path = excluded.file_path,
           file_size = excluded.file_size,
           last_accessed = excluded.last_accessed,
           pinned = MAX(track_cache.pinned, excluded.pinned)",
        params![cache_key, file_path, file_size as i64, now, pin_val],
    )?;
    drop(conn);
    if !pinned {
        let _ = enforce_cache_limit();
    }
    Ok(())
}

pub fn touch_cached_track(cache_key: &str) {
    if let Ok(conn) = get_connection() {
        let now = chrono::Utc::now().timestamp();
        let _ = conn.execute(
            "UPDATE track_cache SET last_accessed = ?1 WHERE track_id = ?2",
            params![now, cache_key],
        );
    }
}

pub fn touch_cached_track_by_path(file_path: &str) {
    if let Ok(conn) = get_connection() {
        let now = chrono::Utc::now().timestamp();
        let _ = conn.execute(
            "UPDATE track_cache SET last_accessed = ?1 WHERE file_path = ?2",
            params![now, file_path],
        );
    }
}

pub fn enforce_cache_limit() -> Result<(u64, u64)> {
    let (_, limit_mb) = get_cache_settings();
    if limit_mb == 0 {
        return Ok((0, 0));
    }
    let limit_bytes = limit_mb.saturating_mul(1024 * 1024);
    let conn = get_connection()?;

    // Calculate current non-pinned cache size (pinned tracks are explicitly saved offline by the user)
    let mut unpinned_total: i64 = conn.query_row(
        "SELECT COALESCE(SUM(file_size), 0) FROM track_cache WHERE pinned = 0",
        [],
        |r| r.get(0),
    )?;

    if (unpinned_total as u64) <= limit_bytes {
        return Ok((0, 0));
    }

    let mut stmt = conn.prepare(
        "SELECT track_id, file_path, file_size FROM track_cache
         WHERE pinned = 0
         ORDER BY last_accessed ASC, created_at ASC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;

    let mut to_delete: Vec<(String, String, i64)> = Vec::new();
    for item in rows.flatten() {
        if (unpinned_total as u64) <= limit_bytes {
            break;
        }
        unpinned_total = (unpinned_total - item.2).max(0);
        to_delete.push(item);
    }
    drop(stmt);

    let mut removed_count: u64 = 0;
    let mut removed_bytes: u64 = 0;
    for (tid, path, size) in to_delete {
        let _ = std::fs::remove_file(&path);
        let _ = conn.execute("DELETE FROM track_cache WHERE track_id = ?1", params![tid]);
        removed_count += 1;
        removed_bytes = removed_bytes.saturating_add(size.max(0) as u64);
    }

    Ok((removed_count, removed_bytes))
}

#[allow(dead_code)]
pub fn get_cached_track_path(track_id: &str) -> Result<Option<String>> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare("SELECT file_path FROM track_cache WHERE track_id = ?1")?;
    let mut rows = stmt.query(params![track_id])?;
    if let Some(row) = rows.next()? {
        let path: String = row.get(0)?;
        if std::path::Path::new(&path).exists() {
            return Ok(Some(path));
        } else {
            let _ = conn.execute("DELETE FROM track_cache WHERE track_id = ?1", params![track_id]);
        }
    }
    Ok(None)
}

pub fn get_cache_stats() -> Result<(u64, u64, u64, u64)> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare(
        "SELECT
            COUNT(*),
            COALESCE(SUM(file_size), 0),
            COALESCE(SUM(CASE WHEN pinned = 1 THEN 1 ELSE 0 END), 0),
            COALESCE(SUM(CASE WHEN pinned = 1 THEN file_size ELSE 0 END), 0)
         FROM track_cache",
    )?;
    let mut rows = stmt.query([])?;
    if let Some(row) = rows.next()? {
        let count: i64 = row.get(0)?;
        let total_size: i64 = row.get(1)?;
        let pinned_count: i64 = row.get(2)?;
        let pinned_size: i64 = row.get(3)?;
        Ok((
            count.max(0) as u64,
            total_size.max(0) as u64,
            pinned_count.max(0) as u64,
            pinned_size.max(0) as u64,
        ))
    } else {
        Ok((0, 0, 0, 0))
    }
}

pub fn get_cached_track_ids() -> Result<(Vec<String>, Vec<String>)> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare("SELECT track_id, file_path, pinned FROM track_cache")?;
    let rows = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
        ))
    })?;

    let mut cached_set = std::collections::HashSet::new();
    let mut pinned_set = std::collections::HashSet::new();
    let mut stale_keys = Vec::new();

    for item in rows.flatten() {
        let (key, path, pinned) = item;
        if !std::path::Path::new(&path).exists() {
            stale_keys.push(key);
            continue;
        }
        let raw_id = extract_raw_track_id(&key);
        if !raw_id.is_empty() {
            cached_set.insert(raw_id.clone());
            if pinned != 0 {
                pinned_set.insert(raw_id);
            }
        }
    }
    drop(stmt);

    for stale in stale_keys {
        let _ = conn.execute("DELETE FROM track_cache WHERE track_id = ?1", params![stale]);
    }

    Ok((cached_set.into_iter().collect(), pinned_set.into_iter().collect()))
}

pub fn remove_cached_track(raw_track_id: &str) -> Result<()> {
    let conn = get_connection()?;
    let mut stmt = conn.prepare("SELECT track_id, file_path FROM track_cache")?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;

    let mut matches = Vec::new();
    for (key, path) in rows.flatten() {
        if extract_raw_track_id(&key) == raw_track_id {
            matches.push((key, path));
        }
    }
    drop(stmt);

    for (key, path) in matches {
        let _ = std::fs::remove_file(&path);
        let _ = conn.execute("DELETE FROM track_cache WHERE track_id = ?1", params![key]);
    }
    Ok(())
}

pub fn clear_track_cache(keep_pinned: bool) -> Result<()> {
    let conn = get_connection()?;
    let sql = if keep_pinned {
        "SELECT track_id, file_path FROM track_cache WHERE pinned = 0"
    } else {
        "SELECT track_id, file_path FROM track_cache"
    };
    let mut stmt = conn.prepare(sql)?;
    let rows = stmt.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;

    let mut to_remove = Vec::new();
    for item in rows.flatten() {
        to_remove.push(item);
    }
    drop(stmt);

    for (key, path) in to_remove {
        let _ = std::fs::remove_file(&path);
        let _ = conn.execute("DELETE FROM track_cache WHERE track_id = ?1", params![key]);
    }
    let _ = conn.execute("VACUUM", []);
    Ok(())
}

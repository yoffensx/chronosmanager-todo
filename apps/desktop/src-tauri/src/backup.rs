//! Бэкапы БД перед накатом миграций (веха 2.0).
//!
//! tauri-plugin-sql применяет миграции при первом `Database.load` с фронтенда.
//! Детерминированный порядок обеспечивает фронтенд: tauri-sql.ts вызывает команду
//! `backup_before_migrations` ДО `Database.load` — снапшот гарантированно отражает
//! состояние до наката. Снапшот — `VACUUM INTO` (консистентен и учитывает
//! WAL-содержимое, в отличие от бинарной копии файла). Сбой бэкапа не блокирует
//! старт приложения (фронтенд ловит и пишет warn).

use std::path::{Path, PathBuf};
use std::str::FromStr;

const KEEP_BACKUPS: usize = 10;
const BACKUP_PREFIX: &str = "todo-backup-";
/// Префикс снапшотов перед импортом (ротация раздельная — миграционные
/// todo-backup-* не трогаются).
const PREIMPORT_PREFIX: &str = "todo-preimport-";
/// Периодический авто-снапшот: не чаще раза в 6 часов, хранится 20 копий
/// (~5 дней истории). Отдельный префикс и ротация от миграционных/преимпортных.
const AUTO_PREFIX: &str = "todo-auto-";
const AUTO_INTERVAL_SECS: u64 = 6 * 60 * 60;
const AUTO_KEEP: usize = 20;

/// Пул sqlx на существующей БД (WAL + busy_timeout), без создания файла.
async fn open_db_pool(db_path: &Path) -> Result<sqlx::SqlitePool, String> {
    let url = format!("sqlite:{}", db_path.display());
    let options = sqlx::sqlite::SqliteConnectOptions::from_str(&url)
        .map_err(|e| e.to_string())?
        .create_if_missing(false)
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
        .busy_timeout(std::time::Duration::from_millis(15000));
    sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .map_err(|e| format!("не удалось открыть {} : {e}", db_path.display()))
}

/// Новейший epoch-штамп файлов `{prefix}<secs>.db` (0 — ни одного).
fn newest_stamp(backups_dir: &Path, prefix: &str) -> u64 {
    let Ok(entries) = std::fs::read_dir(backups_dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter_map(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .strip_prefix(prefix)
                .and_then(|rest| rest.strip_suffix(".db"))
                .and_then(|num| num.parse::<u64>().ok())
        })
        .max()
        .unwrap_or(0)
}

/// Применённых миграций; None — schema_migrations отсутствует (свежая/легаси БД).
async fn applied_migrations_count(pool: &sqlx::SqlitePool) -> Result<Option<i64>, String> {
    let exists: Option<(i64,)> = sqlx::query_as(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .fetch_optional(pool)
    .await
    .map_err(|e| e.to_string())?;
    if exists.is_none() {
        return Ok(None);
    }
    let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM schema_migrations")
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(Some(count))
}

/// Ротация: остаются `keep` новейших `{prefix}*.db` (число в имени = epoch secs).
fn rotate_backups(backups_dir: &Path, prefix: &str, keep: usize) -> Result<(), String> {
    let mut stamped: Vec<(u64, PathBuf)> = Vec::new();
    let entries = std::fs::read_dir(backups_dir)
        .map_err(|e| format!("не удалось прочитать {}: {e}", backups_dir.display()))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(stamp) = name
            .strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(".db"))
            .and_then(|num| num.parse::<u64>().ok())
        else {
            continue;
        };
        stamped.push((stamp, entry.path()));
    }
    stamped.sort_by_key(|(stamp, _)| *stamp);
    while stamped.len() > keep {
        let (_, oldest) = stamped.remove(0);
        if let Err(e) = std::fs::remove_file(&oldest) {
            return Err(format!("не удалось удалить {}: {e}", oldest.display()));
        }
    }
    Ok(())
}

/// Бэкап перед накатом миграций: Some(путь) — снапшот создан, None — не требовался
/// (БД отсутствует или схема уже актуальна). VACUUM INTO не параметризуется —
/// путь интерполируется с экранированием одинарных кавычек (SQL-литерал).
pub async fn backup_before_migrations(
    db_path: &Path,
    backups_dir: &Path,
    target_count: usize,
) -> Result<Option<PathBuf>, String> {
    if !db_path.exists() {
        return Ok(None);
    }
    let pool = open_db_pool(db_path).await?;

    let result = async {
        let applied = applied_migrations_count(&pool).await?;
        let needed = match applied {
            None => true, // schema_migrations нет — легаси-состояние, бэкап обязателен
            Some(count) => (count as usize) < target_count,
        };
        if !needed {
            return Ok(None);
        }
        std::fs::create_dir_all(backups_dir)
            .map_err(|e| format!("не удалось создать {}: {e}", backups_dir.display()))?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_secs();
        let target = backups_dir.join(format!("{BACKUP_PREFIX}{stamp}.db"));
        let escaped = target.to_string_lossy().replace('\'', "''");
        sqlx::query(&format!("VACUUM INTO '{escaped}'"))
            .execute(&pool)
            .await
            .map_err(|e| format!("VACUUM INTO не удался: {e}"))?;
        rotate_backups(backups_dir, BACKUP_PREFIX, KEEP_BACKUPS)?;
        Ok::<Option<PathBuf>, String>(Some(target))
    }
    .await;

    pool.close().await;
    result
}

/// Tauri-команда: снапшот перед накатом; возвращает путь бэкапа или None.
#[tauri::command]
pub async fn backup_before_migrations_cmd(
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    let db_path = crate::commands::resolve_db_path(&app)?;
    let backups_dir = db_path
        .parent()
        .map(|dir| dir.join("backups"))
        .ok_or_else(|| "не удалось определить каталог бэкапов".to_string())?;
    let target =
        backup_before_migrations(&db_path, &backups_dir, crate::db::migrations().len()).await?;
    Ok(target.map(|p| p.to_string_lossy().into_owned()))
}

/// Безусловный снапшот перед импортом (замена ВСЕХ данных): VACUUM INTO
/// todo-preimport-<epoch>.db, ротация 10 отдельно от миграционных бэкапов.
/// None — БД не существует (импортовать некуда).
pub async fn snapshot_before_import(
    db_path: &Path,
    backups_dir: &Path,
) -> Result<Option<PathBuf>, String> {
    if !db_path.exists() {
        return Ok(None);
    }
    let pool = open_db_pool(db_path).await?;

    let result = async {
        std::fs::create_dir_all(backups_dir)
            .map_err(|e| format!("не удалось создать {}: {e}", backups_dir.display()))?;
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_secs();
        let target = backups_dir.join(format!("{PREIMPORT_PREFIX}{stamp}.db"));
        let escaped = target.to_string_lossy().replace('\'', "''");
        sqlx::query(&format!("VACUUM INTO '{escaped}'"))
            .execute(&pool)
            .await
            .map_err(|e| format!("VACUUM INTO не удался: {e}"))?;
        rotate_backups(backups_dir, PREIMPORT_PREFIX, KEEP_BACKUPS)?;
        Ok::<Option<PathBuf>, String>(Some(target))
    }
    .await;

    pool.close().await;
    result
}

/// Tauri-команда: снапшот перед импортом (безусловный).
#[tauri::command]
pub async fn snapshot_db_cmd(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let db_path = crate::commands::resolve_db_path(&app)?;
    let backups_dir = db_path
        .parent()
        .map(|dir| dir.join("backups"))
        .ok_or_else(|| "не удалось определить каталог бэкапов".to_string())?;
    let target = snapshot_before_import(&db_path, &backups_dir).await?;
    Ok(target.map(|p| p.to_string_lossy().into_owned()))
}

/// Периодический авто-снапшот: VACUUM INTO `todo-auto-<epoch>.db`, только если
/// с последнего прошло не меньше `interval_secs`. Ротация `keep` отдельная.
pub async fn auto_snapshot(
    db_path: &Path,
    backups_dir: &Path,
    interval_secs: u64,
    keep: usize,
) -> Result<Option<PathBuf>, String> {
    if !db_path.exists() {
        return Ok(None);
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs();
    if now.saturating_sub(newest_stamp(backups_dir, AUTO_PREFIX)) < interval_secs {
        return Ok(None);
    }
    let pool = open_db_pool(db_path).await?;

    let result = async {
        std::fs::create_dir_all(backups_dir)
            .map_err(|e| format!("не удалось создать {}: {e}", backups_dir.display()))?;
        let target = backups_dir.join(format!("{AUTO_PREFIX}{now}.db"));
        let escaped = target.to_string_lossy().replace('\'', "''");
        sqlx::query(&format!("VACUUM INTO '{escaped}'"))
            .execute(&pool)
            .await
            .map_err(|e| format!("VACUUM INTO не удался: {e}"))?;
        rotate_backups(backups_dir, AUTO_PREFIX, keep)?;
        Ok::<Option<PathBuf>, String>(Some(target))
    }
    .await;

    pool.close().await;
    result
}

/// Tauri-команда: периодический авто-снапшот (фронтенд пингует по таймеру).
#[tauri::command]
pub async fn auto_snapshot_cmd(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let db_path = crate::commands::resolve_db_path(&app)?;
    let backups_dir = db_path
        .parent()
        .map(|dir| dir.join("backups"))
        .ok_or_else(|| "не удалось определить каталог бэкапов".to_string())?;
    let target = auto_snapshot(&db_path, &backups_dir, AUTO_INTERVAL_SECS, AUTO_KEEP).await?;
    Ok(target.map(|p| p.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::{auto_snapshot, backup_before_migrations, rotate_backups};
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    use std::path::PathBuf;
    use std::str::FromStr;

    fn temp_dir(name: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "chronos-backup-test-{}-{}-{name}",
            std::process::id(),
            nanos
        ));
        std::fs::create_dir_all(&dir).expect("temp dir создан");
        dir
    }

    /// Свежая БД с частью миграций и данными (boards с одной строкой).
    async fn make_partial_db(db_path: &PathBuf, applied: usize) {
        let url = format!("sqlite:{}", db_path.display());
        let options = SqliteConnectOptions::from_str(&url)
            .expect("валидный sqlite url")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .expect("temp pool");
        sqlx::query("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY)")
            .execute(&pool)
            .await
            .expect("schema_migrations создана");
        for version in 1..=applied as i64 {
            sqlx::query("INSERT INTO schema_migrations (version) VALUES (?)")
                .bind(version)
                .execute(&pool)
                .await
                .expect("версия вставлена");
        }
        sqlx::query("CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT)")
            .execute(&pool)
            .await
            .expect("boards создана");
        sqlx::query("INSERT INTO boards (id, name) VALUES ('b1', 'Данные юзера')")
            .execute(&pool)
            .await
            .expect("данные вставлены");
        pool.close().await;
    }

    #[test]
    fn backup_created_with_data_before_pending_migrations() {
        tauri::async_runtime::block_on(async {
            let dir = temp_dir("created");
            let db_path = dir.join("todo.db");
            make_partial_db(&db_path, 2).await;
            let backups = dir.join("backups");

            let target =
                backup_before_migrations(&db_path, &backups, 14)
                    .await
                    .expect("backup не упал")
                    .expect("бэкап должен быть создан (2 < 14)");
            assert!(target.exists(), "файл бэкапа существует");

            // Внутри снапшота — данные и состояние схемы до наката.
            let url = format!("sqlite:{}", target.display());
            let pool = SqlitePoolOptions::new()
                .connect_with(
                    SqliteConnectOptions::from_str(&url).expect("url"),
                )
                .await
                .expect("pool на бэкапе");
            let (boards,): (i64,) =
                sqlx::query_as("SELECT COUNT(*) FROM boards")
                    .fetch_one(&pool)
                    .await
                    .expect("boards читаются");
            let (migrations,): (i64,) =
                sqlx::query_as("SELECT COUNT(*) FROM schema_migrations")
                    .fetch_one(&pool)
                    .await
                    .expect("schema_migrations читается");
            assert_eq!(boards, 1, "данные юзера в снапшоте");
            assert_eq!(migrations, 2, "состояние схемы до наката");
            pool.close().await;

            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn backup_skipped_when_schema_up_to_date() {
        tauri::async_runtime::block_on(async {
            let dir = temp_dir("uptodate");
            let db_path = dir.join("todo.db");
            make_partial_db(&db_path, 14).await;
            let backups = dir.join("backups");

            let target = backup_before_migrations(&db_path, &backups, 14)
                .await
                .expect("backup не упал");
            assert_eq!(target, None, "актуальная схема — бэкап не нужен");
            assert!(!backups.exists(), "каталог бэкапов не создавался");

            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn backup_skipped_when_db_absent() {
        tauri::async_runtime::block_on(async {
            let dir = temp_dir("absent");
            let db_path = dir.join("todo.db");
            let backups = dir.join("backups");

            let target = backup_before_migrations(&db_path, &backups, 14)
                .await
                .expect("backup не упал");
            assert_eq!(target, None, "свежая установка — бэкап не нужен");

            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn rotation_keeps_newest_ten() {
        let dir = temp_dir("rotation");
        for stamp in 1..=12u64 {
            let path = dir.join(format!("todo-backup-{stamp}.db"));
            std::fs::write(&path, b"x").expect("файл-заглушка создан");
        }
        rotate_backups(&dir, "todo-backup-", 10).expect("ротация не упала");
        let mut left: Vec<u64> = std::fs::read_dir(&dir)
            .expect("каталог читается")
            .flatten()
            .map(|e| {
                e.file_name()
                    .to_string_lossy()
                    .trim_start_matches("todo-backup-")
                    .trim_end_matches(".db")
                    .parse::<u64>()
                    .expect("имя парсится")
            })
            .collect();
        left.sort_unstable();
        assert_eq!(left, vec![3, 4, 5, 6, 7, 8, 9, 10, 11, 12], "остались новейшие");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn auto_snapshot_respects_interval() {
        tauri::async_runtime::block_on(async {
            let dir = temp_dir("auto-interval");
            let db_path = dir.join("todo.db");
            make_partial_db(&db_path, 2).await;
            let backups = dir.join("backups");

            let first = auto_snapshot(&db_path, &backups, 3600, 20)
                .await
                .expect("авто-снапшот не упал")
                .expect("первый снапшот создан");
            assert!(first.exists());

            let second = auto_snapshot(&db_path, &backups, 3600, 20)
                .await
                .expect("авто-снапшот не упал");
            assert_eq!(second, None, "в пределах интервала снапшот не повторяется");

            std::fs::remove_file(&first).expect("снапшот удалён");
            let again = auto_snapshot(&db_path, &backups, 3600, 20)
                .await
                .expect("авто-снапшот не упал");
            assert!(again.is_some(), "после удаления последнего снапшот создаётся снова");

            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn auto_rotation_is_isolated_from_other_backup_kinds() {
        let dir = temp_dir("auto-rotation");
        for stamp in 1..=5u64 {
            std::fs::write(dir.join(format!("todo-auto-{stamp}.db")), b"x").expect("auto");
        }
        std::fs::write(dir.join("todo-backup-1.db"), b"x").expect("миграционный");
        std::fs::write(dir.join("todo-preimport-1.db"), b"x").expect("преимпортный");

        rotate_backups(&dir, "todo-auto-", 2).expect("ротация не упала");

        let names: Vec<String> = std::fs::read_dir(&dir)
            .expect("каталог читается")
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert!(names.iter().any(|n| n == "todo-backup-1.db"), "миграционный не тронут");
        assert!(names.iter().any(|n| n == "todo-preimport-1.db"), "преимпортный не тронут");
        assert_eq!(
            names.iter().filter(|n| n.starts_with("todo-auto-")).count(),
            2,
            "остались два новейших авто-снапшота"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

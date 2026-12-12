// Tauri-команды приложения.
//
// sql_batch — единственная точка записи в SQLite: батч SQL-стейтментов,
// выполняемый в транзакции на ЕДИНСТВЕННОМ write-соединении процесса.
//
// Почему так:
// 1) tauri-plugin-sql держит пул sqlx (до 10 коннектов), поэтому кросс-колловые
//    BEGIN/COMMIT из фронтенда уезжают на разные соединения — «cannot commit —
//    no transaction is active». Батч решает это настоящей транзакцией.
// 2) Даже с транзакцией две параллельные записи на разных коннектах пула
//    конфликтуют за write-lock — «database is locked» (code 5). Единый writer
//    (max_connections = 1) устраняет сам класс конфликта; читатели plugin-пула
//    при WAL не блокируются.
use std::sync::OnceLock;
use serde::Deserialize;
use sqlx::{Column, Row, TypeInfo};
use tauri::{AppHandle, Manager};

#[derive(Deserialize)]
pub struct SqlStatement {
    pub sql: String,
    #[serde(default)]
    pub values: Vec<serde_json::Value>,
}

/// Общий rfd-диалог сохранения текстового файла (крейт тот же, что внутри
/// tauri-plugin-dialog; отдельные команды вместо плагинов dialog+fs, чтобы не
/// расширять поверхность capabilities). Запись — file.write() rfd (async, без
/// tokio::fs — tokio не прямой dep).
async fn save_text_via_dialog(
    default_name: String,
    content: String,
    filter_name: &str,
    extensions: &[&str],
) -> Result<String, String> {
    let file = rfd::AsyncFileDialog::new()
        .add_filter(filter_name, extensions)
        .set_file_name(&default_name)
        .save_file()
        .await
        .ok_or("диалог сохранения отменён")?;
    file.write(content.as_bytes())
        .await
        .map_err(|e| format!("не удалось записать файл: {e}"))?;
    Ok(file.path().to_string_lossy().into_owned())
}

/// Диалог сохранения бэкапа (chronos-backup v1).
#[tauri::command]
pub async fn save_backup_file(default_name: String, content: String) -> Result<String, String> {
    save_text_via_dialog(default_name, content, "Chronos backup (JSON)", &["json"]).await
}

/// Диалог сохранения Markdown-экспорта досок (веха 1).
#[tauri::command]
pub async fn save_markdown_file(default_name: String, content: String) -> Result<String, String> {
    save_text_via_dialog(default_name, content, "Markdown", &["md"]).await
}

/// Диалог открытия бэкапа: возвращает содержимое JSON выбранного файла.
/// rfd read() возвращает Vec<u8> без Result (паникует при ошибке чтения —
/// документированная асимметрия с write, см. rfd file_handle/native.rs).
#[tauri::command]
pub async fn open_backup_file() -> Result<String, String> {
    let file = rfd::AsyncFileDialog::new()
        .add_filter("Chronos backup (JSON)", &["json"])
        .pick_file()
        .await
        .ok_or("диалог открытия отменён")?;
    let bytes = file.read().await;
    String::from_utf8(bytes).map_err(|e| format!("файл не является UTF-8: {e}"))
}

/// Secure-store команды: секреты (OAuth-токен) в OS keyring (Windows
/// Credential Manager/DPAPI, macOS Keychain, Linux Secret Service) вместо
/// plaintext localStorage. Сервис — bundle id приложения; ключ снаружи
/// уже с префиксом "secure:" (контракт secure-store.ts).
fn secure_entry(key: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new("com.kanbantodo.app", key).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secure_set(key: String, value: String) -> Result<(), String> {
    secure_entry(&key)?
        .set_password(&value)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secure_get(key: String) -> Result<Option<String>, String> {
    match secure_entry(&key)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn secure_remove(key: String) -> Result<(), String> {
    match secure_entry(&key)?.delete_credential() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

static WRITE_POOL: OnceLock<sqlx::SqlitePool> = OnceLock::new();
static READ_POOL: OnceLock<sqlx::SqlitePool> = OnceLock::new();

/// Путь к todo.db: CHRONOS_DB_PATH или <app_config_dir>/todo.db. Общий для
/// sqlite_options и backup_before_migrations_cmd (тот же файл, что открыл плагин:
/// path_mapper добавляет к config dir часть URL после "sqlite:").
pub(crate) fn resolve_db_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    if let Ok(env_path) = std::env::var("CHRONOS_DB_PATH") {
        let trimmed = env_path.trim();
        if !trimmed.is_empty() {
            let p = std::path::PathBuf::from(trimmed);
            if let Some(parent) = p.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            return Ok(p);
        }
    }
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("todo.db"))
}

async fn sqlite_options(app: &AppHandle) -> Result<sqlx::sqlite::SqliteConnectOptions, String> {
    let db_path = resolve_db_path(app)?;
    Ok(sqlx::sqlite::SqliteConnectOptions::new()
        .filename(db_path)
        .create_if_missing(true)
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
        .synchronous(sqlx::sqlite::SqliteSynchronous::Normal)
        .busy_timeout(std::time::Duration::from_secs(5)))
}

async fn write_pool(app: &AppHandle) -> Result<sqlx::SqlitePool, String> {
    if let Some(pool) = WRITE_POOL.get() {
        return Ok(pool.clone());
    }
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(sqlite_options(app).await?)
        .await
        .map_err(|e| e.to_string())?;
    Ok(WRITE_POOL.get_or_init(|| pool).clone())
}

// Отдельный read-пул: читатели не должны стоять в очереди за единственным
// write-соединением (снапшот sql_select_batch иначе блокирует sql_batch и
// наоборот). WAL разрешает параллельных читателей при активном writer'е —
// но только на разных соединениях.
async fn read_pool(app: &AppHandle) -> Result<sqlx::SqlitePool, String> {
    if let Some(pool) = READ_POOL.get() {
        return Ok(pool.clone());
    }
    let pool = sqlx::sqlite::SqlitePoolOptions::new()
        .max_connections(2)
        .connect_with(sqlite_options(app).await?)
        .await
        .map_err(|e| e.to_string())?;
    Ok(READ_POOL.get_or_init(|| pool).clone())
}

#[tauri::command]
pub async fn sql_batch(
    app: AppHandle,
    db: String,
    statements: Vec<SqlStatement>,
) -> Result<(), String> {
    // db — ключ экземпляра плагина; write-пул один на весь процесс и всегда
    // указывает на todo.db, так что параметр фиксируем для стабильности API.
    let _ = db;
    let pool = write_pool(&app).await?;

    let mut tx = pool.begin().await.map_err(|e| e.to_string())?;
    for stmt in &statements {
        let mut query = sqlx::query(&stmt.sql);
        // Биндинг значений повторяет логику tauri-plugin-sql (wrapper.rs),
        // чтобы типы из фронтенда ложились одинаково в обоих путях.
        for value in &stmt.values {
            query = if value.is_null() {
                query.bind(None::<serde_json::Value>)
            } else if value.is_string() {
                query.bind(value.as_str().unwrap_or_default().to_owned())
            } else if let Some(number) = value.as_number() {
                query.bind(number.as_f64().unwrap_or_default())
            } else {
                query.bind(value)
            };
        }
        if let Err(e) = query.execute(&mut *tx).await {
            let _ = tx.rollback().await;
            return Err(e.to_string());
        }
    }
    tx.commit().await.map_err(|e| e.to_string())
}

/// Батч-выборка: несколько SELECT одним IPC-хопом (симметрично sql_batch).
/// Полный снапшот на старте и при ресинке — это 9 запросов; по одному вызову
/// plugin-sql на каждый неоправданно раздувает время загрузки.
#[tauri::command]
pub async fn sql_select_batch(
    app: AppHandle,
    db: String,
    queries: Vec<String>,
) -> Result<Vec<Vec<serde_json::Value>>, String> {
    // db — ключ экземпляра плагина; пул один на процесс и всегда указывает
    // на todo.db, так что параметр фиксируем для стабильности API.
    let _ = db;
    let pool = read_pool(&app).await?;

    let mut results = Vec::with_capacity(queries.len());
    for sql in &queries {
        let rows = sqlx::query(sql)
            .fetch_all(&pool)
            .await
            .map_err(|e| e.to_string())?;

        let mut out = Vec::with_capacity(rows.len());
        for row in &rows {
            let mut obj = serde_json::Map::with_capacity(row.columns().len());
            for (i, col) in row.columns().iter().enumerate() {
                // Маппинг типов повторяет аффинити STRICT-схемы (INTEGER/TEXT/
                // REAL); NULL в любой колонке — JSON null.
                let value = match col.type_info().name() {
                    "NULL" => serde_json::Value::Null,
                    "INTEGER" | "BOOLEAN" => row
                        .try_get::<Option<i64>, _>(i)
                        .map_err(|e| e.to_string())?
                        .map(serde_json::Value::from)
                        .unwrap_or(serde_json::Value::Null),
                    "REAL" => row
                        .try_get::<Option<f64>, _>(i)
                        .map_err(|e| e.to_string())?
                        .map(serde_json::Value::from)
                        .unwrap_or(serde_json::Value::Null),
                    "BLOB" => {
                        // STRICT-схема Chronos не содержит BLOB; плагин
                        // кодирует их base64 — зависимости ради недостижимой
                        // ветки не тянем, отдаём null.
                        let _ = row.try_get::<Option<Vec<u8>>, _>(i);
                        serde_json::Value::Null
                    }
                    // TEXT/DATE/TIME/DATETIME и прочие строковые аффинити.
                    _ => row
                        .try_get::<Option<String>, _>(i)
                        .map_err(|e| e.to_string())?
                        .map(serde_json::Value::from)
                        .unwrap_or(serde_json::Value::Null),
                };
                obj.insert(col.name().to_string(), value);
            }
            out.push(serde_json::Value::Object(obj));
        }
        results.push(out);
    }
    Ok(results)
}

use tauri_plugin_sql::{Migration, MigrationKind};

// Миграции Chronos (SQLite): один файл — один домен; применяется один раз
// и после релиза не изменяется (правила — packages/db-schema/README.md).
// Единственный раннер миграций — этот файл (Electron-раннер удалён);
// паритет с Python-стором держит tests/schema-contract.test.cjs.

/// Legacy-shim (перенос из удалённого Electron-раннера): БД, созданные до
/// введения миграций, не имеют updated_at, на который ссылаются триггеры
/// из 0001/0004/0005. SQL-миграцией это не выразить (ALTER TABLE ADD COLUMN
/// без IF NOT EXISTS), поэтому колонку добавляет раннер по факту наличия;
/// fresh-БД получают её сразу из CREATE TABLE миграций.
pub(crate) async fn ensure_legacy_columns(
    pool: &sqlx::SqlitePool,
) -> Result<(), sqlx::Error> {
    use sqlx::Row;
    const LEGACY: &[(&str, Option<&str>)] = &[
        ("boards", Some("created_at")),
        ("tasks", Some("created_at")),
        ("calendars", None),
        ("templates", Some("created_at")),
    ];
    for (table, backfill) in LEGACY {
        let exists: Option<i64> = sqlx::query_scalar(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        )
        .bind(table)
        .fetch_optional(pool)
        .await?;
        if exists.is_none() {
            continue;
        }
        let cols: Vec<String> = sqlx::query(&format!("PRAGMA table_info({table})"))
            .fetch_all(pool)
            .await?
            .iter()
            .map(|row| row.get::<String, _>("name"))
            .collect();
        if !cols.iter().any(|c| c == "updated_at") {
            sqlx::query(&format!("ALTER TABLE {table} ADD COLUMN updated_at TEXT"))
                .execute(pool)
                .await?;
            if let Some(src) = backfill {
                sqlx::query(&format!(
                    "UPDATE {table} SET updated_at = {src} WHERE updated_at IS NULL"
                ))
                .execute(pool)
                .await?;
            }
        }
    }
    Ok(())
}
/// SSOT каталога — packages/db-schema/migrations/ (ADR-0008), include_str!
/// вшивает файлы на этапе компиляции.
/// Нормализация перевода строк к LF (\n): на Windows git может чекаутить
/// .sql файлы с CRLF (\r\n), из-за чего SHA-384 чексумма sqlx расходится
/// с уже записанной в _sqlx_migrations ("migration N was previously applied but has been modified").
fn normalize_sql(raw: &'static str) -> &'static str {
    if !raw.contains("\r\n") {
        return raw;
    }
    Box::leak(raw.replace("\r\n", "\n").into_boxed_str())
}

pub fn init_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R, std::option::Option<tauri_plugin_sql::PluginConfig>> {
    tauri_plugin_sql::Builder::default()
        .add_migrations("sqlite:todo.db", migrations())
        .build()
}

/// Список миграций для "sqlite:todo.db" — SSOT-каталог packages/db-schema.
/// Единая точка: прод-плагин и интеграционный тест ниже берут один и тот же
/// вектор (фаза INSPECT задачи db43b445 — раннер раньше был без тестов).
pub(crate) fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "core kanban: boards, columns, tasks",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0001_core_kanban.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "labels and task_labels",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0002_labels.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "subtasks",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0003_subtasks.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "calendars and calendar_events",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0004_calendar.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "templates",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0005_templates.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "column kinds (todo/in_progress/blocked/done) + seed Blocked",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0006_columns_kind_blocked.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "column kind ready + seed Ready (модель Hermes, ADR-0006)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0007_columns_kind_ready.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "canonical English names for default kind columns (ADR-0006)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0008_canonical_column_names.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "board archive + board groups (sidebar АКТИВ/АРХИВ, кластеризация)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0009_boards_archive_group.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "performance indexes for snapshot queries (deleted_at+position и др.)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0010_performance_indexes.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 11,
            description: "drop tasks/boards updated_at triggers (bump перенесён в UPDATE)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0011_drop_updated_at_triggers.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 12,
            description: "board is_active marker + unique index (активная рабочая доска)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0012_boards_is_active.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 13,
            description: "task_leases & idempotency_keys (Zero-Trust Leases, Fencing & Durable Execution, ADR-0013)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0013_task_leases.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 14,
            description: "task_dependencies table for graph DAG & explicit blocker relations",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0014_task_dependencies.sql")),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 15,
            description: "unique live board names (archive duplicates, partial unique index)",
            sql: normalize_sql(include_str!("../../../../packages/db-schema/migrations/0015_boards_name_unique.sql")),
            kind: MigrationKind::Up,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::migrations;
    use sqlx::migrate::Migrator;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    use tauri_plugin_sql::MigrationKind;
    use std::str::FromStr;
    use std::time::{SystemTime, UNIX_EPOCH};

    /// Контракт каталога: версии подряд с 1, все Up, SQL без CRLF
    /// (иначе sha-384 чексумма sqlx разъедется между раннерами — см. normalize_sql).
    #[test]
    fn migrations_contiguous_up_and_lf_only() {
        let migrations = migrations();
        // Число миграций не хардкодим: сверяем с фактическим каталогом SSOT,
        // иначе каждая новая миграция роняет тест.
        let ssot_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../packages/db-schema/migrations");
        let ssot_count = std::fs::read_dir(&ssot_dir)
            .expect("SSOT-каталог миграций читается")
            .filter_map(Result::ok)
            .filter(|e| e.path().extension().is_some_and(|ext| ext == "sql"))
            .count();
        assert_eq!(
            migrations.len(),
            ssot_count,
            "db.rs и SSOT-каталог разошлись по числу миграций"
        );
        for (idx, migration) in migrations.iter().enumerate() {
            assert_eq!(migration.version, (idx + 1) as i64, "версии подряд с 1");
            assert!(matches!(migration.kind, MigrationKind::Up));
            assert!(!migration.sql.is_empty(), "пустой SQL у {}", migration.version);
            assert!(
                !migration.sql.contains("\r\n"),
                "миграция {} содержит CRLF после normalize_sql",
                migration.version
            );
        }
    }

    /// Интеграционный тест: все миграции применяются к свежей SQLite тем же
    /// раннером (sqlx::migrate::Migrator), которым их применяет tauri-plugin-sql.
    /// MigrationSource в sqlx 0.8 принимает только путь к каталогу, поэтому
    /// миграции записываются в temp-каталог в формате sqlx `<VERSION>_<DESC>.up.sql`
    /// (суффикс `.up.sql` даёт ReversibleUp — тот же тип, что и маппинг плагина).
    #[test]
    fn all_migrations_apply_to_fresh_sqlite() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "chronos-migrations-test-{}-{}",
            std::process::id(),
            nanos
        ));
        std::fs::create_dir_all(&dir).expect("temp dir создан");
        for migration in migrations() {
            let file = dir.join(format!(
                "{:04}_migration.up.sql",
                migration.version
            ));
            std::fs::write(&file, migration.sql).expect("миграция записана в temp-каталог");
        }

        let url = format!("sqlite:{}\\todo.db", dir.display());

        tauri::async_runtime::block_on(async {
            let options = SqliteConnectOptions::from_str(&url)
                .expect("валидный sqlite url")
                .create_if_missing(true);
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options)
                .await
                .expect("temp sqlite pool");

            let migrator = Migrator::new(dir.as_path())
                .await
                .expect("migrator из SSOT-миграций");
            migrator.run(&pool).await.expect("применение всех миграций");

            let applied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations")
                .fetch_one(&pool)
                .await
                .expect("_sqlx_migrations доступна");
            assert_eq!(
                applied,
                migrations().len() as i64,
                "в _sqlx_migrations все миграции"
            );

            let tables: Vec<String> =
                sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type = 'table'")
                    .fetch_all(&pool)
                    .await
                    .expect("sqlite_master читается");
            for expected in [
                "boards",
                "columns",
                "tasks",
                "subtasks",
                "labels",
                "task_labels",
                "calendars",
                "calendar_events",
                "templates",
                "task_leases",
                "idempotency_keys",
                "task_dependencies",
            ] {
                assert!(
                    tables.iter().any(|t| t == expected),
                    "таблица {expected} отсутствует после миграций"
                );
            }

            // Seed kind-колонок (0006/0007) тут не проверяется: он привязан к
            // доскам, а доски не сеются миграциями вовсе (`INSERT INTO boards`
            // отсутствует в SSOT) — дефолтную доску создаёт пользователь через
            // GUI. На свежей БД columns закономерно пуста.

            pool.close().await;
        });

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Legacy-shim: таблица без updated_at получает колонку + бэкфилл из
    /// created_at; calendars (без источника) — просто колонку с NULL.
    #[test]
    fn legacy_shim_adds_updated_at() {
        use super::ensure_legacy_columns;
        use std::str::FromStr;

        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "chronos-legacy-shim-test-{}-{}",
            std::process::id(),
            nanos
        ));
        std::fs::create_dir_all(&dir).expect("temp dir создан");
        let db_path = dir.join("todo.db");

        tauri::async_runtime::block_on(async {
            let url = format!("sqlite:{}", db_path.display());
            let options = SqliteConnectOptions::from_str(&url)
                .expect("валидный sqlite url")
                .create_if_missing(true);
            let pool = SqlitePoolOptions::new()
                .max_connections(1)
                .connect_with(options)
                .await
                .expect("temp sqlite pool");
            sqlx::query(
                "CREATE TABLE boards (id TEXT PRIMARY KEY, name TEXT, created_at TEXT)",
            )
            .execute(&pool)
            .await
            .expect("legacy boards создана");
            sqlx::query(
                "INSERT INTO boards (id, name, created_at) VALUES ('b1', 'Legacy', '2024-01-01T00:00:00Z')",
            )
            .execute(&pool)
            .await
            .expect("legacy строка вставлена");
            sqlx::query("CREATE TABLE calendars (id TEXT PRIMARY KEY, name TEXT)")
                .execute(&pool)
                .await
                .expect("legacy calendars создана");

            ensure_legacy_columns(&pool).await.expect("legacy-shim выполнен");

            let updated_at: Option<String> =
                sqlx::query_scalar("SELECT updated_at FROM boards WHERE id = 'b1'")
                    .fetch_one(&pool)
                    .await
                    .expect("boards.updated_at читается");
            assert_eq!(updated_at.as_deref(), Some("2024-01-01T00:00:00Z"));

            let cal_updated: Option<String> =
                sqlx::query_scalar("SELECT updated_at FROM calendars")
                    .fetch_optional(&pool)
                    .await
                    .expect("calendars.updated_at существует");
            assert_eq!(cal_updated, None);

            pool.close().await;
        });

        let _ = std::fs::remove_dir_all(&dir);
    }
}

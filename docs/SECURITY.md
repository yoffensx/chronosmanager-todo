# Security

## CSP

Прод-CSP задан синхронно в двух местах — меняйте оба одновременно:

1. `app.security.csp` в `src-tauri/tauri.conf.json`;
2. мета-тег, который vite-плагин `cspMeta` (`vite.config.ts`) кладёт в `dist/index.html` на билде.

Разрешённые внешние origin: Google Identity Services (`accounts.google.com`), Calendar API (`*.googleapis.com`), Supabase (`*.supabase.co`, включая realtime-wss). Шрифты самохостятся (`gui/app/fonts.css`), Google Fonts CDN из CSP убран. См. [ADR-0005](adr/0005-csp.md).

## IPC (Electron-раннер, вне сборки)

- Raw-SQL каналы (`db-select`/`db-execute`) — рабочий транспорт `electron-sql.ts`; каждый вызов проверяет origin фрейма (`assertRenderer`).
- Каждый statement дополнительно проходит `assertAllowedSql` (`electron/sql-guard.ts`): разрешены только `SELECT` / `INSERT` / `UPDATE` / `DELETE` / `ALTER TABLE` одним стейтментом без комментариев; `ATTACH`, `PRAGMA`, `CREATE`, `DROP` и т.д. режутся. Транзакционные `BEGIN`/`COMMIT`/`ROLLBACK` идут отдельной веткой до гарда. Покрыто `tests/sql-guard.test.ts`.
- Типизированный канал `chronos-op` покрывает подмножество операций.
- `CHRONOS_DENY_RAW_SQL=1` (env main-процесса) закрывает raw-SQL досрочно — локальный GUI перестанет читать/писать (для аудита).

## Токены

- Google OAuth access-токен хранится в `localStorage` (`kanban-todo:google-token`) — известный компромисс: при XSS токен календаря доступен скрипту. Митигация: строгая CSP + отсутствие inline-скриптов в проде.
- Supabase-ключи — только anon-key через `.env` (`VITE_*`); service-role в клиент не кладётся никогда.

## Threat model (кратко)

| Угроза | Статус |
| :--- | :--- |
| XSS через Markdown описаний | митигируется `react-markdown` + CSP без inline-скриптов |
| Утечка токена календаря | принятый риск, зафиксирован в README |
| SQL-инъекция через IPC | плейсхолдеры (`$1` → `?`), origin-check |
| Подмена БД | путь БД якорится идентификатором + `CHRONOS_DB_PATH` |

Раскрытие уязвимостей — [SECURITY.md](../SECURITY.md).

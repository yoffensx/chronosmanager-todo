# ADR-0004: Storage-адаптеры GUI

- **Статус:** accepted
- **Дата:** 2026-09-30

## Контекст

GUI должен работать и в десктопе, и в браузере, и с облаком — без ветвления логики фич.

## Решение

Общий интерфейс `Storage` (`gui/shared/storage/`) + адаптеры:

- `tauri-sql.ts` — нативный SQLite (прод);
- `electron-sql.ts` — SQLite через IPC (вне сборки);
- `supabase-sync.ts` / `cloudflare-d1-sync.ts` — облако (опционально);
- `web-fallback.ts` — localStorage (только превью).

Выбор — автоматически в `index.ts`: окружение → сессия Supabase → десктоп-рантайм → localStorage.

## Последствия

- Фичи пишут один код против `Storage`; смена бэкенда не трогает UI.
- Веб-превью никогда не видит прод-БД — только localStorage.

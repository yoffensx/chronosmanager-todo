# Contributing

Спасибо за интерес к Chronosmanager! Короткий регламент — детали в [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Быстрый цикл

```bash
pnpm install
pnpm dev:vite      # быстрая проверка UI
pnpm typecheck && pnpm test
```

## Правила PR

1. Ветка от `main`: `feat/<тема>`, `fix/<тема>`, `docs/<тема>`.
2. Гейты обязаны быть зелёными: `pnpm typecheck`, `pnpm test`, `cargo clippy -- -D warnings`.
3. Миграции БД — только новым файлом `NNNN_*.sql` + регистрация в обоих раннерах (`apps/desktop/src-tauri/src/db.rs`, `electron/main.ts`).
4. **Доки — часть Definition of Done:** поведение меняешь — обнови `README.md` / `docs/` / `docs/adr/` / `CHANGELOG.md`.
5. Runtime-данные (`todo.db`, дампы, `.env`) в коммит не включать.
6. PR — по шаблону (`.github/PULL_REQUEST_TEMPLATE.md`), скриншоты UI-изменений — в описание.

## Коммиты

Conventional Commits: `feat:`, `fix:`, `docs:`, `chore:`, `test:`, `refactor:`.

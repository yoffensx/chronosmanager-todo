# Development

## Требования

- Node 24 + pnpm 11, Rust stable, системные зависимости [Tauri prerequisites](https://tauri.app/start/prerequisites/).

## Цикл

```bash
pnpm install
pnpm dev:vite   # веб-превью, localStorage
pnpm dev        # десктоп, Tauri + SQLite
pnpm typecheck  # tsc --noEmit
pnpm test       # контракты + домен + vitest
```

## Тесты

| Команда внутри `pnpm test` | Что проверяет |
| :--- | :--- |
| `node --test tests/*.test.cjs` | `schema-contract` — паритет миграций Tauri ↔ Electron |
| `tsx --test tests/domain.test.ts tests/kind-completion.test.ts tests/lifecycle-columns.test.ts tests/archive-auto.test.ts` | домен: kind-роли, lifecycle, архив |
| `vitest run` | компонентные тесты UI (`tests/ui/`, jsdom) |

## Гейты Rust

```bash
cargo check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

CI (`.github/workflows/ci.yml`) гоняет web + rust на каждый push в `main` и PR.

## Миграции

Новую миграцию добавляйте файлом `NNNN_<домен>.sql` + регистрацией в обоих раннерах (`src-tauri/src/db.rs`, `electron/main.ts`). Без зелёного `schema-contract` PR не мёрджится.

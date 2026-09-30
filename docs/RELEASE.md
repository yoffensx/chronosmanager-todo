# Release

## Канал дистрибуции (Packages)

- **GitHub Releases** — единственный канал: NSIS `.exe` + MSI из `src-tauri/target/release/bundle/`.
- Триггер: push тега `v*` → `.github/workflows/release.yml` → `tauri-action` создаёт **draft-релиз** `Chronosmanager <tag>` с артефактами.
- npm-публикации нет — это приложение, а не библиотека. Если выделим SDK (`@chronosmanager/*`) — зафиксируем здесь.

## Версионирование

SemVer. При релизе синхронно бампятся три места:

1. `package.json` → `version`;
2. `src-tauri/tauri.conf.json` → `version`;
3. `src-tauri/Cargo.toml` → `version`.

## Чеклист релиза

1. `pnpm typecheck && pnpm test` + `cargo clippy` — зелёные.
2. Обновить [CHANGELOG.md](../CHANGELOG.md) (секция `Unreleased` → `vX.Y.Z`, дата).
3. Бамп версий (три файла выше), коммит, тег `git tag vX.Y.Z && git push --tags`.
4. Дождаться `release.yml`, проверить draft-релиз: оба установщика на месте, ставится на чистой Windows.
5. Опубликовать релиз (снять draft), приложить notes из CHANGELOG.

## Подпись и автообновление

- Сейчас: без code signing и без Tauri updater (бэклог в [ROADMAP.md](ROADMAP.md)).
- После включения подписи — хранить секреты только в GitHub Secrets, в репо не коммитить.

# 📦 Регламент релизов и дистрибуции (Release)

Документ описывает процедуру сборки, версионирования, тестирования и публикации дистрибутивов Chronosmanager.

---

## 1. Канал распространения и артефакты

Основным и единственным каналом распространения десктопного приложения является **[GitHub Releases](https://github.com/yoffensx/chronosmanager-todo/releases)**.

### Форматы дистрибутивов:
- **NSIS Setup Installer (`Chronosmanager_<version>_x64-setup.exe`):**  
  Автономный инсталлятор для персональных рабочих станций. Создает ярлыки в меню «Пуск» и на рабочем столе, регистрирует приложение в списке установленных программ Windows.
- **Windows Installer Package (`Chronosmanager_<version>_x64_en-US.msi`):**  
  Корпоративный MSI-пакет для системных администраторов. Поддерживает развертывание через Active Directory Group Policy (GPO), Microsoft Intune и SCCM в тихом режиме (`/qn`).

> ℹ️ **npm-пакеты:** npm-публикация библиотечных пакетов в настоящее время не производится (`package.json: "private": false`, но секция `files` не публикуется). В случае выделения независимого SDK хранилища пакет будет опубликован под областью имен `@chronosmanager/*`.

---

## 2. Версионирование (SemVer)

Проект строго следует спецификации **Semantic Versioning 2.0.0** (`MAJOR.MINOR.PATCH`):
- `MAJOR` — критические архитектурные изменения схемы БД, требующие ручной миграции.
- `MINOR` — добавление новых фичей (календарь, новые адаптеры, фильтрация).
- `PATCH` — исправление ошибок, оптимизация производительности, обновление зависимостей.

### Тройная синхронизация версий:
При выпуске релиза номер версии обязательно синхронизируется в трех файлах:
1. `package.json` → поле `version`
2. `apps/desktop/src-tauri/tauri.conf.json` → поле `version`
3. `apps/desktop/src-tauri/Cargo.toml` → поле `[package].version`

---

## 3. Чеклист подготовки релиза

Перед выпуском релиза выполните следующие шаги:

```mermaid
flowchart TD
    G1[1. Запуск Quality Gates: pnpm typecheck && pnpm test && cargo clippy] --> G2[2. Проверка схемы: tests/schema-contract.test.cjs]
    G2 --> G3[3. Обновление CHANGELOG.md: секция Unreleased -> vX.Y.Z]
    G3 --> G4[4. Синхронизация версий: package.json, tauri.conf.json, Cargo.toml]
    G4 --> G5[5. Локальная сборка установщиков: pnpm build:win]
    G5 --> G6[6. Тестирование чистой установки NSIS и MSI на Windows]
    G6 --> G7[7. Создание тега: git tag vX.Y.Z && git push --tags]
    G7 --> G8[8. Публикация релиза на GitHub: gh release create]
```

### Команды верификации:
```bash
# 1. Проверка типов TypeScript
pnpm typecheck

# 2. Полный тестовый прогон (Node контракты + domain tests + Vitest)
pnpm test

# 3. Проверка Rust-бэкенда и линтинг Clippy
cargo clippy --manifest-path apps/desktop/src-tauri/Cargo.toml -- -D warnings

# 4. Локальная сборка Windows-бандла
pnpm build:win
```

---

## 4. Публикация через GitHub CLI

После успешной сборки установщики публикуются командой:

```bash
gh release create v0.1.0 \
  "apps/desktop/src-tauri/target/release/bundle/nsis/Chronosmanager_0.1.0_x64-setup.exe#Chronosmanager_0.1.0_x64-setup.exe" \
  "apps/desktop/src-tauri/target/release/bundle/msi/Chronosmanager_0.1.0_x64_en-US.msi#Chronosmanager_0.1.0_x64_en-US.msi" \
  --title "Chronosmanager v0.1.0 — Initial Desktop Release (Tauri 2 + SQLite)" \
  --notes-file RELEASE_NOTES.md
```

---

## 5. Цифровая подпись и автообновление (Roadmap)

- **Code Signing:** В версии v0.1.0 установщики поставляются без цифровой подписи Authenticode. В последующих версиях планируется внедрение подписи через сертификат и интеграция с GitHub Actions Secrets.
- **Tauri Updater:** Включение плагина `@tauri-apps/plugin-updater` для автоматической фоновой доставки обновлений при запуске приложения.

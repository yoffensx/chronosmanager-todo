# GitHub About — заполнить за 1 минуту

GitHub показывает в шапке репозитория `No description, website, or topics provided`,
пока поля не заполнены в **Settings → General → About** (шестерёнка ⚙️ справа от About).
Файлами в репо эти поля не задаются — ниже канон и готовые команды.

## Канон (копировать как есть)

- **Description:** `Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)`
- **Website:** `https://github.com/yoffensx/chronosmanager-todo/releases`
- **Topics:** `tauri` `rust` `react` `typescript` `sqlite` `kanban` `task-management` `calendar` `desktop-app` `offline-first` `tailwindcss` `vite` `dnd-kit`
- **Releases / Packages:** GitHub Releases (NSIS/MSI через `release.yml`); npm-публикации нет. Галочки `Releases` в About — включить; `Packages` появится сам при первой публикации пакета.
- **Social preview:** Settings → Social preview → загрузить `assets/public/icon.png` (временно) или скриншот kanban 1280×640.

## Вариант A — через CLI (быстро)

```bash
gh repo edit yoffensx/chronosmanager-todo \
  --description "Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)" \
  --homepage "https://github.com/yoffensx/chronosmanager-todo/releases"

gh repo edit yoffensx/chronosmanager-todo \
  --add-topic tauri --add-topic rust --add-topic react --add-topic typescript \
  --add-topic sqlite --add-topic kanban --add-topic task-management \
  --add-topic calendar --add-topic desktop-app --add-topic offline-first \
  --add-topic tailwindcss --add-topic vite --add-topic dnd-kit
```

Проверка:

```bash
gh repo view yoffensx/chronosmanager-todo --json description,homepageUrl,repositoryTopics
```

## Вариант B — через веб (без CLI)

1. Открыть https://github.com/yoffensx/chronosmanager-todo → справа блок **About** → ⚙️.
2. Вставить Description и Website из канона выше.
3. В поле Topics добавить по одному: `tauri`, `rust`, `react`, `typescript`, `sqlite`, `kanban`, `task-management`, `calendar`, `desktop-app`, `offline-first`, `tailwindcss`, `vite`, `dnd-kit`.
4. Включить галочки `Releases`, `Deployments` (если нужен), сохранить.

## Зеркало канона в репо

Канон продублирован в трёх местах, чтобы не рассинхронизировался:

1. Шапка [README.md](../README.md) → раздел About.
2. Шапка [AGENTS.md](../AGENTS.md).
3. `package.json` → `description` + `keywords` (+ этот файл).

# GitHub About — регламент и канон метаданных

Документ фиксирует официальные метаданные репозитория `yoffensx/chronosmanager-todo` на GitHub (описание, сайт, темы/топики, галочки релизов).

---

## 📌 Канонические метаданные (SSOT)

| Поле | Официальное значение |
| :--- | :--- |
| **Description** | `Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)` |
| **Website (Homepage)** | `https://github.com/yoffensx/chronosmanager-todo/releases` |
| **Topics** | `tauri`, `rust`, `react`, `typescript`, `sqlite`, `kanban`, `task-management`, `calendar`, `desktop-app`, `offline-first`, `tailwindcss`, `vite`, `dnd-kit` |
| **Releases / Packages** | Галочка **Releases** включена (NSIS `.exe` + MSI публикуются по тегам `v*`). npm-пакетов нет |
| **Social preview** | Изображение 1280×640 px (`assets/screenshots/kanban.png` или мастер-иконка `assets/public/icon.png`) |

---

## 🚀 Команды синхронизации через GitHub CLI (`gh`)

Для мгновенного применения или проверки канона через терминал:

```bash
# 1. Установка описания и домашней страницы
gh repo edit yoffensx/chronosmanager-todo \
  --description "Offline-first desktop Kanban + Calendar — single source of truth for tasks (Tauri 2, React, SQLite)" \
  --homepage "https://github.com/yoffensx/chronosmanager-todo/releases"

# 2. Добавление всех канонических тем (topics)
gh repo edit yoffensx/chronosmanager-todo \
  --add-topic tauri --add-topic rust --add-topic react --add-topic typescript \
  --add-topic sqlite --add-topic kanban --add-topic task-management \
  --add-topic calendar --add-topic desktop-app --add-topic offline-first \
  --add-topic tailwindcss --add-topic vite --add-topic dnd-kit

# 3. Верификация применённых значений
gh repo view yoffensx/chronosmanager-todo --json description,homepageUrl,repositoryTopics,latestRelease
```

---

## 🌐 Ручная настройка через Web UI

1. Перейдите на главную страницу репозитория: `https://github.com/yoffensx/chronosmanager-todo`.
2. В правой колонке найдите блок **About** и нажмите иконку шестерёнки ⚙️.
3. В поле **Description** вставьте каноническое описание.
4. В поле **Website** укажите URL релизов.
5. В поле **Topics** введите перечисленные 13 тегов.
6. Отметьте чекбокс **Releases**.
7. Нажмите кнопку **Save changes**.

---

## 🔄 Зеркалирование канона в кодовой базе

Для предотвращения рассинхронизации канон продублирован в ключевых файлах:
1. Шапка корневого [README.md](../README.md) (таблица About и бейджи).
2. [package.json](../package.json) (секции `description`, `homepage`, `keywords`).
3. [src-tauri/Cargo.toml](../src-tauri/Cargo.toml) (секции `description`, `homepage`, `repository`).
4. [AGENTS.md](../AGENTS.md) (инварианты и описание для AI-ассистентов).

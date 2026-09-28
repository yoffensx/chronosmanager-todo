"""Генератор Dataview-дашборда для корня Projects Obsidian Vault.

Обновляет ``<vault>/Projects/_dashboard.md`` in-place: активные задачи, срочные
To Do (high/critical), недавно завершённые и распределение по проектам — всё
через Dataview-запросы, читающие frontmatter карточек.
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

_DASHBOARD_TEMPLATE = """---
dashboard: true
updated_at: "{now}"
---

# 🚀 Центр управления задачами Aegis (Platform Dashboard)

> **Единый источник правды:** `D:\\STORAGEKIR\\Projects`  
> **Синхронизация:** `talos` (нативный obsidian-todo) · **Обновлено:** `{now}`

---

## ⚡ Активные задачи в работе (`In Progress`)

```dataview
TABLE priority as "Приоритет", submodule as "Сабмодуль", created_at as "Создана"
FROM "Projects"
WHERE contains(file.folder, "In Progress") AND !contains(file.name, "_")
SORT file.mtime DESC
```

---

## 🔥 Срочные задачи к выполнению (`To Do` — High / Critical)

```dataview
TABLE priority as "Приоритет", submodule as "Сабмодуль"
FROM "Projects"
WHERE contains(file.folder, "To Do") AND (priority = "critical" OR priority = "high")
SORT priority DESC, file.mtime DESC
LIMIT 20
```

---

## ✅ Недавно завершённые задачи (`Done`)

```dataview
TABLE completed_at as "Дата завершения", submodule as "Сабмодуль"
FROM "Projects"
WHERE contains(file.folder, "Done") AND completed_at
SORT completed_at DESC
LIMIT 15
```

---

## 📊 Распределение задач по проектам

```dataview
TABLE length(rows) as "Всего задач"
FROM "Projects"
WHERE !contains(file.name, "_")
GROUP BY split(file.folder, "/")[1] as Проект
```
"""


def sync_dashboard(projects_dir: str | Path) -> str:
    """Перезаписывает ``_dashboard.md`` в каталоге проектов.

    Args:
        projects_dir: каталог ``<vault>/Projects``.

    Returns:
        Абсолютный путь к записанному файлу.
    """
    dashboard_path = Path(projects_dir) / "_dashboard.md"
    now = datetime.now(timezone.utc).isoformat()
    dashboard_path.write_text(_DASHBOARD_TEMPLATE.format(now=now), encoding="utf-8")
    return str(dashboard_path)

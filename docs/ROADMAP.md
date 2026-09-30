# Roadmap

## Сделано

- [x] Tauri 2 — единственный прод-рантайм (dev + prod, Windows NSIS/MSI)
- [x] SQLite SSOT (`todo.db`), версионированные миграции 0001–0011
- [x] Kanban lifecycle `todo → ready → in_progress → blocked → done` + самовосстановление
- [x] Календарь «Месяц/Неделя», метки, подзадачи, приоритеты, Markdown-описания
- [x] CI (typecheck + tests + clippy) и релизный пайплайн (draft Release на тег `v*`)

## Дальше

- [ ] Скриншоты в `assets/screenshots/` (`kanban.png`, `calendar.png`, `task-dialog.png`)
- [ ] Windows code signing + Tauri updater (автообновление)
- [ ] Экспорт/импорт досок (JSON/Markdown), встроенные шаблоны досок
- [ ] Конфликт-резолвер для облачных синков (Supabase/D1)
- [ ] Сайт-визитка / хостинг docs, social preview для GitHub About
- [ ] `arm64` сборка Windows, проверка на Windows 10/11 Home/Pro

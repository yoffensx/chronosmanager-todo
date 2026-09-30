# Changelog

Формат — [Keep a Changelog](https://keepachangelog.com/ru/1.0.0/), версии — SemVer.

## [Unreleased]

- Прод-оформление: About/topics/packages в README + `docs/GITHUB-ABOUT.md`, `docs/` + ADR 0000–0006, CONTRIBUTING/SECURITY/SUPPORT, GitHub-шаблоны.
- Консолидация на единственный `main`: смержен dependabot-бамп serde 1.0.228→1.0.229; из `fix/rls-security-perf` точечно перенесены `electron/sql-guard.ts` (врезан в `db-select`/`db-select-all`/`db-execute`, тест `tests/sql-guard.test.ts`) и `scripts/backup.py`.

## [0.1.0] — 2026-09-30

- Standalone-репозиторий (история из `talos/apps/chronos`).
- Tauri 2 — единственный прод-рантайм; SQLite SSOT, миграции 0001–0011.
- Kanban lifecycle `todo/ready/in_progress/blocked/done`, календарь, метки, подзадачи.
- CI (`ci.yml`) + релизы Windows (`release.yml`, draft на тег `v*`).

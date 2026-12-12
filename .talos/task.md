---
id: 99ae32a9-ddc4-49e1-b032-f5d85b5866f2
board: chronosmanager-todo
title: '[feat] Import dry-run: preview импорта без выполнения'
status: done
type: feat
priority: medium
---

# [feat] Import dry-run: preview импорта без выполнения

## 🎯 Цель
Цель: dry-run импорта chronos-backup v1 (валидация+план без COMMIT) в storage-слое и UI-предпросмотр. Файлы: packages/storage/src/export-import-sql.ts, sql-common.ts, packages/features/settings/components/backup-section.tsx, tests/. DoD: тесты dry-run зелёные, pnpm typecheck+test зелёные. Ограничения: diff < 250 строк.

## ✅ Чеклист (DoD)
- [x] Storage API: planImportDryRun + importBackupJson({dryRun})
- [x] UI: чекбокс сухого прогона в backup-section
- [x] Тесты: dry-run без записей транспорта, невалидный бэкап, round-trip

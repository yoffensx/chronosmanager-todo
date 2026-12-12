---
id: 01871aa9-57f7-47c8-a471-b3cbaac1fd2b
board: chronosmanager-todo
title: '[feat] chronos-sdk: TS-клиент REST-контракта ADR-0011'
status: done
type: feat
priority: medium
---

# [feat] chronos-sdk: TS-клиент REST-контракта ADR-0011

## 🎯 Цель
Цель: пакет @chronos/sdk — типизированный TS-клиент REST-контракта ADR-0011 (chronos-api /api/*): tasks CRUD-операции, move/done/note, summary, ChronosApiError; fetch инжектится. Файлы: packages/chronos-sdk (новый), tests/chronos-sdk.test.ts, tsconfig aliases. DoD: typecheck + pnpm test зелёные.

## ✅ Чеклист (DoD)
- [x] Пакет @chronos/sdk: клиент, типы, ошибки (src/client.ts, types.ts)
- [x] Тесты на mock-fetch: URLs, методы, ошибки 404/409
- [x] README пакета, CHANGELOG/ROADMAP, гейты

---
id: d42674de-5ca6-47b7-b124-60d0a7336418
board: chronosmanager-todo
title: '[fix] chronos-mcp: resilient startup (tools/list без стора, crash-лог, timeouts)'
status: done
type: feat
priority: high
---

# [fix] chronos-mcp: resilient startup (tools/list без стора, crash-лог, timeouts)

## 🎯 Цель
Цель: chronos-mcp не умирает от недоступного стора на tools/list, падения логируются, клиентские таймауты в opencode.json. Файлы: apps/chronos-mcp/chronos_mcp/server.py + тесты. DoD: тесты зелёные, stdio-проба с битой БД отвечает tools/list.

## ✅ Чеклист (DoD)
- [x] list_tools не требует инициализированного стора
- [x] Падения тулов и main логируются warning/exception
- [x] Timeouts chronos в opencode.json + stdio-проба с битой БД

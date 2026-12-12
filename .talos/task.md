---
id: d7344343-40a5-489a-9ac2-9692d845954a
board: chronosmanager-todo
title: '[fix] chronos-store: централизованный резолв БД (CHRONOS_DB_PATH → AEGIS_DATA)'
status: done
type: feat
priority: medium
---

# [fix] chronos-store: централизованный резолв БД (CHRONOS_DB_PATH → AEGIS_DATA)

## 🎯 Цель
Пункт 3 списка улучшений chronosmanager: store дефолтится в GUI-тень без env.

## ✅ Чеклист (DoD)
- [x] Выполнить реализацию задачи
- [x] Доска chronosmanager → каноническая chronosmanager-todo, placeholder удалён
- [x] GUI-тень todo.db архивирована (SSOT через CHRONOS_DB_PATH)
- [x] chronos-store: резолв БД CHRONOS_DB_PATH → AEGIS_DATA → GUI
- [x] Изоляция board_routing теста от живого .talos/task.md

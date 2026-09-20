---
name: chronos-ops
title: Управление канбан-досками и задачами платформы
description: Строгий регламент ведения жизненного цикла задач платформы Aegis через единый источник правды (MCP chronosmanager).
tools:
  - chronosmanager__list_boards
  - chronosmanager__list_columns
  - chronosmanager__list_tasks
  - chronosmanager__create_task
  - chronosmanager__update_task
tags:
  - kanban
  - chronos
  - ops
---

# Скилл: Управление задачами платформы (Chronosmanager)

## Инвариант
Все задачи платформы и её сабмодулей ведутся **строго через MCP-сервер chronosmanager**.

## Правила жизненного цикла
1. **Поиск доски модуля:**
   - Вызвать `list_boards` и найти ID доски соответствующего модуля (например, `aegis-platform`, `behemoth-pentest`, `sybil-recon`).
2. **Создание задачи:**
   - Новые задачи создаются в столбце `To Do` через `create_task`.
3. **Взятие в работу:**
   - Перед стартом выполнения задача переводится в столбец `In Progress` (`update_task`).
4. **Завершение работы:**
   - После выполнения и верификации задача ОБЯЗАТЕЛЬНО переносится в столбец `Done` с указанием текущей даты завершения (`completedAt`).

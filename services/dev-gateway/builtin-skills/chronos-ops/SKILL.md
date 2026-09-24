---
name: chronos-ops
title: Управление канбан-досками и задачами платформы (Obsidian Todo MCP)
description: Строгий регламент ведения жизненного цикла задач платформы Aegis через единый источник правды — Obsidian Vault D:/STORAGEKIR/Projects (MCP obsidian-todo).
tools:
  - obsidian-todo__get_project_overview
  - obsidian-todo__list_projects
  - obsidian-todo__create_task
  - obsidian-todo__update_task
  - obsidian-todo__create_subtask
  - obsidian-todo__update_subtask
  - obsidian-todo__finalize_task
  - obsidian-todo__audit_tasks
tags:
  - kanban
  - obsidian
  - chronos
  - ops
---

# Скилл: Управление задачами платформы (Obsidian Todo MCP)

> **Статус:** Полная замена устаревшего SQLite-сервера Chronosmanager. Единый источник правды: Obsidian Vault `D:/STORAGEKIR/Projects`.

## Инвариант
Все задачи платформы и её сабмодулей ведутся **строго через MCP-сервер obsidian-todo** в Obsidian Vault (`D:/STORAGEKIR/Projects`).

## Жизненный цикл задачи (To Do → Doing → Done)
1. **Discovery (Сбор контекста проекта):**
   - Вызвать `obsidian-todo__get_project_overview(project=<Project Name>, limit_done=5)` для проверки открытых задач и контекста.
2. **Создание задачи (To Do):**
   - Новые задачи создаются через `obsidian-todo__create_task(project=<Project Name>, column="To Do", title, description, priority)`.
3. **Взятие в работу (In Progress / Doing):**
   - Перед стартом выполнения задача переводится в столбец `In Progress` через `obsidian-todo__update_task(id, column="In Progress")`.
4. **Подзадачи (Subtasks):**
   - Декомпозиция через `obsidian-todo__create_subtask(taskId, title)`.
   - По завершении шагов помечать `obsidian-todo__update_subtask(id, done=true)`.
5. **Завершение работы (Done):**
   - По окончании работы ОБЯЗАТЕЛЬНО вызвать `obsidian-todo__finalize_task(id, summary="...")` или вручную перенести через `obsidian-todo__update_task(id, column="Done", completed_at=<ISO 8601>)`.

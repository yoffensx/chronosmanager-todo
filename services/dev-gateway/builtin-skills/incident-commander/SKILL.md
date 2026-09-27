---
name: incident-commander
title: Командир инцидентов — регламент реакции на сбои сервисов платформы
description: Пошаговый протокол диагностики и купирования инцидента Aegis — локализация (контейнер/логи/метрики), оценка blast radius, восстановление, постмортем. Работает поверх Docker MCP, Loki и Flare.
tools:
  - docker-ops__list_containers
  - docker-ops__get_container_logs
  - docker-ops__inspect_container
  - docker-ops__restart_container
tags:
  - ops
  - incident
  - runbook
  - reliability
---

# Скилл: Командир инцидентов

## Инварианты безопасности
1. **Диагностика до действий:** запрещено перезапускать/останавливать что-либо до фиксации симптомов (статусы, последние логи, недавние изменения — `git log` / changelog).
2. **Данные дороже простоя:** любые операции над томами `$AEGIS_DATA` — только через database-aware процедуры (`pg_dump`); rsync живого PostgreSQL запрещён.
3. **Фиксация:** все ручные действия на проде фиксируются в журнале `HOTFIX_DIRTY.log` (см. скилл `server-hotfix`).

---

## 1. Локализация (Triage)
* `docker-ops__list_containers` (all: true) — найти контейнеры в статусах `exited`, `unhealthy`, `restarting` (CrashLoopBackOff).
* `docker-ops__get_container_logs` (tail: 200) — типовые причины: connection refused к PostgreSQL (база не поднята), missing env/secret, port already in use, permission denied на томе `$AEGIS_DATA`.
* Проверить недавние изменения: `gateway__changelog` по репозиторию сервиса — что деплоилось последним.

## 2. Оценка поражённой зоны (Blast Radius)
* Определить потребителей упавшего сервиса по карте топологии (кто ходит по HTTP/NATS): упал ли только сервис или каскад.
* По графикам Loki/Metrics: когда началось, коррелирует ли с деплоем/ротацией/конфигом.
* Секреты и конфиги: проверить, не истёк ли `secret_ref` (`bitwarden://`) в vault-sync.

## 3. Купирование
* Внешняя причина устранена (порт/секрет/место на диске) → `docker-ops__restart_container`, контроль перехода в `healthy`.
* Плохой новый релиз → откат через ops-meta (`make rollback`), а не правки вживую.
* Зависший upstream MCP-гейтвея → health-check гейтвея реанимирует автоматически; ручной `POST /api/servers/reload` — резерв.

## 4. Постмортем
* Зафиксировать: таймлайн, корневую причину, что купировало, что предотвращает повтор.
* Завести задачу в Obsidian (проект репозитория сервиса) на устранение корневой причины — инцидент не закрыт без карточки.
* Обновить runbook (`docs/operations/`), если сценарий был не описан.

---
name: docker-troubleshooting
title: Диагностика и траблшутинг контейнеров Docker & Compose
description: Регламент инспекции состояния контейнеров платформы, анализа логов сбоев, проверки healthcheck и безопасного перезапуска сервисов через Docker MCP.
tools:
  - docker-ops__list_containers
  - docker-ops__get_container_logs
  - docker-ops__restart_container
  - docker-ops__inspect_container
tags:
  - docker
  - ops
  - troubleshooting
  - infra
---

# Скилл: Диагностика и траблшутинг контейнеров Docker

## Инвариант безопасности
* Никогда не удалять контейнеры баз данных (`postgres`, `platform-db`) с флагом `-v` (удаление томов). Данные живут strictly под `$AEGIS_DATA`.

---

## 1. Экспресс-инспекция состояния (`docker-ops__list_containers`)
* Проверить список всех контейнеров (`all: true`).
* Выявить контейнеры в статусах:
  * `exited (1)` или `exited (137)` (OOMKilled — нехватка памяти);
  * `unhealthy` — сбой проверки `healthcheck`;
  * `restarting` — бесконечный цикл падения (*CrashLoopBackOff*).

---

## 2. Анализ логов сбоя (`docker-ops__get_container_logs`)
1. Запросить последние 100 строк логов проблемного сервиса (`tail: 100`).
2. Типичные причины сбоев на платформе Aegis:
   * **Connection refused к PostgreSQL:** база еще не поднялась (`start_period` или сбой сети `gateway-net`);
   * **Missing environment variable:** не задан обязательный секрет или токен в `.env`;
   * **Port already in use:** конфликт портов с другим процессом на хосте;
   * **Permission denied на томе:** некорректные права на директорию данных под `$AEGIS_DATA`.

---

## 3. Проверка метаданных (`docker-ops__inspect_container`)
* Проверить статус healthcheck: команду проверки и вывод последней попытки (*Last output*).
* Проверить привязанные сети (`Networks`) — контейнеры обязаны находиться в общей сети `gateway-net`.

---

## 4. Восстановление сервиса (`docker-ops__restart_container`)
* После устранения внешней причины (освобождение порта, применение конфигурации) перезапустить упавший контейнер.
* Проконтролировать переход статуса в `healthy`.

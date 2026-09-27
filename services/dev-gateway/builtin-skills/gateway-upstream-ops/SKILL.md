---
name: gateway-upstream-ops
title: Операции с upstream MCP-гейтвея — включение, выключение, диагностика
description: Регламент динамического управления upstream-серверами гейтвея (:8790 runtime / :8791 dev) без правки JSON руками и без рестарта — enable/disable через REST API, reload, health-check, аудит.
tools: []
tags:
  - mcp
  - gateway
  - ops
  - runbook
---

# Скилл: Операции с upstream MCP-гейтвея

## Инварианты
1. **Без рестарта:** включение/выключение upstream делается REST-вызовом к живому гейтвею; рестарт процесса — последний резерв.
2. **Конфиг — следствие флага:** `PATCH /api/servers/:name` сам пишет флаг `enabled` обратно в конфиг; ручная правка JSON при живом гейтвее запрещена (рассинхрон).
3. **Аудит:** каждое включение/отключение и reconnect попадает в audit.log гейтвея — опирайся на него в разборе.

---

## 1. Состав и состояние
* `GET /api/servers` — список upstream'ов: транспорт, `enabled`, `connected`, число инструментов, последняя ошибка.
* `GET /api/tools?categories=development` — какие инструменты реально доступны (internal + подключённые upstream).

## 2. Включение upstream (enable)
* `PATCH /api/servers/<name>` с телом `{"enabled": true}`:
  * флаг пишется в конфиг-файл гейтвея;
  * соединение поднимается точечно (stdio spawn + handshake + listTools), чужие серверы не трогаются.
* Ошибка подключения не откатывает флаг — статус сервера останется `enabled: true, connected: false` с текстом ошибки; устраните причину (команда/URL/секрет) и повторите PATCH.
* Если инструмент нового сервера не виден — `gateway__sync_rules` (пере-генерация правил/скиллов) и проверка кэша `GET /api/tools`.

## 3. Выключение upstream (disable)
* `PATCH /api/servers/<name>` с `{"enabled": false}`: соединение рвётся, инструменты сервера точечно снимаются с кэша; internal-инструменты и чужие серверы сохраняются.
* После выключения агентам, ссылавшимся на инструменты сервера, доступны только internal и остальные upstream'ы — сообщите об этом в ответе.

## 4. Диагностика и восстановление
* Зависший/упавший upstream детектируется health-check ping'ом (интервал `MCP_GATEWAY_HEALTH_INTERVAL_MS`, 0 = off): инструменты снимаются точечно, reconnect с backoff до `MCP_GATEWAY_RECONNECT_MAX_ATTEMPTS`.
* Таймаут вызова инструмента — `MCP_GATEWAY_TOOL_TIMEOUT_MS`; при срыве гейтвей сам делает reconnect и одну повторную попытку.
* Полный пересбор: `POST /api/servers/reload` (переподключение всех включённых) — только когда точечные операции не помогли.
* Конфиг-файлы: `services/dev-gateway/config/servers.dev.json` (dev) / runtime-конфиг (prod); правки конфига при выключенном гейтвее законны — при старте гейтвей прочитает файл.

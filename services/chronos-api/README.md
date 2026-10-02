# chronos-api

HTTP-фасад домена Chronos для платформенного контура Aegis ([ADR-0011] в
aegis-platform, монорепо-таксономия — [ADR-0008] этого репозитория).

## Эндпоинты

| Путь        | Назначение                                                                  |
| :---------- | :-------------------------------------------------------------------------- |
| `/healthz`  | Живость: статус, число инструментов, состояние SSOT-пути (`CHRONOS_DB_PATH`) |
| `/metrics`  | Prometheus-текст: `chronos_api_up`, `chronos_api_tools_total`, http-счётчики |
| `/mcp`      | MCP streamable-HTTP (stateless, JSON): инструменты `chronos__*`              |

Стор — тот же `ChronosTaskStore`, что у MCP stdio (`CHRONOS_DB_PATH`); в контейнере
путь `/data/todo.db` (volume `${CHRONOS_DATA_DIR}`). PG-адаптер
`ChronosPgTaskStore` и издатель шины `aegis_event_bus` — следующая итерация
(чек-лист ADR-0011).

## Запуск локально

```bash
uv sync                      # workspace: chronos-mcp + chronos-store + chronos-api
CHRONOS_DB_PATH=/tmp/todo.db uv run python -m chronos_api
# → http://127.0.0.1:8450/healthz
```

## Образ

```bash
docker build -f services/chronos-api/Containerfile \
             -t ghcr.io/yoffensx/chronosmanager:<tag> .
docker run -p 8450:8450 -v "$PWD/.data:/data" \
  ghcr.io/yoffensx/chronosmanager:<tag>
```

Контекст сборки — **корень репозитория**: в образ входят workspace-манифесты,
исходники `chronos_mcp`/`chronos_store`/`chronos_api` и SSOT-миграции
`packages/db-schema/migrations` (их резолвит chronos-store).

## Деплой

ops-meta: `deploy/compose/chronos.yaml`, compose-профиль `chronos` — включается
`CHRONOS_ENABLED=1` в env-профиле платформы; edge-маршрут `/chronos/*`.

[ADR-0008]: ../../docs/adr/0008-monorepo-taxonomy-db-schema-ssot.md
[ADR-0011]: https://github.com/yoffensx/aegis-platform/blob/main/docs/adr/adr-0011-chronosmanager-ops-integration.md

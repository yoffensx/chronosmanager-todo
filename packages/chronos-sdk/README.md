# @chronos/sdk

Типизированный TS-клиент REST-контракта Chronos (ADR-0011) — тонкие обёртки над `services/chronos-api` (`/api/*` + `/healthz`). Потребители без MCP-клиента: athena-brain (telegram-bot, hermes), `aegis task` (CLI/TUI).

```ts
import { ChronosSdk } from "@chronos/sdk";

const chronos = new ChronosSdk({ baseUrl: "http://chronos-api:8000" });

await chronos.health();
const cards = await chronos.listTasks({ status: "In Progress" });
const card = await chronos.createTask({
  project: "aegis-harness",
  title: "Задача",
  description: "Цель: … DoD: …",
});
await chronos.moveTask(card.id, { status: "Done" });
const done = await chronos.finalizeTask(card.id, { summary: "Готово: тесты зелёные" });
```

## Методы

| Метод | Маршрут | Возврат |
| :--- | :--- | :--- |
| `health()` | `GET /healthz` | произвольный JSON живости |
| `listTasks({status?})` | `GET /api/tasks` | `ChronosCard[]` (фильтр доской — на стороне потребителя) |
| `createTask(input)` | `POST /api/tasks` (201) | `ChronosCard` |
| `getTask(id)` | `GET /api/tasks/{id}` | `ChronosCard` |
| `moveTask(id, {status, project?})` | `POST /api/tasks/{id}/move` | результат стора |
| `finalizeTask(id, {summary?, force?})` | `POST /api/tasks/{id}/done` | receipt (`ChronosDoneResult`) |
| `addNote(id, text)` | `POST /api/tasks/{id}/note` | результат обновления |
| `getSummary()` | `GET /api/summary` | счётчики по колонкам |

## Ошибки и транспорт

- HTTP-ответы вне 2xx бросают `ChronosApiError` (`status` + тело + путь в сообщении) — потребители различают 404/409/400 по `error.status`.
- Конструктор принимает `fetchFn` (инъекция транспорта для тестов и кастомных рантаймов) и `headers` (токен периметра поверх клиентских).

## Статус миграции потребителей

Пакет внедрён в монорепо; перевод athena-потребителей (telegram-bot `chronos-client.ts`, hermes `mentor.ts`) на этот клиент — следующий шаг (отдельные репозитории делают это своими коммитами).

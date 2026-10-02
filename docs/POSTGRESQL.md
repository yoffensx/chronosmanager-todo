# 🐘 Архитектура PostgreSQL SSOT для Aegis Platform

Документ описывает централизованное хранение задач, канбан-досок и календаря в **PostgreSQL** для распределённых бэкендов и микросервисов платформы Aegis (`argus-bot`, `behemoth-pentest`, `sybil-recon`, `talos`), а также синхронизацию с десктопным GUI Chronosmanager в реальном времени.

---

## 1. Контекст и архитектура

В распределённой среде Aegis Platform микросервисы исполняются на независимых Linux-нодах и в OCI-контейнерах, не имея прямого доступа к файловой системе Windows-хоста. 

Для одновременного чтения и записи задач несколькими демонами используется централизованный инстанс **PostgreSQL** под `$AEGIS_DATA`, поддерживающий:
1. **Row Level Security (RLS)** — изоляция данных на уровне пользователей и сервисных токенов.
2. **Native Pub/Sub (`LISTEN / NOTIFY`)** — мгновенные push-уведомления об изменениях задач без оверхеда polling-запросов.
3. **Двусторонние триггеры** — согласованность статусов (`done` ↔ `completed`) и временных меток (`updated_at`).
4. **WebSocket Realtime** — реактивное обновление десктопного интерфейса Chronosmanager.

### Топология взаимодействия:

```text
┌────────────────────────────────────────────────────────────────────────┐
│                        AEGIS PLATFORM DATA LAYER                       │
│                                                                        │
│   PostgreSQL 17 (:5432) under $AEGIS_DATA (argus-postgres)             │
│   ├── Tables: boards, columns, tasks, subtasks, calendars, templates    │
│   ├── Trigger: chronos_notify_trigger()                                │
│   ├── Channel: chronos_events (LISTEN / NOTIFY)                        │
│   └── Publication: supabase_realtime                                   │
└───────────────────────▲────────────────────────▲───────────────────────┘
                        │                        │
            pg_notify   │                        │ WebSocket / HTTP
       (asyncpg / libpq)│                        │ (SupabaseSyncStorage)
                        │                        │
         ┌──────────────┴──────────────┐  ┌──────┴────────────────┐
         │ Distributed Linux Daemons   │  │ Windows Desktop       │
         │ • argus-bot                 │  │ Chronosmanager GUI    │
         │ • behemoth-pentest          │  │ (Мгновенный реактивный│
         │ • sybil-recon               │  │  рендеринг UI)        │
         │ • talos supervisor          │  └───────────────────────┘
         └─────────────────────────────┘
```

---

## 2. Развёртывание схемы

Схема полностью идемпотентна и поддерживает как автономный PostgreSQL 17 (`argus-postgres`), так и инстансы под управлением Supabase/PostgREST.

### Вариант A. Через Python-раннер (рекомендуется)
```bash
python scripts/deploy_postgres.py --url postgresql://postgres:postgres@127.0.0.1:5432/control_db
```

### Вариант B. Напрямую через `psql`
```bash
psql "postgresql://postgres:postgres@127.0.0.1:5432/control_db" -f scripts/aegis_postgres_deploy.sql
```

---

## 3. Интеграция с Linux-демонами Aegis

### 3.1. Подписка на события в реальном времени (`LISTEN chronos_events`)

Любой демон на Python (`asyncpg`) может подписаться на поток событий одной строкой без опроса базы:

```python
import asyncio
import json
import asyncpg

async def on_task_event(conn, pid, channel, payload):
    event = json.loads(payload)
    table = event["table"]
    action = event["action"] # INSERT | UPDATE | DELETE
    record = event.get("record") or event.get("old")
    print(f"[{channel}] {table} {action}: id={event['id']} title='{record.get('title')}'")

async def main():
    conn = await asyncpg.connect("postgresql://postgres:postgres@127.0.0.1:5432/control_db")
    await conn.add_listener("chronos_events", on_task_event)
    print("[*] Подписка на chronos_events активна. Ожидание событий...")
    while True:
        await asyncio.sleep(3600)

if __name__ == "__main__":
    asyncio.run(main())
```

### 3.2. Создание задачи демоном через SQL

```python
import asyncpg
import uuid

async def create_agent_task(title: str, description: str, priority: str = "high"):
    conn = await asyncpg.connect("postgresql://postgres:postgres@127.0.0.1:5432/control_db")
    
    # 1. Получаем дефолтную доску и колонку 'todo'
    col = await conn.fetchrow("""
        SELECT c.id as col_id, c.board_id 
        FROM columns c 
        WHERE c.kind = 'todo' 
        LIMIT 1
    """)
    if not col:
        raise RuntimeError("Колонка 'todo' не найдена")

    task_id = uuid.uuid4()
    await conn.execute("""
        INSERT INTO tasks (id, board_id, column_id, title, description, priority)
        VALUES ($1, $2, $3, $4, $5, $6)
    """, task_id, col["board_id"], col["col_id"], title, description, priority)
    
    # Сразу после INSERT триггер chronos_notify_trigger оповестит всех подписчиков
    # и десктопный интерфейс Chronosmanager обновится без перезагрузки!
    print(f"[+] Создана задача {task_id}")
    await conn.close()
```

---

## 4. Настройка Chronosmanager GUI

Чтобы десктопный клиент Chronosmanager переключился на централизованный PostgreSQL с живым Realtime:

1. Создать или отредактировать `.env.local` в корне `chronosmanager`:
   ```bash
   VITE_SUPABASE_URL="http://127.0.0.1:8000"
   VITE_SUPABASE_ANON_KEY="<SERVICE_OR_ANON_TOKEN>"
   ```
2. Запустить приложение:
   ```bash
   pnpm dev
   ```
Клиент автоматически активирует адаптер `SupabaseSyncStorage`, синхронизируя все карточки, метки, подзадачи и календари с PostgreSQL.

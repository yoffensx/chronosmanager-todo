#!/usr/bin/env python3
"""
deploy_postgres.py — Накатка схемы Chronosmanager PostgreSQL SSOT для Aegis Platform.

Использование:
  python scripts/deploy_postgres.py
  python scripts/deploy_postgres.py --url postgresql://postgres:secret@localhost:5432/control_db
  python scripts/deploy_postgres.py --host 127.0.0.1 --port 5432 --user postgres --password secret --db control_db
"""

import argparse
import os
import sys
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Накатка PostgreSQL схемы Chronosmanager"
    )
    parser.add_argument(
        "--url",
        default=os.getenv("CHRONOS_PG_URL") or os.getenv("DATABASE_URL"),
        help="Строка подключения postgresql://...",
    )
    parser.add_argument("--host", default=os.getenv("PGHOST", "127.0.0.1"))
    parser.add_argument("--port", type=int, default=int(os.getenv("PGPORT", "5432")))
    parser.add_argument("--user", default=os.getenv("PGUSER", "postgres"))
    parser.add_argument("--password", default=os.getenv("PGPASSWORD", "postgres"))
    parser.add_argument("--db", default=os.getenv("PGDATABASE", "control_db"))
    parser.add_argument(
        "--file", default=str(Path(__file__).parent / "aegis_postgres_deploy.sql")
    )

    args = parser.parse_args()

    sql_path = Path(args.file)
    if not sql_path.exists():
        print(f"[-] Файл схемы не найден: {sql_path}", file=sys.stderr)
        return 1

    sql_content = sql_path.read_text(encoding="utf-8")

    # Попытка подключиться через psycopg / psycopg2 / asyncpg
    conn = None
    db_errors: tuple[type[Exception], ...] = ()
    try:
        import psycopg

        db_errors = (psycopg.Error,)

        if args.url:
            conn = psycopg.connect(args.url, autocommit=True)
        else:
            conn = psycopg.connect(
                host=args.host,
                port=args.port,
                user=args.user,
                password=args.password,
                dbname=args.db,
                autocommit=True,
            )
        print("[+] Подключение через psycopg (v3) установлено.")
    except ImportError:
        try:
            import psycopg2

            db_errors = (psycopg2.Error,)

            if args.url:
                conn = psycopg2.connect(args.url)
            else:
                conn = psycopg2.connect(
                    host=args.host,
                    port=args.port,
                    user=args.user,
                    password=args.password,
                    dbname=args.db,
                )
            conn.autocommit = True
            print("[+] Подключение через psycopg2 установлено.")
        except ImportError:
            print("[-] Ни psycopg, ни psycopg2 не установлены.", file=sys.stderr)
            print("[*] Вы можете выполнить SQL напрямую через psql:")
            conn_target = (
                args.url
                or f"postgresql://{args.user}:{args.password}@{args.host}:{args.port}/{args.db}"
            )
            print(f'    psql "{conn_target}" -f "{sql_path}"')
            return 2

    try:
        with conn.cursor() as cur:
            print("[*] Применение схемы aegis_postgres_deploy.sql...")
            cur.execute(sql_content)
        print("[+] Схема Chronosmanager успешно развернута в PostgreSQL!")
        print("[+] Активен канал уведомлений: LISTEN chronos_events;")
        print("[+] Настроены RLS, триггеры updated_at и синхронизация подзадач.")
        return 0
    except db_errors as e:
        print(f"[-] Ошибка при выполнении SQL: {e}", file=sys.stderr)
        return 3
    finally:
        if conn:
            conn.close()


if __name__ == "__main__":
    sys.exit(main())

"""check-wheel-install.py — интеграционная проверка установки chronos-store из wheel.

ADR-0008 / веха 2.6 (Волна 0): force-include "../db-schema" в pyproject вшивает
SSOT-миграции в wheel (chronos_store/db_schema). Скрипт воспроизводит реальный
сценарий внешнего потребителя: сборка wheel -> изолированный venv -> установка
-> импорт из чужого CWD -> миграции резолвятся из package-data (site-packages),
а не из монорепо. Изоляция гарантирована на этапе установки: локальное zero-dep
колеко ставится с `--offline` (никаких обращений к индексам); сборочному бэкенду
(hatchling) разрешён доступ к кэшу/PyPI — на свежем CI-раннере кэш может быть
пуст. CHRONOS_MIGRATIONS_DIR из окружения вычищается.

Запуск: uv run --package chronos-api python ops/tools/check-wheel-install.py
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
EXPECTED_MIGRATIONS = 14

PROBE = r"""
import json
from pathlib import Path

from chronos_store.sqlite_schema import MIGRATIONS, _canonical_migrations_dir, _migration_sql

mig_dir = _canonical_migrations_dir()
first_file = MIGRATIONS[0][1]
first_sql = _migration_sql(MIGRATIONS[0][0], first_file)
print(json.dumps({
    "count": len(MIGRATIONS),
    "dir": str(mig_dir) if mig_dir is not None else None,
    "first_file": first_file,
    "first_sql_has_create": "CREATE TABLE" in first_sql,
}))
"""


def _uv() -> str:
    uv = shutil.which("uv")
    if uv is None:
        raise SystemExit("[!] uv не найден в PATH — сборка/venv невозможны")
    return uv


def _python_in(venv: Path) -> Path:
    return (
        venv
        / ("Scripts" if os.name == "nt" else "bin")
        / ("python.exe" if os.name == "nt" else "python")
    )


def main() -> int:
    uv = _uv()
    tmp = Path(tempfile.mkdtemp(prefix="chronos-wheel-check-"))
    try:
        dist = tmp / "dist"
        print("[1/4] uv build --package chronos-store (wheel)...")
        build = subprocess.run(
            [
                uv,
                "build",
                "--package",
                "chronos-store",
                "--wheel",
                "--out-dir",
                str(dist),
            ],
            check=False,
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
        )
        if build.returncode != 0:
            print(build.stdout)
            print(build.stderr)
            return 1
        wheels = sorted(dist.glob("chronos_store-*.whl"))
        if len(wheels) != 1:
            print(f"[!] ожидалось одно колесо chronos_store, найдено: {wheels}")
            return 1

        venv = tmp / "venv"
        print("[2/4] изолированный venv...")
        subprocess.run(
            [uv, "venv", str(venv)], check=True, capture_output=True, text=True
        )

        print(f"[3/4] установка {wheels[0].name} (offline)...")
        subprocess.run(
            [
                uv,
                "pip",
                "install",
                "--python",
                str(_python_in(venv)),
                "--offline",
                str(wheels[0]),
            ],
            check=True,
            capture_output=True,
            text=True,
        )

        env = {k: v for k, v in os.environ.items() if k != "CHRONOS_MIGRATIONS_DIR"}
        print("[4/4] probe из чужого CWD (без CHRONOS_MIGRATIONS_DIR)...")
        probe = subprocess.run(
            [str(_python_in(venv)), "-c", PROBE],
            check=False,
            cwd=tmp,
            capture_output=True,
            text=True,
            env=env,
        )
        if probe.returncode != 0:
            print(probe.stdout)
            print(probe.stderr)
            return 1
        data = json.loads(probe.stdout.strip().splitlines()[-1])

        if data["count"] != EXPECTED_MIGRATIONS:
            print(
                f"[!] в wheel {data['count']} миграций, ожидается {EXPECTED_MIGRATIONS}"
            )
            return 1
        mig_dir = str(data["dir"] or "")
        venv_str = str(venv.resolve())
        if venv_str.lower() not in mig_dir.lower():
            print(
                f"[!] миграции резолвятся вне venv (package-data не используется): {mig_dir}"
            )
            return 1
        if "db_schema" not in mig_dir:
            print(f"[!] force-include db_schema не сработал: {mig_dir}")
            return 1
        if not data["first_sql_has_create"]:
            print("[!] SQL первой миграции из wheel не содержит CREATE TABLE")
            return 1

        print(f"wheel-install-check: OK — {data['count']} миграций из {data['dir']}")
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())

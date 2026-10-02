"""chronos-api — точка входа: python -m chronos_api (uvicorn)."""

from __future__ import annotations

import os


def main() -> None:
    import uvicorn

    uvicorn.run(
        "chronos_api.app:app",
        host=os.environ.get("CHRONOS_BIND", "0.0.0.0"),
        port=int(os.environ.get("CHRONOS_PORT", "8450")),
        log_level=os.environ.get("CHRONOS_LOG_LEVEL", "info"),
        access_log=False,
    )


if __name__ == "__main__":
    main()

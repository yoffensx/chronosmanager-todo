# Flare Headless MCP Daemon (`tools/flare`)

Утилита управления жизненным циклом headless-сервера **Flare Architecture & Codebase Graph Inspector**.

Flare предоставляет 26 MCP-инструментов для глубокого архитектурного анализа кодовой базы (графы модулей, циклические зависимости, поиск путей, AST-символы, диагностика). Данный демон позволяет запускать Flare полностью в фоне без GUI-окон на Windows и без физического монитора на Linux.

---

## 🚀 Возможности

0. **Параметры без хардкода:** порт/хост — `FLARE_PORT` (7345) / `FLARE_HOST`
   (127.0.0.1) или CLI `--port` / `--host`; каталог бинарника — `FLARE_BIN`,
   далее авто-детект по стандартным локациям; runtime-состояние (pid/log) —
   `$AEGIS_DATA/flare`, фолбэк `~/.aegis/data/flare` (никогда не внутри исходников).

1. **Headless запуск на Windows (MCP-only, GUI никогда не виден):**
   - Запуск через WinAPI флаги `DETACHED_PROCESS` и `CREATE_NO_WINDOW` (без консоли).
   - **Подавление GUI-окон:** Electron создаёт BrowserWindow асинхронно, поэтому
     демон повторными проходами скрывает все top-level окна всех процессов
     `Flare.exe` через Win32 `ShowWindow(SW_HIDE)` — окна исчезают вместе с
     таскбаром и Alt-Tab, процессы живут и обслуживают MCP (скрытие, в отличие
     от закрытия, не триггерит `window-all-closed`).
   - Действие `hide` — ручное подавление GUI у уже запущенного (в т.ч. вручную)
     экземпляра; `status` показывает счётчик `Visible GUI` (целевое значение — 0);
     `stop` снимает ВСЕ процессы Flare, включая запущенные вне демона.
2. **Headless запуск на Linux:**
   - Автоматическое определение отсутствия `DISPLAY`.
   - При отсутствии дисплея автоматически оборачивает запуск в `xvfb-run -a` (виртуальный X11-фреймбуфер в RAM).
   - Поддержка флагов Chromium `--headless=new`, `--no-sandbox`, `--disable-gpu`.
3. **Автоопределение проекта (без хардкода путей):**
   - Корень Aegis-платформы: env `AEGIS_ROOT`/`AEGIS_PLATFORM_DIR`/`WORKSPACE_ROOT`,
     далее авто-поиск от расположения демона; фолбэк — текущий каталог.
   - Вычисляет slug проекта (`aegis-platform`).
   - Поднимает endpoint: `http://127.0.0.1:7345/mcp/aegis-platform`.
4. **Healthcheck & Мониторинг:**
   - Мгновенная проверка доступности MCP по HTTP.
   - Подсчёт загруженных инструментов и проверка статуса процесса по WinAPI/PID.

---

## 🛠️ Быстрый старт (CLI)

Из корня `hephaestus-tools`:

```bash
# Запуск демона в фоне
pnpm run flare:start

# Проверка статуса и инструментов
pnpm run flare:status

# Остановка демона (снимает ВСЕ процессы Flare, включая запущенные вручную)
pnpm run flare:stop

# Ручное подавление GUI у уже запущенного Flare (окна скрыть, процессы не трогать)
python -X utf8 tools/flare/flare_daemon.py hide
```

Или напрямую через Python:

```bash
# Старт
python -X utf8 tools/flare/flare_daemon.py start

# Статус в JSON формате
python -X utf8 tools/flare/flare_daemon.py status --json

# Перезапуск
python -X utf8 tools/flare/flare_daemon.py restart

# Остановка
python -X utf8 tools/flare/flare_daemon.py stop
```

---

## 🐧 Развертывание на Linux (Сервер / Дедик)

### Вариант 1: Запуск через `xvfb-run` (Рекомендуемый)

Установите `xvfb`:
```bash
sudo apt-get update && sudo apt-get install -y xvfb
```

Запустите демон:
```bash
python3 tools/flare/flare_daemon.py start --project /opt/aegis
```

### Вариант 2: Systemd Unit (`/etc/systemd/system/flare-mcp.service`)

```ini
[Unit]
Description=Flare Headless MCP Architecture Inspector
After=network.target

[Service]
Type=simple
User=aegis
Environment="FLARE_PROJECT=/opt/aegis"
Environment="AEGIS_DATA=/opt/aegis/data"
ExecStart=/usr/bin/xvfb-run -a /opt/flare/flare --no-sandbox --disable-gpu
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

### Вариант 3: Docker-контейнер

```dockerfile
FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y \
    xvfb \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libpango-1.0-0 \
    libcairo2 \
    libasound2 \
    curl \
    && rm -rf /var/lib/apt/lists/*

ENV FLARE_PROJECT=/workspace
EXPOSE 7345

CMD ["xvfb-run", "-a", "/opt/flare/flare", "--no-sandbox", "--disable-gpu"]
```

---

## 🔌 Интеграция в MCP-шлюз (`hephaestus-tools`)

В конфигурации `services/dev-gateway/config/servers.dev.json`:

```json
"flare": {
  "transport": "http",
  "url": "http://127.0.0.1:7345/mcp/aegis-platform",
  "description": "Flare Codebase Architecture & Graph Inspector (Headless MCP)",
  "category": "development",
  "enabled": true
}
```

После запуска шлюза инструменты Flare (`graph_overview`, `file_info`, `find_path`, `issues` и др.) автоматически становятся доступны клиентам разработки (Antigravity, Cursor, Zed, Claude Code) через единый порт `:8791`.

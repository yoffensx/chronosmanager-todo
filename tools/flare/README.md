# Flare Headless MCP Daemon (`tools/flare`)

Утилита управления жизненным циклом headless-сервера **Flare Architecture & Codebase Graph Inspector**.

Flare предоставляет 26 MCP-инструментов для глубокого архитектурного анализа кодовой базы (графы модулей, циклические зависимости, поиск путей, AST-символы, диагностика). Данный демон позволяет запускать Flare полностью в фоне без GUI-окон на Windows и без физического монитора на Linux.

---

## 🚀 Возможности

1. **Headless запуск на Windows:**
   - Запуск через WinAPI флаги `DETACHED_PROCESS` и `CREATE_NO_WINDOW`.
   - Полное отсутствие всплывающих окон, консолей и таскбар-иконок.
2. **Headless запуск на Linux:**
   - Автоматическое определение отсутствия `DISPLAY`.
   - При отсутствии дисплея автоматически оборачивает запуск в `xvfb-run -a` (виртуальный X11-фреймбуфер в RAM).
   - Поддержка флагов Chromium `--headless=new`, `--no-sandbox`, `--disable-gpu`.
3. **Автоопределение проекта:**
   - Автоматически находит корень Aegis-платформы (`d:/git/aegis-platform` или `AEGIS_ROOT`).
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

# Остановка демона
pnpm run flare:stop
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

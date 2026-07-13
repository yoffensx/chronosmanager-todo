# D1 Backup Mirror (Supabase → Cloudflare D1)

Одностороннее резервное зеркало. **Supabase остаётся основной базой** — приложение
всегда пишет в неё. Этот Cloudflare Worker раз в сутки читает все данные из Supabase
через service-role REST API и полностью перезаписывает копию в D1. Обратно в Supabase
он ничего не пишет.

```
Supabase (основная БД)  ──[раз в сутки, cron]──►  Cloudflare D1 (резервная копия)
```

## Что внутри

| Файл | Назначение |
|------|-----------|
| `schema.sql` | Схема D1 — зеркало таблиц Supabase |
| `src/index.ts` | Worker: cron-синхронизация + эндпоинты статуса/ручного запуска |
| `wrangler.toml` | Конфиг Worker + привязка вашей D1 (id уже вписан) |
| `package.json` | Скрипты для миграций и деплоя |

---

## Установка с нуля (у вас нет wrangler)

### 1. Установите Node.js
Скачайте LTS с https://nodejs.org (если ещё не установлен). Проверка:
```bash
node -v
```

### 2. Установите зависимости Worker
В терминале перейдите в эту папку и установите пакеты:
```bash
cd cloudflare/d1-mirror
npm install
```
`wrangler` (CLI Cloudflare) поставится локально в проект.

### 3. Войдите в Cloudflare
```bash
npx wrangler login
```
Откроется браузер — подтвердите доступ. Это привяжет CLI к вашему аккаунту.

> Если D1-база `3a70e047-...` создана в другом аккаунте, убедитесь, что вошли именно в него.
> Проверить, что база видна: `npx wrangler d1 list`.

### 4. Создайте таблицы в D1
Применяем схему к удалённой базе:
```bash
npm run migrate:remote
```
(Для локальных тестов есть `npm run migrate:local`.)

### 5. Задайте секреты
Значения берутся из вашего проекта Supabase (Vercel → Settings → Vars, или Supabase Dashboard → Project Settings → API):

```bash
npx wrangler secret put SUPABASE_URL
# вставьте, например: https://xxxxxxxx.supabase.co

npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
# вставьте service_role ключ (secret, НЕ anon)

npx wrangler secret put MIRROR_TRIGGER_SECRET
# придумайте любую длинную случайную строку — ей защищён ручной запуск
```

> `service_role` ключ обходит RLS и читает все строки — именно это нужно для полного
> бэкапа. Храните его только в секретах Worker, никогда во фронтенде.

### 6. Задеплойте Worker
```bash
npm run deploy
```
После деплоя cron включится автоматически и будет синхронизировать данные каждый день
в 03:00 UTC.

---

## Проверка и ручной запуск

После деплоя Worker получит URL вида
`https://taskmanager-d1-mirror.<ваш-субдомен>.workers.dev`.

**Статус последней синхронизации** (без секрета):
```bash
curl https://taskmanager-d1-mirror.<субдомен>.workers.dev/status
```

**Запустить синхронизацию вручную прямо сейчас** (с секретом):
```bash
curl -X POST "https://taskmanager-d1-mirror.<субдомен>.workers.dev/sync?key=ВАШ_MIRROR_TRIGGER_SECRET"
```
Ответ покажет число перенесённых строк по каждой таблице.

**Посмотреть содержимое зеркала** через CLI:
```bash
npx wrangler d1 execute taskmanager-mirror --remote --command "SELECT count(*) FROM tasks"
```

**Живые логи Worker:**
```bash
npx wrangler tail
```

---

## Настройка частоты

По умолчанию — раз в сутки. Чтобы менять частоту, отредактируйте `crons` в `wrangler.toml`
и передеплойте (`npm run deploy`). Примеры:

- `"0 */6 * * *"` — каждые 6 часов
- `"*/30 * * * *"` — каждые 30 минут (осторожно с лимитами бесплатного тарифа)

> Бесплатный тариф D1: ~100k записей строк в день. Полная перезапись расходует
> примерно (число строк × число запусков) записей. Для бэкапа ежедневного запуска
> более чем достаточно.

## Ограничения

- Синхронизация **односторонняя**: изменения в D1 не попадают обратно в Supabase.
- Зеркало отражает состояние на момент последнего запуска (не реальное время).
- Удалённые в Supabase строки исчезают из зеркала при следующем запуске (полная перезапись).

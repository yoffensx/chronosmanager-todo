# ADR-0011: Зарезервировано (ChronosPgTaskStore и REST API)

- **Статус:** ✅ accepted
- **Дата:** 2026-10-02

## Контекст и Решение
Интеграция Chronos с серверным контуром платформы (PostgreSQL схема `chronos`, `ChronosPgTaskStore`, transactional outbox `chronos.card_*` и REST API для Athena Brain / Telegram-бота). Клиенты переведены с прямого `node:sqlite` на REST `/api/*` и `chronos-sdk`.

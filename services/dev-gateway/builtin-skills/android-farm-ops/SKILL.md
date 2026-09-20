---
name: android-farm-ops
title: Управление Android-фермой и автоматизация через ADB
description: Регламент отладки контейнеров redroid в android-bot-system, выполнения команд adb shell, симуляции действий пользователя (tap, swipe), инспекции logcat и управления пакетами приложений.
tools:
  - android-adb__shell
  - android-adb__install_app
  - android-adb__uninstall_app
  - android-adb__tap
  - android-adb__swipe
  - android-adb__logcat
  - android-adb__list_devices
tags:
  - android
  - farm
  - redroid
  - adb
  - automation
---

# Скилл: Управление Android-фермой через ADB

## Архитектурный контекст
* Инстансы Android запускаются в Docker-контейнерах `redroid` (`submodules/automation/android-bot-system`).
* Каждый инстанс подключен к локальному ADB-серверу (`localhost:5555`, `localhost:5556` и т.д.) и имеет собственный egress-маршрутизатор (ADR-0008).

---

## 1. Проверка доступности инстансов (`android-adb__list_devices`)
* Перед отправкой команд проверить статус подключенных устройств.
* Убедиться, что статус целевого устройства — `device` (а не `offline` или `unauthorized`).

---

## 2. Инспекция активности и логов (`android-adb__shell`, `android-adb__logcat`)
* **Определение активного окна/Activity:**
  ```bash
  dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'
  ```
* **Чтение ошибок приложения в `logcat`:**
  * Запросить логи с фильтром по тегу или приоритету: `logcat -d -s AndroidRuntime:E *:F`.
  * Выявить креши (FATAL EXCEPTION) или ANR (Application Not Responding).

---

## 3. Симуляция действий пользователя (`android-adb__tap`, `android-adb__swipe`)
* При отладке сценариев Argus использовать точечные координаты:
  * Клик: `tap(x, y)` с проверкой масштаба экрана (`wm size`).
  * Скролл/свайп: `swipe(x1, y1, x2, y2, duration_ms)`.
  * Ввод текста: `input text '<encoded_string>'` или клик по полю ввода с последующим `input keyevent`.

---

## 4. Управление жизненным циклом приложений
* Установка APK: `install_app(apk_path)`.
* Принудительная остановка: `shell("am force-stop <package_name>")`.
* Очистка данных приложения: `shell("pm clear <package_name>")`.

---
name: react-performance
title: Оптимизация производительности React и Core Web Vitals
description: Комплексная методология профилирования React-приложений, устранения лишних ре-рендеров, виртуализации больших объемов данных и улучшения метрик Core Web Vitals (LCP, CLS, INP).
tools:
  - chrome-devtools__performance_start_trace
  - chrome-devtools__performance_stop_trace
  - chrome-devtools__lighthouse_audit
  - chrome-devtools__take_heapsnapshot
  - playwright__browser_take_screenshot
  - playwright__browser_snapshot
  - context7__query-docs
  - shadcn__get_audit_checklist
tags:
  - react
  - performance
  - optimization
  - web-vitals
---

# Скилл: Оптимизация производительности React и Core Web Vitals

## 1. Сбор актуальной документации и паттернов
Перед началом оптимизации:
* Запросить актуальную документацию через **`context7`** (`query-docs`) по используемым библиотекам (React 19, Tailwind v4, TanStack Virtual, Motion), чтобы не использовать устаревшие API.
* Проверить чек-лист аудита через **`shadcn`** (`get_audit_checklist`) для сверки семантики и доступности WAI-ARIA.

---

## 2. Диагностика и снятие реальных метрик
Не оптимизировать вслепую — любое изменение подтверждается цифрами:
1. **Lighthouse аудит (`chrome-devtools__lighthouse_audit`):**
   * Снять базовые оценки Performance, Best Practices, Accessibility.
   * Зафиксировать проблемные метрики: **LCP** (Largest Contentful Paint), **CLS** (Cumulative Layout Shift), **INP** (Interaction to Next Paint).
2. **Performance Trace (`chrome-devtools__performance_start_trace`):**
   * Записать трейс взаимодействия пользователя (скролл, клики, переключение вкладок, ввод текста).
   * Выявить длительные задачи (Long Tasks > 50ms) в основном потоке браузера.
3. **Анализ утечек памяти (`chrome-devtools__take_heapsnapshot`):**
   * Снять снапшот памяти до и после серии действий, проверить наличие отсоединенных DOM-узлов (Detached HTMLElement).

---

## 3. Чек-лист оптимизации ре-рендеров React

### А. Мемоизация и стабилизация ссылок
* Оборачивать компоненты списков и таблиц в `React.memo` со строгой функцией сравнения пропсов.
* **Искоренение анонимных замыканий в циклах рендера:**
  * ❌ `onClick={() => handleDelete(item.id)}` — создает новый инстанс функции на каждый рендер каждой строки.
  *  Передавать стабильный `useCallback` обработчик и читать `id` из `data-*` атрибута или передавать мемоизированный дочерний компонент.
* Изолировать часто меняющееся состояние (например, hover-эффекты, ввод в инпут) в локальные изолированные подкомпоненты, чтобы не триггерить ре-рендер всего родительского дерева.

### Б. Экстремальная виртуализация для сотен тысяч записей
* Использовать виртуализаторы (например, `@tanstack/react-virtual`).
* Обязательно задавать фиксированный `estimateSize` и оптимальный `overscan` (3–5 элементов).
* Применять CSS containment:
  ```css
  content-visibility: auto;
  contain-intrinsic-size: 0 44px;
  will-change: transform;
  ```

### В. Предотвращение Layout Shifts (CLS = 0)
* Резервировать место под асинхронные блоки, аватары и динамический контент через фиксированные размеры (`width`, `height`, `aspect-ratio` или skeleton-лоадеры).
* Не использовать анимированные свойства, вызывающие reflow/layout (`top`, `left`, `margin`, `height`). Использовать исключительно композитные трансформации: `transform: translate3d()` и `opacity`.

---

## 4. Верификация результатов
1. Повторный запуск **Lighthouse аудита** — проверка прироста баллов производительности.
2. Проверка верстки через **`playwright`** (`browser_take_screenshot`, `browser_snapshot`) на мобильных и десктопных разрешениях.

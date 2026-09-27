---
name: b2b-dashboard-design
title: Проектирование B2B-дашбордов и финансовой аналитики (Tremor Raw + shadcn-admin)
description: Стандарты и готовые блоки для B2B SaaS-панелей, финансового учета, P&L, кассовых сверок и аналитики на базе Tremor Raw (Recharts) и SPA-архитектуры shadcn-admin (Vite + React + TanStack Table).
tools:
  - shadcn__search_items_in_registries
  - shadcn__view_items_in_registries
  - shadcn__get_item_examples_from_registries
  - shadcn__get_add_command_for_items
  - shadcn__get_audit_checklist
  - context7__query-docs
  - context7__resolve-library-id
tags:
  - b2b
  - dashboard
  - tremor
  - shadcn
  - analytics
  - recharts
  - tanstack-table
---

# Скилл: Проектирование B2B-дашбордов и финансовой аналитики (Tremor Raw + shadcn-admin)

Данный регламент описывает эталонный стек и шаблоны проектирования аналитических B2B-панелей, финансовых систем учета и мониторинга (включая платформу Parkio `apps/web` и смежные веб-интерфейсы экосистемы).

---

## 1. Архитектурный фундамент стека

1. **Стек интерфейса:**
   - **Сборщик:** Vite (чистый клиентский SPA, быстрый HMR, без оверхеда Next.js SSR/RSC).
   - **Фреймворк:** React 18+ с TypeScript (строгая типизация DTO, доменных моделей смен и транзакций).
   - **Стилизация:** Tailwind CSS + `tailwind-variants` + `tailwind-merge` + `clsx`.
   - **Компонентная база:** `shadcn/ui` (Radix UI примитивы: Dialog, Popover, Dropdown, Select, Tabs).
   - **Аналитика и графики:** **Tremor Raw** на базе `Recharts` (Copy-and-paste архитектура, полная кастомизация).
   - **Таблицы данных:** `@tanstack/react-table` (фасетные фильтры, серверная и клиентская сортировка/пагинация).
   - **Иконки:** `@remixicon/react` или `lucide-react`.

---

## 2. Tremor Raw (tremor.so) — Специализированные блоки для B2B и дашбордов

### А. Ключевые компоненты Tremor Raw
* **KPI-карточки (`Card`):** контейнеры с бейджами динамики (`BadgeDelta`), спарклайнами (`SparkChart`, `SparkAreaChart`) и сравнительными периодами (WoW, MoM).
* **Визуализации трендов (`AreaChart`, `LineChart`, `BarChart`):** графики выручки по сменам, динамика кассы, сопоставление выручки Яндекса и А1.
* **Категории и доли (`DonutChart`, `CategoryBar`, `BarList`):**
  - Распределение автопарка: ДВС vs EV (Маланка, Batteryfly).
  - Структура расходов парка: Топливо / Зарядка / Амортизация / Комиссия агрегаторов / Чистая прибыль.
* **Трекеры прогресса (`Tracker`, `ProgressBar`, `ProgressCircle`):**
  - Нормативы рабочего времени (контроль лимита 12ч отдыха и 72ч/неделю водителей).
  - Выполнение плана инкассации и план-факт кассовых сверок.

### Б. Пример KPI-карточки P&L парка
```tsx
import { Card } from "@/components/ui/card";
import { BadgeDelta } from "@/components/ui/badge-delta";
import { SparkAreaChart } from "@/components/ui/spark-chart";

interface KpiCardProps {
  title: string;
  value: string;
  delta: string;
  deltaType: "increase" | "moderateIncrease" | "decrease" | "moderateDecrease";
  sparkData: number[];
}

export function KpiCard({ title, value, delta, deltaType, sparkData }: KpiCardProps) {
  const chartData = sparkData.map((val, idx) => ({ index: idx, value: val }));

  return (
    <Card className="p-4 flex flex-col justify-between">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-muted-foreground">{title}</span>
        <BadgeDelta deltaType={deltaType}>{delta}</BadgeDelta>
      </div>
      <div className="mt-2 flex items-baseline justify-between">
        <span className="text-2xl font-bold tracking-tight text-foreground">{value}</span>
        <div className="w-24 h-8">
          <SparkAreaChart
            data={chartData}
            index="index"
            categories={["value"]}
            colors={["emerald"]}
          />
        </div>
      </div>
    </Card>
  );
}
```

---

## 3. shadcn-admin (Satnaing) — SPA Архитектура панелей управления

Репозиторий-эталон: [`satnaing/shadcn-admin`](https://github.com/satnaing/shadcn-admin)

### А. Архитектурные преимущества
1. **100% совпадение со стеком `apps/web`:** SPA на Vite без серверных функций Next.js.
2. **Продвинутые таблицы TanStack Table:**
   - Фасетные мультиязычные фильтры по статусам (например, смена: `Active`, `Closed`, `Discrepancy`).
   - Панель видимости колонок (Column Visibility Toggle).
   - Массовые действия (Bulk actions: инкассация, экспорт в Excel/CSV).
3. **Готовая навигационная сетка:**
   - Компактный Collapsible Sidebar с поддержкой горячих клавиш.
   - Breadcrumbs, переключатель тем (Light / Dark), командная строка (Cmd+K palette).
   - Стандартные страницы: 404 Not Found, 401 Unauthorized, 500 Internal Error.

---

## 4. Интеграция через MCP-инструменты

При разработке интерфейсов используй зарегистрированные в Aegis MCP-серверы:

1. **`shadcn` MCP (`npx -y shadcn@latest mcp`):**
   - Поиск блоков и примеров: `shadcn__search_items_in_registries(query="chart")`.
   - Получение кода компонента: `shadcn__view_items_in_registries(items=["card", "table"])`.
   - Команды добавления: `shadcn__get_add_command_for_items`.
   - Чек-лист доступности (WAI-ARIA): `shadcn__get_audit_checklist`.

2. **`context7` MCP:**
   - Поиск актуальных API: `context7__query-docs(library="@tanstack/react-table", query="faceted filter column")`.
   - Документация Recharts: `context7__query-docs(library="recharts", query="ResponsiveContainer AreaChart tooltip")`.

---

## 5. Чек-лист разработки дашборда

- [ ] Все вычисления (P&L, дельты, проценты) типизированы и изолированы от UI-рендеринга.
- [ ] Таблицы используют виртуализацию или пагинацию при отображении более 100 строк.
- [ ] Цветовая схема поддерживает Dark Mode без мерцания (`dark:` селекторы Tailwind).
- [ ] Семантические теги и WAI-ARIA метки для скринридеров проверены через `shadcn__get_audit_checklist`.

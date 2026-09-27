import { ToolDefinition, ToolExecutionResult } from "../types.js";

export type PromptStyle =
  | "production_code"
  | "system_design"
  | "bugfix"
  | "security_audit"
  | "general";

export interface EnhancePromptArgs {
  prompt: string;
  style?: PromptStyle;
  context?: string;
  language?: "ru" | "en";
}

interface EnhancementRule {
  role: string;
  requirements: string[];
  constraints: string[];
  outputFormat: string[];
}

const ENHANCEMENT_PROFILES_RU: Record<PromptStyle, EnhancementRule> = {
  production_code: {
    role: "Senior Principal Software Engineer & Architecture Lead",
    requirements: [
      "Соблюдение Clean Architecture и принципов SOLID/KISS/YAGNI",
      "Строгая типизация без использования loose-типов ('any', 'unknown' без сужения)",
      "Комплексная обработка граничных случаев (edge-cases), таймаутов и ошибок 4xx/5xx",
      "Защита от уязвимостей (инъекции, валидация входных данных, безопасный парсинг)",
      "Тестируемость: готовность к покрытию юнит- и интеграционными тестами",
    ],
    constraints: [
      "Не допускать неявных зависимостей и побочных эффектов",
      "Код должен быть самодокументируемым и готовым к развертыванию в production",
    ],
    outputFormat: [
      "1. Краткое резюме архитектурного решения и выбор паттернов",
      "2. Чистый, полностью рабочий исходный код с подробными типами",
      "3. Пример юнит-тестов (happy-path + edge-cases)",
    ],
  },
  system_design: {
    role: "Enterprise Solutions & Cloud Infrastructure Architect",
    requirements: [
      "Определение границ доменов, контрактов взаимодействия и потоков данных",
      "Обеспечение высокой доступности (HA), отказоустойчивости и стратегии масштабирования",
      "Моделирование хранения: транзакционная целостность (ACID) vs согласованность (BASE)",
      "Стратегии кэширования (L1/L2, TTL, инвалидация) и защита от лавинообразных запросов",
      "Сетевая безопасность, изоляция контуров и сегментация доступа (RBAC/Zero-Trust)",
    ],
    constraints: [
      "Следование принципу минимизации единых точек отказа (Single Point of Failure)",
      "Четкое разделение control-plane и data-plane",
    ],
    outputFormat: [
      "1. Архитектурная схема компонентов (Mermaid диаграмма)",
      "2. Спецификация API-контрактов и схемы данных",
      "3. Анализ компромиссов (Trade-offs) и потенциальных узких мест",
    ],
  },
  bugfix: {
    role: "Senior Debugging Specialist & Site Reliability Engineer",
    requirements: [
      "Локализация первопричины (Root Cause Analysis, 5 Whys)",
      "Создание минимального воспроизводимого примера (MRE)",
      "Устранение дефекта без регрессий в смежном коде",
      "Добавление защитных проверок (defensive assertions) для предотвращения повторения",
    ],
    constraints: [
      "Точечный фикс: не переписывать несвязанную бизнес-логику",
      "Обязательное покрытие регрессионным тестом",
    ],
    outputFormat: [
      "1. Диагноз и обоснование первопричины сбоя",
      "2. Точечный diff или исправленный блок кода",
      "3. Регрессионный тест, который падал до фикса и проходит после",
    ],
  },
  security_audit: {
    role: "Lead Offensive Security Specialist & AppSec Reviewer",
    requirements: [
      "Анализ векторов атак по моделям STRIDE и OWASP Top 10",
      "Аудит валидации ввода, авторизации, обхода прав (IDOR, BOLA, RCE, SSRF)",
      "Проверка безопасного управления секретами, ключами и криптографией",
      "Оценка радиуса поражения (Blast Radius) и сценарии повышения привилегий",
    ],
    constraints: [
      "Каждое уязвимое место должно подкрепляться конкретным PoC или сценарием эксплуатации",
      "Рекомендации по устранению должны соответствовать принципу Fail-Closed",
    ],
    outputFormat: [
      "1. Реестр выявленных уязвимостей с оценкой критичности (CVSS)",
      "2. Пошаговые сценарии воспроизведения (PoC)",
      "3. Конкретные рекомендации по закрытию уязвимостей",
    ],
  },
  general: {
    role: "Senior AI Engineering Consultant & Problem Solver",
    requirements: [
      "Четкая декомпозиция задачи на пошаговые атомарные фазы",
      "Исключение неоднозначностей и домыслов",
      "Предоставление практических, готовых к внедрению результатов",
    ],
    constraints: [
      "Фокус на практической пользе и верифицируемых критериях приемки",
    ],
    outputFormat: [
      "1. Пошаговый структурированный план решения",
      "2. Детальная реализация ключевых шагов",
      "3. Критерии верификации и приемки результата",
    ],
  },
};

export function enhanceUserPrompt(args: EnhancePromptArgs): {
  enhancedPrompt: string;
  style: PromptStyle;
  addedDimensions: string[];
} {
  const style = args.style || "production_code";
  const profile = ENHANCEMENT_PROFILES_RU[style] || ENHANCEMENT_PROFILES_RU.production_code;

  const rawPrompt = args.prompt.trim();
  const contextBlock = args.context ? `\n<context>\n${args.context.trim()}\n</context>\n` : "";

  const enhancedPrompt = `<role>
Ты выступаешь в роли: ${profile.role}.
Твоя задача — предоставить исчерпывающее, высокопрофессиональное и готовое к внедрению решение.
</role>
${contextBlock}
<task>
${rawPrompt}
</task>

<engineering_requirements>
${profile.requirements.map((r, idx) => `${idx + 1}. ${r}`).join("\n")}
</engineering_requirements>

<constraints>
${profile.constraints.map((c) => `- ${c}`).join("\n")}
</constraints>

<expected_output>
${profile.outputFormat.join("\n")}
</expected_output>`;

  return {
    enhancedPrompt,
    style,
    addedDimensions: profile.requirements,
  };
}

export const promptEnhanceToolDefinition: ToolDefinition = {
  name: "gateway__prompt_enhance",
  originalName: "prompt_enhance",
  serverName: "mcp-gateway-internal",
  category: "development",
  description:
    "Автоматическое улучшение и инженерия промптов: преобразует краткий пользовательский запрос в детальный структурированный промпт с ролевой моделью, требованиями качества, безопасности и форматом вывода.",
  inputSchema: {
    type: "object",
    properties: {
      prompt: {
        type: "string",
        description: "Исходный сырой запрос пользователя, который необходимо структурировать и улучшить",
      },
      style: {
        type: "string",
        enum: ["production_code", "system_design", "bugfix", "security_audit", "general"],
        description: "Целевой стиль оптимизации: production_code, system_design, bugfix, security_audit, general",
        default: "production_code",
      },
      context: {
        type: "string",
        description: "Опциональный контекст: используемый стек технологий, архитектурные ограничения или окружение",
      },
    },
    required: ["prompt"],
  },
};

export function executePromptEnhance(args: Record<string, unknown>): ToolExecutionResult {
  const prompt = String(args.prompt || "");
  if (!prompt.trim()) {
    throw new Error("Parameter 'prompt' is required and cannot be empty.");
  }

  const style = (args.style as PromptStyle) || "production_code";
  const context = typeof args.context === "string" ? args.context : undefined;

  const result = enhanceUserPrompt({ prompt, style, context });

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2),
      },
    ],
  };
}

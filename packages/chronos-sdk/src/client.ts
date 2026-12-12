import { ChronosApiError } from "./errors";
import type {
	ChronosCard,
	ChronosDoneResult,
	ChronosHealth,
	CreateTaskInput,
	FinalizeTaskInput,
	KanbanSummary,
	MoveTaskInput,
} from "./types";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface ChronosSdkOptions {
	/** Базовый URL chronos-api, напр. `http://chronos-api:8000` (хвостовой слэш срезается). */
	baseUrl: string;
	/** Транспорт (по умолчанию глобальный fetch); инъекция нужна тестам и кастомным рантаймам. */
	fetchFn?: FetchFn;
	/** Общие заголовки поверх клиентских (напр. токен периметра). */
	headers?: Record<string, string>;
}

/**
 * Типизированный клиент REST-контракта chronos-api (ADR-0011) — тонкие
 * обёртки над теми же маршрутами, что REST-фасад services/chronos-api.
 * Ошибки HTTP — ChronosApiError (статус + тело), сетевые пробрасываются как есть.
 */
export class ChronosSdk {
	private readonly baseUrl: string;
	private readonly fetchFn: FetchFn;
	private readonly headers: Record<string, string>;

	constructor(options: ChronosSdkOptions) {
		this.baseUrl = options.baseUrl.replace(/\/+$/, "");
		this.fetchFn = options.fetchFn ?? ((input, init) => fetch(input, init));
		this.headers = options.headers ?? {};
	}

	private async request<T>(path: string, init?: RequestInit): Promise<T> {
		const res = await this.fetchFn(`${this.baseUrl}${path}`, {
			...init,
			headers: {
				accept: "application/json",
				...(init?.body ? { "content-type": "application/json" } : {}),
				...this.headers,
				...(init?.headers ?? {}),
			},
		});
		if (!res.ok) {
			const body = await res.text().catch(() => "");
			throw new ChronosApiError(res.status, body, path);
		}
		return (await res.json()) as T;
	}

	private post<T>(path: string, body: unknown): Promise<T> {
		return this.request<T>(path, { method: "POST", body: JSON.stringify(body) });
	}

	/** Живость сервиса (`GET /healthz`). */
	health(): Promise<ChronosHealth> {
		return this.request<ChronosHealth>("/healthz");
	}

	/** Список карточек; серверный фильтр — только по статусу. */
	listTasks(options?: { status?: string }): Promise<ChronosCard[]> {
		const query = options?.status ? `?status=${encodeURIComponent(options.status)}` : "";
		return this.request<ChronosCard[]>(`/api/tasks${query}`);
	}

	/** Создать карточку (201, `_card_out`). */
	createTask(input: CreateTaskInput): Promise<ChronosCard> {
		return this.post<ChronosCard>("/api/tasks", input);
	}

	/** Карточка по id (404 → ChronosApiError). */
	getTask(taskId: string): Promise<ChronosCard> {
		return this.request<ChronosCard>(`/api/tasks/${encodeURIComponent(taskId)}`);
	}

	/** Переместить карточку: смена статуса и/или перенос на другую доску. */
	moveTask(taskId: string, input: MoveTaskInput): Promise<Record<string, unknown>> {
		return this.post(`/api/tasks/${encodeURIComponent(taskId)}/move`, input);
	}

	/** Финализировать карточку (receipt стора; незакрытые подзадачи без force — 409). */
	finalizeTask(taskId: string, input: FinalizeTaskInput = {}): Promise<ChronosDoneResult> {
		return this.post<ChronosDoneResult>(`/api/tasks/${encodeURIComponent(taskId)}/done`, input);
	}

	/** Дописать строку в description карточки (напр. ссылку на коммит). */
	addNote(taskId: string, text: string): Promise<Record<string, unknown>> {
		return this.post(`/api/tasks/${encodeURIComponent(taskId)}/note`, { text });
	}

	/** Сводка канбана по колонкам. */
	getSummary(): Promise<KanbanSummary> {
		return this.request<KanbanSummary>("/api/summary");
	}
}

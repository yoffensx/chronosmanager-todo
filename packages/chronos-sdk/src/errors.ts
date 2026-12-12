/** HTTP-ошибка chronos-api: статус + тело ответа (деталь сервера) в сообщении. */
export class ChronosApiError extends Error {
	readonly status: number;
	readonly body: string;

	constructor(status: number, body: string, path: string) {
		super(`Chronos API ${status} on ${path}: ${body.slice(0, 200)}`);
		this.name = "ChronosApiError";
		this.status = status;
		this.body = body;
	}
}

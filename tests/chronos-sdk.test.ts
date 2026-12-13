import assert from "node:assert/strict";
import { test } from "node:test";

import { ChronosApiError, ChronosSdk } from "../packages/chronos-sdk/src/index";

type Call = { url: string; init?: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body,
		text: async () => JSON.stringify(body),
	} as Response;
}

function fakeFetch(handler: (url: string, init?: RequestInit) => Response) {
	const calls: Call[] = [];
	const fetchFn = async (input: string, init?: RequestInit): Promise<Response> => {
		calls.push({ url: input, init });
		return handler(input, init);
	};
	return { calls, fetchFn };
}

test("listTasks: status в query, хвостовой слэш baseUrl срезан", async () => {
	const { calls, fetchFn } = fakeFetch(() => jsonResponse([{ id: "t1", board: "ops-meta" }]));
	const sdk = new ChronosSdk({ baseUrl: "http://chronos.test:8000/", fetchFn });

	const cards = await sdk.listTasks({ status: "In Progress" });

	assert.equal(cards.length, 1);
	assert.equal(cards[0]?.board, "ops-meta");
	assert.equal(calls[0]?.url, "http://chronos.test:8000/api/tasks?status=In%20Progress");
	assert.equal(calls[0]?.init?.method, undefined);
});

test("createTask: POST с JSON-телом и camelCase полями", async () => {
	const { calls, fetchFn } = fakeFetch(() => jsonResponse({ id: "t2" }, 201));
	const sdk = new ChronosSdk({ baseUrl: "http://chronos.test", fetchFn });

	const card = await sdk.createTask({
		project: "aegis-harness",
		title: "Задача",
		dependencyIds: ["d1"],
	});

	assert.equal(card.id, "t2");
	assert.equal(calls[0]?.url, "http://chronos.test/api/tasks");
	assert.equal(calls[0]?.init?.method, "POST");
	assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
		project: "aegis-harness",
		title: "Задача",
		dependencyIds: ["d1"],
	});
	const headers = calls[0]?.init?.headers as Record<string, string>;
	assert.equal(headers["content-type"], "application/json");
});

test("getTask 404 бросает ChronosApiError со статусом и телом", async () => {
	const { fetchFn } = fakeFetch(() => jsonResponse({ detail: "Task x not found" }, 404));
	const sdk = new ChronosSdk({ baseUrl: "http://chronos.test", fetchFn });

	await assert.rejects(sdk.getTask("x"), (err: unknown) => {
		assert.ok(err instanceof ChronosApiError);
		assert.equal(err.status, 404);
		assert.match(err.body, /not found/);
		return true;
	});
});

test("move/finalize/note/summary/health бьют в свои маршруты", async () => {
	const { calls, fetchFn } = fakeFetch(() => jsonResponse({ ok: true }));
	const sdk = new ChronosSdk({ baseUrl: "http://chronos.test", fetchFn });

	await sdk.moveTask("t1", { status: "Done", project: "talos" });
	await sdk.finalizeTask("t1", { summary: "готово" });
	await sdk.addNote("t1", "## Commits\nabc1234");
	await sdk.getSummary();
	await sdk.health();

	assert.deepEqual(
		calls.map((c) => `${c.init?.method ?? "GET"} ${c.url.replace("http://chronos.test", "")}`),
		[
			"POST /api/tasks/t1/move",
			"POST /api/tasks/t1/done",
			"POST /api/tasks/t1/note",
			"GET /api/summary",
			"GET /healthz",
		],
	);
	assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
		status: "Done",
		project: "talos",
	});
	assert.deepEqual(JSON.parse(String(calls[2]?.init?.body)), {
		text: "## Commits\nabc1234",
	});
});

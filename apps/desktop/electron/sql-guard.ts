/**
 * Gatekeeper for the db-select / db-execute IPC channels.
 *
 * The renderer is trusted code, but the IPC bridge is reachable by anything
 * running in the renderer — injected content, a hijacked navigation, a rogue
 * dependency. Without a check, `dbExecute` hands better-sqlite3 an arbitrary
 * statement, and `ATTACH DATABASE '/home/user/.bashrc' AS x` turns that into
 * arbitrary file write outside the app's data directory.
 *
 * Every statement the app actually issues is built in
 * gui/shared/storage/electron-sql.ts from hardcoded column/table maps, so this
 * only has to reject shapes the app never produces.
 *
 * Provenance: перенесён из ветки fix/rls-security-perf при консолидации
 * репозитория на единственный main (2026-10-01); в main врезан в handlers
 * db-select / db-select-all / db-execute (electron/main.ts), покрыт
 * tests/sql-guard.test.ts.
 */

/** Statement kinds electron-sql.ts is known to emit. */
const ALLOWED_LEADING = [
	/^SELECT\s/,
	/^INSERT\s+INTO\s/,
	/^UPDATE\s/,
	/^DELETE\s+FROM\s/,
	/^ALTER\s+TABLE\s/, // schema top-ups on startup
];

/** Transaction control, passed to db.exec() rather than db.prepare(). */
export const TRANSACTION_STATEMENTS = ["BEGIN", "COMMIT", "ROLLBACK"] as const;

/**
 * Statements that reach outside the current database file or load code.
 * Denied by the allowlist above already; listed explicitly so the intent
 * survives future edits to that list.
 */
const DENIED_KEYWORDS =
	/\b(ATTACH|DETACH|PRAGMA|VACUUM|LOAD_EXTENSION|CREATE|DROP|REINDEX|ANALYZE)\b/i;

export class SqlNotAllowedError extends Error {
	constructor(reason: string) {
		super(`Refused by SQL guard: ${reason}`);
		this.name = "SqlNotAllowedError";
	}
}

/**
 * Throw unless `sql` is a single statement of a shape the app produces.
 * Returns the trimmed statement.
 */
export function assertAllowedSql(sql: unknown): string {
	if (typeof sql !== "string") {
		throw new SqlNotAllowedError("statement must be a string");
	}

	const trimmed = sql.trim().replace(/;$/, "").trim();
	if (!trimmed) throw new SqlNotAllowedError("empty statement");

	// One statement per call. better-sqlite3's prepare() enforces this too, but
	// the transaction path uses exec(), which does not.
	if (trimmed.includes(";")) {
		throw new SqlNotAllowedError("multiple statements in one call");
	}

	// Comments can hide a second statement from a naive reader; the app never
	// emits them.
	if (trimmed.includes("--") || trimmed.includes("/*")) {
		throw new SqlNotAllowedError("comments are not allowed");
	}

	if (DENIED_KEYWORDS.test(trimmed)) {
		throw new SqlNotAllowedError(
			`contains a forbidden keyword: ${trimmed.slice(0, 80)}`,
		);
	}

	if (!ALLOWED_LEADING.some((re) => re.test(trimmed))) {
		throw new SqlNotAllowedError(
			`unsupported statement: ${trimmed.slice(0, 80)}`,
		);
	}

	return trimmed;
}

/** True for exactly BEGIN / COMMIT / ROLLBACK (case-insensitive). */
export function isTransactionStatement(sql: string): boolean {
	return (TRANSACTION_STATEMENTS as readonly string[]).includes(
		sql.trim().toUpperCase(),
	);
}

/**
 * Constrain a renderer-supplied database filename to a plain name inside the
 * app's userData directory. `path.join(userData, "../../../x.db")` escaped it.
 */
export function assertSafeDbName(name: unknown): string {
	if (
		typeof name !== "string" ||
		!/^[A-Za-z0-9._-]+$/.test(name) ||
		name.startsWith(".")
	) {
		throw new SqlNotAllowedError(
			`invalid database name: ${String(name).slice(0, 40)}`,
		);
	}
	return name;
}

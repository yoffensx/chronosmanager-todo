import assert from "node:assert/strict";
import { test } from "node:test";

import {
	assertAllowedSql,
	assertSafeDbName,
	isTransactionStatement,
	SqlNotAllowedError,
} from "../apps/desktop/electron/sql-guard";

// --- assertAllowedSql: разрешённые формы ------------------------------------

test("sql-guard: пропускает SELECT/INSERT/UPDATE/DELETE/ALTER", () => {
	assert.equal(
		assertAllowedSql("SELECT * FROM tasks WHERE id = ?"),
		"SELECT * FROM tasks WHERE id = ?",
	);
	assert.equal(
		assertAllowedSql("INSERT INTO tasks (id, title) VALUES (?, ?)"),
		"INSERT INTO tasks (id, title) VALUES (?, ?)",
	);
	assert.equal(
		assertAllowedSql("UPDATE tasks SET title = ? WHERE id = ?"),
		"UPDATE tasks SET title = ? WHERE id = ?",
	);
	assert.equal(
		assertAllowedSql("DELETE FROM tasks WHERE id = ?"),
		"DELETE FROM tasks WHERE id = ?",
	);
	assert.equal(
		assertAllowedSql("ALTER TABLE tasks ADD COLUMN foo TEXT"),
		"ALTER TABLE tasks ADD COLUMN foo TEXT",
	);
});

test("sql-guard: терпит $n-плейсхолдеры и висячую точку с запятой", () => {
	assert.equal(
		assertAllowedSql("SELECT * FROM tasks WHERE id = $1;"),
		"SELECT * FROM tasks WHERE id = $1",
	);
});

// --- assertAllowedSql: запрещённые формы -------------------------------------

test("sql-guard: режет выход за пределы БД и загрузку кода", () => {
	for (const q of [
		"ATTACH DATABASE '/tmp/x.db' AS x",
		"SELECT * FROM t; PRAGMA journal_mode=WAL",
		"VACUUM",
		"SELECT load_extension('evil')",
		"CREATE TABLE evil (id TEXT)",
		"DROP TABLE tasks",
	]) {
		assert.throws(() => assertAllowedSql(q), SqlNotAllowedError, q);
	}
});

test("sql-guard: режет мульти-стейтменты и комментарии", () => {
	assert.throws(
		() => assertAllowedSql("SELECT 1; SELECT 2"),
		SqlNotAllowedError,
	);
	assert.throws(
		() => assertAllowedSql("SELECT * FROM tasks -- comment"),
		SqlNotAllowedError,
	);
	assert.throws(() => assertAllowedSql("SELECT /* x */ 1"), SqlNotAllowedError);
});

test("sql-guard: режет мусор и неизвестные стейтменты", () => {
	assert.throws(() => assertAllowedSql(""), SqlNotAllowedError);
	assert.throws(() => assertAllowedSql("   "), SqlNotAllowedError);
	assert.throws(() => assertAllowedSql(123), SqlNotAllowedError);
	assert.throws(() => assertAllowedSql("EXPLAIN SELECT 1"), SqlNotAllowedError);
});

// --- isTransactionStatement --------------------------------------------------

test("sql-guard: транзакционные стейтменты определяются точно", () => {
	assert.equal(isTransactionStatement("BEGIN"), true);
	assert.equal(isTransactionStatement("commit"), true);
	assert.equal(isTransactionStatement("  ROLLBACK  "), true);
	assert.equal(isTransactionStatement("SELECT 1"), false);
	assert.equal(isTransactionStatement("BEGIN; SELECT 1"), false);
});

// --- assertSafeDbName ----------------------------------------------------------

test("sql-guard: имя БД — только плоское имя без путей", () => {
	assert.equal(assertSafeDbName("todo.db"), "todo.db");
	assert.throws(() => assertSafeDbName("../../../x.db"), SqlNotAllowedError);
	assert.throws(() => assertSafeDbName(".hidden.db"), SqlNotAllowedError);
	assert.throws(() => assertSafeDbName("a/b.db"), SqlNotAllowedError);
	assert.throws(() => assertSafeDbName(""), SqlNotAllowedError);
	assert.throws(() => assertSafeDbName(null), SqlNotAllowedError);
});

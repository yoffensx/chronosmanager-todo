import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	auditMigrationContent,
	auditMigrationSet,
	auditNamingAndPairing,
} from "../src/domain/tools/builtin/migration-audit/core.js";
import { migrationAuditToolDefinition } from "../src/domain/tools/builtin/migration-audit/index.js";

describe("migration_audit — rules", () => {
	it("definition exposes gateway__migration_audit", () => {
		assert.equal(migrationAuditToolDefinition.name, "gateway__migration_audit");
		assert.equal(migrationAuditToolDefinition.originalName, "migration_audit");
		assert.equal(migrationAuditToolDefinition.category, "development");
	});

	it("flags CREATE without IF NOT EXISTS as idempotency error", () => {
		const findings = auditMigrationContent(
			"migrations/001_init.up.sql",
			"CREATE TABLE users (id int);\n",
		);
		const hit = findings.find((f) => f.rule === "idempotency");
		assert.ok(hit, "must flag CREATE TABLE without IF NOT EXISTS");
		assert.equal(hit?.severity, "error");
		assert.equal(hit?.line, 1);
	});

	it("accepts idempotent additive migration", () => {
		const sql = [
			"CREATE TABLE IF NOT EXISTS users (id int);",
			"CREATE INDEX IF NOT EXISTS users_id_idx ON users (id);",
			"ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;",
			"CREATE OR REPLACE VIEW v_users AS SELECT id FROM users;",
		].join("\n");
		const findings = auditMigrationContent("migrations/002_users.up.sql", sql);
		assert.equal(findings.filter((f) => f.severity === "error").length, 0);
	});

	it("flags ALTER ADD without IF NOT EXISTS", () => {
		const findings = auditMigrationContent(
			"migrations/003_email.up.sql",
			"ALTER TABLE users ADD COLUMN email text;\n",
		);
		assert.ok(
			findings.some((f) => f.rule === "idempotency" && f.severity === "error"),
		);
	});

	it("flags DROP without IF EXISTS and warns on DROP in up-migration", () => {
		const up = auditMigrationContent(
			"migrations/004_drop.up.sql",
			"DROP TABLE old_data;\n",
		);
		assert.ok(
			up.some((f) => f.rule === "non-additive" && f.severity === "error"),
		);

		const down = auditMigrationContent(
			"migrations/004_drop.down.sql",
			"DROP TABLE IF EXISTS new_data;\n",
		);
		assert.equal(down.filter((f) => f.severity === "error").length, 0);
	});

	it("flags dangerous operations", () => {
		const sql = [
			"TRUNCATE audit_log;",
			"DROP DATABASE aegis;",
			"DELETE FROM events;",
		].join("\n");
		const findings = auditMigrationContent("migrations/005_bad.up.sql", sql);
		assert.ok(
			findings.some(
				(f) => f.rule === "dangerous" && f.message.includes("TRUNCATE"),
			),
		);
		assert.ok(
			findings.some(
				(f) => f.rule === "dangerous" && f.message.includes("DROP DATABASE"),
			),
		);
		assert.ok(
			findings.some(
				(f) => f.rule === "dangerous" && f.message.includes("DELETE FROM"),
			),
		);
	});

	it("naming rule rejects bad names and missing down pairs", () => {
		const findings = auditNamingAndPairing([
			{ file: "migrations/001_init.up.sql" },
			{ file: "migrations/init.sql" },
			{ file: "migrations/2_BadName.up.sql" },
		]);
		assert.ok(findings.filter((f) => f.rule === "naming").length >= 2);
		assert.ok(
			findings.some(
				(f) => f.rule === "pairing" && f.message.includes("001_init"),
			),
		);
	});

	it("auditMigrationSet aggregates summary and verdict", () => {
		const result = auditMigrationSet([
			{
				file: "migrations/001_init.up.sql",
				content: "CREATE TABLE IF NOT EXISTS a (id int);\n",
			},
			{
				file: "migrations/001_init.down.sql",
				content: "DROP TABLE IF EXISTS a;\n",
			},
			{ file: "migrations/002_bad.up.sql", content: "TRUNCATE logs;\n" },
		]);

		assert.equal(result.summary.filesAudited, 3);
		assert.ok(result.summary.errors > 0);
		assert.equal(result.summary.verdict, "fail");
		// Сортировка: ошибки первыми.
		assert.equal(result.findings[0].severity, "error");
	});

	it("auditMigrationSet passes a clean set", () => {
		const result = auditMigrationSet([
			{
				file: "migrations/001_init.up.sql",
				content: "CREATE TABLE IF NOT EXISTS a (id int);\n",
			},
			{
				file: "migrations/001_init.down.sql",
				content: "DROP TABLE IF EXISTS a;\n",
			},
		]);
		assert.equal(result.summary.verdict, "pass");
		assert.equal(result.summary.errors, 0);
	});
});

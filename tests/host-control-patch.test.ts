import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { handleHostControlToolCall } from "../packages/host-control/src/index.js";

test("host__fs_patch accurately replaces target content", async () => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aegis-test-"));
	const testFile = path.join(tmpDir, "sample.txt");

	await fs.writeFile(
		testFile,
		"Hello world!\nThis is a line to be modified.\nGoodbye world!\n",
		"utf-8",
	);

	const res = await handleHostControlToolCall("host__fs_patch", {
		path: testFile,
		targetContent: "This is a line to be modified.",
		replacementContent: "This line has been patched targetedly.",
	});

	assert.equal(res.isError, undefined);
	assert.ok(res.content[0].text.includes("Successfully patched"));

	const updated = await fs.readFile(testFile, "utf-8");
	assert.ok(updated.includes("This line has been patched targetedly."));
	assert.ok(!updated.includes("This is a line to be modified."));

	await fs.rm(tmpDir, { recursive: true, force: true });
});

test("host__fs_patch rejects ambiguous replacements without allowMultiple", async () => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aegis-test-"));
	const testFile = path.join(tmpDir, "dups.txt");

	await fs.writeFile(testFile, "foo bar foo\n", "utf-8");

	const res = await handleHostControlToolCall("host__fs_patch", {
		path: testFile,
		targetContent: "foo",
		replacementContent: "baz",
	});

	assert.equal(res.isError, true);
	assert.ok(res.content[0].text.includes("matched 2 times"));

	await fs.rm(tmpDir, { recursive: true, force: true });
});

test("host__fs_write blocks full overwrite on files >100 lines unless forceLargeOverwrite is set", async () => {
	const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "aegis-test-"));
	const testFile = path.join(tmpDir, "large.txt");

	const lines = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`).join(
		"\n",
	);
	await fs.writeFile(testFile, lines, "utf-8");

	// Attempt overwrite without forceLargeOverwrite
	const resBlocked = await handleHostControlToolCall("host__fs_write", {
		path: testFile,
		content: "completely overwritten",
	});

	assert.equal(resBlocked.isError, true);
	assert.ok(
		resBlocked.content[0].text.includes("Token Optimization Guardrail"),
	);

	// Now attempt with forceLargeOverwrite: true
	const resAllowed = await handleHostControlToolCall("host__fs_write", {
		path: testFile,
		content: "completely overwritten",
		forceLargeOverwrite: true,
	});

	assert.equal(resAllowed.isError, undefined);
	assert.ok(resAllowed.content[0].text.includes("Successfully wrote"));

	await fs.rm(tmpDir, { recursive: true, force: true });
});

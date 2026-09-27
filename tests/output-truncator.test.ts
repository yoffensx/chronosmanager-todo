import assert from "node:assert/strict";
import test from "node:test";
import { handleHostControlToolCall } from "../packages/host-control/src/index.js";
import { truncateConsoleOutput } from "../packages/host-control/src/output-truncator.js";

test("truncateConsoleOutput keeps short outputs intact", () => {
	const shortText = "Line 1\nLine 2\nLine 3";
	const res = truncateConsoleOutput(shortText, 50);
	assert.equal(res.isTruncated, false);
	assert.equal(res.originalLines, 3);
	assert.equal(res.truncatedLines, 0);
	assert.equal(res.text, shortText);
});

test("truncateConsoleOutput truncates long outputs keeping header and tail stacktrace", () => {
	const longLines = Array.from(
		{ length: 150 },
		(_, i) => `build log line ${i + 1}`,
	).join("\n");
	const res = truncateConsoleOutput(longLines, 40);

	assert.equal(res.isTruncated, true);
	assert.equal(res.originalLines, 150);
	assert.equal(res.truncatedLines, 110);

	assert.ok(res.text.includes("build log line 1"));
	assert.ok(res.text.includes("build log line 150"));
	assert.ok(
		res.text.includes(
			"Output Truncator: 110 lines of build/test noise omitted",
		),
	);
});

test("host__bash_exec compresses noisy outputs via maxOutputLines", async () => {
	// Generate multi-line bash/powershell echo
	const cmd =
		process.platform === "win32"
			? `powershell -NoProfile -Command "1..80 | ForEach-Object { Write-Output ('log line ' + $_) }"`
			: `bash -c "for i in $(seq 1 80); do echo log line $i; done"`;

	const res = await handleHostControlToolCall("host__bash_exec", {
		command: cmd,
		maxOutputLines: 20,
	});

	assert.equal(res.isError, undefined);
	const parsed = JSON.parse(res.content[0].text);
	assert.equal(parsed.exitCode, 0);
	assert.equal(parsed.truncated, true);
	assert.ok(parsed.omittedLines > 0);
	assert.ok(parsed.stdout.includes("Output Truncator"));
});

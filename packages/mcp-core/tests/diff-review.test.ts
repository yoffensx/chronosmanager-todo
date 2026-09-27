import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildChecklist,
  buildDiffReview,
  classifyRisk,
  parseNameStatus,
  parseNumstat,
  scanDiffForSecrets,
} from "../src/domain/tools/builtin/diff-review/core.js";
import { diffArgsFor, diffReviewToolDefinition } from "../src/domain/tools/builtin/diff-review/index.js";

describe("diff_review — parsing", () => {
  it("definition exposes gateway__diff_review", () => {
    assert.equal(diffReviewToolDefinition.name, "gateway__diff_review");
    assert.equal(diffReviewToolDefinition.originalName, "diff_review");
    assert.equal(diffReviewToolDefinition.category, "development");
  });

  it("parseNumstat handles numeric and binary rows", () => {
    const rows = parseNumstat("10\t2\tsrc/a.ts\n-\t-\tassets/logo.png\n");
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], { path: "src/a.ts", added: 10, deleted: 2 });
    assert.deepEqual(rows[1], { path: "assets/logo.png", added: null, deleted: null });
  });

  it("parseNameStatus handles rename with similarity", () => {
    const rows = parseNameStatus("M\tsrc/a.ts\nR100\told.ts\tnew.ts\nD\tgone.ts\n");
    assert.equal(rows[0].change, "M");
    assert.equal(rows[1].path, "old.ts => new.ts");
    assert.equal(rows[2].change, "D");
  });

  it("classifyRisk maps platform-critical paths", () => {
    assert.equal(classifyRisk("services/x/migrations/002_init.up.sql"), "critical");
    assert.equal(classifyRisk(".github/workflows/ci.yml"), "high");
    assert.equal(classifyRisk("ops/ci/changed-matrix.sh"), "high");
    assert.equal(classifyRisk("Containerfile"), "high");
    assert.equal(classifyRisk("packages/core/src/index.ts"), "medium");
    assert.equal(classifyRisk("tests/foo.test.ts"), "medium");
    assert.equal(classifyRisk("docs/README.md"), "low");
    assert.equal(classifyRisk("pnpm-lock.yaml"), "low");
  });

  it("scanDiffForSecrets finds added secret lines and redacts preview", () => {
    const patch = [
      "diff --git a/env b/env",
      "--- a/env",
      "+++ b/env",
      "@@ -1,2 +1,3 @@",
      "+API_KEY=sk-abcdef1234567890abcdef",
      " context line",
      "+GH ghp_" + "a".repeat(36),
    ].join("\n");

    const hits = scanDiffForSecrets(patch);
    assert.equal(hits.length, 2);
    assert.equal(hits[0].kind, "openai-like key");
    assert.equal(hits[0].file, "env");
    assert.ok(!hits[0].preview.includes("abcdef1234567890abcdef"), "secret must be redacted");
    assert.ok(hits[1].preview.startsWith("ghp…") || hits[1].preview.startsWith("ghp"), "redaction keeps prefix");
  });

  it("buildDiffReview composes stats, checklist and verdict-free report", () => {
    const review = buildDiffReview({
      mode: "unstaged",
      numstat: "5\t0\tservices/x/migrations/003_add.up.sql\n1\t1\tdocs/README.md\n",
      nameStatus: "A\tservices/x/migrations/003_add.up.sql\nM\tdocs/README.md\n",
      patch: "+CREATE TABLE x (id int);",
    });

    assert.equal(review.files.length, 2);
    assert.equal(review.files[0].risk, "critical");
    assert.equal(review.totalAdded, 6);
    assert.equal(review.totalDeleted, 1);
    assert.ok(review.checklist.some((c) => c.includes("Миграции аддитивны")));
    assert.ok(review.report.includes("[critical]"));
    assert.ok(review.report.includes("secrets:"));
  });

  it("buildChecklist flags renames and deletions", () => {
    const checklist = buildChecklist([
      { path: "old.ts => new.ts", added: 0, deleted: 0, change: "R100", risk: "medium" },
      { path: "gone.ts", added: 0, deleted: 10, change: "D", risk: "medium" },
    ]);
    assert.ok(checklist.some((c) => c.includes("импортеры переименованных")));
    assert.ok(checklist.some((c) => c.includes("Удаление не совмещено")));
  });

  it("diffArgsFor builds git arguments per mode", () => {
    assert.deepEqual(diffArgsFor("unstaged"), ["diff"]);
    assert.deepEqual(diffArgsFor("staged"), ["diff", "--cached"]);
    assert.deepEqual(diffArgsFor("base", "main~2"), ["diff", "main~2"]);
    assert.throws(() => diffArgsFor("base"), /requires 'base'/);
  });
});

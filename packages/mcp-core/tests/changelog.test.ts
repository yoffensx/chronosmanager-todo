import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildChangelogDigest,
  parseChangelogMarkdown,
  renderChangelogDigest,
} from "../src/domain/tools/builtin/changelog/core.js";
import { changelogToolDefinition, locateChangelog } from "../src/domain/tools/builtin/changelog/index.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

describe("changelog — parser", () => {
  it("definition exposes gateway__changelog", () => {
    assert.equal(changelogToolDefinition.name, "gateway__changelog");
    assert.equal(changelogToolDefinition.originalName, "changelog");
    assert.equal(changelogToolDefinition.category, "development");
  });

  it("parses sections with dates and bullets, keeps order", () => {
    const raw = [
      "# Changelog",
      "",
      "## 2026-09-26 — релиз",
      "- Дедуп запросов",
      "- TPM pre-check",
      "",
      "## 2026-09-25 — фиксы",
      "- Персистентность памяти",
    ].join("\n");

    const entries = parseChangelogMarkdown(raw);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].date, "2026-09-26");
    assert.deepEqual(entries[0].bullets, ["Дедуп запросов", "TPM pre-check"]);
    assert.equal(entries[1].heading, "2026-09-25 — фиксы");
  });

  it("attaches nested bullets to parent and drops empty sections", () => {
    const raw = [
      "intro text without heading",
      "",
      "## Раздел",
      "- Основной пункт",
      "    - Подпункт детали",
      "",
      "##",
    ].join("\n");

    const entries = parseChangelogMarkdown(raw);
    assert.equal(entries.length, 1);
    assert.deepEqual(entries[0].bullets, ["Основной пункт", "Подпункт детали"]);
  });

  it("renderChangelogDigest limits output entries", () => {
    const raw = "## A\n- a1\n\n## B\n- b1\n\n## C\n- c1\n";
    const digest = renderChangelogDigest(parseChangelogMarkdown(raw), 2);
    assert.ok(digest.includes("shown: 2"));
    assert.ok(digest.includes("## A"));
    assert.ok(digest.includes("## B"));
    assert.ok(!digest.includes("## C"));
  });

  it("buildChangelogDigest reports totals", () => {
    const raw = "## A\n- a1\n";
    const built = buildChangelogDigest(raw, 5);
    assert.equal(built.totalEntries, 1);
    assert.ok(built.digest.includes("a1"));
  });
});

describe("changelog — locator (fs)", () => {
  it("prefers docs/CHANGELOG.md among candidates", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chg-"));
    try {
      fs.mkdirSync(path.join(tmp, "docs"));
      fs.writeFileSync(path.join(tmp, "docs", "CHANGELOG.md"), "## X\n- x\n");
      const located = locateChangelog(tmp);
      assert.ok(located, "docs/CHANGELOG.md must be located");
      assert.equal(path.basename(path.dirname(located)), "docs");
      assert.equal(path.basename(located), "CHANGELOG.md");
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("returns null when no candidate exists", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "chg-empty-"));
    try {
      assert.equal(locateChangelog(tmp), null);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

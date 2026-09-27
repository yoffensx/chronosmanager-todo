import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifyDirectory,
  isIgnoredName,
  normalizeRepoMapArgs,
  renderRepoMap,
  type RepoMapNode,
} from "../src/domain/tools/builtin/repo-map/spec.js";
import { repoMapToolDefinition } from "../src/domain/tools/builtin/repo-map/index.js";

describe("repo_map — spec", () => {
  it("definition exposes gateway__repo_map in development category", () => {
    assert.equal(repoMapToolDefinition.name, "gateway__repo_map");
    assert.equal(repoMapToolDefinition.originalName, "repo_map");
    assert.equal(repoMapToolDefinition.category, "development");
  });

  it("normalizeRepoMapArgs applies defaults and clamps ranges", () => {
    const spec = normalizeRepoMapArgs({}, "/tmp/root");
    assert.equal(spec.rootPath, "/tmp/root");
    assert.equal(spec.maxDepth, 3);
    assert.equal(spec.includeFiles, false);

    const deep = normalizeRepoMapArgs({ maxDepth: 99, maxEntries: 99999 }, "/tmp/root");
    assert.equal(deep.maxDepth, 6);
    assert.equal(deep.maxEntries, 5000);

    assert.throws(() => normalizeRepoMapArgs({ maxDepth: 1.5 }, "/tmp/root"), /integer/);
  });

  it("classifyDirectory follows service/package/tool/bot matrix", () => {
    const service = {
      name: "my-service",
      hasContainerfile: true,
      hasPackageJson: true,
      hasPyproject: false,
      hasGoMod: false,
      hasMigrations: true,
      hasSrc: true,
    };
    assert.equal(classifyDirectory(service, "my-service"), "service");

    const pkg = { ...service, hasContainerfile: false, hasMigrations: false };
    assert.equal(classifyDirectory(pkg, "my-service"), "package");

    const tool = { ...service, hasSrc: false };
    assert.equal(classifyDirectory(tool, "tools/my-tool"), "tool");

    assert.equal(classifyDirectory(pkg, "bots/parser/x"), "bot");
    assert.equal(classifyDirectory(undefined, "misc"), "dir");
    assert.equal(classifyDirectory(pkg, ""), "workspace-root");
  });

  it("isIgnoredName skips build and service directories", () => {
    assert.ok(isIgnoredName("node_modules"));
    assert.ok(isIgnoredName(".git"));
    assert.ok(isIgnoredName(".DATA-AEGIS"));
    assert.ok(!isIgnoredName("services"));
  });

  it("renderRepoMap annotates nodes and truncates by maxEntries", () => {
    const nodes: RepoMapNode[] = [
      { relPath: "", depth: 0, fileCount: 2, dirCount: 1, markers: undefined },
      {
        relPath: "services/api",
        depth: 2,
        fileCount: 12,
        dirCount: 3,
        markers: {
          name: "api",
          hasContainerfile: true,
          hasPackageJson: true,
          hasPyproject: false,
          hasGoMod: false,
          hasMigrations: true,
          hasSrc: true,
        },
      },
    ];
    const { map, renderedNodes } = renderRepoMap("/tmp/root", nodes, 1);
    assert.equal(renderedNodes, 1);
    assert.ok(map.includes("обрезана лимитом"));
    assert.ok(map.startsWith("repo_map: /tmp/root"));

    const full = renderRepoMap("/tmp/root", nodes, 10);
    assert.ok(full.map.includes("[service] (migrations/)"));
    assert.ok(full.map.includes("(12 files, 3 dirs)"));
  });
});

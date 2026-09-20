import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { resolveUpstreamPlaceholders } from "../src/infrastructure/upstream/placeholders.js";

const paths = {
  platformRoot: "D:/git/aegis-platform",
  chronosPath: "D:/git/chronosmanager-todo/chronosmanager-todo-mcp-server/dist/index.js",
  dataRoot: "C:/aegis/data",
};

describe("resolveUpstreamPlaceholders", () => {
  it("именованные пути подставляются", () => {
    const out = resolveUpstreamPlaceholders(
      "${AEGIS_ROOT}/x ${PLATFORM_ROOT} ${CHRONOS_PATH} ${CHRONOS_ROOT} ${DATA_ROOT}",
      paths,
      {}
    );
    assert.equal(
      out,
      "D:/git/aegis-platform/x D:/git/aegis-platform " +
        "D:/git/chronosmanager-todo/chronosmanager-todo-mcp-server/dist/index.js " +
        "D:/git/chronosmanager-todo/chronosmanager-todo-mcp-server/dist C:/aegis/data"
    );
  });

  it("env-переменная без дефолта подставляется", () => {
    assert.equal(
      resolveUpstreamPlaceholders("--db=${AEGIS_DB}", paths, { AEGIS_DB: "aegis" }),
      "--db=aegis"
    );
  });

  it("${VAR:-default}: переменная не задана — используется дефолт", () => {
    assert.equal(
      resolveUpstreamPlaceholders("${LOKI_URL:-http://loki:3100}", paths, {}),
      "http://loki:3100"
    );
  });

  it("${VAR:-default}: переменная пустая — используется дефолт", () => {
    assert.equal(
      resolveUpstreamPlaceholders("${QDRANT_URL:-http://qdrant:6333}", paths, { QDRANT_URL: "" }),
      "http://qdrant:6333"
    );
  });

  it("${VAR:-default}: переменная задана — перекрывает дефолт", () => {
    assert.equal(
      resolveUpstreamPlaceholders("${RABBIT_URL:-amqp://guest@localhost:5672}", paths, {
        RABBIT_URL: "amqp://real:5672",
      }),
      "amqp://real:5672"
    );
  });

  it("переменная без дефолта и не задана — пустая строка (как раньше)", () => {
    assert.equal(resolveUpstreamPlaceholders("a=${UNSET_VAR}b", paths, {}), "a=b");
  });

  it("смешанная строка args с несколькими плейсхолдерами", () => {
    const out = resolveUpstreamPlaceholders(
      "serve --root ${AEGIS_ROOT}/sybil-recon --url ${LOKI_URL:-http://loki:3100} --tag ${TAG}",
      paths,
      { TAG: "prod" }
    );
    assert.equal(
      out,
      "serve --root D:/git/aegis-platform/sybil-recon --url http://loki:3100 --tag prod"
    );
  });
});

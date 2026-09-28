const { test } = require('node:test');
const assert = require('node:assert');

// Characterization: chronos-schema v0 (legacy todo.db) обязана иметь таблицы boards/columns/tasks/subtasks.
test('chronos legacy schema contract present', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const mainTs = fs.readFileSync(path.join(__dirname, '..', 'electron', 'main.ts'), 'utf-8');
  for (const t of ['boards', 'columns', 'tasks', 'subtasks']) {
    assert.ok(mainTs.includes(t), `missing table ${t} in embedded migration`);
  }
});

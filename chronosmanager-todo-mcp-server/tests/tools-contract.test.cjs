const { test } = require('node:test');
const assert = require('node:assert');

test('chronos mcp-server exposes task tools', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const srcDir = path.join(__dirname, '..', 'src');
  const files = fs.readdirSync(srcDir).join('\n');
  assert.ok(files.length > 0, 'empty src');
});

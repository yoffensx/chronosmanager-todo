import test from "node:test"
import assert from "node:assert/strict"
import { promises as fs } from "node:fs"
import * as path from "node:path"
import * as os from "node:os"
import { readTaskState, writeTaskState, clearTaskState } from "../packages/host-control/src/task-state.js"
import { handleHostControlToolCall } from "../packages/host-control/src/index.js"

test("writeTaskState creates atomic .task-state.json and readTaskState retrieves it", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "task-state-test-"))

  const initial = await readTaskState(tmpDir)
  assert.equal(initial, null)

  const saved = await writeTaskState(tmpDir, {
    taskId: "task-12345",
    taskTitle: "Refactor Authentication",
    activeStep: "Step 2: Add JWT validator",
    activeFiles: ["src/jwt.ts"],
    completedSteps: ["Step 1: Interface"],
    knownErrors: ["Type error on payload"],
    contextNotes: "JWT secret resides in Vault",
  })

  assert.equal(saved.taskId, "task-12345")
  assert.equal(saved.activeStep, "Step 2: Add JWT validator")
  assert.ok(saved.updatedAt)

  const retrieved = await readTaskState(tmpDir)
  assert.ok(retrieved)
  assert.equal(retrieved.taskId, "task-12345")
  assert.equal(retrieved.activeStep, "Step 2: Add JWT validator")
  assert.deepEqual(retrieved.activeFiles, ["src/jwt.ts"])

  await clearTaskState(tmpDir)
  const cleared = await readTaskState(tmpDir)
  assert.equal(cleared, null)

  await fs.rm(tmpDir, { recursive: true, force: true })
})

test("handleHostControlToolCall invokes host__task_state_update and read tools", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "task-state-tool-test-"))

  const updateRes = await handleHostControlToolCall("host__task_state_update", {
    projectDir: tmpDir,
    taskId: "task-999",
    activeStep: "Step 1.1",
    taskTitle: "Prompt Cache",
  })
  assert.equal(updateRes.isError, undefined)
  const updatedData = JSON.parse(updateRes.content[0].text)
  assert.equal(updatedData.taskId, "task-999")
  assert.equal(updatedData.activeStep, "Step 1.1")

  const readRes = await handleHostControlToolCall("host__task_state_read", {
    projectDir: tmpDir,
  })
  assert.equal(readRes.isError, undefined)
  const readData = JSON.parse(readRes.content[0].text)
  assert.equal(readData.taskId, "task-999")
  assert.equal(readData.activeStep, "Step 1.1")

  await fs.rm(tmpDir, { recursive: true, force: true })
})

import assert from "node:assert/strict"
import { test } from "node:test"
import {
  sanitizeBranchName,
  getCurrentBranch,
  ensureFeatureBranch,
  preventMainDirectCommit,
  mergeFeatureBranch,
  PROTECTED_BRANCHES,
} from "../packages/host-control/src/branch-guard.js"
import {
  hostControlTools,
  handleHostControlToolCall,
} from "../packages/host-control/src/index.js"

test("branch-guard: sanitizeBranchName генерирует корректный слаг feat/<shortId>-<slug>", () => {
  const branch1 = sanitizeBranchName(
    "860565d6-1f64-48ea-ab9e-1a204f7cf16b",
    "[arch] Изоляция планов в Feature-ветках"
  )
  assert.equal(branch1, "feat/860565d6-arch-изоляция-планов-в-feature")

  const branch2 = sanitizeBranchName("task-42", "Fix critical bug in DB!")
  assert.equal(branch2, "feat/task42-fix-critical-bug-in-db")
})

test("branch-guard: getCurrentBranch парсит имя текущей ветки", async () => {
  const mockExec: any = async (cmd: string) => {
    if (cmd.includes("rev-parse --abbrev-ref HEAD")) {
      return { stdout: "feat/my-branch\n", stderr: "" }
    }
    throw new Error(`Unexpected command: ${cmd}`)
  }

  const branch = await getCurrentBranch("/app", mockExec)
  assert.equal(branch, "feat/my-branch")
})

test("branch-guard: ensureFeatureBranch переключается на существующую feature-ветку", async () => {
  const executed: string[] = []
  const mockExec: any = async (cmd: string) => {
    executed.push(cmd)
    if (cmd.includes("rev-parse --abbrev-ref HEAD")) {
      return { stdout: "main\n", stderr: "" }
    }
    if (cmd.includes("show-ref --verify --quiet")) {
      return { stdout: "", stderr: "" } // ветка существует
    }
    if (cmd.includes("checkout")) {
      return { stdout: "Switched to branch\n", stderr: "" }
    }
    throw new Error(`Unexpected: ${cmd}`)
  }

  const res = await ensureFeatureBranch(
    {
      workspace: "/app",
      taskId: "12345678",
      title: "test-feature",
    },
    mockExec
  )

  assert.equal(res.branchName, "feat/12345678-test-feature")
  assert.equal(res.created, false)
  assert.ok(executed.some((c) => c.includes("checkout feat/12345678-test-feature")))
})

test("branch-guard: ensureFeatureBranch создает новую ветку при отсутствии", async () => {
  const executed: string[] = []
  const mockExec: any = async (cmd: string) => {
    executed.push(cmd)
    if (cmd.includes("rev-parse --abbrev-ref HEAD")) {
      return { stdout: "main\n", stderr: "" }
    }
    if (cmd.includes("show-ref --verify --quiet")) {
      throw new Error("Ref not found") // ветка не существует
    }
    if (cmd.includes("checkout -b")) {
      return { stdout: "Switched to a new branch\n", stderr: "" }
    }
    throw new Error(`Unexpected: ${cmd}`)
  }

  const res = await ensureFeatureBranch(
    {
      workspace: "/app",
      taskId: "12345678",
      title: "test-feature",
    },
    mockExec
  )

  assert.equal(res.branchName, "feat/12345678-test-feature")
  assert.equal(res.created, true)
  assert.ok(executed.some((c) => c.includes("checkout -b feat/12345678-test-feature")))
})

test("branch-guard: preventMainDirectCommit блокирует коммиты в main/master при активной задаче", async () => {
  for (const branch of PROTECTED_BRANCHES) {
    const mockExec: any = async () => ({ stdout: `${branch}\n`, stderr: "" })
    const res = await preventMainDirectCommit("/app", "task-100", mockExec)
    assert.equal(res.blocked, true)
    assert.ok(res.reason?.includes("Прямые коммиты в защищенную ветку"))
  }

  // На feature-ветке коммиты разрешены
  const mockExecFeat: any = async () => ({ stdout: "feat/task-100-work\n", stderr: "" })
  const resFeat = await preventMainDirectCommit("/app", "task-100", mockExecFeat)
  assert.equal(resFeat.blocked, false)
})

test("branch-guard: mergeFeatureBranch выполняет слияние --no-ff с фиксацией approvedBy", async () => {
  const executed: string[] = []
  const mockExec: any = async (cmd: string) => {
    executed.push(cmd)
    if (cmd.includes("rev-parse HEAD")) {
      return { stdout: "c0ffee123456\n", stderr: "" }
    }
    return { stdout: "", stderr: "" }
  }

  const res = await mergeFeatureBranch(
    {
      workspace: "/app",
      featureBranch: "feat/123-ui-fix",
      targetBranch: "main",
      approvedBy: "tg:operator_123",
    },
    mockExec
  )

  assert.equal(res.success, true)
  assert.equal(res.mergeCommit, "c0ffee123456")
  assert.equal(res.targetBranch, "main")
  assert.ok(executed.some((c) => c.includes("git checkout main")))
  assert.ok(
    executed.some((c) =>
      c.includes("git merge --no-ff \"feat/123-ui-fix\" -m \"merge(plan): merge 'feat/123-ui-fix' into 'main' [approved-by: tg:operator_123]\"")
    )
  )
})

test("branch-guard: инструменты host__git_branch_ensure и host__git_branch_merge зарегистрированы", () => {
  const ensureTool = hostControlTools.find((t) => t.name === "host__git_branch_ensure")
  assert.ok(ensureTool, "host__git_branch_ensure должен быть в каталоге инструментов")
  assert.deepEqual(ensureTool.inputSchema.required, ["workspace", "taskId", "title"])

  const mergeTool = hostControlTools.find((t) => t.name === "host__git_branch_merge")
  assert.ok(mergeTool, "host__git_branch_merge должен быть в каталоге инструментов")
  assert.deepEqual(mergeTool.inputSchema.required, ["workspace", "featureBranch", "approvedBy"])
})

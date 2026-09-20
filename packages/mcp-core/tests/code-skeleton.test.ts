import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  codeSkeletonToolDefinition,
  extractSkeleton,
  executeCodeSkeleton,
} from "../src/domain/tools/builtin/code-skeleton.js";

describe("Code Skeleton Tool (Token Saver)", () => {
  it("should have valid tool definition", () => {
    assert.equal(codeSkeletonToolDefinition.name, "gateway__code_skeleton");
    assert.equal(codeSkeletonToolDefinition.originalName, "code_skeleton");
    assert.equal(codeSkeletonToolDefinition.category, "development");
  });

  it("should compress TypeScript code removing function bodies", () => {
    const tsCode = `
import { Foo } from "./foo";
import { Bar, Baz } from "./bar";

export interface UserDTO {
  id: string;
  email: string;
}

export class UserService {
  private secret: string = "secret";

  public async getUser(id: string): Promise<UserDTO> {
    const query = "SELECT * FROM users WHERE id = $1";
    console.log("fetching user", id);
    return { id, email: "test@example.com" };
  }

  public deleteUser(id: string): void {
    console.log("deleting user", id);
  }
}
`;
    const res = extractSkeleton("service.ts", tsCode);

    assert.equal(res.language, "TypeScript/JavaScript");
    assert.ok(res.skeleton.includes("export interface UserDTO"));
    assert.ok(res.skeleton.includes("class UserService"));
    assert.ok(res.skeleton.includes("public async getUser(id: string): Promise<UserDTO>"));
    // Function bodies should be stripped
    assert.ok(!res.skeleton.includes("SELECT * FROM users"));
    assert.ok(!res.skeleton.includes("fetching user"));
    assert.ok(res.originalLines > res.skeletonLines);
  });

  it("should compress Python code preserving defs and classes", () => {
    const pyCode = `
import os
import sys

class ModelManager:
    """Manager docstring here."""
    def __init__(self, model_name: str):
        self.model_name = model_name
        self.loaded = False
        print("initializing")

    def run_inference(self, prompt: str) -> str:
        # lots of complex logic
        x = 1 + 2
        return "result"
`;
    const res = extractSkeleton("model.py", pyCode);

    assert.equal(res.language, "Python");
    assert.ok(res.skeleton.includes("class ModelManager:"));
    assert.ok(res.skeleton.includes("def __init__(self, model_name: str): ..."));
    assert.ok(res.skeleton.includes("def run_inference(self, prompt: str) -> str: ..."));
    assert.ok(!res.skeleton.includes("lots of complex logic"));
  });

  it("should execute via executeCodeSkeleton", () => {
    const res = executeCodeSkeleton({
      filePath: "test.ts",
      content: "export function hello(): void { console.log('hi'); }",
    });

    assert.ok(Array.isArray(res.content));
    const parsed = JSON.parse(res.content[0].text || "{}");
    assert.equal(parsed.language, "TypeScript/JavaScript");
    assert.ok(parsed.skeleton.includes("export function hello(): void"));
    assert.ok(!parsed.skeleton.includes("console.log"));
  });
});

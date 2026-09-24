import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	formatTaskTitle,
	resolveProject,
	SUBMODULE_MAP,
} from "../dist/core/project-resolver.js";

const VAULT_PROJECTS = [
	"aegis-platform",
	"athena-brain",
	"argus-bot",
	"sybil-recon",
	"behemoth-pentest",
	"netfp",
	"mirage-spoofing-system",
	"ops-meta",
	"metis-notes-keeper",
	"patched-chromium",
	"parkio",
];

describe("Project and Submodule Resolver", () => {
	it("resolves explicit project name", () => {
		const res = resolveProject("argus-bot", undefined, VAULT_PROJECTS);
		assert.equal(res?.projectFolder, "argus-bot");
	});

	it("resolves submodule query to parent project and adds prefix", () => {
		const res = resolveProject("hermes", undefined, VAULT_PROJECTS);
		assert.equal(res?.projectFolder, "athena-brain");
		assert.equal(res?.prefix, "[hermes]");
	});

	it("resolves android-farm to argus-bot", () => {
		const res = resolveProject("android-farm", undefined, VAULT_PROJECTS);
		assert.equal(res?.projectFolder, "argus-bot");
		assert.equal(res?.prefix, "[android-farm]");
	});

	it("resolves hephaestus-tools to aegis-platform", () => {
		const res = resolveProject("hephaestus-tools", undefined, VAULT_PROJECTS);
		assert.equal(res?.projectFolder, "aegis-platform");
		assert.equal(res?.prefix, "[hephaestus]");
	});

	it("resolves ops-meta to aegis-platform", () => {
		const res = resolveProject("ops-meta", undefined, VAULT_PROJECTS);
		assert.equal(res?.projectFolder, "aegis-platform");
		assert.equal(res?.prefix, "[ops-meta]");
	});

	it("auto-detects project and submodule from CWD path when query is omitted", () => {
		const cwd = "D:\\git\\aegis-platform\\athena-brain\\services\\hermes\\src";
		const res = resolveProject(undefined, cwd, VAULT_PROJECTS);
		assert.equal(res?.projectFolder, "athena-brain");
		assert.equal(res?.prefix, "[hermes]");
	});

	it("auto-detects argus-bot from CWD when query is omitted", () => {
		const cwd = "D:/git/aegis-platform/argus-bot/packages/browser-adapter";
		const res = resolveProject(undefined, cwd, VAULT_PROJECTS);
		assert.equal(res?.projectFolder, "argus-bot");
	});

	it("returns null on completely unknown project instead of arbitrary fallback", () => {
		const res = resolveProject(
			"nonexistent-something",
			undefined,
			VAULT_PROJECTS,
		);
		assert.equal(res, null);
	});

	it("formats task titles without double prefixing", () => {
		assert.equal(
			formatTaskTitle("Add new endpoint", "[hermes]"),
			"[hermes] Add new endpoint",
		);
		assert.equal(
			formatTaskTitle("[hermes] Add new endpoint", "[hermes]"),
			"[hermes] Add new endpoint",
		);
		assert.equal(
			formatTaskTitle("[ops] Add new endpoint", "[hermes]"),
			"[ops] Add new endpoint",
		);
	});
});

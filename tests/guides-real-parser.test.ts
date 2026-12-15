// The workflow menu's guides line through Pi's real frontmatter parser (#193). tests/guides.test.ts uses a YAML
// stand-in because `npm test` installs no Pi; this file runs the same cases, the shipped guides, and every package
// workflow's menu guides through the parser the menu passes (`parseFrontmatter` from @earendil-works/pi-coding-agent).
// Pi is a peer dependency: without it the tests skip, unless BRIGADEV_REAL_PI=1 (the CI typecheck job, which installs
// the pinned Pi) makes a missing package a failure.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { FrontmatterParser } from "../lib/agents.ts";
import { GUIDE_FILES, guideWorkflows, menuGuides } from "../lib/guides.ts";
import { ASSETS_ROOT } from "../lib/runtime.ts";
import type { Workflow } from "../lib/workflows.ts";
import { GUIDE_WORKFLOW_CASES } from "./helpers/guide-cases.ts";

const REQUIRED = process.env.BRIGADEV_REAL_PI === "1";

async function realParser(): Promise<FrontmatterParser | undefined> {
	try {
		const pi = await import("@earendil-works/pi-coding-agent");
		return (content) => pi.parseFrontmatter<Record<string, unknown>>(content);
	} catch (error) {
		// Only an absent package skips: a broken install (a missing peer, an ESM error) fails like any other test.
		const absent = (error as NodeJS.ErrnoException).code === "ERR_MODULE_NOT_FOUND" && String((error as Error).message).includes("'@earendil-works/pi-coding-agent'");
		if (REQUIRED || !absent) throw error;
		return undefined;
	}
}

const parse = await realParser();
const skip = parse ? false : "@earendil-works/pi-coding-agent is not installed (set BRIGADEV_REAL_PI=1 to require it)";

describe("guides through Pi's real frontmatter parser (#193)", { skip }, () => {
	it("reads every YAML form of the list as the stand-in does", () => {
		for (const [content, expected] of GUIDE_WORKFLOW_CASES) assert.deepEqual(guideWorkflows(content, parse!), expected, JSON.stringify(content));
	});

	it("reads each shipped guide's workflows", () => {
		const read = (name: string) => readFileSync(join(ASSETS_ROOT, name), "utf8");
		assert.deepEqual(
			GUIDE_FILES.map((guide) => guideWorkflows(read(guide), parse!)),
			[["bug-fix", "issue"], ["feature", "ticket", "issue"], ["feature", "ticket", "issue"], ["feature", "bug-fix", "refactor", "ticket", "issue"]],
		);
	});

	it("gives every package workflow in the menu the guides that name it", () => {
		const guides = (id: string) => menuGuides({ name: id, description: "d", order: 1, questions: [], body: "b", source: "package", filePath: join(ASSETS_ROOT, "workflows", `${id}.md`) } satisfies Workflow, ASSETS_ROOT, parse!).map((path) => path.slice(ASSETS_ROOT.length + 1));
		const ids = readdirSync(join(ASSETS_ROOT, "workflows")).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));
		assert.deepEqual(guides("bug-fix"), ["diagnosis.md", "delegation.md"]);
		assert.deepEqual(guides("feature"), ["grill.md", "odd-tracking.md", "delegation.md"]);
		assert.deepEqual(guides("issue"), ["diagnosis.md", "grill.md", "odd-tracking.md", "delegation.md"]);
		assert.deepEqual(guides("docs"), []);
		// Every workflow gets exactly the guides whose when.workflows names it, read by the real parser.
		const named = (id: string) => GUIDE_FILES.filter((guide) => guideWorkflows(readFileSync(join(ASSETS_ROOT, guide), "utf8"), parse!)?.includes(id));
		assert.ok(ids.length > 5, "the package workflows are found");
		for (const id of ids) assert.deepEqual(guides(id), named(id), id);
	});
});

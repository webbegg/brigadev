// Guides selected by data (infinitary-borrowings S8): the lazy guides declare `when: { workflows: [...] }` in their
// frontmatter, and a request composed from the workflow menu names the guides whose list includes that workflow.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { GUIDE_FILES, guidesFor, guidesLine, guideWorkflows, menuGuides } from "../lib/guides.ts";
import { ASSETS_ROOT } from "../lib/runtime.ts";
import { composeRequest } from "../lib/workflow-run.ts";
import type { Workflow } from "../lib/workflows.ts";

const read = (name: string) => readFileSync(join(ASSETS_ROOT, name), "utf8");
const WORKFLOW_IDS = readdirSync(join(ASSETS_ROOT, "workflows")).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));

describe("guide frontmatter", () => {
	it("each guide names the workflows the plan settled", () => {
		assert.deepEqual(GUIDE_FILES, ["diagnosis.md", "grill.md", "odd-tracking.md", "delegation.md"]);
		assert.deepEqual(guideWorkflows(read("diagnosis.md")), ["bug-fix", "issue"]);
		assert.deepEqual(guideWorkflows(read("grill.md")), ["feature", "ticket", "issue"]);
		assert.deepEqual(guideWorkflows(read("odd-tracking.md")), ["feature", "ticket", "issue"]);
		assert.deepEqual(guideWorkflows(read("delegation.md")), ["feature", "bug-fix", "refactor", "ticket", "issue"]);
	});

	it("names only workflows that exist", () => {
		for (const guide of GUIDE_FILES) {
			const ids = guideWorkflows(read(guide));
			assert.ok(ids && ids.length > 0, `${guide}: its when.workflows list does not parse (use the one-line [a, b] form)`);
			const unknown = ids.filter((id) => !WORKFLOW_IDS.includes(id));
			assert.deepEqual(unknown, [], `${guide}: unknown workflow ids`);
		}
	});

	it("codemode.md is not a guide: it is injected into the system prompt, so it has no frontmatter", () => {
		assert.ok(!read("codemode.md").startsWith("---"));
		assert.ok(!GUIDE_FILES.includes("codemode.md"));
	});

	it("parses the flow list, and returns undefined without a when", () => {
		assert.deepEqual(guideWorkflows("---\nwhen:\n  workflows: [a, b-c]\n---\n# x"), ["a", "b-c"]);
		assert.equal(guideWorkflows("# no frontmatter"), undefined);
		assert.equal(guideWorkflows("---\nname: x\n---\n# x"), undefined);
	});
});

describe("guidesFor and the composed request", () => {
	it("lists each matching guide by its full path, in guide order", () => {
		assert.deepEqual(guidesFor("bug-fix", ASSETS_ROOT), [join(ASSETS_ROOT, "diagnosis.md"), join(ASSETS_ROOT, "delegation.md")]);
		assert.deepEqual(guidesFor("docs", ASSETS_ROOT), []);
		assert.deepEqual(guidesFor("not-a-workflow", ASSETS_ROOT), []);
	});

	it("the menu finds a package workflow's guides by its file name", () => {
		const workflow: Workflow = { name: "Bug fix", description: "d", order: 1, questions: [], body: "b", source: "package", filePath: join(ASSETS_ROOT, "workflows", "bug-fix.md") };
		assert.deepEqual(menuGuides(workflow, ASSETS_ROOT), [join(ASSETS_ROOT, "diagnosis.md"), join(ASSETS_ROOT, "delegation.md")]);
	});

	it("the request ends with one line naming the guides, and has none without guides", () => {
		const workflow: Workflow = { name: "W", description: "d", order: 1, questions: [], body: "Do the thing.", source: "package", filePath: "/x/w.md" };
		assert.equal(composeRequest(workflow, {}, {}, ["/a/diagnosis.md", "/a/delegation.md"]), `Do the thing.\n\n${guidesLine(["/a/diagnosis.md", "/a/delegation.md"])}`);
		assert.equal(guidesLine(["/a/diagnosis.md"]), "Guides for this workflow (read each when its step comes): `/a/diagnosis.md`");
		assert.equal(composeRequest(workflow, {}, {}, []), "Do the thing.");
		assert.equal(composeRequest(workflow, {}, {}), "Do the thing.");
	});
});

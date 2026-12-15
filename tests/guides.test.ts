// Guides selected by data (infinitary-borrowings S8): the lazy guides declare `when: { workflows: [...] }` in their
// frontmatter, and a request composed from the workflow menu names the guides whose list includes that workflow.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { GUIDE_FILES, guidesFor, guidesLine, guideWorkflows, menuGuides } from "../lib/guides.ts";
import { ASSETS_ROOT } from "../lib/runtime.ts";
import { composeRequest } from "../lib/workflow-run.ts";
import type { FrontmatterParser } from "../lib/agents.ts";
import type { Workflow } from "../lib/workflows.ts";

/**
 * Stand-in for Pi's YAML frontmatter parser (#185): nested maps by indentation, flow lists `[a, "b"]`, block lists
 * `- a`, quoted scalars, and YAML's plain numbers, booleans and null (so a non-string item is not hidden as a string),
 * the YAML a guide's `when:` can take. A flow map and bad YAML throw (Pi's parser reads a flow map; no guide uses one).
 */
const scalar = (raw: string): unknown => {
	const text = raw.replace(/\s+#.*$/, "").trim();
	if (text.startsWith("{")) throw new Error(`flow map not supported by the stand-in: ${text}`);
	if (text === "" || text === "null" || text === "~") return null;
	if (text === "true" || text === "false") return text === "true";
	if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
	if (/^".*"$/.test(text)) return JSON.parse(text);
	if (/^'.*'$/.test(text)) return text.slice(1, -1);
	if (text.startsWith("[")) {
		if (!text.endsWith("]")) throw new Error(`bad flow list: ${text}`);
		const inner = text.slice(1, -1).trim();
		return inner ? inner.split(",").map(scalar) : [];
	}
	return text;
};
const parse: FrontmatterParser = (content) => {
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(content);
	if (!match) return { frontmatter: {}, body: content };
	const root: Record<string, unknown> = {};
	const stack: Array<{ indent: number; node: Record<string, unknown> | unknown[] }> = [{ indent: -1, node: root }];
	let pending: { indent: number; parent: Record<string, unknown>; key: string } | undefined;
	for (const line of match[1].split(/\r?\n/)) {
		if (!line.trim() || line.trim().startsWith("#")) continue;
		const indent = line.length - line.trimStart().length;
		const text = line.trim();
		if (pending && indent > pending.indent) {
			const node = text.startsWith("- ") ? [] : {};
			pending.parent[pending.key] = node;
			stack.push({ indent, node });
		}
		pending = undefined;
		while (stack.length > 1 && indent < stack[stack.length - 1].indent) stack.pop();
		const top = stack[stack.length - 1].node;
		if (text.startsWith("- ")) {
			if (!Array.isArray(top)) throw new Error(`list item outside a list: ${text}`);
			top.push(scalar(text.slice(2)));
			continue;
		}
		const at = text.indexOf(":");
		if (at <= 0 || Array.isArray(top)) throw new Error(`bad line: ${text}`);
		const key = text.slice(0, at).trim();
		const rest = text.slice(at + 1).trim();
		if (rest) top[key] = scalar(rest);
		else {
			top[key] = null;
			pending = { indent, parent: top, key };
		}
	}
	return { frontmatter: root, body: match[2] };
};

const read = (name: string) => readFileSync(join(ASSETS_ROOT, name), "utf8");
const WORKFLOW_IDS = readdirSync(join(ASSETS_ROOT, "workflows")).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));

describe("guide frontmatter", () => {
	it("each guide names the workflows the plan settled", () => {
		assert.deepEqual(GUIDE_FILES, ["diagnosis.md", "grill.md", "odd-tracking.md", "delegation.md"]);
		assert.deepEqual(guideWorkflows(read("diagnosis.md"), parse), ["bug-fix", "issue"]);
		assert.deepEqual(guideWorkflows(read("grill.md"), parse), ["feature", "ticket", "issue"]);
		assert.deepEqual(guideWorkflows(read("odd-tracking.md"), parse), ["feature", "ticket", "issue"]);
		assert.deepEqual(guideWorkflows(read("delegation.md"), parse), ["feature", "bug-fix", "refactor", "ticket", "issue"]);
	});

	it("names only workflows that exist", () => {
		for (const guide of GUIDE_FILES) {
			const ids = guideWorkflows(read(guide), parse);
			assert.ok(ids && ids.length > 0, `${guide}: its when.workflows list does not parse`);
			const unknown = ids.filter((id) => !WORKFLOW_IDS.includes(id));
			assert.deepEqual(unknown, [], `${guide}: unknown workflow ids`);
		}
	});

	it("codemode.md is not a guide: it is injected into the system prompt, so it has no frontmatter", () => {
		assert.ok(!read("codemode.md").startsWith("---"));
		assert.ok(!GUIDE_FILES.includes("codemode.md"));
	});

	it("parses the flow list, and returns undefined without a when", () => {
		assert.deepEqual(guideWorkflows("---\nwhen:\n  workflows: [a, b-c]\n---\n# x", parse), ["a", "b-c"]);
		assert.equal(guideWorkflows("# no frontmatter", parse), undefined);
		assert.equal(guideWorkflows("---\nname: x\n---\n# x", parse), undefined);
	});

	it("reads any YAML form of the list through the frontmatter parser (#185)", () => {
		assert.deepEqual(guideWorkflows("---\nwhen:\n  workflows:\n    - a\n    - b-c\n---\n# x", parse), ["a", "b-c"]);
		assert.deepEqual(guideWorkflows('---\nwhen:\n  workflows: ["a", \'b\']\n---\n# x', parse), ["a", "b"]);
		assert.deepEqual(guideWorkflows("---\nname: g\nwhen:\n  other: 1\n  workflows: [a]\n---\n# x", parse), ["a"]);
		// A list that is not one of strings, or YAML that does not parse, names no workflow.
		assert.equal(guideWorkflows("---\nwhen:\n  workflows: a\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen:\n  workflows: [a\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen:\n  workflows: [1, a]\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen:\n  workflows: [true]\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen:\n  workflows:\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen:\n  workflows:\n    other: a\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen:\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen: bug-fix\n---\n# x", parse), undefined);
		assert.equal(guideWorkflows("---\nwhen:\n  - workflows\n---\n# x", parse), undefined);
		assert.deepEqual(guideWorkflows("---\nwhen:\n  workflows: []\n---\n# x", parse), []);
		assert.deepEqual(guideWorkflows("---\nwhen:\n  workflows: [a, \" b \", \"\"]  # trailing\n---\n# x", parse), ["a", "b"]);
		assert.deepEqual(guideWorkflows("---\r\nwhen:\r\n  workflows:\r\n    - a\r\n---\r\n# x", parse), ["a"]);
	});

	it("a parser that throws names no workflow and no guide", () => {
		const throwing = () => {
			throw new Error("bad YAML");
		};
		assert.equal(guideWorkflows("---\nwhen: x\n---\n", throwing), undefined);
		assert.deepEqual(guidesFor("bug-fix", ASSETS_ROOT, throwing), []);
	});
});

describe("guidesFor and the composed request", () => {
	it("lists each matching guide by its full path, in guide order", () => {
		assert.deepEqual(guidesFor("bug-fix", ASSETS_ROOT, parse), [join(ASSETS_ROOT, "diagnosis.md"), join(ASSETS_ROOT, "delegation.md")]);
		assert.deepEqual(guidesFor("docs", ASSETS_ROOT, parse), []);
		assert.deepEqual(guidesFor("not-a-workflow", ASSETS_ROOT, parse), []);
	});

	it("the menu finds a package workflow's guides by its file name", () => {
		const workflow: Workflow = { name: "Bug fix", description: "d", order: 1, questions: [], body: "b", source: "package", filePath: join(ASSETS_ROOT, "workflows", "bug-fix.md") };
		assert.deepEqual(menuGuides(workflow, ASSETS_ROOT, parse), [join(ASSETS_ROOT, "diagnosis.md"), join(ASSETS_ROOT, "delegation.md")]);
	});

	it("the request ends with one line naming the guides, and has none without guides", () => {
		const workflow: Workflow = { name: "W", description: "d", order: 1, questions: [], body: "Do the thing.", source: "package", filePath: "/x/w.md" };
		assert.equal(composeRequest(workflow, {}, {}, ["/a/diagnosis.md", "/a/delegation.md"]), `Do the thing.\n\n${guidesLine(["/a/diagnosis.md", "/a/delegation.md"])}`);
		assert.equal(guidesLine(["/a/diagnosis.md"]), "Guides for this workflow (read each when its step comes): `/a/diagnosis.md`");
		assert.equal(composeRequest(workflow, {}, {}, []), "Do the thing.");
		assert.equal(composeRequest(workflow, {}, {}), "Do the thing.");
	});
});

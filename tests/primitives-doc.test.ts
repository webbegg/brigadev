// docs/primitives.md (infinitary-borrowings S1): the catalog of brigadev's reusable building blocks. These tests keep it honest:
// every block the plan names is present, and every owner or entry-point file the page names exists in the repository.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PACKAGE_ROOT } from "../lib/runtime.ts";

const page = readFileSync(join(PACKAGE_ROOT, "docs", "primitives.md"), "utf8");

/** The `## ` headings of the page, in order. */
const headings = [...page.matchAll(/^## (.+)$/gm)].map((m) => m[1].trim());

/** Every repo-relative file path the page names in backticks, e.g. `lib/evidence.ts`. */
const namedFiles = [...new Set([...page.matchAll(/`((?:lib|extensions|assets|skills|prompts|scripts|runner|t3|docs)\/[^`\s*]+\.[a-z]+)`/g)].map((m) => m[1]))];

const BLOCKS = [
	"Evidence gate",
	"Guard",
	"Subagent run",
	"Workflow",
	"Feature document and plan receipts",
	"Risk map",
	"Profiles",
	"Check",
	"Bus",
];

describe("docs/primitives.md", () => {
	it("has one section per building block", () => {
		for (const block of BLOCKS) assert.ok(headings.includes(block), `missing ## ${block}`);
	});

	it("gives every block its purpose, owner, and entry points", () => {
		for (const block of BLOCKS) {
			const start = page.indexOf(`\n## ${block}\n`);
			const end = page.indexOf("\n## ", start + 1);
			const text = page.slice(start, end === -1 ? undefined : end);
			for (const label of ["Purpose:", "Owner:", "Entry points:"]) assert.ok(text.includes(label), `## ${block}: missing ${label}`);
		}
	});

	it("names only files that exist", () => {
		assert.ok(namedFiles.length >= BLOCKS.length, `only ${namedFiles.length} files named`);
		const missing = namedFiles.filter((file) => !existsSync(join(PACKAGE_ROOT, file)));
		assert.deepEqual(missing, [], `named files that do not exist: ${missing.join(", ")}`);
	});

	it("writes one sentence per line", () => {
		const prose = page.split("\n").filter((line) => line.trim() && !line.startsWith("#") && !line.startsWith("|") && !line.startsWith("```"));
		const crowded = prose.filter((line) => /[a-z0-9`)]\. [A-Z]/.test(line));
		assert.deepEqual(crowded, [], `lines with more than one sentence:\n${crowded.join("\n")}`);
	});
});

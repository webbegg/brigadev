// The prompt contract (infinitary-borrowings S5): the prompts the package serves have one version, recorded with the
// fingerprint of their exact text in `assets/prompt-revisions.json`. A served prompt that changes without a new ledger
// entry fails here, so every prompt change is a deliberate, versioned revision.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { ledgerProblems, PROMPT_CONTRACT_VERSION, promptFingerprint, readLedger, servedPromptFiles } from "../lib/prompt-contract.ts";
import { PACKAGE_ROOT } from "../lib/runtime.ts";

describe("the package's prompt contract", () => {
	it("the served prompts match the last ledger entry", () => {
		const ledger = readLedger(PACKAGE_ROOT);
		const current = promptFingerprint(PACKAGE_ROOT);
		const last = ledger.at(-1);
		assert.ok(last, "assets/prompt-revisions.json has no entry");
		assert.equal(
			current,
			last.fingerprint,
			`The served prompts changed (fingerprint ${current}, last recorded ${last.fingerprint}). Run \`npm run eval\` on the changed prompts, then append { "version": ${last.version + 1}, "fingerprint": "${current}", "note": "<what changed>" } to assets/prompt-revisions.json.`,
		);
	});

	it("the ledger is well formed, and PROMPT_CONTRACT_VERSION is its last version", () => {
		const ledger = readLedger(PACKAGE_ROOT);
		assert.deepEqual(ledgerProblems(ledger), []);
		assert.equal(PROMPT_CONTRACT_VERSION, ledger.at(-1)?.version);
	});

	it("serves the assets, agents, workflows, skills, and prompts", () => {
		const files = servedPromptFiles(PACKAGE_ROOT);
		for (const file of ["assets/orchestrator.md", "assets/agents/brigadev-worker.md", "assets/agents/brigadev-verify.schema.json", "assets/workflows/feature.md", "skills/brigadev-review/SKILL.md", "prompts/review.md"]) {
			assert.ok(files.includes(file), `${file} is not served`);
		}
		assert.ok(!files.includes("assets/prompt-revisions.json"), "the ledger is not part of its own fingerprint");
	});
});

describe("promptFingerprint", () => {
	let root: string;
	const write = (path: string, text: string) => {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	};
	before(() => {
		root = mkdtempSync(join(tmpdir(), "prompt-contract-"));
		write("assets/orchestrator.md", "loop\n");
		write("assets/agents/a.md", "agent\n");
		write("assets/agents/a.schema.json", "{}\n");
		write("assets/workflows/w.md", "workflow\n");
		write("skills/s/SKILL.md", "skill\n");
		write("skills/s/references/deep.md", "deep\n");
		write("prompts/p.md", "prompt\n");
		write("assets/prompt-revisions.json", "[]\n");
		write("assets/notes.txt", "not served\n");
		write("lib/x.md", "not served\n");
	});
	after(() => rmSync(root, { recursive: true, force: true }));

	it("lists exactly the served files, sorted, with / separators", () => {
		assert.deepEqual(servedPromptFiles(root), ["assets/agents/a.md", "assets/agents/a.schema.json", "assets/orchestrator.md", "assets/workflows/w.md", "prompts/p.md", "skills/s/SKILL.md", "skills/s/references/deep.md"]);
	});

	it("is a sha256 prefix that ignores line endings but not content or names", () => {
		const base = promptFingerprint(root);
		assert.match(base, /^sha256:[0-9a-f]{16}$/);
		write("assets/orchestrator.md", "loop\r\n");
		assert.equal(promptFingerprint(root), base, "CRLF and LF hash the same");
		write("assets/notes.txt", "still not served\n");
		assert.equal(promptFingerprint(root), base, "unserved files do not count");
		write("skills/s/references/deep.md", "deeper\n");
		assert.notEqual(promptFingerprint(root), base);
		write("skills/s/references/deep.md", "deep\n");
		assert.equal(promptFingerprint(root), base);
		write("prompts/q.md", "");
		assert.notEqual(promptFingerprint(root), base, "a new empty file counts");
	});
});

describe("ledgerProblems", () => {
	it("versions are strictly increasing integers and fingerprints are distinct", () => {
		assert.deepEqual(ledgerProblems([{ version: 1, fingerprint: "sha256:a", note: "x" }, { version: 2, fingerprint: "sha256:b", note: "y" }]), []);
		assert.deepEqual(ledgerProblems([]), ["the ledger has no entry"]);
		assert.deepEqual(ledgerProblems([{ version: 1, fingerprint: "sha256:a", note: "x" }, { version: 1, fingerprint: "sha256:b", note: "y" }]), ["entry 2: version 1 is not greater than 1"]);
		assert.deepEqual(ledgerProblems([{ version: 1.5, fingerprint: "sha256:a", note: "x" }]), ["entry 1: version 1.5 is not a positive integer"]);
		assert.deepEqual(ledgerProblems([{ version: 1, fingerprint: "sha256:a", note: "x" }, { version: 2, fingerprint: "sha256:a", note: "y" }]), ["entry 2: fingerprint sha256:a repeats entry 1"]);
	});
	it("names a malformed entry instead of throwing", () => {
		const odd = [null, { version: 1, note: "x" }, { version: 2, fingerprint: "md5:a", note: "y" }, { version: 3, fingerprint: "sha256:c" }] as unknown as Parameters<typeof ledgerProblems>[0];
		assert.deepEqual(ledgerProblems(odd), [
			"entry 1: not an object",
			"entry 2: fingerprint is not sha256:<hex>",
			"entry 3: fingerprint is not sha256:<hex>",
			"entry 4: note is not a text",
		]);
	});
});

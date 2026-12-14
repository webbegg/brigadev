// The prompt contract (infinitary-borrowings S5): the prompts the package serves (orchestrator and lazy guides, agents
// and their output schemas, workflows, skills, prompt templates) have one version. `assets/prompt-revisions.json` records
// each version with the fingerprint of the exact text it was evaluated on; a test fails when the served prompts no longer
// match the last entry, so a prompt change always lands as a new, deliberate revision (run `npm run eval` first).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PACKAGE_ROOT } from "./runtime.ts";

export const LEDGER_PATH = "assets/prompt-revisions.json";

export interface PromptRevision {
	version: number;
	fingerprint: string;
	note: string;
}

/** The files of `dir` (repo-relative, `/`-separated) whose names pass `keep`; `deep` walks subfolders. */
function filesIn(root: string, dir: string, keep: (name: string) => boolean, deep: boolean): string[] {
	const abs = join(root, dir);
	if (!existsSync(abs)) return [];
	const found: string[] = [];
	for (const entry of readdirSync(abs, { withFileTypes: true })) {
		const rel = `${dir}/${entry.name}`;
		if (entry.isDirectory()) {
			if (deep) found.push(...filesIn(root, rel, keep, deep));
		} else if (entry.isFile() && keep(entry.name)) found.push(rel);
	}
	return found;
}

const md = (name: string) => name.endsWith(".md");

/** Every served prompt file under `root`, sorted by its repo-relative path. */
export function servedPromptFiles(root: string = PACKAGE_ROOT): string[] {
	return [
		...filesIn(root, "assets", md, false),
		...filesIn(root, "assets/agents", (name) => md(name) || name.endsWith(".json"), false),
		...filesIn(root, "assets/workflows", md, false),
		...filesIn(root, "skills", md, true),
		...filesIn(root, "prompts", md, false),
	].sort();
}

/** `sha256:<16 hex>` over each served file's path and its text with CRLF read as LF, in path order. */
export function promptFingerprint(root: string = PACKAGE_ROOT): string {
	const hash = createHash("sha256");
	for (const file of servedPromptFiles(root)) {
		hash.update(`${file}\0`);
		hash.update(`${readFileSync(join(root, file), "utf8").replace(/\r\n/g, "\n")}\0`);
	}
	return `sha256:${hash.digest("hex").slice(0, 16)}`;
}

export function readLedger(root: string = PACKAGE_ROOT): PromptRevision[] {
	const parsed: unknown = JSON.parse(readFileSync(join(root, LEDGER_PATH), "utf8"));
	return Array.isArray(parsed) ? (parsed as PromptRevision[]) : [];
}

/** What is wrong with a ledger: versions must be strictly increasing positive integers and fingerprints distinct. */
export function ledgerProblems(ledger: readonly PromptRevision[]): string[] {
	if (ledger.length === 0) return ["the ledger has no entry"];
	const problems: string[] = [];
	ledger.forEach((entry, i) => {
		const n = i + 1;
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return void problems.push(`entry ${n}: not an object`);
		const previous = ledger[i - 1] as PromptRevision | null | undefined;
		if (!Number.isInteger(entry.version) || entry.version < 1) problems.push(`entry ${n}: version ${entry.version} is not a positive integer`);
		else if (i > 0 && previous && typeof previous === "object" && !(entry.version > previous.version)) problems.push(`entry ${n}: version ${entry.version} is not greater than ${ledger[i - 1].version}`);
		if (typeof entry.fingerprint !== "string" || !/^sha256:[0-9a-f]+$/.test(entry.fingerprint)) problems.push(`entry ${n}: fingerprint is not sha256:<hex>`);
		if (typeof entry.note !== "string") problems.push(`entry ${n}: note is not a text`);
		const first = ledger.findIndex((other) => other?.fingerprint === entry.fingerprint);
		if (typeof entry.fingerprint === "string" && first < i) problems.push(`entry ${n}: fingerprint ${entry.fingerprint} repeats entry ${first + 1}`);
	});
	return problems;
}

/** The version of the prompts this package serves: the ledger's last entry. */
export const PROMPT_CONTRACT_VERSION: number = readLedger().at(-1)?.version ?? 0;

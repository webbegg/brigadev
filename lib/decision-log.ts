// The decision log (infinitary-borrowings S3): every ask_user_choice dialog that was shown leaves one record in
// `<repo docs>/decisions/<branch>.jsonl`: what was asked, what the agent recommended, and what the user did. /brigadev:stats
// reads the records of its window. Writes never fail the tool: a failed append is reported to the caller.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { branchSlug } from "./evidence.ts";
import { parseJsonl } from "./stats.ts";

export type DecisionOutcome = "chosen" | "custom" | "dismissed";

export interface DecisionRecord {
	v: 1;
	ts: string;
	branch: string | null;
	question: string;
	lead: string;
	/** Option labels, in the order offered. */
	options: string[];
	/** 1-based number of the recommended option. */
	recommended: number;
	outcome: DecisionOutcome;
	/** The picked option's label or the free text; null when dismissed. */
	chosen: string | null;
}

export function decisionFile(docsDir: string, branch: string | null): string {
	return join(docsDir, "decisions", `${branchSlug(branch)}.jsonl`);
}

/** Appends one record as one line; a failure is returned, never thrown. */
export function appendDecision(docsDir: string, record: DecisionRecord): { ok: true } | { ok: false; error: string } {
	const file = decisionFile(docsDir, record.branch);
	try {
		mkdirSync(dirname(file), { recursive: true });
		appendFileSync(file, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
		return { ok: true };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

const OUTCOMES: readonly DecisionOutcome[] = ["chosen", "custom", "dismissed"];

/** A record the summary can count: a recommended number within its options, and a chosen label or null. */
function isRecord(r: Partial<DecisionRecord>): r is DecisionRecord {
	return (
		r.v === 1 &&
		typeof r.ts === "string" &&
		Array.isArray(r.options) &&
		Number.isInteger(r.recommended) &&
		(r.recommended as number) >= 1 &&
		(r.recommended as number) <= r.options.length &&
		(r.chosen === null || typeof r.chosen === "string") &&
		OUTCOMES.includes(r.outcome as DecisionOutcome)
	);
}

/** Every valid record of every branch's log under a repository docs folder. */
export function readDecisionDir(docsDir: string): DecisionRecord[] {
	const dir = join(docsDir, "decisions");
	if (!existsSync(dir)) return [];
	const records: DecisionRecord[] = [];
	let names: string[];
	try {
		names = readdirSync(dir);
	} catch {
		return []; // Not a listable folder: no records, never a failed /brigadev:stats.
	}
	for (const name of names) {
		if (!name.endsWith(".jsonl")) continue;
		let text: string;
		try {
			text = readFileSync(join(dir, name), "utf8");
		} catch {
			continue; // One unreadable log does not hide the rest.
		}
		for (const parsed of parseJsonl(text)) {
			const r = parsed as Partial<DecisionRecord>;
			if (isRecord(r)) records.push(r);
		}
	}
	return records;
}

export interface DecisionSummary {
	total: number;
	dismissed: number;
	/** Chosen plus custom: the denominator of the recommended rate. */
	answered: number;
	/** Chosen records whose label is the recommended option's. */
	recommendedChosen: number;
}

/** The records with `ts` at or after `from` (milliseconds; -Infinity for all). */
export function summarizeDecisions(records: readonly DecisionRecord[], from: number): DecisionSummary {
	const summary: DecisionSummary = { total: 0, dismissed: 0, answered: 0, recommendedChosen: 0 };
	for (const r of records) {
		const at = Date.parse(r.ts);
		if (!(at >= from)) continue;
		summary.total++;
		if (r.outcome === "dismissed") summary.dismissed++;
		else summary.answered++;
		if (r.outcome === "chosen" && r.chosen === r.options[r.recommended - 1]) summary.recommendedChosen++;
	}
	return summary;
}

/**
 * Where a /brigadev:stats scope's decision records start: the current session's first entry, N days ago, or the
 * beginning. A current session with no timestamp has no window, so it counts none.
 */
export function decisionsFrom(scope: { kind: "current" } | { kind: "all" } | { kind: "days"; days: number }, currentEntries: readonly unknown[], now: number = Date.now()): number {
	if (scope.kind === "all") return Number.NEGATIVE_INFINITY;
	if (scope.kind === "days") return now - scope.days * 86_400_000;
	const times = currentEntries.map((e) => Date.parse(String((e as { timestamp?: unknown }).timestamp))).filter((t) => !Number.isNaN(t));
	return times.length > 0 ? Math.min(...times) : Number.POSITIVE_INFINITY;
}

/** The stats lines; none when nothing was asked. */
export function renderDecisions(s: DecisionSummary): string[] {
	if (s.total === 0) return [];
	const rate = s.answered > 0 ? ` (${Math.round((s.recommendedChosen / s.answered) * 100)}%)` : "";
	return ["decisions", `  ${s.total} asked · ${s.dismissed} dismissed · recommended chosen ${s.recommendedChosen} of ${s.answered}${rate}`];
}

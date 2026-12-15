// The decision log (infinitary-borrowings S3): each ask_user_choice dialog that was shown leaves one record in
// `<repo docs>/decisions/<branch>.jsonl`, and /brigadev:stats summarizes the records of its window.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";
import { appendDecision, type DecisionRecord, decisionFile, decisionsFrom, readDecisionDir, renderDecisions, summarizeDecisions } from "../lib/decision-log.ts";
import { repoDocsDir } from "../lib/repo-docs.ts";
import { createFakeCtx, createFakePi } from "./helpers/fake-pi.ts";
import { installPiStubs } from "./helpers/pi-stubs-loader.ts";

const record = (over: Partial<DecisionRecord> = {}): DecisionRecord => ({
	v: 1,
	ts: "2026-12-14T10:00:00.000Z",
	branch: "feat/x",
	question: "Which database?",
	lead: "Postgres fits.",
	options: ["SQLite", "Postgres"],
	recommended: 2,
	outcome: "chosen",
	chosen: "Postgres",
	...over,
});

describe("decision log files", () => {
	let dir: string;
	before(() => {
		dir = mkdtempSync(join(tmpdir(), "decision-log-"));
	});
	after(() => rmSync(dir, { recursive: true, force: true }));

	it("one file per branch, the branch slugged as the evidence log does; a detached HEAD writes detached.jsonl", () => {
		assert.equal(decisionFile(dir, "feat/x"), join(dir, "decisions", "feat-x.jsonl"));
		assert.equal(decisionFile(dir, null), join(dir, "decisions", "detached.jsonl"));
	});

	it("appends whole lines and reads every branch's records back, skipping junk", () => {
		assert.deepEqual(appendDecision(dir, record()), { ok: true });
		assert.deepEqual(appendDecision(dir, record({ branch: null, outcome: "dismissed", chosen: null })), { ok: true });
		writeFileSync(join(dir, "decisions", "junk.jsonl"), "not json\n{\"v\":2}\n");
		const records = readDecisionDir(dir);
		assert.equal(records.length, 2);
		assert.deepEqual(records.map((r) => r.outcome).sort(), ["chosen", "dismissed"]);
		assert.equal(readFileSync(decisionFile(dir, "feat/x"), "utf8").trim().split("\n").length, 1);
	});

	it("skips records whose recommended or chosen cannot be counted", () => {
		const odd = join(dir, "odd");
		mkdirSync(join(odd, "decisions"), { recursive: true });
		const lines = [record({ recommended: 3 }), record({ recommended: 1.5 }), record({ recommended: 0 }), record({ chosen: 7 as unknown as string }), record()];
		writeFileSync(join(odd, "decisions", "x.jsonl"), lines.map((l) => JSON.stringify(l)).join("\n"));
		assert.equal(readDecisionDir(odd).length, 1);
	});

	it("a decisions path that cannot be listed reads as no records", () => {
		const bad = join(dir, "bad");
		mkdirSync(bad, { recursive: true });
		writeFileSync(join(bad, "decisions"), "a file, not a folder");
		assert.deepEqual(readDecisionDir(bad), []);
	});

	it("a failed write is reported, not thrown", () => {
		const locked = join(dir, "locked");
		mkdirSync(join(locked, "decisions"), { recursive: true });
		chmodSync(join(locked, "decisions"), 0o500);
		const result = appendDecision(locked, record());
		chmodSync(join(locked, "decisions"), 0o700);
		assert.equal(result.ok, false);
		assert.ok(!result.ok && result.error.length > 0);
	});
});

describe("summarizeDecisions", () => {
	const records = [
		record({ ts: "2026-12-14T09:00:00.000Z" }),
		record({ ts: "2026-12-14T10:00:00.000Z", chosen: "SQLite" }),
		record({ ts: "2026-12-14T11:00:00.000Z", outcome: "custom", chosen: "DuckDB" }),
		record({ ts: "2026-12-14T12:00:00.000Z", outcome: "dismissed", chosen: null }),
	];

	it("counts decisions, dismissals, and the recommended rate over chosen + custom", () => {
		assert.deepEqual(summarizeDecisions(records, Number.NEGATIVE_INFINITY), { total: 4, dismissed: 1, answered: 3, recommendedChosen: 1 });
	});

	it("keeps only records at or after `from`", () => {
		assert.deepEqual(summarizeDecisions(records, Date.parse("2026-12-14T10:00:00.000Z")), { total: 3, dismissed: 1, answered: 2, recommendedChosen: 0 });
	});

	it("renders one line, or nothing without decisions", () => {
		assert.deepEqual(renderDecisions(summarizeDecisions(records, Number.NEGATIVE_INFINITY)), ["decisions", "  4 asked · 1 dismissed · recommended chosen 1 of 3 (33%)"]);
		assert.deepEqual(renderDecisions(summarizeDecisions([], Number.NEGATIVE_INFINITY)), []);
		assert.deepEqual(renderDecisions(summarizeDecisions([records[3]], Number.NEGATIVE_INFINITY)), ["decisions", "  1 asked · 1 dismissed · recommended chosen 0 of 0"]);
	});
});

describe("decisionsFrom (the /brigadev:stats window)", () => {
	const now = Date.parse("2026-12-14T12:00:00.000Z");
	it("the current session starts at its first timestamped entry", () => {
		const entries = [{ type: "x" }, { timestamp: "2026-12-14T10:00:00.000Z" }, { timestamp: "2026-12-14T09:00:00.000Z" }];
		assert.equal(decisionsFrom({ kind: "current" }, entries, now), Date.parse("2026-12-14T09:00:00.000Z"));
		assert.equal(decisionsFrom({ kind: "current" }, [{ type: "x" }], now), Number.POSITIVE_INFINITY);
	});
	it("<N>d starts N days ago, and all at the beginning", () => {
		assert.equal(decisionsFrom({ kind: "days", days: 2 }, [], now), now - 2 * 86_400_000);
		assert.equal(decisionsFrom({ kind: "all" }, [], now), Number.NEGATIVE_INFINITY);
	});
});

describe("ask_user_choice writes the log", () => {
	const saved = { ...process.env };
	let home: string;
	let uninstall: () => void;
	let askUser: (pi: any) => void;

	before(async () => {
		home = mkdtempSync(join(tmpdir(), "decision-home-"));
		for (const k of Object.keys(process.env)) if (k.startsWith("BRIGADEV_")) delete process.env[k];
		process.env.BRIGADEV_HOME = home;
		const stubs = installPiStubs();
		const tui = pathToFileURL(join(import.meta.dirname, "helpers", "pi-stubs", "pi-tui.ts")).href;
		const extra = `data:text/javascript,${encodeURIComponent(`export * from ${JSON.stringify(tui)}; export class Editor { setText() {} handleInput() {} render() { return []; } } export const wrapTextWithAnsi = (text) => [text];`)}`;
		const hook = registerHooks({ resolve: (specifier, context, next) => (specifier === "@earendil-works/pi-tui" ? { url: extra, shortCircuit: true } : next(specifier, context)) });
		uninstall = () => {
			hook.deregister();
			stubs();
		};
		askUser = (await import("../extensions/ask-user.ts")).default;
	});
	after(() => {
		uninstall();
		for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
		Object.assign(process.env, saved);
		rmSync(home, { recursive: true, force: true });
	});

	const theme = { fg: (_c: string, t: string) => t, bold: (t: string) => t };
	const params = { question: "Which database?", lead: "Postgres fits.", options: [{ label: "SQLite" }, { label: "Postgres" }], recommended: 2 };

	function session(mode = "tui") {
		const pi = createFakePi();
		askUser(pi);
		const cwd = mkdtempSync(join(home, "project-"));
		const ctx = createFakeCtx({ cwd });
		(ctx as any).mode = mode;
		let component: { handleInput(data: string): void } | undefined;
		(ctx.ui as any).custom = (factory: Function) => new Promise((resolve) => (component = factory({ requestRender() {} }, theme, undefined, resolve)));
		const run = (over: object = {}, signal?: AbortSignal) => pi.tool("ask_user_choice").execute("t1", { ...params, ...over }, signal, undefined, ctx);
		const records = () => readDecisionDir(repoDocsDir(cwd));
		return { run, records, key: (data: string) => component!.handleInput(data) };
	}

	it("a chosen option is logged with the lead, the labels, and the recommended number", async () => {
		const s = session();
		const result = s.run();
		s.key("2");
		await result;
		const [r] = s.records();
		assert.deepEqual({ ...r, ts: "t" }, { v: 1, ts: "t", branch: null, question: "Which database?", lead: "Postgres fits.", options: ["SQLite", "Postgres"], recommended: 2, outcome: "chosen", chosen: "Postgres" });
	});

	it("a dismissal is logged as dismissed with no choice", async () => {
		const s = session();
		const result = s.run();
		s.key("escape");
		await result;
		assert.deepEqual(s.records().map((r) => [r.outcome, r.chosen]), [["dismissed", null]]);
	});

	it("an aborted run is not a dismissal: nothing is logged", async () => {
		const s = session();
		const controller = new AbortController();
		const result = s.run({}, controller.signal);
		controller.abort();
		await result;
		assert.deepEqual(s.records(), []);
	});

	it("a refused call and the no-UI return write nothing", async () => {
		const refused = session();
		await refused.run({ lead: "" });
		assert.deepEqual(refused.records(), []);
		const noUi = session("print");
		await noUi.run();
		assert.deepEqual(noUi.records(), []);
	});
});

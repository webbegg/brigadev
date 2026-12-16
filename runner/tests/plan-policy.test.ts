// plan-first S10: what planning settled binds the unattended build. An `(allow)` decision of the approved plan lets the worker run that exact command
// although the guard would ask; an acceptance ticket's committed tests are locked, and a later worker conversation (a ticket or a PR-loop FIX-n) that
// changes one, committed or in the worktree, fails its integrity check; the runner's PR body traces every spec to its tickets.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import { approvePlan } from "../../lib/plan-gate.ts";
import { answerDecision, resumeLoop } from "../src/control.ts";
import { MAX_LOCKED_FILES } from "../src/integrity.ts";
import { parseTicketList } from "../../lib/ticket-list.ts";
import { askUser, bash, commitFile, docText, SPECS, fakeClock, git, isolateEnv, makeWorker, makeWorkspace, openFixtureRunner, readDoc, type FixtureRunner, type Isolation, type Step, type Workspace } from "./fixture.ts";
import { addRemote, FakeGh, prDepsOf, until, verdict } from "./pr-fixture.ts";

let env: Isolation;
before(() => {
	env = isolateEnv();
});
after(() => env.restore());

let ws: Workspace;
let runner: FixtureRunner | undefined;
beforeEach(() => {
	env.settings({ check: { test: "true" } });
	rmSync(env.brigadevHome, { recursive: true, force: true });
	ws = makeWorkspace();
});
afterEach(async () => {
	const reports = runner?.reports ?? [];
	await runner?.close();
	runner = undefined;
	ws.cleanup();
	assert.deepEqual(reports.map((report) => `${report.kind}: ${(report.error as Error)?.message}`), [], "the Harness reported no faults");
});

const RM = "rm -rf build";
const withDecisions = (text: string, lines: string[]) => text.replace("\n## Tasks\n", `\n## Decisions\n${lines.join("\n")}\n\n## Tasks\n`);
const statuses = () => Object.fromEntries(parseTicketList(readDoc(ws)).tickets.map((t) => [t.id, t.status]));
const logLines = () => readDoc(ws).split("## Log\n")[1].trim().split("\n");

describe("allowed commands (S10)", () => {
	const T1 = "- T1 [S1] inline: clean deps: none done: `test -f t1.txt` — pending";

	it("an approved plan's (allow) command runs every time it is needed; another command, and delivery, are still denied", async () => {
		writeFileSync(ws.docPath, approvePlan(withDecisions(docText([T1]), [`- D1 (allow): \`${RM}\` the build output is stale`]), "2026-12-01"));
		const worker = makeWorker({ T1: [bash(RM), bash(RM), bash("rm -rf other"), bash("git push origin HEAD"), ...commitFile("t1.txt")] });
		runner = await openFixtureRunner(ws, worker);
		const id = await runner.start(ws.docPath);
		assert.equal(((await runner.settle(id)) as { result: { status: string } }).result.status, "done");
		const results = worker.results.filter((r) => r.ticketId === "T1");
		assert.equal(results[0].isError, false, "allowed");
		assert.equal(results[1].isError, false, "allowed again: a plan decision, not a one-time approval");
		assert.match(results[2].text, /needs you: /, "a different command is denied");
		assert.match(results[3].text, /the runner owns PR delivery/, "delivery stays blocked");
		assert.match(worker.prompts[0].system, /rm -rf build/, "the brief names the allowed commands");
	});

	it("a plan nobody approved allows nothing", async () => {
		writeFileSync(ws.docPath, withDecisions(docText([T1]), [`- D1 (allow): \`${RM}\` why`]));
		const worker = makeWorker({ T1: [bash(RM), ...commitFile("t1.txt")] });
		runner = await openFixtureRunner(ws, worker);
		await runner.settle(await runner.start(ws.docPath));
		assert.match(worker.results.filter((r) => r.ticketId === "T1")[0].text, /needs you: /);
	});
});

describe("locked acceptance tests (S10)", () => {
	const ACCEPT = "- T1 [S1] acceptance: tests for S1 deps: none done: `! test -f impl.txt` — pending";
	const IMPL = "- T2 [S1] inline: build S1 deps: T1 done: `test -f impl.txt` — pending";
	const acceptance: Step[] = [bash("echo 'assert impl' > accept.test.txt"), bash("git add -A && git commit -q -m 'acceptance tests'")];

	it("the acceptance ticket's files are locked (its Log line names them); a later ticket that commits a change to one parks the loop on integrity", async () => {
		writeFileSync(ws.docPath, approvePlan(docText([ACCEPT, IMPL]), "2026-12-01"));
		const worker = makeWorker({ T1: acceptance, T2: [bash("echo weakened > accept.test.txt"), ...commitFile("impl.txt")] });
		runner = await openFixtureRunner(ws, worker);
		const id = await runner.start(ws.docPath);
		const paused = (await runner.settle(id)) as { status: string; paused: string };
		assert.equal(paused.status, "waiting");
		assert.match(paused.paused, /the worker changed locked acceptance test accept\.test\.txt; check them, then resume/);
		assert.ok(logLines().some((line) => /T1 done [0-9a-f]{7} reproduced .*; locked: accept\.test\.txt$/.test(line)), logLines().join("\n"));
		assert.equal(statuses().T2, "in_progress");
		assert.match(worker.prompts[0].system, /## Acceptance tests only/, "the acceptance worker is told its files are locked");
		assert.match(worker.prompts[1].system, /## Locked acceptance tests\n[^\n]*\n- accept\.test\.txt/, "a later worker is told which files are locked");
	});

	// #129: a fresh start (no store from the run that locked them) still holds the locks, read back from the doc.
	const committedAcceptance = () => {
		writeFileSync(`${ws.repo}/accept.test.txt`, "assert impl\n");
		git(ws.repo, "add", "-A");
		git(ws.repo, "commit", "-q", "-m", "acceptance tests");
		return git(ws.repo, "rev-parse", "--short=7", "HEAD").trim();
	};
	const doneAccept = (sha: string) => ACCEPT.replace("— pending", `— done ${sha} reproduced (test -f impl.txt failed as expected); locked 1 file`);

	it("a fresh start reads the locks back from the acceptance ticket's Log line (#129)", async () => {
		const sha = committedAcceptance();
		const text = docText([doneAccept(sha), IMPL]).replace("- L1 (2026-11-20): start", `- L1 (2026-11-20): start\n- L2 (2026-11-21): T1 done ${sha} reproduced (test -f impl.txt failed as expected); locked: accept.test.txt`);
		writeFileSync(ws.docPath, approvePlan(text, "2026-12-01"));
		const worker = makeWorker({ T2: [bash("echo weakened > accept.test.txt"), ...commitFile("impl.txt")] });
		runner = await openFixtureRunner(ws, worker);
		const paused = (await runner.settle(await runner.start(ws.docPath))) as { paused?: string };
		assert.match(paused.paused ?? JSON.stringify(paused), /the worker changed locked acceptance test accept\.test\.txt/);
		assert.match(worker.prompts[0].system, /## Locked acceptance tests\n[^\n]*\n- accept\.test\.txt/, "the worker is told which files are locked");
	});

	it("without a whole Log line, a fresh start locks the files of the acceptance ticket's done commit (#129)", async () => {
		const sha = committedAcceptance();
		writeFileSync(ws.docPath, approvePlan(docText([doneAccept(sha), IMPL]), "2026-12-01"));
		const worker = makeWorker({ T2: [bash("echo weakened > accept.test.txt"), ...commitFile("impl.txt")] });
		runner = await openFixtureRunner(ws, worker);
		const paused = (await runner.settle(await runner.start(ws.docPath))) as { paused?: string };
		assert.match(paused.paused ?? JSON.stringify(paused), /the worker changed locked acceptance test accept\.test\.txt/);
	});

	it("a fresh start that cannot read the locks parks instead of running without them; resume reads the fixed Log line (#129 review R4-001)", async () => {
		committedAcceptance();
		// A commit git does not have: no Log line lists the files, and the fallback cannot read them.
		writeFileSync(ws.docPath, approvePlan(docText([doneAccept("deadbee"), IMPL]), "2026-12-01"));
		const worker = makeWorker({ T2: [bash("echo weakened > accept.test.txt"), ...commitFile("impl.txt")] });
		runner = await openFixtureRunner(ws, worker);
		const id = await runner.start(ws.docPath);
		const paused = (await runner.settle(id)) as { paused?: string };
		assert.match(paused.paused ?? JSON.stringify(paused), /^cannot read the locked files of acceptance ticket T1: .*commit deadbee\. Add `; locked: <files>` to its `T1 done deadbee` Log line, then resume$/);
		assert.deepEqual(worker.prompts, [], "no worker ran without the locks");
		writeFileSync(ws.docPath, readDoc(ws).replace("- L1 (2026-11-20): start", "- L1 (2026-11-20): start\n- L2 (2026-11-21): T1 done deadbee reproduced (test -f impl.txt failed as expected); locked: accept.test.txt"));
		assert.deepEqual((await resumeLoop(runner, ws.docPath)).result, "delivered");
		const after = (await runner.settle(id)) as { paused?: string };
		assert.match(after.paused ?? JSON.stringify(after), /the worker changed locked acceptance test accept\.test\.txt/);
	});

	it("the Log line names every locked file, past five (#129)", async () => {
		writeFileSync(ws.docPath, approvePlan(docText([ACCEPT, IMPL]), "2026-12-01"));
		const worker = makeWorker({ T1: [bash("for i in 1 2 3 4 5 6 7; do echo t > a$i.test.txt; done"), bash("git add -A && git commit -q -m tests")], T2: commitFile("impl.txt") });
		runner = await openFixtureRunner(ws, worker);
		await runner.settle(await runner.start(ws.docPath));
		assert.ok(logLines().some((line) => /T1 done .*; locked: a1\.test\.txt, a2\.test\.txt, a3\.test\.txt, a4\.test\.txt, a5\.test\.txt, a6\.test\.txt, a7\.test\.txt$/.test(line)), logLines().join("\n"));
	});

	it("a change left in the worktree only (the commit leaves the file alone) counts too", async () => {
		writeFileSync(ws.docPath, approvePlan(docText([ACCEPT, IMPL]), "2026-12-01"));
		const worker = makeWorker({ T1: acceptance, T2: (run) => (run === 1 ? [bash("echo weakened >> accept.test.txt"), bash("touch impl.txt && git add impl.txt && git commit -q -m impl")] : commitFile("impl.txt")) });
		runner = await openFixtureRunner(ws, worker);
		const id = await runner.start(ws.docPath);
		assert.match(((await runner.settle(id)) as { paused: string }).paused, /locked acceptance test accept\.test\.txt/);
	});

	it("what an acceptance ticket committed before it parked on a decision is locked too (PR 5 B2)", async () => {
		writeFileSync(ws.docPath, approvePlan(docText([ACCEPT, IMPL]), "2026-12-01"));
		const worker = makeWorker({
			T1: (run) => (run === 1 ? [...acceptance, askUser("Which runner?", ["node", "bun"])] : [bash("echo more > accept2.test.txt"), bash("git add -A && git commit -q -m 'more tests'")]),
			T2: [bash("echo weakened > accept.test.txt"), ...commitFile("impl.txt")],
		});
		runner = await openFixtureRunner(ws, worker);
		const id = await runner.start(ws.docPath);
		assert.deepEqual(await runner.settle(id), { status: "waiting", decisions: ["T1"] });
		await answerDecision(runner, ws.docPath, "T1", "1");
		const paused = (await runner.settle(id)) as { paused?: string };
		assert.match(paused.paused ?? JSON.stringify(paused), /locked acceptance test accept\.test\.txt/);
		assert.ok(logLines().some((line) => /T1 done .*; locked: accept\.test\.txt, accept2\.test\.txt$/.test(line)), logLines().join("\n"));
	});

	it("an acceptance ticket that changes more than the lock limit fails its attempt instead of locking a tree (PR 5 R4-002)", async () => {
		writeFileSync(ws.docPath, approvePlan(docText([ACCEPT, IMPL]), "2026-12-01"));
		const many = `mkdir -p gen && for i in $(seq 1 ${MAX_LOCKED_FILES + 1}); do echo $i > gen/f$i.txt; done`;
		const worker = makeWorker({ T1: [bash(many), bash("git add -A && git commit -q -m gen")] });
		runner = await openFixtureRunner(ws, worker);
		await runner.settle(await runner.start(ws.docPath, { maxAttempts: 1 }));
		assert.match(readDoc(ws).split("\n").find((line) => line.startsWith("- T1 "))!, new RegExp(`blocked needs you: .*more than ${MAX_LOCKED_FILES} files`));
	});

	// #133: an acceptance ticket whose run fails is reset to `pending` by a person; its rerun starts from a later commit, so what each run
	// committed is added up: the failed run's files are locked too, and the lock limit counts the runs together.
	const OTHER_FAILS = "- T3 [S2] inline: other deps: none done: `false` — pending";
	/** Run 1 of T1 commits `first` and fails its done check (impl.txt exists, so `! test -f impl.txt` fails); T3 fails too, so the loop pauses. */
	const failThenReset = async (first: Step[], second: Step[], later: Partial<Record<string, Step[]>> = {}) => {
		writeFileSync(ws.docPath, approvePlan(docText([ACCEPT, OTHER_FAILS, IMPL], SPECS), "2026-12-01"));
		const worker = makeWorker({ T1: (run) => (run === 1 ? [...first, bash("touch impl.txt")] : [bash("rm impl.txt"), ...second]), T3: [bash("true")], ...later });
		runner = await openFixtureRunner(ws, worker);
		const id = await runner.start(ws.docPath, { maxAttempts: 1 });
		assert.deepEqual(await runner.settle(id), { status: "waiting", paused: "two consecutive tickets failed: T1, T3", decisions: [] });
		assert.equal(statuses().T1, "blocked");
		// The person resets T1 to pending (the runner wrote it blocked, so the line is theirs to change) and resumes.
		writeFileSync(ws.docPath, readDoc(ws).replace(/^(- T1 .*?—) blocked .*$/m, "$1 pending"));
		assert.equal(statuses().T1, "pending");
		assert.deepEqual((await resumeLoop(runner, ws.docPath)).result, "delivered");
		return { id, worker };
	};

	it("an acceptance ticket reset to pending after a failed run locks what the failed run committed too (#133)", async () => {
		const { id } = await failThenReset(
			[bash("echo a > a1.test.txt"), bash("git add a1.test.txt && git commit -q -m 'first tests'")],
			[bash("echo b > a2.test.txt"), bash("git add a2.test.txt && git commit -q -m 'more tests'")],
			{ T2: [bash("echo weakened > a1.test.txt"), ...commitFile("impl.txt")] },
		);
		const paused = (await runner!.settle(id)) as { paused?: string };
		assert.ok(logLines().some((line) => /T1 done [0-9a-f]{7} reproduced .*; locked: a1\.test\.txt, a2\.test\.txt$/.test(line)), logLines().join("\n"));
		assert.match(paused.paused ?? JSON.stringify(paused), /the worker changed locked acceptance test a1\.test\.txt/, "the failed run's file is locked");
	});

	it("the lock limit counts an acceptance ticket's runs together, not one run at a time (#133)", async () => {
		const half = MAX_LOCKED_FILES / 2 + 1;
		const gen = (dir: string) => [bash(`mkdir -p ${dir} && for i in $(seq 1 ${half}); do echo $i > ${dir}/f$i.txt; done`), bash(`git add ${dir} && git commit -q -m ${dir}`)];
		const { id } = await failThenReset(gen("gen1"), gen("gen2"));
		await runner!.settle(id);
		// Each run is under the limit (the ticket task's own check passes); the two together are over it.
		assert.match(readDoc(ws).split("\n").find((line) => line.startsWith("- T1 "))!, new RegExp(`blocked needs you: acceptance ticket changed ${2 * half} files in its runs, more than ${MAX_LOCKED_FILES}`));
		assert.ok(!logLines().some((line) => /T1 done/.test(line)), "nothing locked");
	});

	it("a ticket that leaves the locked files alone passes, and the PR loop's FIX-n is bound by the same lock", async () => {
		const gh = new FakeGh(addRemote(ws));
		writeFileSync(ws.docPath, approvePlan(docText([ACCEPT, IMPL.replace("impl.txt", "impl.js")]).replace("`! test -f impl.txt`", "`! test -f impl.js`"), "2026-12-01"));
		const worker = makeWorker({
			T1: acceptance,
			T2: commitFile("impl.js"),
			VERIFY: (run) => [verdict(run === 1 ? [{ summary: "the test is too strict", reproduction: "cat accept.test.txt", spec: "S1" }] : [])],
			"FIX-1": [bash("echo loosened > accept.test.txt"), ...commitFile("fix.js")],
		});
		runner = await openFixtureRunner(ws, worker, { clock: fakeClock(), prDeps: prDepsOf(gh) });
		const id = await runner.start(ws.docPath, { pr: true });
		const stop = await until(async () => ((p) => (p?.phase === "needs-you" && p.asleep ? p : undefined))((await runner!.status(id)).pr), "the PR loop stopped");
		assert.deepEqual(statuses(), { T1: "done", T2: "done" });
		assert.match(stop.reason ?? "", /locked acceptance test accept\.test\.txt/);
		assert.equal(git(ws.repo, "log", "-1", "--format=%s").includes("fix.js"), true, "the fix committed; the lock stopped it before its done check was trusted");
	});
});

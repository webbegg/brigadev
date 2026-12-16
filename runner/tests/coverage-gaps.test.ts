// #133: runner paths the plan-first reviews found with no test, the ones a unit test reaches: finding a role's conversation past the first page
// of 100, and the test fixture's review receipt, earned the way a review run records it.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { planFingerprint, readyGate, reviewOf } from "../../lib/plan-gate.ts";
import { ownedWithRole } from "../src/pr.ts";
import { docText, reviewedText } from "./fixture.ts";

/** A transaction with `count` conversations owned by `task-1`, the n-th with role `roleOf(n)`, served `limit` per page in creation order. */
function fakeTx(count: number, roleOf: (n: number) => string) {
	const ids = Array.from({ length: count }, (_, i) => `c${i + 1}`);
	let pages = 0;
	const tx = {
		scanConversations: async (query: { ownerTaskId: string }, limit: number, cursor?: number) => {
			assert.equal(query.ownerTaskId, "task-1");
			pages += 1;
			const start = cursor ?? 0;
			const items = ids.slice(start, start + limit).map((id) => ({ id }));
			return { items, next: start + limit < ids.length ? start + limit : undefined };
		},
		doc: async (_doc: unknown, id: string) => ({ role: roleOf(Number(id.slice(1))) }),
	};
	return { tx: tx as never, pages: () => pages };
}

describe("ownedWithRole past the first page (#133)", () => {
	it("finds the r-th conversation of a role among more than 100 the task owns, reading every page", async () => {
		// 250 conversations; every 10th is a review conversation: the 21st and 25th are on the third page.
		const { tx, pages } = fakeTx(250, (n) => (n % 10 === 0 ? "review" : "ticket"));
		assert.equal(await ownedWithRole(tx, "task-1" as never, "review", 1), "c10");
		assert.equal(await ownedWithRole(tx, "task-1" as never, "review", 11), "c110", "the second page");
		assert.equal(await ownedWithRole(tx, "task-1" as never, "review", 25), "c250", "the last one, on the third page");
		const before = pages();
		assert.equal(await ownedWithRole(tx, "task-1" as never, "review", 26), undefined, "fewer than asked");
		assert.equal(pages() - before, 3, "every page was read before saying none");
	});
});

describe("the fixture's review receipt is earned the way a run records it (#133)", () => {
	it("reviewedText writes the receipt and the Log summary that recordPlanReview writes for a clean result; the ready gate accepts it", () => {
		const text = docText(["- T1 [S1] inline: one deps: none done: `t1` — pending", "- T2 [S2] inline: two deps: none done: `t2` — pending"]);
		const reviewed = reviewedText(text);
		const fp = planFingerprint(text);
		assert.deepEqual(reviewOf(reviewed), { fingerprint: fp, date: "2026-11-30", counts: { P0: 0, P1: 0, P2: 0, P3: 0 } });
		assert.match(reviewed, new RegExp(`\\n- L2 \\(2026-11-30\\): plan review ${fp}: P0 0, P1 0, P2 0, P3 0 \\(run fixture\\)\\n`));
		assert.ok(readyGate(reviewed).ok, JSON.stringify(readyGate(reviewed).checks.filter((check) => !check.ok)));
	});
});

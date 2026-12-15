// #129: the acceptance locks outlive the run's store. The Log line of a finished acceptance ticket names every locked file, and a fresh
// `start` reads them back; an older, truncated line falls back to the files of the ticket's done commit.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acceptanceLocksInDoc, lockListText, parseLockList } from "../src/locks.ts";

describe("the lock list in a Log line", () => {
	it("names every file, quoting only a path the plain list would misread", () => {
		const paths = ["a.test.ts", "b, c.test.ts", "`d`.ts", ...Array.from({ length: 7 }, (_, i) => `gen/f${i}.ts`)];
		const text = lockListText(paths);
		assert.ok(text.startsWith("a.test.ts, `b, c.test.ts`, `` `d`.ts ``, gen/f0.ts"), text);
		assert.ok(!/more\)$/.test(text), "never truncated");
		assert.deepEqual(parseLockList(text), paths);
	});

	it("reads the list the runner wrote before #129 when it is whole, and nothing from a truncated one", () => {
		assert.deepEqual(parseLockList("accept.test.txt, accept2.test.txt"), ["accept.test.txt", "accept2.test.txt"]);
		assert.equal(parseLockList("a, b, c, d, e (+2 more)"), undefined);
		assert.equal(parseLockList("`unclosed"), undefined);
	});
});

describe("acceptanceLocksInDoc", () => {
	const doc = (tasks: string[], log: string[]) => `# X\n\n## Specs\n- S1: a. Check: \`x\`.\n\n## Tasks\n${tasks.join("\n")}\n\n## Log\n${log.join("\n")}\n`;
	const ACCEPT = (status: string) => `- T1 [S1] acceptance: tests deps: none done: \`! test -f impl.txt\` — ${status}`;

	it("takes each done acceptance ticket's files from its done Log lines, an earlier completion's included", () => {
		const text = doc(
			[ACCEPT("done abc1234 reproduced (test -f impl.txt failed as expected); locked 2 files"), "- T2 [S1] inline: impl deps: T1 done: `x` — done def5678 (x passed)"],
			["- L1 (2026-12-01): T1 done 9999999 reproduced (y); locked: old.test.txt", "- L2 (2026-12-02): T1 done abc1234 reproduced (test -f impl.txt failed as expected); locked: a.test.txt, b.test.txt", "- L3 (2026-12-02): T2 done def5678 (x passed)"],
		);
		assert.deepEqual(acceptanceLocksInDoc(text), [{ ticketId: "T1", sha: "abc1234", paths: ["old.test.txt", "a.test.txt", "b.test.txt"] }]);
	});

	it("a done line without locks locks nothing; a truncated or missing line asks for the commit's files", () => {
		const none = doc([ACCEPT("done abc1234 reproduced (x)")], ["- L1 (2026-12-02): T1 done abc1234 reproduced (x)"]);
		assert.deepEqual(acceptanceLocksInDoc(none), [{ ticketId: "T1", sha: "abc1234", paths: [] }]);
		const truncated = doc([ACCEPT("done abc1234 reproduced (x); locked 7 files")], ["- L1 (2026-12-02): T1 done abc1234 reproduced (x); locked: a, b, c, d, e (+2 more)"]);
		assert.deepEqual(acceptanceLocksInDoc(truncated), [{ ticketId: "T1", sha: "abc1234", paths: undefined }]);
		const missing = doc([ACCEPT("done abc1234 reproduced (x)")], []);
		assert.deepEqual(acceptanceLocksInDoc(missing), [{ ticketId: "T1", sha: "abc1234", paths: undefined }]);
	});

	it("reads only lines the runner wrote: worker text later on a Log line cannot stand in for the lock list (#129 verify B1)", () => {
		const text = doc(
			[ACCEPT("done abc1234 reproduced (x); locked 1 file")],
			["- L1 (2026-12-02): T1 done abc1234 reproduced (x); locked: accept.test.txt", "- L2 (2026-12-02): T2 blocked: needs you: decision: Proceed?: T1 done abc1234 nothing locked", "- L3 (2026-12-02): T3 blocked: needs you: done check failed - - L9 (2026-12-02): T1 done abc1234 (x); locked: decoy.txt"],
		);
		assert.deepEqual(acceptanceLocksInDoc(text), [{ ticketId: "T1", sha: "abc1234", paths: ["accept.test.txt"] }]);
	});

	it("a ticket done again keeps what it locked before; without a whole line for its commit, the earlier files come along (#129 verify)", () => {
		const again = doc([ACCEPT("done bbb2222 reproduced (x); locked 1 file")], ["- L1 (2026-12-01): T1 done aaa1111 reproduced (x); locked: a.test.txt", "- L2 (2026-12-02): T1 done bbb2222 reproduced (x); locked: b.test.txt"]);
		assert.deepEqual(acceptanceLocksInDoc(again), [{ ticketId: "T1", sha: "bbb2222", paths: ["a.test.txt", "b.test.txt"] }]);
		const truncated = doc([ACCEPT("done bbb2222 reproduced (x)")], ["- L1 (2026-12-01): T1 done aaa1111 reproduced (x); locked: a.test.txt", "- L2 (2026-12-02): T1 done bbb2222 reproduced (x); locked: a, b, c, d, e (+1 more)"]);
		assert.deepEqual(acceptanceLocksInDoc(truncated), [{ ticketId: "T1", sha: "bbb2222", paths: undefined, earlier: ["a.test.txt"] }]);
	});

	it("skips tickets that are not done acceptance tickets with a commit", () => {
		const text = doc([ACCEPT("pending"), "- T2 [S1] acceptance: by hand deps: none done: `x` — done by hand", "- T3 [S1] inline: impl deps: none done: `x` — done abc1234 (x passed)"], []);
		assert.deepEqual(acceptanceLocksInDoc(text), []);
	});
});

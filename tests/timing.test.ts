// The timing helper the speed tests use (#192): CPU time of this process, which other processes on a loaded
// machine do not add to, unlike wall time.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cpuMs } from "./helpers/timing.ts";

describe("cpuMs", () => {
	it("counts work this process does", () => {
		// A fixed amount of work, not a wall-clock busy loop: on a loaded machine that loop gets less CPU.
		let sink = 0;
		const spent = cpuMs(() => {
			for (let i = 0; i < 20_000_000; i++) sink += Math.sqrt(i);
		});
		assert.ok(sink > 0 && spent > 1, `20M square roots counted ${spent} ms`);
	});

	it("does not count time this process spends waiting (what a loaded machine adds)", () => {
		const spent = cpuMs(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300));
		assert.ok(spent < 100, `waiting 300 ms counted ${spent} ms`);
	});
});

// Timing for the speed tests (#192). A wall-clock bound on synchronous work fails when the machine is loaded: other
// processes take the CPU and the wall time grows with no change in the code. The CPU time this process spends does not
// grow with them, so a bound on it still catches a superlinear regression without depending on the machine's load.

/** CPU milliseconds (user + system) this process spends running `fn`. */
export function cpuMs(fn: () => void): number {
	const start = process.cpuUsage();
	fn();
	const used = process.cpuUsage(start);
	return (used.user + used.system) / 1000;
}

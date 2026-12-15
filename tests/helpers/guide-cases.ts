// The YAML forms a guide's `when.workflows` can take and what guideWorkflows reads from each (#185). tests/guides.test.ts
// runs them through its stand-in parser, tests/guides-real-parser.test.ts through Pi's real one (#193), so the
// stand-in cannot drift from the parser the menu uses.

export const GUIDE_WORKFLOW_CASES: ReadonlyArray<readonly [content: string, expected: string[] | undefined]> = [
	["---\nwhen:\n  workflows: [a, b-c]\n---\n# x", ["a", "b-c"]],
	["# no frontmatter", undefined],
	["---\nname: x\n---\n# x", undefined],
	["---\nwhen:\n  workflows:\n    - a\n    - b-c\n---\n# x", ["a", "b-c"]],
	['---\nwhen:\n  workflows: ["a", \'b\']\n---\n# x', ["a", "b"]],
	["---\nname: g\nwhen:\n  other: 1\n  workflows: [a]\n---\n# x", ["a"]],
	// A list that is not one of strings, or YAML that does not parse, names no workflow.
	["---\nwhen:\n  workflows: a\n---\n# x", undefined],
	["---\nwhen:\n  workflows: [a\n---\n# x", undefined],
	["---\nwhen:\n  workflows: [1, a]\n---\n# x", undefined],
	["---\nwhen:\n  workflows: [true]\n---\n# x", undefined],
	["---\nwhen:\n  workflows:\n---\n# x", undefined],
	["---\nwhen:\n  workflows:\n    other: a\n---\n# x", undefined],
	["---\nwhen:\n---\n# x", undefined],
	["---\nwhen: bug-fix\n---\n# x", undefined],
	["---\nwhen:\n  - workflows\n---\n# x", undefined],
	["---\nwhen:\n  workflows: []\n---\n# x", []],
	['---\nwhen:\n  workflows: [a, " b ", ""]  # trailing\n---\n# x', ["a", "b"]],
	["---\r\nwhen:\r\n  workflows:\r\n    - a\r\n---\r\n# x", ["a"]],
];

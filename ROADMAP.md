# Roadmap

Where brigadev is going, up to 1.0.0. Each version links to its GitHub milestone, which lists
the deliverables and when the version counts as done. The current release is 0.34.0.

## What 1.0 means

An npm-installable Pi package whose documented user contract follows semver: slash commands,
`brigadev.json` keys, launcher flags, agent names and their schemas, workflow bus channels and
plan receipts. It is tested against a declared range of Pi versions.

Not in 1.0: the headless runner stays experimental and outside the contract, and the guard is
still not a sandbox (see Known limits in the README).

## Versions

| Version | Theme |
|---|---|
| [0.35.0](https://github.com/webbegg/brigadev/milestone/1) | **Bugs to zero.** The open bugs fixed, flaky tests made deterministic |
| [0.36.0](https://github.com/webbegg/brigadev/milestone/2) | **Release and compatibility.** A declared Pi range tested in CI; a tag makes the npm version and the GitHub Release |
| [0.37.0](https://github.com/webbegg/brigadev/milestone/3) | **Write down the contract.** `docs/contract.md`, versioned config and bus payloads, a deprecation policy, contract tests |
| [1.0.0](https://github.com/webbegg/brigadev/milestone/4) | **Stable.** Feature freeze, a release candidate and a soak with no breaking change |

The roadmap changes as the project does; the milestones are the source of truth for what is in
each version.

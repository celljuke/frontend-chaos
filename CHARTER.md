# Frontend Chaos project charter

Phase 1 draft · 2 January 2027

## Purpose and users

Help developers, reviewers and coding agents answer a specific question about a frontend change. Can someone else reproduce the failure and verify the fix under the same browser conditions?

For example, a developer searches for Paris and then London. The Paris response arrives last. A reviewer should be able to reproduce the stale result, rerun the same steps on the patched application and confirm that London remains visible.

## What the project maintains

- Local browser execution, controlled request ordering, fault simulation and user-visible checks.
- A CLI, Playwright integration, agent skills and MCP tools that work with the same scenario definitions.
- Replayable examples, local reports, documented outcomes and regression tests that run in a developer checkout or the team's CI.

A developer must be able to run the core checks without a hosted account, a model API key or a paid service. Integrations should preserve this capability.

## What counts as evidence

Identify the application revision, browser, scenario, conditions, expected behavior and observations. Record the relevant scope and any skipped checks. Distinguish an observed mismatch from a run that could not complete. A missing target, blocked login or unavailable browser cannot establish a successful fix. Use synthetic examples for public reports and keep private session material out of shared artifacts.

## Decisions and boundaries

Anyone can propose changes in public issues and pull requests. Maintainers record decisions, compatibility effects and reasons. Report security issues privately. The project is maintained independently under MIT. This draft records project direction and does not assign rights or establish foundation affiliation.

Hosted team services, private application data, commercial accounts and general-purpose agent orchestration are outside this charter. The project does not certify a whole application from one passing scenario. Any future change in project ownership requires a separate decision and agreement.

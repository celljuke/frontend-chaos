# Starter issue drafts

These are independent tasks. Open one issue per task and link any existing work before starting.

## Docs · Explain replay after restarting an agent

Show how a user can recover from a stale MCP run directory after restarting a session. Add an example to docs/agents.md using the synthetic search demo. Explain which path works in the original session and how to use CLI replay from disk later.

Acceptance: follow both paths in a clean checkout and include the expected status and exit code. Use a placeholder for the local run directory. Run the documentation link tests.

## Fixture · Check repeated searches with a different pair of cities

Build a test-only variant of the bundled stale search scenario. Use two new inputs and matching synthetic responses. Reuse the existing playground and keep the newer result visible when the older request finishes last.

Acceptance: demonstrate a failure on the unguarded result and success on the guarded result, without sleeps or remote network access. Keep the bundled demo's seven checks unchanged. Include the focused test command.

## Example · Read a saved report without internal imports

Write a small Node example that reads synthetic schema-version-1 report JSON and prints the outcome and comparison code. Keep it independent of private workspace modules and never print session data.

Acceptance: handle OK, MISMATCH and INCOMPLETE. Reject malformed data and unsupported versions. Include fixtures and tests verifying that incomplete evidence never produces a success message.

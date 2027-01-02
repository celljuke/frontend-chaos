# Project governance

Frontend Chaos is an independent MIT project. Its purpose is to help developers and coding agents reproduce browser failures and check fixes under the same conditions. Local checks, replay and reports must work without a hosted account.

## Decisions

Anyone can propose a change in a GitHub issue. Small fixes can start with a pull request. A [maintainer](MAINTAINERS.md) reviews tests, compatibility and safety before merging. Record decisions and reasons on the issue or pull request, including the alternatives considered.

For changes to scenarios, reports, CLI exits or MCP tools, use the proposal template. Include a working example, effect on existing consumers, migration path and tests. Allow at least seven days for public feedback before accepting a breaking change. Document emergency security decisions after disclosure.

Seek agreement first. If discussion stalls, summarize objections and request another review. The lead maintainer records the final decision and can reopen it on new evidence. Disclose relevant financial interests. If all maintainers have a conflict, seek independent review and defer the disputed decision until it is documented.

## Participation and succession

Start with a reproduction, review or documentation fix. After sustained contributions and helpful reviews, any contributor may nominate themselves or another person with their consent in an issue. Existing maintainers review examples of judgment, testing and collaboration, invite feedback for a week and record the decision. Agree on responsibilities before granting the minimum repository access needed. Publishing access requires a separate decision.

Maintainers can step down by handing over open work and arranging access removal. After 90 days of inactivity, check in privately before proposing a change to the roster. A sole maintainer should arrange a willing successor and verify release access before stepping down. If no successor is available, mark maintenance paused. No one inherits credentials automatically.

## Escalation and future governance

If a review stalls, summarize the unresolved question in the original thread and tag a maintainer. Request a second opinion from a contributor familiar with the change. Keep conduct and security reports out of public threads. For a disputed decision, state the evidence that could change it and record the outcome in the original thread.

The [project charter](CHARTER.md) describes the current scope. If the project later joins a foundation and adopts a binding technical charter, that charter takes precedence over conflicting provisions once effective. Maintainers should publish the effective date, link the adopted text and reconcile this document in the same change.

# Independent contributor walkthrough

Please try this from a GitHub account without write access. Use a clean working directory, a supported Node version and pnpm 10.5.2. Report any step that needs private instructions. Do not use customer applications or share session files, screenshots of private forms, tokens or personal paths.

## Review the change

1. Read the proposed branch before running it. Use the draft PR's **Files changed** tab. Clone the repository into a fresh directory and check out the PR branch using the commands below. Record the full commit ID.
2. Starting at [CONTRIBUTING.md](../CONTRIBUTING.md), find who can approve a breaking change and how to propose one. Name the document that answered each question.
3. Follow [SECURITY.md](../SECURITY.md) while signed in as an outside contributor. Check whether you can open a private form for celljuke/frontend-chaos. Leave it blank and close it without submitting. If it is missing, report only that the route was unavailable.
4. Follow the checkout instructions, including the preflight and demo. Complete the five-minute exercise in the contribution guide. Compare the copied scenario with the original and record the two CLI exit codes.
5. Build and pack locally using the commands below. Do not publish. Record the file count and any unclear instructions.

### Checkout

```sh
git clone --single-branch --branch review/aaif-phase-1-2 https://github.com/celljuke/frontend-chaos.git frontend-chaos-review
cd frontend-chaos-review
git rev-parse HEAD
```

### Local package

```sh
pnpm build
pnpm typecheck
npm pack --ignore-scripts --json
```

## Reply on the draft PR

- Commit, operating system, Node and pnpm versions
- Decision maker, proposal process and where you found them
- Private form opened for the correct repository, unavailable or untested
- Demo result, exercise exit codes and package file count
- First confusing step, any workarounds and approximate elapsed time

A partial report is useful. Identify skipped checks clearly. Only report what you observed.

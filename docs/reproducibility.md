# Reproducing a checkout

The starting point for this work is commit `21c43de158735ff1caf23c47e8a476360ec56e07` (package 1.6.6). Its pnpm lockfile SHA-256 is `f51db4fd4aee8e16bcdb24934d12cfa110eda6b2faae156f6af9a18730d28f43`. Use a separate checkout for comparisons. The preflight script was added after that commit.

Use Node 22.14.0 and pnpm 10.5.2 for a comparable run. Start from a clean tree. Record the commit, any local changes, operating system, UTC time and command exit codes. Keep raw logs private until reviewed for sensitive paths or page data.

## Build and verify

Run from the repository root. Stop at a failed prerequisite and record downstream checks as unverified.

```sh
git status --short
pnpm install --frozen-lockfile
pnpm typecheck
pnpm exec playwright install chromium firefox webkit
pnpm --silent run preflight
pnpm run demo
pnpm test
bash tests/smoke.sh
pnpm run repeat
bash scripts/verify-package.sh
```

Preflight reports both a local port bind and a real Chromium launch. It exits nonzero if either fails. A bind denial needs a host that permits loopback. A missing executable needs the browser revision installed by the locked Playwright package. Smoke additionally needs port 4173 free. See [browser CI](../.github/workflows/test.yml) for the Linux display, host alias and cross-browser configuration.

The demo expects the stale Paris result on the broken page. Smoke checks replay and exported tests. Repeat runs each search implementation 50 times. The package check installs a local tarball with npm and pnpm. None of these commands publishes a release.

## Compare with a published package

On a registry-connected machine, build the matching clean release checkout first. Use an empty temporary directory and unpack each archive separately. Review changed paths before relying on a published artifact.

```sh
work=$(mktemp -d)
mkdir "$work/local" "$work/public"
npm pack --ignore-scripts --pack-destination "$work/local"
npm pack frontend-chaos@1.6.6 --ignore-scripts --pack-destination "$work/public"
tar -xzf "$work/local/frontend-chaos-1.6.6.tgz" -C "$work/local"
tar -xzf "$work/public/frontend-chaos-1.6.6.tgz" -C "$work/public"
diff -qr "$work/local/package" "$work/public/package"
```

Compare unpacked files because archive metadata may vary. Record missing registry access as an incomplete comparison. A local pack alone cannot establish published parity.

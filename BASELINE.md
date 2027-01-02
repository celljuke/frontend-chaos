# Frontend Chaos 1.6.6 baseline

Verified 2 January 2027. This report covers the published 1.6.6 source only. Later branch changes need their own CI results.

## Release identity

- [npm manifest](https://registry.npmjs.org/frontend-chaos/1.6.6) and [source commit](https://github.com/celljuke/frontend-chaos/commit/21c43de158735ff1caf23c47e8a476360ec56e07) agree on gitHead `21c43de158735ff1caf23c47e8a476360ec56e07`.
- Both that commit and [PR 24](https://github.com/celljuke/frontend-chaos/pull/24) head `64b344299c4f4a7d177ad1912c6248c75793e82b` have tree `04055b20175165594731cbea7f1420f72835ff74`. The PR base is the release parent. The Actions checkout is the PR test merge `d931e1232914a6c62f53d5874eacc3f6006a9429`.
- pnpm-lock.yaml SHA-256 is `f51db4fd4aee8e16bcdb24934d12cfa110eda6b2faae156f6af9a18730d28f43`. pnpm 10.5.2 and Playwright 1.66.1 are pinned.
- npm records Node 24.21.0 and npm 11.19.0 at publication. Local verification used macOS arm64, Node 22.14.0 and npm 11.5.2.

## Package comparison

Two independent local checkouts produced byte-identical archives of 384,413 bytes. Both matched the official npm manifest for all 209 files, 1,398,883 unpacked bytes and the complete archive integrity value below. The comparison used the registry's SHA-512 value retrieved in the browser. The local shell could not resolve registry.npmjs.org to fetch a separate copy.

```text
sha512-KzoAvSh0cmguK2Kd9oEPa3LjzoRd0VkQ4LaQ9BAFN8XRVWznw4NpFlAjSxoEYwAsRPLLLTjdb2s3XwIJ+45bfA==
```

| Second local checkout | Result | Elapsed |
| --- | --- | --- |
| `pnpm install --offline --frozen-lockfile` | Build passed | 4.40 s |
| `pnpm typecheck` | Passed | 0.67 s |
| `npm pack --ignore-scripts --json` | Matched npm | 0.69 s |
| `pnpm run demo` | Local Chromium unavailable, exit 2 | 0.52 s |

The local host also denied binding to 127.0.0.1. The local smoke check could not connect and the incomplete full run was stopped. Browser evidence comes from a separate GitHub-hosted checkout below.

## Browser verification

[Run 228](https://github.com/celljuke/frontend-chaos/actions/runs/52273836697) completed successfully on 28 December 2026. The [browser job](https://github.com/celljuke/frontend-chaos/actions/runs/52273836697/job/161657099085) and [package job](https://github.com/celljuke/frontend-chaos/actions/runs/52273836697/job/161657099059) ran on Ubuntu 24.04 with Node 22.23.5, npm 10.9.9, pnpm 10.5.2, Chromium 161.0.8219.4 (1260), Firefox 162.0.1 (1589) and WebKit 27.2 (2413). Step times are approximate intervals between log markers.

| Command | Observed result | Time |
| --- | --- | --- |
| `pnpm install --frozen-lockfile` | Passed in package job | 3.4 s |
| `pnpm run typecheck` | Passed | 1 s |
| `xvfb-run -a pnpm test` | 281 tests passed in 44 files with FC_ALL_BROWSERS=1 | 897.25 s Vitest time |
| `pnpm run demo` | Broken search showed Paris, fixed search showed London, all six controls passed | 7.9 s |
| `bash tests/smoke.sh` | Replay and exported tests passed | 45.6 s |
| `bash scripts/verify-package.sh` | Local package installed with npm and pnpm | 10.5 s |
| `pnpm run repeat` | Broken 50/50 expected failures, fixed 50/50 passes | 227.7 s |

Broken median/p95 times were 4,072/4,092 ms. Fixed median/p95 times were 381/388 ms. The expected failure is the deliberate fixture. These results do not measure detection rates on external applications.

## Recheck

From this branch with the pinned commit available, run `bash scripts/verify-release-1.6.6.sh --offline` using a populated pnpm cache. It rebuilds the clean Git archive and compares it with the pinned npm integrity value. This check passed locally. Without the flag, the script fetches the registry archive, checks its integrity and compares unpacked file bytes and executable bits. The comparison logic was tested with equal and differing local archives and invalid integrity metadata. The network mode was not run end to end.

See [reproduction steps](docs/reproducibility.md) and the [project charter](CHARTER.md). The ownership inventory remains private.

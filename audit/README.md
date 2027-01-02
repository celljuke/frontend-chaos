# Dependency and bundle review

Run from a clean checkout after the frozen install. Ruby with its standard library is needed only to produce the inventory. Use a temporary output first so a failed lookup leaves the reviewed file intact.

```sh
ruby scripts/license-inventory.rb --registry > inventory.tmp && mv inventory.tmp audit/dependencies.md
FC_AUDIT_BUNDLES=1 pnpm build
npm pack --dry-run --ignore-scripts --json
```

The registry step requires network access. For an offline preview, omit `--registry` and write to a separate temporary file to avoid losing verified declarations. Review the diff, including platform changes. Investigate unknown licenses, missing upstream notices or unexpected inputs before publishing.

## 1.6.6 dependency graph

The [inventory](dependencies.md) lists 271 unique package versions from the lockfile. The published root has nine direct runtime dependencies and 91 transitive runtime versions. All 100 have declarations. Counts are 86 MIT, seven ISC, three BSD-3-Clause, two Apache-2.0, one BSD-2-Clause and one MPL-2.0. Development includes 13 direct and 158 transitive versions. For the 71 platform-specific versions absent on macOS arm64, exact-version npm registry queries returned 41 MIT, 20 Apache-2.0 and 10 MPL-2.0 declarations. All 271 locked versions have declarations. A declaration is not a legal determination.

## What ships

| Output | Review |
| --- | --- |
| Extension popup and standalone runner | Both esbuild output graphs had zero contributing node_modules inputs in the audited build. Inspect any newly reported input and its license before distributing it. |
| Accessibility check | The reporter loads axe-core 4.14.1 (MPL-2.0) from the installed dependency at runtime. Keep its notices intact. Reassess obligations if copying or modifying its source. |
| Browser and test tools | Playwright is a runtime dependency. Browser binaries are installed separately. Vitest, esbuild, TypeScript and the documentation generator are development tools. |
| Other assets | The build copies the fixture HTML, playground pages and extension assets. It generates documentation HTML and typed geometry source from the repository. Review copied fixtures, example JSON, skill files and linked media separately from npm metadata. |

This snapshot describes the pinned dependency graph. Consumers can resolve different versions within package ranges. Repeat the review when dependencies, build steps or assets change.

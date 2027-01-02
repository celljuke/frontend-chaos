# Release checklist

1. In a reviewed change, update the package version and summarize user impact, compatibility and migration. Record the intended commit and review dependency licenses and bundled assets. Use the [dependency inventory and asset checklist](../audit/README.md). Check the current npm owners and release permissions privately.
2. Follow the [reproducibility guide](reproducibility.md) through the package check. Require successful browser, package and action jobs for the candidate. Investigate any skipped coverage.
3. From a clean checkout of that commit, run `npm pack --ignore-scripts --json` after building. Review the manifest, version, integrity and installed CLI. Reject secrets, reports or unexpected files. Run `npm publish ./frontend-chaos-VERSION.tgz --dry-run --ignore-scripts --access public` with the actual filename.
4. Only an authorized publisher may publish the reviewed archive. Confirm the intended registry, account and distribution tag first. Verify the registry version and integrity against the archive, install it in a new directory and run the demo. Tag the exact source commit and publish release notes linking CI and known limitations.
5. If verification fails, stop promotion, document affected versions and tell users which prior version to pin. Check the prior release before restoring a distribution tag. Deprecate an affected version when appropriate and issue a new patch version. Never reuse a published version or move a release tag.

Before a handover, verify a second authorized publisher can perform a dry run. Keep credentials and recovery codes outside the repository.

## Access and recovery

[Selçuk Kiraz](../MAINTAINERS.md) is responsible for npm publishing and account recovery. No backup is assigned. If access is lost, pause releases and have the owner recover the account through npm's official support process. Confirm package control before resuming. Never transfer a personal login.

Before a real release, compare the authenticated npm identity and package access with the maintainer roster. Review the results privately. Require only the permissions needed for the release. Keep publishing credentials out of test jobs, forks and pull requests. Record who checked access and when, without storing secrets. A dry run cannot establish publish rights.

## Security contact check

As a repository administrator, run this read-only check. Expect `true`. An authentication or network error leaves the setting unverified.

```sh
gh api repos/celljuke/frontend-chaos/private-vulnerability-reporting --jq .enabled
```

Separately, have a signed-in outside contributor follow [SECURITY.md](../SECURITY.md), open **Report a vulnerability** and confirm the destination without submitting anything. If unavailable, follow [SECURITY.md](../SECURITY.md) and flag the missing private route to the maintainer. Do not open a public issue describing a vulnerability.

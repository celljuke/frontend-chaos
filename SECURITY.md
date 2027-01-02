# Security reporting

Use [GitHub private vulnerability reporting](https://github.com/celljuke/frontend-chaos/security/advisories) for security issues.

1. Sign in to GitHub and open the advisories page linked above.
2. Select **Report a vulnerability** and confirm the repository is **celljuke/frontend-chaos**.
3. Submit the details privately. Keep vulnerability details, credentials, customer data and browser artifacts out of public issues.

If the form is unavailable, ask a [maintainer](MAINTAINERS.md) for a private contact without disclosing the finding. Wait for a confirmed private channel before sending details.

Include the affected version, operating system, impact and minimal reproduction using synthetic data. Replace secrets and remove session files, traces and screenshots unless a sanitized example is essential.

## Supported versions

The current stable npm release is supported. Reproduce on that version when safe and identify any older affected versions. Older releases have no guaranteed backports. Maintainers should acknowledge privately, reproduce with test data, agree on disclosure timing with the reporter, publish a fixed release and document affected versions and mitigations. Release notes should credit reporters only with permission.

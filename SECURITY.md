# Security Policy

## Reporting a vulnerability

Please report security issues privately through GitHub: on this repository, open the
**Security** tab and choose **Report a vulnerability**. Do not open a public issue for a
vulnerability.

Include what is affected (the Custom UI plugin, its Docker view, or the theme), the Unraid
version, and the steps to reproduce. You should get an answer within a few days; a fix is
released as a new plugin version, and the report is credited unless you prefer otherwise.

## Scope

- The Custom UI plugin (`plugin/`): theme loading, settings, the Containers / Networks
  views and their API (`plugin/src/docker/api.php`).
- The theme (`themes/frosted-glass/`).

Out of scope: Unraid itself (report to Lime Technology), and what a theme you install
chooses to do: Custom UI runs the theme's JavaScript by design (see "Security And Trust" in
the README).

## Supported versions

Only the latest release gets fixes.

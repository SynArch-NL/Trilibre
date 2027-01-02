# Changelog

The versions of HD, newest first. What the numbers mean, what the contract is and how a version is made is in [ADR 0014](docs/architecture/adr-0014-semantic-versions.md). In short: a higher first number breaks the contract, and its section here has the migration instruction; a higher second or third number is safe to take.

The details of each change are in its note in [docs/commits/](docs/commits/).

## 1.0.0 (2027-01-02)

The first version: HD as it was on `main` on 2027-01-02, commit `fd524bf5983434275c58092931b73210e478b8d7`. Until then HD had no versions, and called itself `0.1.0`.

Nothing in the contract changes with this version, except the number itself in `info.version` of the OpenAPI document.

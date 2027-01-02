# ADR 0014: HD has semantic versions from 1.0.0, and changes that break its contract are bundled

- Status: accepted (2027-01-02)
- Date: 2027-01-02
- Related: [CHANGELOG](../../CHANGELOG.md), [API layer](../api/api-layer.md), [authentication plan, "Coordination with consumers"](authentication-implementation-plan.md#coordination-with-consumers), [#353](https://github.com/SynArch-NL/Trilibre/issues/353), [#241](https://github.com/SynArch-NL/Trilibre/issues/241)

## Context

HD had no version that meant anything. `package.json` and the OpenAPI document had said `0.1.0` since the start; there was no tag, no release and no decision about versions.

The consumers build HD from `main`. A change that breaks the contract therefore reaches them on their next build. Such changes came one at a time, and no number told a consumer that one was coming or how many there would be.

## Decision

1. **HD's versions are `A.B.C`, with the meaning of [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).**

   | Number | Goes up for | In the title of a commit or pull request |
   | --- | --- | --- |
   | `A`, major | a bundled set of changes that break the contract | `feat!:`, `fix!:` and the like |
   | `B`, minor | new functions that do not break the contract, large ones included | `feat:` |
   | `C`, patch | fixes and small improvements | everything else |

   HD has one number for everything in this repository. `package.json` and `package-lock.json` have it, and the OpenAPI document publishes it as `info.version`. The commit of a version has the tag `v<version>`.

2. **Version 1.0.0 is `main` as it was on 2027-01-02,** commit `fd524bf5983434275c58092931b73210e478b8d7`. The pull request of this ADR sets the number and changes nothing else in the contract. Its merge commit has the tag `v1.0.0`, so that the code under the tag also says `1.0.0`.

3. **The contract is what a consumer builds on:**

   - the API, as the [API layer](../api/api-layer.md) and the OpenAPI document describe it;
   - the settings, as the README describes them;
   - what an update asks of an installation: of its database, its certificates and the image. Applying `sql/OneDB Postgres.sql` again is a step of every update (README, ["Running HD outside the development stack"](../../README.md#running-hd-outside-the-development-stack)), so a change that needs only that does not break the contract.

   What those documents say may change, such as the text of an error's `message`, is not part of it. Neither is what they do not describe, nor the development stack, the tests and the code.

   **A change breaks the contract when a consumer that follows it has to change something, or else fails or gets another result.** For example:

   | Change | Number |
   | --- | --- |
   | a route, a field, a setting or an accepted form of input is removed or renamed | `A` |
   | a request that the contract allows is refused, for example because a limit is added or a default limit becomes lower | `A` |
   | a request that the contract allows, or one that stays refused, gets another status, `code` or meaning than the contract gives it | `A` |
   | a route, an optional field of a request, a field of a response or a setting with a default is added; a request that was refused is accepted, for example by a higher limit | `B` |
   | HD does again what its contract already says, also when it then refuses a request or gives another result than before | `C` |

4. **Changes that break the contract are bundled.**

   - **Collected.** The issue of such a change goes in the milestone of the next major version, such as `2.0.0`. Its pull request does not merge before the owner starts that version, as what is on `main` reaches the consumers. Then the pull requests of the bundle merge shortly after each other, and that of the version last.
   - **Softened where possible.** The new form comes first, in a minor version, beside the old one. The old one is then marked as deprecated, and keeps working until a later major version removes it.
   - **Announced beforehand.** Before the first of them merges, a comment on the issue of the known consumers ([#241](https://github.com/SynArch-NL/Trilibre/issues/241)) lists the changes, with the migration instruction. Each consumer confirms there, as the rules of the authentication plan ask.
   - **With a migration instruction.** The section of the version in the [CHANGELOG](../../CHANGELOG.md) says for each change what a consumer has to do.

   A change that cannot wait for the next bundle becomes a major version of its own when the owner decides so.

   **A security weakness goes to the owner privately first,** as `AGENTS.md` says under "Review before a pull request is ready", and that goes before this decision. Its fix gets no milestone, issue or announcement until the owner allows one, and the owner also decides when it merges. The table still decides its number. Whether an older major version gets such a fix too is not decided here.

5. **A version is made by a pull request of its own,** when the owner asks for one. It sets the number and adds the section to the CHANGELOG, from the commit notes since the last version. Nothing else merges between its last update from `main` and its own merge, because GitHub does not require a branch to be up to date: before the tag is set, the commits since the last version are compared with the section. Then the merge commit gets the tag. If the section lacks a commit, a pull request completes it, with the number that the commit asks for, and the merge commit of that one gets the tag. Other pull requests do not change the number, so that two of them do not conflict on it: between two versions, `main` holds changes that are not in a version yet, and `info.version` names the last one.

## Consequences

- A higher `B` or `C` is safe to take, for people and for update tools. A higher `A` is not, and its section in the CHANGELOG says what to do.
- The number protects only a consumer that builds HD from a tag. One that follows `main` still gets every change on its next build, which is why a breaking change waits outside `main`. Whether a consumer builds from a tag is its own choice.
- A breaking change can take longer to arrive, and its pull request has to follow `main` while it waits.
- A consumer that compares the OpenAPI document with a copy of its own leaves `info.version` out of the comparison, or has to update the copy with each version.
- A tag is never moved. A version with a fault is followed by a higher one.

## Options considered

- **`A` for significant new functions, `B` for a set of breaking changes, `C` for the rest.** An earlier proposal. Not chosen: in Semantic Versioning, which developers and update tools expect, a higher middle number is safe to take. A consumer would take a breaking version unnoticed.
- **No versions, with breaking changes announced in their pull request,** as until now. Not chosen: the consumers get the changes one by one and cannot name the contract they were built for.
- **The tag on `fd524bf` itself.** Not chosen: the package and the OpenAPI document of that commit say `0.1.0`.

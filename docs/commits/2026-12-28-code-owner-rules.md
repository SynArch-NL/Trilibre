# The code owner approves the files with the rules

## Summary

The code owner approved every pull request ([note of 2026-11-04](2026-11-04-codeowners.md)). From this change on the owner approves only changes to the files that hold the rules of the repository, and the required check `Reviewer`, an independent review, gives the agreement on every other change of a coding agent. This is the owner's decision (issue [#339](https://github.com/SynArch-NL/Trilibre/issues/339)).

**This loosens a rule:** the owner's approval is no longer needed for a change outside those files.

## Changes included

- `.github/CODEOWNERS`: the owner for `.github/`, `.claude/`, `.mcp.json`, `AGENTS.md` and `CLAUDE.md`, instead of for every file.
- `AGENTS.md`, "Review before a pull request is ready": who agrees to what.
- `docs/architecture/README.md`: the decision, in the decision index.

No code, test or check changes.

## Verification

- `npm run check:documents` passes.
- GitHub reports no errors in the changed `CODEOWNERS` on this branch.
- The combination was tested before in a separate, private repository: a change to a file with a code owner waited for the owner although the ruleset asks for no other approval, another change merged on the check alone, and an approval lapsed after a push.

## Remarks

- The ruleset `main-via-pr` is a setting of the repository, not a file in it. It has to require the check `Reviewer` before this change is merged.
- The shared agreements in `AGENTS.md` still say that nothing reaches `main` without the code owner's approval. They are maintained centrally and follow later; the project's own section above them says what holds here.

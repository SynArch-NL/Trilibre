# The code owner approves the instructions for agents and the workflows

## Summary

The code owner approved every pull request ([note of 2026-11-04](2026-11-04-codeowners.md)). From this change on the owner approves only changes to the instructions for coding agents and to the workflows, and the required check `Reviewer`, an independent review, gives the agreement on every other change of a coding agent. This is the owner's decision (issue [#339](https://github.com/SynArch-NL/Trilibre/issues/339)).

**This loosens a rule:** the owner's approval is no longer needed for a change outside those files. `docs/development/rules-and-checks.md`, which has the rules in full, is outside them, and so are the tests and scripts that enforce the rules. There the check judges the change, and a pull request that loosens a rule or its check links the owner's decision, as before.

## Changes included

- `.github/CODEOWNERS`: the owner for `.github/`, `.claude/`, `.mcp.json`, `AGENTS.md` and `CLAUDE.md`, instead of for every file.
- `AGENTS.md`, "Review before a pull request is ready": who agrees to what.
- `docs/architecture/README.md`: the decision, in the decision index.

No code, test or check changes.

## Verification

- `npm run check:documents` and `tests/documents.spec.ts` pass.
- GitHub reports no errors in the changed `CODEOWNERS` on this branch.
- The combination was tested before in a separate, private repository: a change to a file with a code owner waited for the owner although the ruleset asks for no other approval, another change merged on the check alone, and an approval lapsed after a push.
- One lighter review, by an independent reviewer. No P0 or P1, one P2 and two P3, all fixed here: that the full text of the rules has no code owner was said in the decision index only, the remark on the ruleset named only the check, and the line in `AGENTS.md` read as if the issue is the record of a decision.

## Remarks

- The ruleset `main-via-pr` is a setting of the repository, not a file in it. Before this change is merged it has to require the check `Reviewer`, from the app that gives it and not from any source, and to ask for no other approval than the code owner's: no required number of approvals, and no separate approval of the last push.
- The shared agreements in `AGENTS.md` still say that nothing reaches `main` without the code owner's approval. They are maintained centrally and follow later; the project's own section above them says that it takes precedence.

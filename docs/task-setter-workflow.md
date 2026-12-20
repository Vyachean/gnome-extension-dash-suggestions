# Task setter workflow

This document is for the manager-architect coordinating this repository through ProPR. The manager-architect sets tasks and owns semantic acceptance. ProPR executors (GPT/Codex) implement them. GitHub Actions owns exact-head verification. The owner’s standing approval covers maintainer approval steps for stable releases as described below.

## 1. Start from the observable goal

State the concrete user or project outcome and the evidence that would prove it. Read the current docs and implementation, identify the owning boundary, and name behavior that must remain intact. Address architecture problems at their owning boundary; do not issue point fixes that leave the underlying architecture problem in place.

## 2. Make an issue ready before adding `AI`

An issue is ready only when it contains:

- The baseline commit SHA and the observed behavior or missing capability.
- A resolved contract with no architecture choice left for the executor.
- One coherent increment, its merged prerequisites, and any named overlapping work.
- Acceptance criteria, each mapped to the cheapest check that could falsify it. Use this repository's real checks: `python3 scripts/ci_checks.py docs` and the `CI / validate` job for Markdown and CI policy; `npm run check` in `CI / validate` for full package, type, lint and unit checks; and `CI / shell-integration` for the real GNOME 51 smoke test when CI scope is full. The exact scope rules are in [development.md](development.md).
- “No release/version bump” unless the task is an authorized stable release. The manager may drive a stable release after merged user-visible product changes have green required CI. Delegate the version/release PR to ProPR like any other task and follow [the release procedure](releasing.md) exactly.

For research tasks, specify the decision to inform, method, bounds, deliverable and stop condition. If material input is missing, leave the issue without `AI` until the contract is ready. Do not copy `AGENTS.md` into issues; link to it only when executor guidance is relevant.

## 3. Use ProPR mechanics correctly

Add the `AI` label only to ready work; add a model label if this project uses one. `AI-processing`, `AI-done` and `propr` labels describe integration state, not acceptance.

Every owner comment on a ProPR pull request launches a follow-up run. Put actionable corrections in comments beginning `Manager review: ...`. Start informational PR comments with `<!-- propr-ignore -->` on its own line, or put them on the issue. Use slash commands only after verifying that they work in this repository. Never push to ProPR branches.

## 4. Run a completion-first cycle

Resolve release and security blockers first. Accept existing work before admitting new work. Route CI failures from the actual failed job and step evidence. Then admit independent, non-overlapping ready work. Defer discretionary work while acceptance is backed up. End the cycle when no useful work is authorized. Deduplicate triggers and corrections by issue and head SHA.

## 5. Review the exact current head

Review the live head, not an earlier diff. Confirm the goal is achieved, the change matches current docs and architecture, and it adds no unnecessary mechanism or dependency. Check that tests can detect an incomplete implementation and docs are current. Respect GNOME Shell 51 constraints. A green check does not override a semantic defect.

## 6. Correct with bounded evidence

Classify each finding as an implementation defect, missing test, doc drift, new design decision or invalid assumption. For the first three, request a bounded correction and cite exact evidence. For a new decision or invalid assumption, resolve the contract before implementation continues.

Before the same failure recurs a second time, reassess its cause, the contract and the proof method. Route environment and CI infrastructure problems to their owner rather than treating them as implementation defects.

## 7. Merge and complete

Squash-merge only after semantic acceptance and all required checks are green on the exact final head, with the branch up to date with its base. Immediately before merging, recheck the live head SHA and checks, then merge the reviewed SHA. Do not use auto-merge. For a stable release, the manager may merge the reviewed version/release PR under the standing owner approval after required checks pass. Never assert a check that was not performed, including real-host acceptance. Never move or recreate tags, overwrite published assets, or bypass required checks.

Merged does not mean done until acceptance criteria are verified. The manager may drive a stable release only after merged user-visible product changes have green required CI; follow [the release procedure](releasing.md) for the version PR and automated publication. Do not create or alter tags manually. Version and release changes remain delegated to ProPR.

## 8. Report briefly

Report merged work with its head SHA, sent-back work with findings, and dispatched work. List real GNOME-session verification and blockers with the condition for resuming separately; do not represent unperformed verification as acceptance.

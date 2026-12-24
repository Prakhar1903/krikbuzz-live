# Krikbuzz Live · Working sequence for Day 6

This is a task index, not a completion report. It supersedes the older session numbering under Remaining roadmap in PROJECT_CONTEXT.md. Use that document for the original contract and historical evidence. Verify the current source before editing.

## One Copilot prompt

Read AGENTS.md, docs/tasks/day-6-guide.md and docs/tasks/SESSION.md. Implement only SESSION in the main checkout, verify it, fix failures and leave the review note. Keep everything local and unstaged. No commits, pushes or deployment. Stop after this session.

Replace SESSION in both places with one number below. Run sequentially in the same checkout. Finish each session before starting the next. Do not launch multiple agents editing overlapping files.

| Session | Deliverable | Proof to retain |
| --- | --- | --- |
| [6.2](6.2.md) | Pitch map in redesigned Analytics | Filtered sequence sets, menu and reconnect checks |
| [6.3](6.3.md) | FOUR, SIX and WICKET overlays | Live versus replay, reduced motion |
| [6.4](6.4.md) | Interactive simulated 3D trajectory | Selected ball, orbit, replay, fallback |
| [6.5](6.5.md) | Installable offline scorecard | Cold offline reload and reconnect |
| [6.6](6.6.md) | Opt-in wicket push | Permission, delivery, dedupe and unsubscribe |
| [6.7](6.7.md) | Voice Ask the Match | Editable transcript, cancellation and text fallback |

## Shared rules for every session

- Read root AGENTS.md. Work at /home/prakhar/Documents/ChatGPT/Kriqbuzz. Check physical path, Git root, branch, HEAD, status including untracked files and staged diff first. Protect every prior change, especially the untracked Day 4–6 code. Never stage, commit, push, deploy, reset, stash, switch worktrees, open a PR, submit or change billing. Do not overwrite unrelated work.
- No new packages without explicit approval under AGENTS.md. If needed, state the exact packages, workspace, purpose and alternative. Do independent work first. Leave dependent steps explicitly pending. Do not use unapproved CDNs, global installs, paid services or hand-written substitutes for security-sensitive libraries.
- No changes to real credentials, production variables, public databases, provider budgets or live infrastructure. Keep all ordinary testing local with AI disabled and isolated synthetic PostgreSQL databases ending in _test. Verify targets before migrations. Use temporary test credentials, separate ports, and clean up only resources you started. Never reset a user's running environment. Never print credentials, push endpoints, personal content or raw provider headers.
- Preserve the always-live demo, API shapes, role checks, legal-ball scoring, monotonically increasing seq, ordered catch-up, ball-only WebSocket contract and nonblocking delivery. Avoid another socket, full-history startup or polling per ball. Keep guest access and existing authenticated flows. No fictional production data or misleading AI labels.
- UI work must fit the existing Inter and Barlow Condensed type, theme tokens, navy graphics, lime selection, clear active state, compact mobile controls, logical keyboard focus, touch targets, readable alternatives and reduced motion. Inspect in a browser, fix actual visual issues, then recheck. Test 360/390 px, tablet and desktop, both themes, and narrow 320 px or zoom where relevant. Keep temporary screenshots outside Git.
- Use targeted Vitest suites, affected workspace typecheck and build, targeted ESLint, git diff --check, git status --short and git diff --cached --stat. Build shared first when needed. Report failures and unavailable tools honestly. Never claim public validation from a local pass. Do not rely on elapsed time as approval.

## Leave evidence for individual review

At the end of each session create or update only its own short local note under docs/reviews/SESSION.md, replacing SESSION with the number. Include the date, status (verified locally, partial or blocked), changed paths including untracked files, key decisions, exact safe verification commands and results, browser sizes/interactions, limitations and remaining approvals. Include a reproducible example or failure case and the previous session's regression check. Do not paste long logs, secrets or generated data. Keep notes unstaged. Do not mark a task complete just because its prompt exists.

Session 6.1 is already implemented. Start at 6.2. If a dependency blocks 6.6, record the gap and run 6.7 independently when requested. Stop after 6.7.

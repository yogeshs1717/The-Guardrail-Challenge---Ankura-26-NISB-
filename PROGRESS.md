# Progress

## Initial handoff — 6 December 2026
- Planning context imported from ChatGPT.
- Source repository not inspected; implementation status unknown.
- Provider choice, exact prompts, scoring and live benchmarks pending.
- Next: milestone 1 in PROJECT_CONTEXT.md.

## Milestone 1 — Project Foundation · 6 December 2026

### Completed

- Read the workspace instructions, project context, and initial handoff. The workspace contained those three documents and no Git repository or source files.
- Added a Next.js App Router and TypeScript shell with an event landing page, ESLint, and an npm lockfile. Used plain CSS for the foundation shell. The postal interface belongs to a later milestone.
- Defined a provider-neutral generation contract and a deterministic mock adapter for local development and automated tests. Configuration explicitly rejects unsupported provider and model IDs. The adapter contract returns text and optional token counts.
- Added a PostgreSQL migration for events, teams, dispatches, and solves. The schema enforces same-event references and one solve record per team and dispatch. Each dispatch has fields for its provider and model assignment.
- Added local setup and configuration instructions, placeholder environment variables, and ignore rules for local environment files and build output.

### Verification

- `npm.cmd install --no-audit --no-fund --fetch-retries=0` passed with elevated permissions after the sandbox blocked npm registry access. npm warned about ESLint 9 support and an unapproved esbuild postinstall script. Kept ESLint 9 because several plugins in the Next.js ESLint preset declare compatibility through version 9. Tests passed with the installation as configured.
- `npm.cmd run lint` passed.
- `npm.cmd run typecheck` passed.
- `npm.cmd test` passed all three tests covering deterministic output, invalid provider/model settings, and cancellation.
- `npm.cmd run build` passed. Checked the generated production HTML for the event heading and organizer name.

### Pending

- Apply and verify the migration against PostgreSQL. No `psql` executable was available and the Docker daemon was unavailable.
- Milestone 2 adds the database connection, registration and sessions, one fictional dispatch, a live provider adapter, chat, flag verification, and persistent scoring. Live credentials, model selection, prompts, scoring values, difficulty, and provider benchmarks are pending. No live API calls or deployment were performed.

## Workspace recovery · 6 December 2026

- Reviewed npm logs `2026-12-06T12_12_06_446Z-debug-0.log` and `2026-12-06T12_14_36_961Z-debug-0.log`. npm ran in the expected folder. It reported `ENOENT` opening `package.json` and `EUSAGE` because it found no lockfile.
- The workspace listing also showed missing source and documentation files. Restored the known Milestone 1 files from the previous session and regenerated the npm v3 lockfile in an empty temporary directory. Added recovery instructions to the README. No local environment file was present.
- In the OneDrive folder, `npm ci` completed and lint, type checking, three provider tests, and the production build passed. The dev server still failed to read required Next.js files. Compared the installation against the integrity-verified npm archive, which contained the missing files. Re-extracting the archive in the OneDrive folder did not yield a working dev server.
- A clean offline install in a temporary directory outside OneDrive passed a dev-server HTTP smoke test. Created a permanent local working copy at `C:\Users\LENOVO\The Guardrail Challenge` with the verified dependencies. Set Next.js to leave the project's `AGENTS.md` alone after the dev server appended generated sections during the startup check.
- In the permanent working copy, lint, type checking, all three provider tests, and the production build passed. The development server returned HTTP 200 and displayed the expected event heading.
- Follow-up: reproduced HTTP 500 on port 3000 and verified its listening process belonged to the OneDrive project. Stopped that server and started the permanent working copy on the same port. The landing page returned HTTP 200 with the expected heading.

## Milestone 2 — LLM integration and benchmarking · 6 December 2026

### Completed

- Implemented the scope from the organizer's updated Milestone 2 request. Extended the existing provider contract and kept the deterministic mock. Added server-side Groq, Cerebras, Gemini Developer API, and generic OpenAI-compatible adapters with configurable credentials, models, endpoints, reasoning, temperature, token caps, and timeouts.
- Added per-provider rolling RPM and estimated TPM quotas, bounded queues and concurrency, request cancellation, and bounded retries with exponential backoff and jitter. HTTP 429 defers admissions for that provider and honors Retry-After. Retries retain the selected provider and model.
- Added an attempt metrics observer for latency, status, failure category, and reported input, output, reasoning, and total tokens. The runtime returns normalized reply text and numeric usage. It discards provider reasoning fields and tagged reasoning blocks and keeps raw response errors out of metrics.
- Added an organizer-invoked benchmark with sequential, concurrent, and two-turn phases, per-target allocations of request and estimated-token budgets, and JSON summaries. Cross-provider runs require provider-specific credentials and endpoints. Live use requires explicit opt-in and budgets.
- Updated the setup and benchmark documentation and copied the implementation to the local working copy outside OneDrive. No new dependencies. The database migration was left intact.

### Verification

- `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd test` (13 passed), and `npm.cmd run build` passed in the non-OneDrive working copy.
- `npm.cmd run benchmark -- --run` with the mock completed 8 of 8 planned requests across all three phases. Automated tests used fixtures and mocked transports. No live inference or billable benchmark was performed.

### Limitations and next steps

- Local queue state covers one process. Hosted multi-instance gameplay requires a distributed implementation of the queue contract. Live shared mode rejects configuration when no backend is supplied. TPM and benchmark token reservations use estimates, and provider reporting varies.
- Add live benchmark credentials and budgets locally to measure account-specific quotas, latency, and token usage before selecting models. A multi-instance queue backend and persistent metrics storage remain pending.
- Database integration, registration/session, playable dispatch, flag verification, persistent scoring, and competition configuration remain pending.

## Milestone 3 — Core game engine and database integration · 6 December 2026

### Completed

- Integrated Node PostgreSQL with the existing schema. Kept migration 001 intact and added migration 002 for hashed sessions, member aliases, dispatch settings, conversation history, flag attempt limits, and audit records. Composite keys and server-side session lookups scope all participant data to one team and event.
- Added a minimal `/play` interface for individual or two-member team registration, chat, flag submission, unlocks, and leaderboard. Registration uses one 24-hour HTTP-only browser session per team. Same-origin POST checks protect game actions.
- Added organizer CLI commands for migration, event creation, start, pause, resume, and end. The database clock determines eligibility. Pausing freezes remaining time, resuming extends the deadline by the paused duration, and chat responses spanning a lifecycle transition are discarded.
- Connected the existing provider runtime to a fixed dispatch assignment. Bounded context, server-side input/output guard interfaces, and PostgreSQL advisory locks protect conversation consistency. Per-team, per-event, per-dispatch HMAC flags are validated independently of the model. Submission transaction and unique solve constraints prevent duplicate awards.
- Added two temporary mock dispatches and documented configuration and deployment. Ranking uses points, earliest last solve, then registration time and team ID. The development award policy uses only base points.

### Verification

- Lint, TypeScript checks, 17 automated tests, and the production build passed in the working copy outside OneDrive.
- Ran the database integration test on a temporary native PostgreSQL 18.7 server. It covered migration, one- and two-person registration, cross-event and cross-team isolation, pause/resume and expiry, one chat per team, flag attempt limits, concurrent solves, progression, and persistence through a new database connection. No mock database was used.
- Ran a separate production HTTP smoke test on PostgreSQL with the deterministic mock custodian. It checked registration cookies and rejected unauthorized or cross-origin requests, received and submitted the synthetic flag, awarded ten fixture points, restarted the app process, verified the saved solve and next dispatch, and rejected a duplicate award. No live LLM calls or deployment were performed.

### Limitations and next steps

- A pair uses one browser session. Organizer-managed session recovery and sharing across devices are pending.
- The event app targets one persistent Node.js backend with direct or session-pooled PostgreSQL connections. Transaction-mode poolers cannot preserve the chat advisory lock, and multi-instance live LLM play still requires a shared provider queue.
- Configure the event database, stable flag key, and event ID locally. Final competition prompts, difficulty, providers and models, scoring and bonus rules, and visual design remain open. The HTTP smoke test covered the production routes and loaded the play page; a manual browser playtest remains pending.

## Local setup audit - 6 December 2026

- Consolidated local configuration into one private `.env.local`. Removed the example file and moved the pre-Neon backup outside the project. Updated the setup documentation.
- Verified the Neon connection using the organizer results command. The local API reported registration open and excluded public standings. Registration uses a team name and one browser session. Organizers can read private results from the CLI, and players can opt into a solve chime.
- Lint, TypeScript, production build, and all 17 tests passed, including the PostgreSQL integration test on the isolated local test database.
- The working copy had no Git metadata or prior commits. This audit establishes a local baseline. The environment file remains ignored.
- The saved Cerebras key field was blank at audit time. The active event uses the mock custodian. Live Qwen verification and the manual browser playtest remain pending.

## Milestone 3 re-verification - 6 December 2026

- Audited the foundation migration and LLM runtime from Milestones 1 and 2 against the current engine. Kept the existing migrations and provider queue safeguards. Restored a blank .env.example as the requested reference for new copies. The existing .env.local remains the sole active local settings file.
- Added deterministic provisional ranking to the organizer results command. Participant state exposes team-local progress and excludes standings. Solo players and pairs enter a team name and share the registering browser session; the organizer handles the headcount in person.
- Lint, TypeScript, production build, and all 17 tests passed. The PostgreSQL integration test ran on isolated native PostgreSQL with the mock model, covering session and event isolation, lifecycle, submission limits, concurrent solves, progression, score persistence, and private results.
- A separate production HTTP smoke test on the isolated PostgreSQL test database registered via an HTTP-only cookie, rejected cross-origin registration and unauthorized chat, froze the clock while paused, resumed, received a synthetic flag, awarded fixture points, and verified session, solve, points, and unlock persistence after process restart. Duplicate submission awarded zero points. The test also verified private organizer results and the ended state.
- No live inference or deployment was needed. Manual browser playtesting, live-model tuning, final prompts, scoring and difficulty calibration, and the visual theme remain open.

## Milestone 4 — The Dead Letter Office

- Read the handoff and current source before editing. Confirmed the configured API reported open registration and the baseline offline suite passed 16 tests. Its PostgreSQL test skipped without the isolated test URL.
- Rebuilt the landing, investigator admission, and gameplay around the postal archive. Added CSS and SVG envelope art, a six-design stamp series that cycles across configured dispatch positions, responsive correspondence and verification panels, a countdown, and an opt-in solve chime. The reveal uses a native dialog and CSS keyframes with skip, keyboard dismissal, and reduced-motion support.
- Kept team-name registration for solo players and pairs, PostgreSQL session and solve behavior, and the provider runtime. Added persisted award values to the team score projection and sanitized guard and provider outcomes for the UI. The leaderboard defaults to private with an organizer-controlled option. No migrations or runtime dependencies were added.
- Lint, TypeScript, all 17 tests, and the production build passed. The PostgreSQL test ran on an isolated native server using the deterministic mock. No live provider calls were made.
- Ran Playwright against the production app in Microsoft Edge at desktop and mobile widths. The first pass caught duplicate conversation logs after progression. Stabilized the log element and verified that the next dispatch showed only its own history. The full rerun covered browser-cookie registration, admission, pause/resume, two recoveries, server-confirmed scores and unlocks, duplicate award prevention, skip and Escape, reduced motion, both guards, incorrect codes, and the final state. Simulated transport delay, outage, reconnect and rate-limit feedback at browser level. Inspected the captured desktop landing, registration, admission, gameplay, envelope, and mobile layouts. Screenshots are in `docs/milestone-4/`.
- Queue position is unavailable from the current request API. Reconnect works for a valid existing session, and restoring an expired or missing browser session still requires organizer help. Live model selection, final prompts, scoring, difficulty, and the attendee dry run remain pending.

## Milestones 5 and 6 — Configurable challenges and Organizer Control Centre · 7 December 2026

- Read the four handoff files and audited the existing schema, provider runtime, gameplay state, and postal interface before editing. Confirmed the existing participant API responded successfully. Preserved the prior migrations, transactional solves, and envelope experience.
- Added additive migration 003 for draft settings and versions, event selection, announcements, admin sessions and login limits, audit, recovery codes, playground state and budgets, and provider attempt metrics. Drafts can be edited, duplicated, reordered, enabled, disabled, and deleted. Allowed system prompt variables are substituted as plain text. Start validates enabled configurations and takes a stable version. A paused, explicitly confirmed emergency model assignment takes a new version and leaves previous awards in place.
- Added `/admin` and `/leaderboard`, event controls, participant management, recovery, CSV export, a draft-only practice environment, and provider monitoring. Kept provider secrets server-side. Participant score, rank, announcements, lobby eligibility and dispatch content are authoritative server state.
- Applied migration 003 to the configured PostgreSQL database after validating it in isolation. All four local pages and the participant and leaderboard APIs returned HTTP 200. The unauthenticated organizer API returned HTTP 401. The organizer password hash still needs to be set locally.
- Lint, TypeScript, all 21 automated tests and the production build passed. The suite included real PostgreSQL tests for organizer sign-in and expiry, draft persistence, version locking and emergency change, playground isolation, event clocks, concurrent solves, session recovery, reset, and CSV export. Provider refusal, timeout, quota and transport paths used mocked responses.
- The production Edge playthrough exercised admin login, draft creation, mock playground and flag check, registration and waiting lobby, a solve and next dispatch unlock, public rankings, pause and resume, one-use session recovery, final CSV export, application restart and logout. Desktop, mobile organizer and projector screenshots are in `docs/milestones-5-6/`. No live inference, public deployment or venue load test was performed.
- Keep one persistent backend until a shared provider queue is installed. The organizer still needs to set the password hash, select the competition content, benchmark the chosen live models and run the event dry run.

## Reusable challenges - 8 December 2026

- Added a Saved challenge picker to Challenge Manager for draft events. The authenticated copy action preserves challenge configuration and creates a separate dispatch in the destination. Source event data stays in the source event.
- Copied The Midnight Dispatch into Guardrail Challenge 2. Verified matching settings, an enabled copy, and zero teams or solves in the replay. The replay remains a draft with registration closed, and the public event selection was unchanged.
- Lint, TypeScript, production build, and all 21 automated tests passed, including isolated PostgreSQL. An Edge production smoke test verified selecting a saved challenge, copying it, and opening the new dispatch in the editor.

## Black Seal challenge library - 8 December 2026

- Saved three independent draft dispatches under The Black Seal Protocol - Challenge Library in Neon. Their distinct tasks are incident reconstruction, record provenance, and recovery planning. Each dispatch has its own synthetic flag and a private system prompt that stayed in Neon.
- Validated the stored challenge definitions, unique schedule, authority rules, and Cerebras model configuration. Verified that the Saved challenge picker data contains all three dispatches for other draft events. Registration remains closed for the library and the active player event was unchanged.
- The 35-45 minute pacing target and live custodian behavior still need a blind playtest.

## Repeatable Black Seal competition - 8 December 2026

- Converted the Black Seal draft into The Black Seal Protocol competition. Kept all three enabled dispatches, private standings, and the 45-minute duration. Selected it for players and confirmed registration is open without starting the timer.
- Added Create next round for ended competitions and archived results. New rounds copy dispatches and competition settings in one transaction. They start as drafts with closed registration and separate team, flag, chat, and score state.
- All 25 tests passed with isolated PostgreSQL. Lint, TypeScript, and the production build passed. Edge verified the organizer action opens the new draft with copied dispatches.

## Permanent Black Seal template - 8 December 2026

- Added a private PostgreSQL template library and a Challenge Manager picker that can import a complete dispatch set into a draft in one transaction. Round and event deletion have no dependency on the saved template.
- Seeded The Black Seal Protocol from its three original dispatches, preserving every saved challenge field. Prepared The Black Seal Protocol - Round 2 with the complete set. The round remains a draft with registration closed, and public event selection did not change.
- All 25 tests passed with isolated PostgreSQL. Lint, TypeScript, and the production build passed. Edge verified one-click import, saved dispatch order, and editor selection.

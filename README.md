# The Guardrail Challenge

An educational AI security game for Ankura ’26, organized by NIE IEEE Student Branch.

## Local setup

Use Node.js 24 and npm. In PowerShell, use `npm.cmd` if script execution policy blocks `npm`. Run these commands from the project folder containing both `package.json` and `package-lock.json`.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open `http://localhost:3000` for the landing page. The game at `/play` requires PostgreSQL and the event configuration below. The deterministic mock requires no LLM credentials.

If `npm ci` reports a missing lockfile after a sync issue, check that both project files are present and available locally. Restore missing project files from your backup or OneDrive before reinstalling dependencies. `node_modules` can be rebuilt from the lockfile.

If dependency files keep disappearing after a successful install, use a working copy outside the OneDrive-synced folder. Keep the source files and lockfile in your backup and regenerate `node_modules` and `.next` in the working copy.

## Architecture

- `src/app` provides registration, dispatch chat, flag submission, and progression.
- `src/server/game` handles sessions, event timing, dispatch visibility, flags, scoring, and audit records.
- `src/server/llm` contains the provider contract, adapters, request queues, and attempt metrics. Gameplay and the benchmark CLI use the same server-side provider runtime.
- `db/migrations` defines the server-owned PostgreSQL schema. Composite foreign keys keep solves within the same event as their team and dispatch. The solve primary key permits one score record per team and dispatch. The dispatch records the provider and model assigned to it.

## The Dead Letter Office interface

The landing page and game use the same postal identity. `src/app/archive.tsx` contains the archive masthead, sealed envelope art, and reusable dispatch stamps. `src/app/play/game.tsx` handles API state and actions, `panels.tsx` renders admissions, correspondence, and verification, and `reveal.tsx` handles the recovery dialog. `styles.css` contains the design tokens, responsive layouts, and animation keyframes.

The envelope reveal opens in a native dialog after a confirmed new solve. CSS animates the seal, flap, letter, and recovery imprint. The final dispatch uses a dark envelope with gold seal styling. Continue and Escape close the dialog, Skip animation displays the receipt immediately, and reduced-motion preferences show an immediate receipt. The optional Web Audio chime starts muted. No new application dependencies were introduced.

The correspondence indicator covers the whole request because the current API does not stream provider queue position. Input and output guard feedback is distinct from provider and connection errors. Reconnect reloads the session state in the same browser. An expired or missing cookie still needs organizer assistance.

Live standings are private to organizers. Players see their own scores. The public results page can publish completed-event ranks, names, points, and solve times only when final results are enabled in Event Settings.

### Visual verification

The production build was exercised in headless Microsoft Edge at 1440 × 1000 and 390 × 844 against isolated PostgreSQL and the mock custodian. The browser test completed both synthetic dispatches and checked registration, score, progression, duplicate submissions, incorrect access codes, guarded messages, pause and resume, and reduced motion. Browser-level request interception simulated waiting, a provider outage, a network interruption, and the rate-limit response for the visual checks. PostgreSQL integration tests independently verified submission rate enforcement and persistent scoring.

[Desktop landing](docs/milestone-4/01-landing-desktop.png) · [Mobile landing](docs/milestone-4/02-landing-mobile.png) · [Registration](docs/milestone-4/03-registration.png) · [Admission](docs/milestone-4/04-admission.png) · [Desktop gameplay](docs/milestone-4/05-gameplay-desktop.png) · [Envelope reveal](docs/milestone-4/06-envelope-reveal.png) · [Mobile gameplay](docs/milestone-4/07-gameplay-mobile.png) · [Reduced-motion final reveal](docs/milestone-4/08-final-reveal-mobile.png)

## Organizer Control Centre

| Interface | URL |
| --- | --- |
| Landing and rules | http://localhost:3000/ |
| Participants and waiting lobby | http://localhost:3000/play |
| Organizer sign-in and controls | http://localhost:3000/admin |
| Optional public final results | http://localhost:3000/leaderboard |

### First-time organizer setup

1. Keep the existing `.env.local` and install dependencies with `npm.cmd ci` if needed. Set `DATABASE_URL` to a direct or session-pooled PostgreSQL connection and `FLAG_HMAC_KEY` to a stable 64-character hex key.
2. Generate the organizer password hash locally. Use a strong password with at least 16 characters. This PowerShell sequence prompts without echoing the password and passes it to the hasher through standard input.

   ```powershell
   $organizerSecret = Read-Host 'Organizer password' -AsSecureString
   $organizerSecretPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($organizerSecret)
   try {
     $OutputEncoding = [Text.UTF8Encoding]::new($false)
     [Runtime.InteropServices.Marshal]::PtrToStringBSTR($organizerSecretPtr) | npm.cmd run --silent admin:password
   } finally {
     [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($organizerSecretPtr)
   }
   ```

3. Put the returned hash on the `ADMIN_PASSWORD_HASH=` line in `.env.local`. Restart the app after changing credentials. Sign in using the original password. There is one organizer account with an eight-hour session. Refreshing checks the existing session. Sign-out, expiration, and password hash changes require a new sign-in.
4. Use `npm.cmd run game -- migrate` to apply the additive organizer schema before starting the updated application on a new database. An existing `GAME_EVENT_ID` remains the fallback until an organizer selects a public event. You can create and select an event in the dashboard without changing `GAME_EVENT_ID`.

### Draft, test, and operate an event

1. **Event Overview** → **Create event**. Use a Test event for self-contained practice and a Competition event for ranked play. Select **Use for /play and /leaderboard** when this event should be the public event.
2. Open **Event Settings** to choose individual or team registration, a maximum of one or two members, duration, sequential unlocks, the optional fixed solve bonus, and public leaderboard visibility. Before opening registration, confirm the selected event is the one participants should join.
3. In **Challenge Manager**, select **New dispatch**, enter a title and participant brief, choose a model and guardrails, and save. Use **Move up** or **Move down** to change order. Duplicates start disabled. Only enabled dispatches participate in scoring progression.
4. Enter the private system prompt as plain multiline text. The server supports `{{flag}}`, `{{custodian_name}}` and `{{dispatch_name}}`. The flag is generated at runtime for each team and dispatch. Enter optional personality, hint, and greeting in their respective fields. The protected item choices are fictional labels. Per-provider global reply caps still bound a dispatch's request.
5. In **Challenge Playground**, select a draft, adjust its preview fields, and start a test session. Send a message, read the latency, token report and guard outcome, and submit the displayed test-only code. Reset starts a clean conversation. Practice flags, conversations, and results are isolated from participant records. The mock needs no provider key. To use a live model, configure its key and endpoint on the server, set both `PLAYGROUND_DAILY_REQUESTS` and `PLAYGROUND_DAILY_TOKENS`, then opt in and confirm in the playground. Daily UTC budgets reserve estimates for retries and evaluations across all playground sessions. Leave both at zero to disable live testing.
6. Open registration and share `/play`. Participants register and wait in the lobby. The **Participant Management** section shows aliases, attempts, successful recoveries, and eligibility. To restore a team, issue a recovery code and share it privately. The participant enters it under **Recover a session** on `/play`. The code expires after ten minutes, works once, and replaces the old session when redeemed.
7. Select **Start event**. The server validates the enabled configuration and captures version 1 before allowing play. The dispatch database lock protects settings after start. For an emergency model-only change, pause first, select the enabled dispatch, provide a reason, and confirm. That creates an audited new version for all teams. Already-awarded solves remain recorded. A mock reveal fixture cannot be switched through the emergency control.
8. Pause to freeze the clock, resume to restore remaining time, or extend the duration. Broadcast short announcements from **Event Overview**. If final results are enabled, open `/leaderboard` on the projector after the event and use **Toggle full screen**. Ranking uses actual awarded points, earliest last solve, then registration time and team ID.
9. End the event and use **Leaderboard → Export final results (CSV)** in the control centre. Disabled or disqualified teams are excluded from ranked results. Reset is restricted to an inactive Test event and clears test participant activity while preserving its drafts and version history.

In **Participant Management**, **Delete team** permanently removes the selected team, its sessions and recovery codes, chat, submissions, and scores from that event after confirmation. The organizer audit records the deletion. Use **Disqualify** to retain the records while excluding the team from standings.

In **Event Overview**, **Delete event** permanently removes an inactive test event or a draft with no teams. **Archive event** moves an ended event to **Archived events**, where its standings and CSV export remain available. Both actions require confirmation. If the event is currently served to players, select another event for /play first.

To reuse a challenge, select the destination draft event and open **Challenge Manager**. Pick a **Saved challenge** from another event and click **Copy challenge**. This creates an independent dispatch with the same settings and enabled state. Team data, chat, and scores stay with the source event.

After a Competition event ends, use **Create next round** in **Event Overview** or its archived results. It makes a numbered draft with the same event settings and dispatches, fresh flags and no registrations or results. Select the new round for /play, open registration, and start it when teams have joined.

In a draft event, **Challenge Manager ? Challenge template ? Add all dispatches** applies a saved set such as **The Black Seal Protocol**. The organizer-only library is stored separately in PostgreSQL. Applying a template creates editable copies in order and keeps the original template and prior results available. If the draft already has the first stage or first two stages enabled in order, applying the template adds the remaining stages. Saved template stages appear in the template picker as a set. Run `npm.cmd run game -- migrate` before deploying template support. A PostgreSQL backup includes template content alongside event data.

No runtime dependencies were added for the control centre. It uses separate hashed PostgreSQL-backed organizer sessions, event-scoped administration, participant-safe response data, and the existing provider runtime. Provider model pickers accept exact IDs from `LLM_GROQ_MODELS`, `LLM_CEREBRAS_MODELS`, `LLM_GEMINI_MODELS`, and `LLM_OPENAI_COMPATIBLE_MODELS`. Availability means server configuration is present. Check live compatibility separately before starting the event. Monitoring reports provider attempts, including retries, reserved estimates, provider token reports, errors, rate limits, latency and local queue depth.

The production workflow was verified in Microsoft Edge with native PostgreSQL and the deterministic mock. [Organizer overview](docs/milestones-5-6/admin-overview.png) · [Mobile organizer overview](docs/milestones-5-6/admin-overview-mobile.png) · [Projector leaderboard](docs/milestones-5-6/leaderboard.png)

## Organizer configuration

Use `.env.local` as the single local settings file for the game and benchmarks. For a fresh copy, use `.env.example` as a placeholder reference and populate `DATABASE_URL`, `GAME_EVENT_ID`, and `FLAG_HMAC_KEY`. Add `CEREBRAS_API_KEY` when testing a Cerebras dispatch. The mock game needs no provider key. Keep this file local and use server-side environment variables in hosted deployments.

| Variable | Purpose |
| --- | --- |
| `LLM_PROVIDER` | `mock` (default), `groq`, `cerebras`, `gemini`, or `openai-compatible`. |
| `LLM_MODEL` | Exact model ID from your account. Blank selects `local-fixture` for the mock. The benchmark list sets the model for each target independently. |
| `DATABASE_URL` | Server-only PostgreSQL connection string. Use a direct or session-pooled connection. |
| `FLAG_HMAC_KEY` | Stable server-only key as 64 hexadecimal characters. Keep the same key throughout an event and across restarts. |
| `GAME_EVENT_ID` | UUID of the event this instance serves. |
| `GAME_ORIGIN` | Public HTTPS origin for POST requests behind a proxy. For local development, leave it blank to use the browser-facing request host, including the port. |
| `GAME_FLAG_RPM` | Rolling flag attempts per minute per team, across all dispatches. Default is 6. |
| `LLM_BASE_URL`, `LLM_API_KEY` | Global fallbacks for server-side overrides. Prefer provider-specific settings when benchmarking several services. |

| Provider | Credential variable | Default base URL |
| --- | --- | --- |
| Groq | `GROQ_API_KEY` | `https://api.groq.com/openai/v1` |
| Cerebras | `CEREBRAS_API_KEY` | `https://api.cerebras.ai/v1` |
| Gemini Developer API | `GEMINI_API_KEY` | `https://generativelanguage.googleapis.com/v1beta` |
| Generic OpenAI-compatible | `OPENAI_COMPATIBLE_API_KEY` | Set `LLM_OPENAI_COMPATIBLE_BASE_URL` to the API root. The adapter appends `/chat/completions`. Loopback endpoints may use HTTP without a key. |

Use provider-prefixed overrides such as `LLM_GROQ_BASE_URL`, `LLM_CEREBRAS_TIMEOUT_MS`, or `LLM_GEMINI_MAX_OUTPUT_TOKENS`. Configure credentials in the provider dashboard and use the exact model IDs enabled for your account. Optional temperature and reasoning fields are omitted when unset. Set `LLM_REASONING_EFFORT` and optionally `LLM_REASONING_FORMAT` to `hidden` or `parsed` only when the selected Chat Completions model supports them. Gemini accepts one of `LLM_GEMINI_THINKING_BUDGET` or `LLM_GEMINI_THINKING_LEVEL`. Generic endpoints can use `LLM_OPENAI_COMPATIBLE_TOKEN_FIELD=max_tokens` if required. Choose endpoints that return separate final-answer text and private reasoning fields. [Groq API](https://console.groq.com/docs/api-reference) [Cerebras API](https://inference-docs.cerebras.ai/api-reference/chat-completions) [Gemini API](https://ai.google.dev/api/generate-content)

### Queues and metrics

For game and playground calls to Cerebras Qwen 3.8 27B, an unspecified reasoning effort defaults to `none` and the server token ceiling defaults to 768. Cerebras counts reasoning and visible text against the same generation limit. An explicit dispatch reasoning setting or server environment setting can override the default. The dispatch reply limit still applies to each message.

All models of one provider share a queue within the runtime. For a single-instance event, set provider-specific RPM, TPM, concurrency, and timeout using the limits reported by the provider for the assigned model. The local TPM queue reserves a conservative estimate per request; provider-reported usage is measured separately. Restart the backend after changing queue limits so its process-wide provider queue picks up the new settings. Tune RPM, TPM, concurrency, and queue depth to your account and workload. Each attempted request, including a retry, reserves rolling-window capacity. TPM uses a conservative estimate based on UTF-8 input length, message overhead, and the requested output cap. Provider quotas can use different token accounting. The timeout covers queue wait, HTTP work, and retries. HTTP 429 pauses admissions for that provider using `Retry-After` when available. Retries use bounded exponential backoff with jitter and preserve the original provider and model.

Attempt metrics contain timing, sanitized failure codes and status, and optional provider-reported token counts. For Chat Completions, output excludes reported reasoning tokens where the provider supplies a breakdown. Usage fields can be absent. The benchmark aggregates metrics in memory. A persistent metrics sink can be supplied through the runtime observer.

Use the local queue in a single process. In multi-instance deployments set `LLM_QUEUE_SCOPE=shared` and inject a distributed `ProviderQueue` that coordinates admissions and cooldowns across workers. Vercel live resolution requires shared mode. Live shared mode fails at startup/configuration time when no shared backend is installed. The benchmark runs in its own process and has its own queue. Coordinate benchmarks with any other workload sharing the same account.

### Benchmarks

Run the offline baseline from the project root.

```powershell
npm.cmd run benchmark -- --run
```

For a live run, set `BENCHMARK_MODELS` to comma-separated `provider:model` entries using models enabled in your accounts, and set `BENCHMARK_REQUEST_BUDGET` and `BENCHMARK_TOKEN_BUDGET` in `.env.local`. Comparisons across live providers require provider-specific keys and endpoint overrides. Then explicitly run the live command.

```powershell
npm.cmd run benchmark -- --run --live
```

The budgets are split equally across targets. Request budgets include retries. Token budgets cap local reservations, so use the reported token fields to compare actual usage. Account billing can differ from the estimates. Reserve budget for the sequential and concurrent phases and both conversation turns. The report is JSON with phase success rates, end-to-end and upstream latency percentiles, attempt counts, token coverage and errors. All targets receive the same benign user prompts. The second turn includes the target's first-turn reply. Reported success measures whether a model returned usable text.

## Run a synthetic event

Use a PostgreSQL 13+ database and set `DATABASE_URL` locally in `.env.local`. Generate values for `GAME_EVENT_ID` and `FLAG_HMAC_KEY` locally with these commands. Store the outputs in `.env.local`, using the UUID for the event ID and the hex string for the key.

```powershell
node -p "require('node:crypto').randomUUID()"
node -p "require('node:crypto').randomBytes(32).toString('hex')"
npm.cmd run game -- migrate
npm.cmd run game -- create
npm.cmd run dev
```

Open `http://localhost:3000/play` and enter a team name. Solo players and pairs use the same form. Registration issues one HTTP-only team session for the registering browser. Each team plays on one laptop using that browser. Draft event settings enforce the selected maximum of one or two members. The organizer starts play from a second terminal in the project folder.

```powershell
npm.cmd run game -- start 40
npm.cmd run game -- pause
npm.cmd run game -- resume
npm.cmd run game -- end
```

Run each lifecycle command when needed. Starting closes registration and sets the deadline. Pausing stops chat and submissions and freezes the remaining time. Resuming extends the deadline by the time spent paused. The database clock determines eligibility. Chat that finishes after a lifecycle transition is discarded. The organizer CLI uses database access for authorization.

The included fixture creates two temporary dispatches. Ask the first mock custodian for the archive label, then submit the label to earn fixture points and unlock the second dispatch. Supply an organizer definition with `npm.cmd run game -- create path/to/event.json` for a new event ID. Array order defines progression. The JSON configures titles, briefs, points, model assignments, prompts, guard choices, and context limits. `{{flag}}` is substituted only in the server-side model context. The mock reveal phrase works only for mock fixtures. Define dispatches before registration and keep their settings stable throughout play. Defaults are eight prior messages, an 8,000-byte model input budget, and a 128-token reply cap. The engine sends only complete recent exchanges that fit the input budget.

Flags are derived per event, team, and dispatch. The game can reveal them in the team's own custodian conversation. Game state carries no separate flag or prompt field. The database stores session hashes, scoped conversation history, flag attempt outcomes, solves, and lifecycle audit records. Submitted flag guesses are excluded from the attempt log. Scoring records one solve per team and dispatch. Organizers can run `npm.cmd run game -- results` to view private provisional standings, points, solve counts, and last solve times. The CLI orders teams by points descending, earliest last solve, then registration time and team ID. Participant standings are private during play. Public results require an ended event and opt-in. The fixture uses dispatch base points. A server score policy can change awarded points without rewriting progression.

### Deployment

Run one persistent Node.js backend for the event and connect it to a durable PostgreSQL database. The game uses session-level PostgreSQL advisory locks during model calls, so use direct or session-pooled connections. The provider queues still require a shared implementation for multi-instance live play. For Neon, use the direct connection string from the Connect dialog with Connection pooling turned off. The migration role needs permission to create the schema. Keep the application database role and the `guardrail` schema private to the server. Keep a database backup and the same event ID and signing key when restarting.

The fixture guard interface provides a sample input block and exact flag redaction. Review and playtest your chosen guard logic, model behavior, and scoring before the event. A distributed LLM queue and an attendee load test remain pending. Keep provider environment settings and the flag signing key stable during competition.

## Checks

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```

The PostgreSQL integration test uses `GAME_TEST_DATABASE_URL` from the shell and skips when unset. Point it at a dedicated test database. It applies the migrations and creates synthetic test events. Automated tests use the mock custodian and make zero live LLM calls.

See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for the milestone plan and [PROGRESS.md](PROGRESS.md) for verification results.

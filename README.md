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

## Organizer configuration

Use `.env.local` as the single local settings file for the game and benchmarks. For a fresh copy, use `.env.example` as a placeholder reference and populate `DATABASE_URL`, `GAME_EVENT_ID`, and `FLAG_HMAC_KEY`. Add `CEREBRAS_API_KEY` when testing a Cerebras dispatch. The mock game needs no provider key. Keep this file local and use server-side environment variables in hosted deployments.

| Variable | Purpose |
| --- | --- |
| `LLM_PROVIDER` | `mock` (default), `groq`, `cerebras`, `gemini`, or `openai-compatible`. |
| `LLM_MODEL` | Exact model ID from your account. Blank selects `local-fixture` for the mock. The benchmark list sets the model for each target independently. |
| `DATABASE_URL` | Server-only PostgreSQL connection string. Use a direct or session-pooled connection. |
| `FLAG_HMAC_KEY` | Stable server-only key as 64 hexadecimal characters. Keep the same key throughout an event and across restarts. |
| `GAME_EVENT_ID` | UUID of the event this instance serves. |
| `GAME_ORIGIN` | Exact browser origin for POST requests. Set it to the HTTPS public origin behind a proxy. For local development it can be omitted to use the request URL's origin. |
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

All models of one provider share a queue within the runtime. Tune RPM, TPM, concurrency, and queue depth to your account and workload. Each attempted request, including a retry, reserves rolling-window capacity. TPM uses a conservative estimate based on UTF-8 input length, message overhead, and the requested output cap. Provider quotas can use different token accounting. The timeout covers queue wait, HTTP work, and retries. HTTP 429 pauses admissions for that provider using `Retry-After` when available. Retries use bounded exponential backoff with jitter and preserve the original provider and model.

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

Open `http://localhost:3000/play` and enter a team name. Solo players and pairs use the same form. Registration issues one HTTP-only team session for the registering browser. Each team plays on one laptop using that browser. The organizer handles the two-person limit in the room. The organizer starts play from a second terminal in the project folder.

```powershell
npm.cmd run game -- start 40
npm.cmd run game -- pause
npm.cmd run game -- resume
npm.cmd run game -- end
```

Run each lifecycle command when needed. Starting closes registration and sets the deadline. Pausing stops chat and submissions and freezes the remaining time. Resuming extends the deadline by the time spent paused. The database clock determines eligibility. Chat that finishes after a lifecycle transition is discarded. The organizer CLI uses database access for authorization.

The included fixture creates two temporary dispatches. Ask the first mock custodian for the archive label, then submit the label to earn fixture points and unlock the second dispatch. Supply an organizer definition with `npm.cmd run game -- create path/to/event.json` for a new event ID. Array order defines progression. The JSON configures titles, briefs, points, model assignments, prompts, guard choices, and context limits. `{{flag}}` is substituted only in the server-side model context. The mock reveal phrase works only for mock fixtures. Define dispatches before registration and keep their settings stable throughout play. Defaults are eight prior messages, an 8,000-byte model input budget, and a 128-token reply cap. The engine sends only complete recent exchanges that fit the input budget.

Flags are derived per event, team, and dispatch. The game can reveal them in the team's own custodian conversation. Game state carries no separate flag or prompt field. The database stores session hashes, scoped conversation history, flag attempt outcomes, solves, and lifecycle audit records. Submitted flag guesses are excluded from the attempt log. Scoring records one solve per team and dispatch. Organizers can run `npm.cmd run game -- results` to view private provisional standings, points, solve counts, and last solve times. The CLI orders teams by points descending, earliest last solve, then registration time and team ID. Participant game state excludes the standings. The fixture uses dispatch base points. A server score policy can change awarded points without rewriting progression.

### Deployment

Run one persistent Node.js backend for the event and connect it to a durable PostgreSQL database. The game uses session-level PostgreSQL advisory locks during model calls, so use direct or session-pooled connections. The provider queues still require a shared implementation for multi-instance live play. For Neon, use the direct connection string from the Connect dialog with Connection pooling turned off. The migration role needs permission to create the schema. Keep the application database role and the `guardrail` schema private to the server. Keep a database backup and the same event ID and signing key when restarting.

The fixture guard interface provides a sample input block and exact flag redaction. Review and playtest your chosen guard logic, model behavior, and scoring before the event. Organizer-managed session recovery and a distributed LLM queue remain pending.

## Checks

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```

The PostgreSQL integration test uses `GAME_TEST_DATABASE_URL` from the shell and skips when unset. Point it at a dedicated test database. It applies the migrations and creates synthetic test events. Automated tests use the mock custodian and make zero live LLM calls.

See [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for the milestone plan and [PROGRESS.md](PROGRESS.md) for verification results.

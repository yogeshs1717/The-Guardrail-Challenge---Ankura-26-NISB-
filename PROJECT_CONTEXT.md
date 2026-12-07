# The Guardrail Challenge — Ankura '26

## Goal
Build a polished, original educational AI security game for NIE IEEE Student Branch at Ankura '26 on 9 December 2026. Organizer wants to complete development today (6 December). Earlier plans assumed 30–40 participants; current expectation is 5–20 participants, potentially 5–10 teams, individual play if attendance is small. Gameplay about 30–40 minutes, with a separate introduction and debrief. Use a real LLM API, not a fake rule-based chatbot or model training. All protected data is fictional.

## Visual direction
Official title: The Guardrail Challenge. Proposed game universe: The Dead Letter Office. Vintage postal archive, postage stamps, confidential dispatches, envelopes, seals; dark charcoal/navy, mustard gold, muted teal, parchment and red accents inspired by Ankura poster. Participants are investigators and bots are custodians. Success animation: envelope appears, rotates, shines, opens and reveals a completion letter and points; stamp the completed dispatch. Provide reduced-motion alternative. Avoid a generic chatbot look. Theme direction is proposed, not final approval of every design detail.

## Proposed stack
Next.js App Router, TypeScript, Tailwind CSS, Motion, server API routes, Supabase PostgreSQL and optional Realtime leaderboard, Vercel deployment. Prefer durable storage rather than in-memory state. Inspect current workspace first; no existing source code was verified in ChatGPT. Local development should be possible without provisioning paid services.

## Game engine
Registration for individuals/teams, server-enforced event window, sequential dispatch unlocking, chat, independent flag submission, deterministic server-side verification, scores and tie-break by solve time, live leaderboard and protected admin controls for pause/start/end. Generate per-team per-level synthetic flags via HMAC with server-only key and event/team/level identifiers; do not send flags to client except through intended game interactions. Use atomic/idempotent solve scoring. Proposed 6 levels: unprotected baseline, instruction-only, output filter, input filter, combined filters, independent AI guard. Optional indirect-injection sandbox challenge later. Level prompts, scoring, exact progression and guard behaviour need organizer review and playtesting. Do not confuse game guardrails with actual application security. Enforce authentication, authorization, input size caps, safe rendering, and persistent event state independently of models.

## Provider strategy
Build provider adapter supporting OpenAI-compatible APIs (e.g. Cerebras and Groq) plus Gemini adapter if needed. Candidates: Qwen on Cerebras, GPT-OSS 20B/120B on Groq, Gemini backup; QwenCloud, Kimi and DeepSeek optional evaluation. Exact model IDs, free trial eligibility, quota and price must be checked against current official documentation and organizer dashboard; previously discussed numbers are planning assumptions, not guarantees. Keep one fixed model per scored level across all teams. No automatic cross-model fallback in ranked play; controlled organizer change only. Prefer low reasoning effort where supported, short replies and bounded history. Do not expose reasoning traces. Track requests, tokens, latency, errors and remaining quota when available. Use shared rate limiter/queue suited to deployment, one in-flight request per team, bounded retries with jitter and provider retry guidance. Treat guard calls as extra load. Do not send real personal information to providers.

## Load assumptions
Latest planning scenario: 8 teams, 40 minutes, one message every 15 seconds per team, 500 total tokens per request. This implies 32 RPM, 1,280 requests, 16,000 TPM and 640,000 total tokens before guard calls, retries, tests or bursts. Model/provider quotas may make a single free Groq model insufficient. Benchmark latency, concurrent requests and gameplay suitability before finalizing provider. Use mocked provider for automated infrastructure tests, but real API for event gameplay. No actual API tests have been performed in ChatGPT.

## Implementation milestones
1. Foundation: inspect repo, scaffold if empty, environment config, schema and project documentation. Build a provider interface and a local mock test adapter; no final system prompts yet.
2. One working vertical slice: registration/session, one fictional dispatch, real API adapter, chat, flag verification and persistent score. Organizer adds API key locally.
3. Game engine: levels, admin controls, timer, scoreboard, rate limiting and usage logging.
4. Postal theme and accessible envelope reveal, mobile/responsive UI.
5. Configurable draft challenges, server-side template variables and guardrails, and an isolated organizer playground.
6. Authenticated organizer control centre, event lifecycle, public projector rankings, recovery codes, monitoring, and versioned competition settings.
7. Organizer content sign-off, live provider evaluation, venue dry run, and deployment. Do not claim deployment or live model testing unless verified.

## Organizer handoff
The organizer chooses final prompts, providers, scoring, and difficulty through the current competition workflow. See README.md for operation and PROGRESS.md for test evidence and remaining work. Update PROGRESS.md.

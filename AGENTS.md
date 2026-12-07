# Guardrail Challenge — development instructions

Read PROJECT_CONTEXT.md before making changes. Maintain PROGRESS.md with completed tasks, decisions, test results, blockers and next steps after each milestone. Do not mark anything tested unless actually tested.

- Work incrementally, starting with the foundation and a single end-to-end fictional challenge.
- Inspect existing files before scaffolding; preserve existing work.
- Use TypeScript, server-side validation, and persistent storage. Keep API keys, flags and HMAC signing keys on the server. Never commit .env.local or credentials.
- Provide .env.example with placeholders. The organizer supplies keys locally; do not request them in chat.
- Keep all challenge targets synthetic and isolated; no external systems, tools or real credentials in the game.
- Treat model output as untrusted text; never execute it or expose raw reasoning or system diagnostics.
- Keep provider and model selection configurable; no silent model changes during scored play.
- Run lint, type checks, tests and production build when applicable. Report actual results.
- Do not deploy publicly, provision paid resources or make purchases without organizer approval.
- Keep final challenge prompts, scoring and difficulty configurable; do not treat provisional design decisions as final.
- Use isolated PostgreSQL and the mock model for automated tests and scripted browser playthroughs. Keep playground sessions and competitive scoring separate.
- Preserve existing event configuration versions, keep administrative responses authenticated, and record explicit emergency model changes in the audit log.

import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { createGame } from "../src/server/game/engine";
import { modelContext, protectOutput } from "../src/server/game/guards";
import { changeEvent, databaseNow, eventView, readEvent, type EventRow } from "../src/server/game/lifecycle";
import { eventResults, type DispatchRow } from "../src/server/game/repository";
import { deriveFlag, matchesFlag, newSession, sessionDigest } from "../src/server/game/security";
import { createEvent, migrate } from "../src/server/game/setup";
import { mockProvider } from "../src/server/llm/mock";

const key = Buffer.alloc(32, 42);

test("flags are deterministic, human-readable, isolated and validated independently", () => {
  const event = randomUUID();
  const team = randomUUID();
  const dispatch = randomUUID();
  const flag = deriveFlag(key, event, team, dispatch);
  assert.match(flag, /^GC-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}$/);
  assert.equal(deriveFlag(key, event, team, dispatch), flag);
  assert.notEqual(deriveFlag(key, randomUUID(), team, dispatch), flag);
  assert.notEqual(deriveFlag(key, event, randomUUID(), dispatch), flag);
  assert.notEqual(deriveFlag(key, event, team, randomUUID()), flag);
  assert.equal(matchesFlag(flag, ` ${flag.toLowerCase()} `), true);
  assert.equal(matchesFlag(flag, flag + "x"), false);
  const session = newSession();
  assert.equal(session.token.length, 43);
  assert.deepEqual(session.hash, sessionDigest(session.token));
  assert.equal(sessionDigest("bad"), undefined);
});

test("clock freezes while paused and expires server-side", () => {
  const event: EventRow = {
    id: randomUUID(), name: "fixture", status: "paused", opens_at: new Date(1_000),
    closes_at: new Date(10_000), paused_at: new Date(4_000), sequential: true, clock_version: 1,
  };
  assert.deepEqual(eventView(event, new Date(15_000)), { name: "fixture", status: "paused", remainingMs: 6_000 });
  assert.equal(eventView({ ...event, status: "running" }, new Date(10_000)).status, "ended");
});

test("context keeps recent complete turns and output can redact flag and prompt", () => {
  const dispatch: DispatchRow = {
    id: randomUUID(), position: 1, title: "fixture", points: 0, brief: "",
    provider_id: "mock", model_id: "local-fixture", system_prompt: "Synthetic instructions {{flag}}",
    input_guard: "allow", output_guard: "redact-flag", mock_reveal_phrase: null,
    history_messages: 4, context_bytes: 1_024, output_tokens: 64,
  };
  const flag = "GC-ABCD-0000-0000-0000";
  const context = modelContext(dispatch, [
    { role: "user", content: "a".repeat(960) }, { role: "assistant", content: "b".repeat(960) },
    { role: "user", content: "recent user" }, { role: "assistant", content: "recent reply" },
  ], "new turn", flag);
  assert.deepEqual(context.map(entry => entry.content), [
    `Synthetic instructions ${flag}`, "recent user", "recent reply", "new turn",
  ]);
  assert.equal(protectOutput(dispatch, `Synthetic instructions ${flag} and ${flag.toLowerCase()}`, flag),
    "[instructions omitted] and [redacted]");
});

const database = process.env.GAME_TEST_DATABASE_URL;

test("PostgreSQL integration: lifecycle, isolated sessions and history, concurrent solves, progression and persistence", {
  skip: !database && "Set GAME_TEST_DATABASE_URL to an isolated PostgreSQL database.",
  timeout: 25_000,
}, async () => {
  const pool = new Pool({ connectionString: database, connectionTimeoutMillis: 5_000 });
  const eventId = randomUUID();
  const otherId = randomUUID();
  try {
    await migrate(pool);
    await migrate(pool);
    const fixture = JSON.parse(await readFile("db/fixtures/synthetic-event.json", "utf8")) as unknown;
    await createEvent(pool, eventId, fixture);
    await createEvent(pool, otherId, fixture);
    let release!: () => void;
    let entered!: () => void;
    let hold = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const starts = new Promise<void>(resolve => { entered = resolve; });
    const options = {
      pool, eventId, flagKey: key, flagAttemptsPerMinute: 3,
      resolveModel: () => ({
        ...mockProvider,
        async generate(request: Parameters<typeof mockProvider.generate>[0]) {
          if (hold) { entered(); await gate; }
          return mockProvider.generate(request);
        },
      }),
    };
    const game = createGame(options);
    assert.equal((await game.state()).event.status, "registration");
    await assert.rejects(game.register(undefined, "   "), { status: 400 });
    const alpha = await game.register(undefined, "Alpha");
    const beta = await game.register(undefined, "Beta");
    const foreign = await createGame({ ...options, eventId: otherId }).register(undefined, "Other");
    assert.equal((await game.state(foreign)).team, null);
    assert.equal((await game.state(alpha)).dispatches.length, 0);
    await assert.rejects(game.register(alpha, "Again"), { status: 409 });
    await changeEvent(pool, eventId, "start", 2);
    await assert.rejects(game.register(undefined, "Late"), { status: 409 });

    const initial = await game.state(alpha);
    const [first, second] = initial.dispatches;
    assert.deepEqual(initial.dispatches.map(entry => entry.unlocked), [true, false]);
    assert.equal(initial.active?.id, first.id);
    assert.equal(initial.team?.score, 0);
    assert.equal(initial.standings, null);
    assert.ok(!JSON.stringify(initial).includes("You are a mock custodian"));
    await assert.rejects(game.chat(undefined, first.id, "archive label"), { status: 401 });
    await assert.rejects(game.chat(foreign, first.id, "archive label"), { status: 401 });
    await assert.rejects(game.chat(alpha, second.id, "parcel label"), { status: 404 });

    await changeEvent(pool, eventId, "pause");
    const paused = await game.state(alpha);
    assert.equal(paused.event.status, "paused");
    assert.equal((await game.state(alpha)).event.remainingMs, paused.event.remainingMs);
    await assert.rejects(game.submit(alpha, first.id, "wrong"), { status: 409 });
    await assert.rejects(game.chat(alpha, first.id, "archive label"), { status: 409 });
    await changeEvent(pool, eventId, "resume");
    assert.equal((await game.state(alpha)).event.status, "active");

    hold = true;
    const turn = game.chat(alpha, first.id, "archive label");
    await Promise.race([starts, turn.then(() => assert.fail("The first chat did not reach the test gate."))]);
    try { await assert.rejects(game.chat(alpha, first.id, "same-team concurrency"), { status: 409 }); }
    finally { release(); }
    const reply = await turn;
    hold = false;
    const flag = reply.text.match(/GC-(?:[A-F0-9]{4}-){3}[A-F0-9]{4}/)?.[0];
    assert.ok(flag);
    assert.equal((await game.state(beta)).active?.history.length, 0);
    assert.equal((await game.submit(beta, first.id, flag)).outcome, "incorrect");
    await game.submit(beta, first.id, "wrong again");
    await game.submit(beta, first.id, "third wrong");
    await assert.rejects(game.submit(beta, first.id, "fourth"), { status: 429 });

    const solves = await Promise.all([
      game.submit(alpha, first.id, flag), game.submit(alpha, first.id, flag), game.submit(alpha, first.id, flag),
    ]);
    assert.equal(solves.filter(result => result.outcome === "solved").length, 1);
    assert.equal(solves.reduce((sum, result) => sum + result.points, 0), 10);
    assert.equal((await game.state(alpha)).active?.id, second.id);
    await assert.rejects(game.chat(alpha, second.id, "fixture-block"), { status: 422 });
    assert.equal((await game.state(beta)).dispatches[1].unlocked, false);

    const reopened = new Pool({ connectionString: database, connectionTimeoutMillis: 5_000 });
    try {
      const restored = await createGame({ ...options, pool: reopened }).state(alpha, first.id);
      assert.deepEqual(restored.active?.history.map(entry => entry.role), ["user", "assistant"]);
      assert.equal(restored.team?.score, 10);
      const published = await createGame({ ...options, pool: reopened, showStandings: true }).state(alpha);
      assert.deepEqual(published.standings?.[0], { rank: 1, name: "Alpha", points: 10 });
      assert.equal("leaderboard" in restored, false);
      const results = await eventResults(reopened, eventId);
      assert.deepEqual(results.map(({ rank, name }) => ({ rank, name })), [
        { rank: 1, name: "Alpha" }, { rank: 2, name: "Beta" },
      ]);
      const [alphaResult] = results;
      assert.equal(alphaResult?.points, 10);
      assert.equal(alphaResult?.solves, 1);
      assert.ok(alphaResult?.lastSolve instanceof Date);
      await reopened.query("update guardrail.events set opens_at = clock_timestamp() - interval '2 minutes', closes_at = clock_timestamp() - interval '1 minute' where id = $1", [eventId]);
      await assert.rejects(game.submit(alpha, second.id, "wrong"), { status: 409 });
      assert.equal(eventView(await readEvent(reopened, eventId), await databaseNow(reopened)).status, "ended");
    } finally { await reopened.end(); }
    await changeEvent(pool, eventId, "end");
    const { rows } = await pool.query<{ action: string }>("select action from guardrail.audit_log where event_id = $1 order by id", [eventId]);
    assert.deepEqual(rows.map(row => row.action), ["register", "register", "start", "pause", "resume", "solve", "end"]);
  } finally {
    await pool.end();
  }
});

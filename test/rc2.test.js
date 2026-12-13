import assert from "node:assert/strict";
import test from "node:test";
import { assistant, at, cycle, envelope, EXHAUSTED, fixture, generatedID, overflow, params, ready, session, SID, tick, user } from "./kilo-fixtures.mjs";

const error = f => f.event("session.error", overflow(EXHAUSTED));
const incidents = f => f.of("compaction.exhausted").map(entry => entry.incidentsSinceProgress);
const recovered = f => f.of("compaction.exhaustion.progress.observed");

test("RC2-1: a completed response without observed limits leaves two incidents open", async () => {
  const f = await fixture();
  await error(f);
  await at(100, f);
  await error(f);
  assert.deepEqual(recovered(f), []);
  assert.deepEqual(incidents(f), [1, 2]);
  assert.deepEqual(f.of("compaction.exhaustion.response.observed").map(entry => entry.pressure), ["UNKNOWN"]);
});

for (const [label, tokens] of [["all", undefined], ["cache", { input: 100, output: 0, reasoning: 0 }]]) {
  test(`RC2-1: missing ${label} token accounting cannot clear incidents`, async () => {
    const f = await ready();
    await at(11000, f);
    await error(f);
    await f.event("message.updated", assistant({}, { tokens }));
    await error(f);
    assert.deepEqual(incidents(f), [1, 2]);
    assert.deepEqual(recovered(f), []);
    assert.equal(f.of("context.pressure.unknown").at(-1)?.reason, "usage_unavailable");
  });
}

for (const [field, model, meta] of [
  ["modelID", { id: "another/model" }, false],
  ["providerID", { providerID: "another-provider" }, true]
]) {
  test(`RC2-1: a ${field} change invalidates recovery comparability`, async () => {
    const f = await ready();
    await at(11000, f);
    await error(f);
    if (meta) await f.hooks["chat.params"](params(undefined, model), {});
    await at(100, f, { [field]: model.id ?? model.providerID });
    await error(f);
    assert.deepEqual(recovered(f), []);
    assert.deepEqual(incidents(f), [1, 2]);
    assert.equal(f.of("context.model.changed").length, 1);
  });
}

test("RC2-1: high and then low comparable estimates with a successful finish clear only the outstanding count", async () => {
  const f = await ready();
  await at(11000, f);
  await error(f);
  await at(100, f, { finish: "unknown" });
  assert.deepEqual(recovered(f), []);
  await at(8000, f); // 66.7%, still inside the advisory hysteresis band.
  assert.deepEqual(recovered(f), []);
  await at(100, f);
  await error(f);
  assert.deepEqual(incidents(f), [1, 1]);
  assert.deepEqual(f.of("compaction.exhausted").map(entry => entry.incidentsInSession), [1, 2]);
  assert.deepEqual(recovered(f).map(entry => entry.contextRecovery), ["ESTIMATED"]);
});

test("RC1-04: host failure classification requires exact source shapes", async () => {
  const f = await fixture();
  const truncated = "Compaction did not run: the summary was cut off at the output limit. Retry with /compact. If it keeps failing, start a new session to continue.";
  const failure = overflow(EXHAUSTED);
  await f.event("session.error", { ...failure, error: { ...failure.error, data: { message: EXHAUSTED, responseBody: "provider body" } } });
  await f.event("session.error", overflow(EXHAUSTED + " additional provider text"));
  await f.event("session.error", { sessionID: SID, error: { name: "APIError", data: { message: truncated, isRetryable: true } } });
  assert.deepEqual(incidents(f), []);
  assert.deepEqual(f.of("context.overflow.detected").map(e => e.type), ["context_overflow", "context_overflow"]);
  assert.deepEqual(f.of("compaction.failed").map(e => e.type), ["compaction_summary_failed"]);
});

test("RC2-1: an older low estimate published before a newer incident cannot clear it", async () => {
  const f = await ready();
  await at(11000, f);
  const low = envelope("message.updated", assistant({ input: 100 }));
  await error(f);
  await f.deliver(low);
  await error(f);
  assert.deepEqual(recovered(f), []);
  assert.deepEqual(incidents(f), [1, 2]);
});

test("RC2-1: a historical distinct exhaustion is counted without reopening a recovered episode", async () => {
  const f = await ready();
  await at(11000, f);
  await error(f);
  const delayed = envelope("session.error", overflow(EXHAUSTED));
  await at(100, f);
  await f.deliver(delayed);
  assert.deepEqual(incidents(f), [1, 0]);
  assert.equal(f.of("compaction.exhausted").at(-1).incidentsInSession, 2);
});

test("RC2-2: distinct identical errors count; replay of the first ID stays deduplicated after new activity", async () => {
  const f = await fixture();
  const first = envelope("session.error", overflow(EXHAUSTED));
  await f.deliver(first);
  await f.deliver(first);
  assert.deepEqual(incidents(f), [1]);
  await error(f);
  assert.deepEqual(incidents(f), [1, 2]);
  await f.event("message.updated", user());
  await cycle(f);
  await f.deliver(first);
  assert.deepEqual(incidents(f), [1, 2]);
});

test("RC2-2: incident identity is isolated across interleaved sessions", async () => {
  const f = await fixture();
  const other = session(2);
  const a = envelope("session.error", overflow(EXHAUSTED));
  const b = envelope("session.error", overflow(EXHAUSTED, other), { id: a.event.id });
  await Promise.all([a, b, a, b].map(value => f.deliver(value)));
  assert.deepEqual(f.of("compaction.exhausted").map(e => [e.sessionID, e.incidentsInSession]), [[SID, 1], [other, 1]]);
});

for (const id of [undefined, "evt_invalid_identity"]) {
  test(`RC2-2: ${id ? "invalid" : "missing"} event ID reports an uncounted exhaustion once`, async () => {
    const f = await ready();
    await at(11000, f);
    await error(f);
    for (let i = 0; i < 2; i++) await f.event("session.error", overflow(EXHAUSTED), { id });
    await at(100, f);
    assert.deepEqual(incidents(f), [1]);
    assert.equal(f.of("compaction.exhaustion.identity.unknown").length, 1);
    assert.deepEqual(recovered(f), []);
  });
}

test("RC2-2: stable identity deduplicates even if its publication clock is ambiguous", async () => {
  const f = await fixture();
  const future = tick() + 100; // Synthetic arrival before the generating process's wall clock.
  const a = envelope("session.error", overflow(EXHAUSTED), { id: generatedID("evt", future) });
  const b = envelope("session.error", overflow(EXHAUSTED), { id: generatedID("evt", future, 2) });
  await f.deliver(a);
  await f.deliver(b);
  await f.deliver(a);
  assert.deepEqual(incidents(f), [1, 2]);
  assert.equal(f.of("compaction.exhaustion.identity.unknown").length, 0);
});

test("RC2-2: history holds 64 IDs per session and explicitly forgets the oldest", async () => {
  const f = await fixture();
  const first = envelope("session.error", overflow(EXHAUSTED));
  await f.deliver(first);
  for (let i = 0; i < 63; i++) await error(f);
  await f.deliver(first);
  assert.equal(incidents(f).length, 64);
  await error(f);
  await f.deliver(first);
  assert.equal(incidents(f).length, 66);
});

test("RC2-2: separate terminal events after a successful compaction remain separate incidents", async () => {
  const f = await fixture();
  const prior = envelope("session.error", overflow(EXHAUSTED));
  await f.deliver(prior);
  await cycle(f);
  await error(f);
  await f.deliver(prior);
  assert.deepEqual(incidents(f), [1, 2]);
});

test("RC2-3: stale assistant publications cannot replace newer pressure or previous usage", async () => {
  const f = await ready();
  const low = assistant({ input: 100 });
  const old = envelope("message.updated", low);
  await at(11000, f);
  await f.deliver(old);
  await f.event("message.updated", low); // Old message explicitly republished in a fresh envelope.
  await f.start();
  assert.equal(f.of("compaction.started").at(-1).previousResponseUsage.input, 11000);
  assert.equal(f.of("context.usage.decreased").length, 0);
});

test("RC2-3: a delayed prior-model reply and request limits cannot overwrite a newer turn", async () => {
  const f = await ready();
  const early = assistant({ input: 100 });
  const nextUser = user().info;
  const customModel = { id: "new/model", providerID: "new-provider" };
  await f.hooks["chat.params"](params({ context: 30000, output: 2000 }, customModel, nextUser), {});
  const next = { parentID: nextUser.id, modelID: customModel.id, providerID: customModel.providerID };
  await at(24000, f, next);
  await f.hooks["chat.params"](params({ context: 10000, output: 2000 }, customModel), {});
  await f.event("message.updated", early);
  await at(28000, f, next);
  assert.equal(f.of("context.model.changed").length, 0);
  assert.equal(f.of("context.usage.over.threshold").at(-1).compactionThreshold, 28000);
});

test("RC2-3: conflicting same-turn request snapshots leave budget unknown", async () => {
  const f = await ready();
  const config = params({ context: 9000, output: 2000 });
  await f.hooks["chat.params"](config, {});
  await at(6500, f);
  assert.equal(f.of("context.pressure.unknown").at(-1)?.reason, "model_limit_ambiguous");
  assert.equal(f.of("context.usage.critical").length, 0);
});

test("RC2-3: an overlapping compaction start leaves an old completion unassociated", async () => {
  const f = await ready();
  await f.start();
  const delayed = envelope("session.compacted", { sessionID: SID });
  await f.start();
  await f.deliver(delayed);
  await at(200, f);
  assert.deepEqual(f.of("compaction.completed.event").map(e => e.cycle), [null]);
  assert.deepEqual(f.of("compaction.next.response.usage"), []);
});

test("RC2-3: duplicate completion does not close the next cycle", async () => {
  const f = await ready();
  await f.start();
  const completed = envelope("session.compacted", { sessionID: SID });
  await f.deliver(completed);
  await f.start();
  await f.deliver(completed);
  await f.event("session.idle", { sessionID: SID });
  assert.deepEqual(f.of("compaction.completed.event").map(e => e.cycle), [1]);
  assert.deepEqual(f.of("compaction.idle.without.observed.completion").map(e => e.cycle), [2]);
});

test("RC2-3: unknown start or ordering cannot link a completion or consume a response", async () => {
  const f = await ready();
  await f.event("session.compacted", { sessionID: SID });
  await f.start();
  await f.event("session.compacted", { sessionID: SID }, { id: undefined });
  await f.event("session.compacted", { sessionID: SID });
  await f.event("message.updated", assistant({ input: 100 }), { id: undefined });
  await at(100, f);
  assert.deepEqual(f.of("compaction.completed.event").map(e => e.cycle), [null, null, null]);
  assert.deepEqual(f.of("compaction.next.response.usage"), []);
  assert.equal(f.of("context.pressure.unknown")[0].reason, "message_order_unavailable");
});

test("RC2-3: compaction associations remain session-isolated under interleaving", async () => {
  const f = await ready();
  const other = session(2);
  await Promise.all([f.start(), f.start(other)]);
  await f.event("session.compacted", { sessionID: other });
  await f.event("session.idle", { sessionID: SID });
  assert.deepEqual(f.of("compaction.completed.event").map(e => e.sessionID), [other]);
  assert.deepEqual(f.of("compaction.idle.without.observed.completion").map(e => e.sessionID), [SID]);
});

test("RC2-3: deleted sessions reject delayed messages and lifecycle events while retained", async () => {
  const f = await ready();
  await f.start();
  const delayed = [envelope("message.updated", assistant({ input: 10000 })), envelope("session.compacted", { sessionID: SID }), envelope("session.error", overflow(EXHAUSTED))];
  await f.event("session.deleted", { sessionID: SID, info: { id: SID } });
  const before = f.logs.length;
  await Promise.all(delayed.map(value => f.deliver(value)));
  assert.equal(f.logs.length, before);
});

test("RC2-3: publication ordering works across the Kilo ID clock wrap", async () => {
  const f = await ready();
  const wrap = (Math.floor(tick() / (2 ** 36)) + 1) * (2 ** 36);
  const old = envelope("message.updated", assistant({ input: 100 }, {}, wrap - 2), { at: wrap - 1 });
  const newer = envelope("message.updated", assistant({ input: 11000 }, {}, wrap + 1), { at: wrap + 2 });
  await f.deliver(newer, wrap + 2);
  await f.deliver(old, wrap + 3);
  await f.start(SID, { context: [] }, wrap + 4);
  assert.equal(f.of("compaction.started").at(-1).previousResponseUsage.input, 11000);
});

test("RC2-3: session deletion history is bounded and releases diagnostic state", async () => {
  const f = await fixture();
  await error(f);
  await f.event("session.deleted", { sessionID: SID });
  for (let i = 2; i <= 128; i++) await f.event("session.deleted", { sessionID: session(i) });
  await error(f);
  assert.deepEqual(incidents(f), [1]);
  await f.event("session.deleted", { sessionID: session(129) });
  await error(f);
  assert.deepEqual(incidents(f), [1, 1]);
});

test("RC2-3: only eight turn snapshots are retained per session", async () => {
  const f = await ready();
  for (let i = 0; i < 8; i++) await f.hooks["chat.params"](params(undefined, {}, user().info), {});
  await at(11000, f);
  assert.equal(f.of("context.pressure.unknown").at(-1)?.reason, "model_limit_not_observed");
});

test("RC1-04: raw pressure gates threshold crossings and disabled automation remains advisory", async () => {
  const f = await ready();
  await f.hooks.config({ compaction: { auto: false, threshold_percent: 50 } });
  await at(7999, f);
  assert.deepEqual(f.of("context.usage.over.threshold"), []);
  await at(8000, f);
  const [threshold] = f.of("context.usage.over.threshold");
  assert.equal(threshold.autoCompactionEnabled, false);
  assert.equal(threshold.thresholdKind, "preflight_economic");
  assert.equal(threshold.estimate, "ESTIMATED");
});

test("RC1-05: a stalled logger has 32 outstanding calls and reports compounded drops", async () => {
  let release;
  let calls = 0;
  let extra;
  const pending = new Promise(resolve => { release = resolve; });
  const f = await fixture(async ({ body }) => { calls++; extra = body.extra; await pending; });
  for (let i = 0; i < 100; i++) await f.start();
  assert.equal(calls, 32);
  release();
  await new Promise(resolve => setImmediate(resolve));
  await f.start();
  assert.equal(calls, 33);
  assert.equal(extra.droppedLogs, 69);
});

test("RC1-08: identifiers internal to the host do not reach diagnostic logs", async () => {
  const f = await ready();
  const ticket = envelope("session.error", overflow(EXHAUSTED));
  await f.deliver(ticket);
  const reply = assistant({ input: 11000 });
  await f.event("message.updated", reply);
  await f.event("session.error", overflow(EXHAUSTED, "notAHostSessionCANARY"));
  const output = JSON.stringify(f.logs);
  assert.ok(output.includes(SID));
  for (const value of [ticket.event.id, reply.info.id, reply.info.modelID, "notAHostSessionCANARY"]) assert.equal(output.includes(value), false);
});

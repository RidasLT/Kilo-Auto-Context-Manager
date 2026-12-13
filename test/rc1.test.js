import assert from "node:assert/strict";
import test from "node:test";

import { assistant, at, cycle, envelope, EXHAUSTED, fixture, overflow, params, pluginURL, ready, session, SID, TOO_LARGE, user } from "./kilo-fixtures.mjs";

// ── C-1: real message and model structures ──
test("C1: real assistant message with real model limits yields an estimated warning", async () => {
  const f = await ready();
  await at(9900, f);
  assert.deepEqual(f.of("context.usage.warning"), [{
    version: "0.2.0", sessionID: SID, percent: 82.5, estimatedTokens: 9900, compactionThreshold: 12000,
    estimate: "ESTIMATED", source: "previous_response", level: "warning", autoCompactionEnabled: true, thresholdKind: "post_step_safety"
  }]);
});

test("C1: without observed limits the pressure is UNKNOWN, reported once", async () => {
  const f = await fixture();
  await at(9900, f);
  await at(9900, f);
  assert.deepEqual(f.of("context.pressure.unknown"), [{ version: "0.2.0", sessionID: SID, reason: "model_limit_not_observed" }]);
  assert.equal(f.of("context.usage.warning").length, 0);
});

test("C1: untracked, malformed and prompt-less data stay UNKNOWN", async () => {
  for (const [limit, tokens, reason] of [
    [{ context: 0, output: 4000 }, { input: 100 }, "model_limit_untracked"],
    [{ context: "16000", output: 4000 }, { input: 100 }, "model_limit_not_observed"],
    [{ context: 3000, output: 4000 }, { input: 100 }, "capacity_not_positive"],
    [undefined, { output: 7500 }, "usage_unavailable"]
  ]) {
    const f = await ready(limit);
    await f.event("message.updated", assistant(tokens));
    assert.deepEqual(f.of("context.pressure.unknown").map(e => e.reason), [reason]);
    assert.equal(f.names().some(n => n.startsWith("context.usage")), false);
  }
});

test("C1: a model switch resets pressure and uses the new model's own limits", async () => {
  const f = await ready();
  await at(11000, f);
  await f.hooks["chat.params"](params({ context: 200000, output: 4000 }, { id: "big", providerID: "p2" }), {});
  await f.event("message.updated", assistant({ input: 11000 }, { modelID: "big", providerID: "p2" }));
  assert.deepEqual(f.of("context.model.changed"), [{ version: "0.2.0", sessionID: SID, reset: true }]);
  assert.equal(f.of("context.usage.critical").length, 1);
  assert.equal(f.of("context.usage.decreased").length, 0);
});

test("C1: a small title-model request does not replace the session model's limits", async () => {
  const f = await ready();
  await f.hooks["chat.params"](params({ context: 200000, output: 4000 }, { id: "small-title" }), {});
  await at(9900, f);
  assert.equal(f.of("context.usage.warning")[0].compactionThreshold, 12000);
});

test("capacity follows Kilo's input limit, reserved and threshold_percent settings", async () => {
  for (const [cfg, limit, threshold] of [
    [{}, { context: 200000, input: 100000, output: 64000 }, 80000],
    [{ compaction: { reserved: 1000 } }, { context: 200000, input: 100000, output: 8000 }, 99000],
    [{ compaction: { threshold_percent: 50 } }, { context: 100000, output: 8000 }, 50000]
  ]) {
    const f = await fixture();
    const frozen = structuredClone(cfg);
    await f.hooks.config(cfg);
    assert.deepEqual(cfg, frozen);
    await f.hooks["chat.params"](params(limit), {});
    await at(threshold, f);
    assert.equal(f.of("context.usage.critical")[0].compactionThreshold, threshold);
  }
});

test("chat.params never changes request parameters", async () => {
  const f = await fixture();
  const output = Object.freeze({ temperature: 0.5, maxOutputTokens: 10, options: Object.freeze({}) });
  await f.hooks["chat.params"](params(), output);
  assert.deepEqual(f.logs, []);
});

// ── H-1 / H-3: token accounting ──
test("H1: disjoint cache, output and reasoning fields are included once", async () => {
  const f = await ready();
  await f.event("message.updated", assistant({ input: 500, output: 300, reasoning: 200, total: 10000, cache: { read: 8900, write: 100 } }));
  assert.equal(f.of("context.usage.warning")[0].estimatedTokens, 10000);
});

test("summary, compaction, errored and incomplete messages never drive pressure", async () => {
  const f = await ready();
  for (const extra of [{ summary: true }, { agent: "compaction" }, { mode: "compaction" }, { error: { name: "APIError", data: {} } }, { time: { created: 1 } }]) {
    await f.event("message.updated", assistant({ input: 11900 }, extra));
  }
  assert.deepEqual(f.logs, []);
});

// ── H-4: hysteresis and deduplication ──
test("H4: oscillation around a threshold warns once", async () => {
  const f = await ready();
  for (const t of [10200, 9500, 9700, 9500, 9700]) await at(t, f);
  assert.deepEqual(f.names(), ["context.usage.warning"]);
});

test("H4: falling emits one decrease per level and re-arms below the band", async () => {
  const f = await ready();
  for (const t of [11000, 10400, 9000, 8900, 7800, 7000, 8500]) await at(t, f);
  assert.deepEqual(f.logs.map(l => [l.message, l.extra.level]), [
    ["context.usage.critical", "critical"],
    ["context.usage.decreased", "warning"],
    ["context.usage.decreased", "advisory"],
    ["context.usage.decreased", null],
    ["context.usage.warning", "advisory"]
  ]);
});

test("H4: over-threshold is reported once per crossing", async () => {
  const f = await ready();
  for (const t of [12600, 12600, 11900, 12600, 6000, 12600]) await at(t, f);
  assert.equal(f.of("context.usage.over.threshold").length, 2);
});

// ── C-2: real error structure ──
test("C2: the reported exhaustion error is classified from name and data.message", async () => {
  const f = await fixture();
  await f.event("session.error", overflow(EXHAUSTED));
  assert.deepEqual(f.of("context.overflow.detected"), [{ version: "0.2.0", sessionID: SID, type: "compaction_exhausted", terminal: true, cycle: null }]);
  assert.deepEqual(f.of("compaction.exhausted"), [{ version: "0.2.0", sessionID: SID, hostReportedAttempts: 3, observedCompactionCycles: 0, incidentsInSession: 1, incidentsSinceProgress: 1 }]);
});

test("C2: terminal and possibly recoverable overflows are distinguished", async () => {
  for (const [message, type, terminal, failed] of [
    ["Input exceeds context window of this model", "context_overflow", "unknown", 0],
    [TOO_LARGE, "compaction_input_too_large", true, 1]
  ]) {
    const f = await fixture();
    await f.event("session.error", overflow(message));
    assert.deepEqual(f.of("context.overflow.detected").map(e => [e.type, e.terminal]), [[type, terminal]]);
    assert.equal(f.of("compaction.failed").length, failed);
  }
  const off = await fixture();
  await off.hooks.config({ compaction: { auto: false } });
  await off.event("session.error", overflow("prompt is too long"));
  assert.equal(off.of("context.overflow.detected")[0].terminal, true);
});

test("C2: empty-summary APIError is a compaction failure", async () => {
  const f = await fixture();
  await f.event("session.error", { sessionID: SID, error: { name: "APIError", data: { isRetryable: true, message: "Compaction did not run: the model returned an empty summary. Retry with /compact. If it keeps failing, start a new session to continue." } } });
  assert.deepEqual(f.of("compaction.failed").map(e => e.type), ["compaction_summary_failed"]);
});

test("C2: missing or malformed fields never throw or invent a classification", async () => {
  const f = await fixture();
  for (const error of [undefined, null, 1, "ContextOverflowError", [], {}, { data: { message: EXHAUSTED } }, { name: 5 },
    { message: EXHAUSTED }, { code: "ContextOverflowError" }, Object.create(null), { get name() { throw new Error("x"); } }]) {
    await f.event("session.error", { sessionID: SID, error });
  }
  await f.event("session.error", { error: overflow(EXHAUSTED).error });
  await f.hooks.event({});
  await f.hooks.event(undefined);
  assert.deepEqual(f.logs, []);
  for (const data of [undefined, {}, { message: 7 }]) {
    const g = await fixture();
    await g.event("session.error", { sessionID: SID, error: { name: "ContextOverflowError", data } });
    assert.equal(g.of("context.overflow.detected")[0].type, "context_overflow");
    assert.equal(g.of("compaction.exhausted").length, 0);
  }
});

test("C2: auth, rate-limit, network and unrelated failures are not classified", async () => {
  const f = await fixture();
  for (const error of [
    { name: "ProviderAuthError", data: { providerID: "p", message: "context limit" } },
    { name: "APIError", data: { statusCode: 429, message: "rate limit: maximum context", isRetryable: true } },
    { name: "APIError", data: { message: "fetch failed", isRetryable: true } },
    { name: "MessageAbortedError", data: { message: "aborted" } },
    { name: "UnknownError", data: { message: "Compaction exhausted" } }
  ]) await f.event("session.error", { sessionID: SID, error });
  assert.deepEqual(f.logs, []);
});

// ── C-3: incidents from observable events ──
test("C3: three successful cycles then one terminal error is one exhaustion incident", async () => {
  const f = await fixture();
  for (let i = 0; i < 3; i++) await cycle(f);
  await f.event("session.error", overflow(EXHAUSTED));
  assert.deepEqual(f.of("compaction.exhausted").map(e => [e.hostReportedAttempts, e.observedCompactionCycles, e.incidentsInSession]), [[3, 3, 1]]);
  assert.equal(f.of("compaction.exhaustion.repeated").length, 0);
  assert.equal(f.of("compaction.related.session.error").length, 1);
});

test("C3: duplicate terminal errors count once", async () => {
  const f = await fixture();
  const terminal = envelope("session.error", overflow(EXHAUSTED));
  for (let i = 0; i < 3; i++) await f.deliver(terminal);
  assert.equal(f.of("compaction.exhausted").length, 1);
  assert.equal(f.of("compaction.exhaustion.repeated").length, 0);
});

test("C3: a second turn that exhausts again is a repeated incident", async () => {
  const f = await fixture();
  await f.event("message.updated", user());
  await f.event("session.error", overflow(EXHAUSTED));
  await f.event("message.updated", user());
  await cycle(f);
  await f.event("session.error", overflow(EXHAUSTED));
  assert.deepEqual(f.of("compaction.exhaustion.repeated").map(e => e.incidentsInSession), [2]);
});

test("C3: compaction alone cannot clear incidents; comparable lower estimated pressure can", async () => {
  const f = await ready();
  await at(11000, f);
  await f.event("session.error", overflow(EXHAUSTED));
  await cycle(f);
  await f.event("session.error", overflow(EXHAUSTED));
  assert.deepEqual(f.of("compaction.exhaustion.repeated").map(e => e.incidentsSinceProgress), [2]);
  await at(100, f);
  assert.deepEqual(f.of("compaction.exhaustion.progress.observed").map(e => e.clearedIncidents), [2]);
  await f.event("session.error", overflow(EXHAUSTED));
  const last = f.of("compaction.exhausted").at(-1);
  assert.deepEqual([last.incidentsInSession, last.incidentsSinceProgress], [3, 1]);
  assert.equal(f.of("compaction.exhaustion.repeated").length, 2);
});

test("C3: a response still under pressure is not progress", async () => {
  const f = await ready();
  await f.event("session.error", overflow(EXHAUSTED));
  await at(11000, f);
  await f.event("session.error", overflow(EXHAUSTED));
  assert.equal(f.of("compaction.exhaustion.progress.observed").length, 0);
  assert.equal(f.of("compaction.exhausted").at(-1).incidentsSinceProgress, 2);
});

test("C3: re-published older messages are not treated as progress or a new turn", async () => {
  const f = await fixture();
  const oldUser = user(), oldReply = assistant({ input: 100 });
  const newUser = user();
  await f.event("message.updated", oldUser);
  await f.event("message.updated", oldReply);
  await f.event("message.updated", newUser);
  const terminal = envelope("session.error", overflow(EXHAUSTED));
  await f.deliver(terminal);
  await f.event("message.updated", oldReply);
  await f.event("message.updated", oldUser);
  await f.deliver(terminal);
  assert.equal(f.of("compaction.exhausted").length, 1);
  assert.equal(f.of("compaction.exhaustion.progress.observed").length, 0);
});

test("recoverable overflow followed by successful compaction is not a failure", async () => {
  const f = await fixture();
  await f.event("session.error", overflow("prompt is too long"));
  await cycle(f);
  await at(100, f);
  assert.equal(f.of("compaction.failed").length, 0);
  assert.equal(f.of("compaction.exhausted").length, 0);
  await f.event("session.error", overflow("prompt is too long"));
  assert.equal(f.of("context.overflow.detected").length, 2);
});

test("reordered and missing completion events make no recovery claim", async () => {
  const f = await fixture();
  await f.event("session.compacted", { sessionID: SID });
  assert.equal(f.logs.at(-1).extra.elapsedMs, null);
  await f.start();
  await f.event("session.idle", { sessionID: SID });
  assert.equal(f.logs.at(-1).message, "compaction.idle.without.observed.completion");
  assert.equal(f.names().some(n => n.includes("progress")), false);
});

test("compaction marker reports the host's overflow flag", async () => {
  const f = await fixture();
  await f.event("message.part.updated", { sessionID: SID, time: 1, part: { id: "prt_1", sessionID: SID, messageID: "msg_1", type: "compaction", auto: true, overflow: true } });
  assert.deepEqual(f.logs[0].extra, { version: "0.2.0", sessionID: SID, auto: true, overflow: true });
});

// ── State, robustness, safety ──
test("session deletion clears incidents; deleting an unknown session evicts nothing", async () => {
  const f = await fixture();
  await f.event("session.error", overflow(EXHAUSTED));
  await f.event("session.deleted", { sessionID: SID, info: { id: SID } });
  await f.event("session.error", overflow(EXHAUSTED));
  assert.deepEqual(f.of("compaction.exhausted").map(e => e.incidentsInSession), [1]);

  const g = await fixture();
  for (let i = 0; i < 128; i++) await g.start(session(i));
  await g.event("session.deleted", { sessionID: session(128) });
  await g.event("session.idle", { sessionID: session(129) });
  await g.event("session.error", { sessionID: session(130), error: { name: "UnknownError", data: {} } });
  await g.start(session(0));
  assert.equal(g.logs.at(-1).extra.cycle, 2);
});

test("concurrent sessions stay isolated when events are not awaited", async () => {
  const f = await fixture();
  await Promise.all([SID, session(2)].map(sessionID => f.event("session.error", overflow(EXHAUSTED, sessionID))));
  assert.deepEqual(f.of("compaction.exhausted").map(e => [e.sessionID, e.incidentsInSession]), [[SID, 1], [session(2), 1]]);
});

for (const [name, log] of [
  ["throwing", () => { throw new Error("down"); }],
  ["rejecting", async () => { throw new Error("down"); }],
  ["never-resolving", () => new Promise(() => {})]
]) {
  test(`a ${name} host logger never breaks or stalls a hook`, { timeout: 2000 }, async () => {
    const f = await fixture(log);
    const output = { context: [] };
    await f.hooks["experimental.session.compacting"]({ sessionID: SID }, output);
    await f.event("session.error", overflow(EXHAUSTED));
    assert.equal(output.context.length, 1);
  });
}

test("recovery guidance is the fixed v0.1.0 text for any window size", async () => {
  const texts = [];
  for (const context of [8192, 200000]) {
    const f = await ready({ context, output: 2000 });
    await at(100, f);
    const output = { context: ["existing"], prompt: "host" };
    await f.hooks["experimental.session.compacting"]({ sessionID: SID }, output);
    assert.equal(output.prompt, "host");
    texts.push(output.context[1]);
  }
  assert.equal(texts[0], texts[1]);
  assert.ok(texts[0].includes("OVERNIGHT_TASKS.md"));
});

test("no conversation, path, credential, model name or raw error text reaches the log", async () => {
  const CANARY = "CANARY9f3a";
  const f = await ready({ context: 16000, output: 4000 });
  await f.hooks.config({ compaction: {}, provider: { x: { options: { apiKey: CANARY } } } });
  await f.hooks["chat.params"]({ ...params(), provider: { key: CANARY }, message: { text: CANARY } }, {});
  await f.event("message.updated", assistant({ input: 11900 }, { path: { cwd: CANARY, root: CANARY }, system: CANARY }));
  await f.hooks["chat.params"](params(undefined, { id: CANARY, providerID: CANARY }), {});
  await f.event("message.updated", assistant({ input: 100 }, { modelID: CANARY, providerID: CANARY }));
  await f.hooks["experimental.session.compacting"]({ sessionID: SID, extra: CANARY }, { context: [CANARY] });
  await f.event("session.error", overflow(`${EXHAUSTED} ${CANARY}`));
  await f.event("session.error", { sessionID: SID, error: { name: "APIError", data: { message: CANARY, responseBody: CANARY, responseHeaders: { authorization: CANARY } } } });
  await f.event("message.part.updated", { part: { id: "prt_1", sessionID: SID, type: "compaction", auto: true, text: CANARY } });
  assert.ok(f.logs.length > 4);
  assert.equal(JSON.stringify(f.logs).includes(CANARY), false);
});

test("source has no imports and uses the host client only for logging", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(pluginURL, "utf8");
  assert.doesNotMatch(source, /^\s*import\s|\bimport\(|\brequire\(|\bfetch\(|\bprocess\.|\bset(Timeout|Interval)\b|\beval\(/m);
  assert.deepEqual(source.match(/client\.[\w.]+/g), ["client.app.log"]);
});

import assert from "node:assert/strict";
import test from "node:test";
import plugin from "../kilo-auto-context-manager.js";

async function fixture() {
  const logs = [];
  const hooks = await plugin.server({
    client: { app: { log: async ({ body }) => logs.push(body) } }
  });
  const event = (type, properties) => hooks.event({ event: { type, properties } });
  return { logs, hooks, event };
}

function response(sessionID, overrides = {}) {
  return {
    info: {
      sessionID,
      role: "assistant",
      time: { completed: 1 },
      tokens: { input: 15, output: 4, reasoning: 0, cache: { read: 2, write: 1 } },
      ...overrides
    }
  };
}

test("initializes the documented server plugin and logs its version", async () => {
  const { logs } = await fixture();
  assert.equal(plugin.id, "kilo-auto-context-manager");
  assert.deepEqual(logs, [{
    service: plugin.id,
    level: "info",
    message: "plugin.loaded",
    extra: { version: "0.1.0" }
  }]);
});

test("appends recovery instructions without overriding other compaction context", async () => {
  const { hooks, logs } = await fixture();
  const output = { context: ["existing context"], prompt: "host prompt" };
  await hooks["experimental.session.compacting"]({ sessionID: "session_a" }, output);
  assert.equal(output.prompt, "host prompt");
  assert.equal(output.context.length, 2);
  assert.equal(output.context[0], "existing context");
  for (const term of ["STOP", "explicitly authorized", "read-only", "actual test results", "OVERNIGHT_TASKS.md"]) {
    assert.ok(output.context[1].includes(term));
  }
  assert.deepEqual(logs.at(-1).extra, {
    version: "0.1.0", sessionID: "session_a", cycle: 1, previousResponseUsage: null
  });
});

test("observes native auto-continue without changing the hook output", async () => {
  const { hooks, logs } = await fixture();
  const output = Object.freeze({ enabled: false });
  await hooks["experimental.compaction.autocontinue"]({ sessionID: "session_a", overflow: true }, output);
  assert.deepEqual(logs.at(-1), {
    service: plugin.id,
    level: "info",
    message: "compaction.autocontinue.observed",
    extra: { version: "0.1.0", sessionID: "session_a", enabledAtHook: false, overflow: true }
  });
});

test("deduplicates markers and excludes marker IDs and private payload fields from logs", async () => {
  const { event, logs } = await fixture();
  const part = { type: "compaction", sessionID: "session_a", id: "part_a", auto: false, text: "synthetic payload" };
  await event("message.part.updated", { part });
  await event("message.part.updated", { part });
  assert.equal(logs.length, 2);
  assert.equal(logs[1].message, "compaction.request.observed");
  assert.deepEqual(logs[1].extra, { version: "0.1.0", sessionID: "session_a", auto: false });
});

test("tracks previous and first post-compaction eligible usage per session", async () => {
  const { hooks, event, logs } = await fixture();
  await event("message.updated", response("session_a"));
  await hooks["experimental.session.compacting"]({ sessionID: "session_a" }, { context: [] });
  assert.deepEqual(logs.at(-1).extra.previousResponseUsage, {
    input: 15, output: 4, reasoning: 0, cacheRead: 2, cacheWrite: 1
  });
  await event("session.compacted", { sessionID: "session_a" });
  assert.equal(logs.at(-1).message, "compaction.completed.event");
  assert.equal(logs.at(-1).extra.cycle, 1);
  assert.equal(typeof logs.at(-1).extra.elapsedMs, "number");
  await event("message.updated", response("session_b"));
  for (const override of [
    { summary: true }, { agent: "compaction" }, { error: {} }, { time: {} }, { role: "user" },
    { tokens: { input: -1, output: Infinity } }
  ]) {
    await event("message.updated", response("session_a", override));
  }
  assert.equal(logs.length, 3);
  await event("message.updated", response("session_a", { tokens: { input: 9, output: "invalid", cache: { read: 0 } } }));
  assert.equal(logs.at(-1).message, "compaction.next.response.usage");
  assert.deepEqual(logs.at(-1).extra.responseUsage, {
    input: 9, output: null, reasoning: null, cacheRead: 0, cacheWrite: null
  });
  await event("message.updated", response("session_a"));
  assert.equal(logs.length, 4);
});

test("warns during pending cycles and resets session state on deletion", async () => {
  const { hooks, event, logs } = await fixture();
  const session = { sessionID: "session_a" };
  await event("session.error", session);
  await hooks["experimental.session.compacting"](session, { context: [] });
  await event("session.idle", session);
  await event("session.error", { ...session, error: { message: "synthetic detail" } });
  assert.deepEqual(logs.slice(2).map(({ level, message }) => [level, message]), [
    ["warn", "compaction.idle.without.observed.completion"],
    ["warn", "compaction.related.session.error"]
  ]);
  assert.deepEqual(logs.at(-1).extra, {
    version: "0.1.0", sessionID: "session_a", cycle: 1, pending: true
  });
  await event("session.deleted", session);
  await event("session.idle", session);
  assert.equal(logs.length, 4);
  await hooks["experimental.session.compacting"](session, { context: [] });
  assert.equal(logs.at(-1).extra.cycle, 1);
});

test("ignores malformed session IDs while tolerating missing context and failed logging", async () => {
  let attempts = 0;
  const hooks = await plugin.server({
    client: { app: { log: async () => { attempts++; throw new Error("mock logger unavailable"); } } }
  });
  await hooks.event({ event: { type: "session.compacted", properties: { sessionID: "invalid id" } } });
  await hooks["experimental.session.compacting"]({ sessionID: "session_a" }, {});
  assert.equal(attempts, 2);
});

test("bounds in-memory session state", async () => {
  const { hooks, logs } = await fixture();
  for (let index = 0; index <= 128; index++) {
    await hooks["experimental.session.compacting"]({ sessionID: `session_${index}` }, { context: [] });
  }
  await hooks["experimental.session.compacting"]({ sessionID: "session_128" }, { context: [] });
  assert.equal(logs.at(-1).extra.cycle, 2);
  await hooks["experimental.session.compacting"]({ sessionID: "session_0" }, { context: [] });
  assert.equal(logs.at(-1).extra.cycle, 1);
});

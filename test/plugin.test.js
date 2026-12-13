import assert from "node:assert/strict";
import test from "node:test";
import { assistant, fixture as setup, plugin, session, SID } from "./kilo-fixtures.mjs";

const fixture = () => setup(undefined, { keepLoad: true });

function response(sessionID, overrides = {}) {
  return assistant({ input: 15, output: 4, reasoning: 0, cache: { read: 2, write: 1 } }, { sessionID, ...overrides });
}

test("initializes the documented server plugin and logs its version", async () => {
  const { logs } = await fixture();
  assert.equal(plugin.id, "kilo-auto-context-manager");
  assert.deepEqual(logs, [{
    service: plugin.id,
    level: "info",
    message: "plugin.loaded",
    extra: { version: "0.2.0" }
  }]);
});

test("appends recovery instructions without overriding other compaction context", async () => {
  const { start, logs } = await fixture();
  const output = { context: ["existing context"], prompt: "host prompt" };
  await start(SID, output);
  assert.equal(output.prompt, "host prompt");
  assert.equal(output.context.length, 2);
  assert.equal(output.context[0], "existing context");
  for (const term of ["STOP", "explicitly authorized", "read-only", "actual test results", "OVERNIGHT_TASKS.md"]) {
    assert.ok(output.context[1].includes(term));
  }
  assert.deepEqual(logs.at(-1).extra, {
    version: "0.2.0", sessionID: SID, cycle: 1, previousResponseUsage: null
  });
});

test("observes native auto-continue without changing the hook output", async () => {
  const { hooks, logs } = await fixture();
  const output = Object.freeze({ enabled: false });
  await hooks["experimental.compaction.autocontinue"]({ sessionID: SID, overflow: true }, output);
  assert.deepEqual(logs.at(-1), {
    service: plugin.id,
    level: "info",
    message: "compaction.autocontinue.observed",
    extra: { version: "0.2.0", sessionID: SID, enabledAtHook: false, overflow: true }
  });
});

test("deduplicates markers and excludes marker IDs and private payload fields from logs", async () => {
  const { event, logs } = await fixture();
  const part = { type: "compaction", sessionID: SID, id: "prt_a", auto: false, text: "synthetic payload" };
  await event("message.part.updated", { part });
  await event("message.part.updated", { part });
  assert.equal(logs.length, 2);
  assert.equal(logs[1].message, "compaction.request.observed");
  assert.deepEqual(logs[1].extra, { version: "0.2.0", sessionID: SID, auto: false });
});

test("tracks previous and first post-compaction eligible usage per session", async () => {
  const { start, event, logs, of } = await fixture();
  await event("message.updated", response(SID));
  await start();
  assert.deepEqual(logs.at(-1).extra.previousResponseUsage, {
    input: 15, output: 4, reasoning: 0, cacheRead: 2, cacheWrite: 1
  });
  await event("session.compacted", { sessionID: SID });
  assert.equal(logs.at(-1).message, "compaction.completed.event");
  assert.equal(logs.at(-1).extra.cycle, 1);
  assert.equal(typeof logs.at(-1).extra.elapsedMs, "number");
  await event("message.updated", response(session(2)));
  for (const override of [
    { summary: true }, { agent: "compaction" }, { error: {} }, { time: {} }, { role: "user" },
    { tokens: { input: -1, output: Infinity } }
  ]) {
    await event("message.updated", response(SID, override));
  }
  assert.equal(of("compaction.next.response.usage").length, 0);
  await event("message.updated", response(SID, { tokens: { input: 9, output: "invalid", cache: { read: 0 } } }));
  assert.equal(logs.at(-1).message, "compaction.next.response.usage");
  assert.deepEqual(logs.at(-1).extra.responseUsage, {
    input: 9, output: null, reasoning: null, cacheRead: 0, cacheWrite: null
  });
  await event("message.updated", response(SID));
  assert.equal(of("compaction.next.response.usage").length, 1);
});

test("warns during pending cycles and resets session state on deletion", async () => {
  const { start, event, logs } = await fixture();
  const session = { sessionID: SID };
  await event("session.error", session);
  await start();
  await event("session.error", { ...session, error: { message: "synthetic detail" } });
  await event("session.idle", session);
  assert.deepEqual(logs.slice(2).map(({ level, message }) => [level, message]), [
    ["warn", "compaction.related.session.error"],
    ["warn", "compaction.idle.without.observed.completion"]
  ]);
  assert.deepEqual(logs.at(-2).extra, {
    version: "0.2.0", sessionID: SID, cycle: 1, pending: true
  });
  await event("session.deleted", session);
  await event("session.idle", session);
  assert.equal(logs.length, 4);
  await start();
  assert.equal(logs.length, 4);
});

test("ignores malformed session IDs while tolerating missing context and failed logging", async () => {
  let attempts = 0;
  const hooks = await plugin.server({
    client: { app: { log: async () => { attempts++; throw new Error("mock logger unavailable"); } } }
  });
  await hooks.event({ event: { type: "session.compacted", properties: { sessionID: "invalid id" } } });
  await hooks["experimental.session.compacting"]({ sessionID: SID }, {});
  assert.equal(attempts, 2);
});

test("bounds in-memory session state", async () => {
  const { start, logs } = await fixture();
  for (let index = 0; index <= 128; index++) {
    await start(session(index));
  }
  await start(session(128));
  assert.equal(logs.at(-1).extra.cycle, 2);
  await start(session(0));
  assert.equal(logs.at(-1).extra.cycle, 1);
});

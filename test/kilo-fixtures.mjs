// Source-shaped Kilo v7.8.40 test data. Unused provider/session fields are omitted.
export const pluginURL = new URL(process.env.KACM_PLUGIN ?? "../kilo-auto-context-manager.js", import.meta.url);
export const { default: plugin } = await import(pluginURL);

// identifier.ts encodes time * 4096 + a counter in 12 hex digits, then 14 random characters.
// A deterministic suffix and virtual clock keep reordering tests reproducible.
const suffix = "MockSource0000";
let clock = 1_700_000_000_000;
export const tick = () => ++clock;
export const generatedID = (prefix, at, count = 1) => `${prefix}_${((BigInt(at) * 4096n + BigInt(count)) & 0xffffffffffffn).toString(16).padStart(12, "0")}${suffix}`;
export const session = (index = 1) => `ses_${(0xffffffffffff - index).toString(16).padStart(12, "0")}${suffix}`;
export const SID = session();
const providerID = "local-llama";
const modelID = "qwen/qwen3.6-35b.gguf";
const parentID = generatedID("msg", clock);

export function envelope(type, properties, options = {}) {
  const id = "id" in options ? options.id : generatedID("evt", options.at ?? tick());
  return { event: { id, type, properties } };
}

function atTime(at, run) {
  const original = Date.now;
  Date.now = () => at;
  try {
    return run();
  } finally {
    Date.now = original;
  }
}

export async function fixture(logger, { keepLoad = false } = {}) {
  const logs = [];
  const hooks = await plugin.server({ client: { app: { log: logger ?? (async ({ body }) => logs.push(body)) } } });
  if (!keepLoad) logs.length = 0;

  const deliver = (value, receivedAt = clock) => atTime(receivedAt, () => hooks.event(value));
  const event = (type, properties, options) => deliver(envelope(type, properties, options));
  const start = (sid = SID, output = { context: [] }, at = tick()) =>
    atTime(at, () => hooks["experimental.session.compacting"]({ sessionID: sid }, output));
  const names = () => logs.map(l => l.message);
  const of = name => logs.filter(l => l.message === name).map(l => l.extra);
  return { hooks, logs, deliver, event, start, names, of };
}

export function assistant(tokens = {}, extra = {}, created = tick()) {
  const sid = extra.sessionID ?? SID;
  return {
    sessionID: sid,
    info: {
      id: generatedID("msg", created), sessionID: sid, role: "assistant", time: { created, completed: created },
      parentID, modelID, providerID, mode: "code", agent: "code", path: { cwd: "/w", root: "/w" }, cost: 0, finish: "stop",
      tokens: { input: 0, output: 0, reasoning: 0, ...tokens, cache: { read: 0, write: 0, ...tokens.cache } },
      ...extra
    }
  };
}

export function user(id = generatedID("msg", tick()), sid = SID) {
  return { sessionID: sid, info: { id, sessionID: sid, role: "user", time: { created: tick() }, agent: "code", model: { providerID, modelID } } };
}

export const params = (limit = { context: 16000, output: 4000 }, model = {}, message = user(parentID).info) => ({
  sessionID: message.sessionID, agent: "code", model: { id: modelID, providerID, limit, ...model },
  provider: { source: "config", info: {}, options: {} }, message
});

export const overflow = (message, sessionID = SID) => ({ sessionID, error: { name: "ContextOverflowError", data: { message } } });
export const EXHAUSTED = "Compaction exhausted: context still exceeds model limits after 3 attempts. Start a new session to continue.";
export const TOO_LARGE = "Session too large to compact - context exceeds model limit even after stripping media. Start a new session to continue.";

export async function at(tokens, f, info) {
  await f.event("message.updated", assistant({ input: tokens }, info));
}

export async function ready(limit) {
  const f = await fixture();
  await f.hooks["chat.params"]?.(params(limit), {});
  return f;
}

export async function cycle(f) {
  await f.start();
  await f.event("session.compacted", { sessionID: SID });
}

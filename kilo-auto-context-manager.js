// Kilo Auto Context Manager v0.2.0 — observational, project-local.
// No shell execution, network requests, timers, or permission changes.
// Payload shapes follow Kilo Code v7.8.40. See docs/COMPATIBILITY_MATRIX.md.
const VERSION = "0.2.0";
const SERVICE = "kilo-auto-context-manager";
const RECOVERY = [
  "## Preserve the authorized task across compaction",
  "Retain the original objective, current mode, STOP requirement, scope and permissions, completed work, actual test results, blockers and exact next step.",
  "If the interrupted task is an explicitly authorized active multi-stage development task, after compaction read PROJECT_RULES.md, OVERNIGHT_TASKS.md and OVERNIGHT_PROGRESS.md if present. Verify the relevant files and resume the first safe unfinished task.",
  "Do not start new work merely because a task file exists. Do not switch an audit or read-only task into implementation. Do not override STOP, denials, or the owner's latest instruction.",
  "Do not treat a stage checkpoint as overall task completion. Before finalizing an active multi-stage task, check its task queue. Stop if complete, blocked or requested by the owner."
].join("\n");

const MAX_SESSIONS = 128;
const MAX_REQUESTS = 8;
const MAX_EVENT_IDS = 64;
const MAX_MARKER_IDS = 16;
const MAX_PENDING_LOGS = 32;
const ID_CLOCK_PERIOD = 2 ** 36;

// Mirrors of Kilo v7.8.40 constants (provider/transform.ts, session/overflow.ts).
const OUTPUT_TOKEN_MAX = 32_000;
const COMPACTION_BUFFER = 20_000;

// Pressure levels: enter at these percentages, leave 5 points lower.
const LEVELS = [null, "advisory", "warning", "critical"];
const ENTER = [0, 70, 80, 90];
const HYSTERESIS = 5;
const OBSERVED_EVENTS = new Set([
  "message.updated", "message.part.updated", "session.error", "session.compacted", "session.idle", "session.deleted"
]);

// Exact strings from kilocode/session/compaction-chunks.ts. Compared, never logged.
const SUMMARY_FAILURES = new Set([
  "Compaction did not run: the model returned an empty summary. Retry with /compact. If it keeps failing, start a new session to continue.",
  "Compaction did not run: the summary was cut off at the output limit. Retry with /compact. If it keeps failing, start a new session to continue."
]);
const EXHAUSTION = "Compaction exhausted: context still exceeds model limits after 3 attempts. Start a new session to continue.";
const OVERSIZED = new Set([
  "Conversation history too large to compact - exceeds model context limit. Start a new session to continue.",
  "Session too large to compact - context exceeds model limit even after stripping media. Start a new session to continue."
]);

function sessionID(value) {
  return typeof value === "string" && /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(value) ? value : null;
}

function messageID(value) {
  return typeof value === "string" && /^msg_[A-Za-z0-9_-]{1,156}$/.test(value) ? value : null;
}

// Only generated v7.8.40 evt_/msg_ IDs have this ascending time/counter prefix.
// The random suffix identifies deliveries but does not express their order.
function generated(value, prefix) {
  return typeof value === "string" && value.startsWith(prefix) && /^[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(value.slice(4)) ? value : null;
}

function order(id, reference = Date.now()) {
  if (id === null) return null;
  // Kilo keeps 48 bits of milliseconds * 4096 + counter. Resolve the wrap
  // around the current host clock (or the message's own creation timestamp).
  const encoded = Number.parseInt(id.slice(4, 16), 16);
  const truncated = Math.floor(encoded / 4096);
  const epoch = Math.round((reference - truncated) / ID_CLOCK_PERIOD);
  const issued = epoch * ID_CLOCK_PERIOD + truncated;
  if (issued < 0 || issued > reference) return null;
  return BigInt(issued) * 4096n + BigInt(encoded % 4096);
}

function milliseconds(stamp) {
  return Number(stamp / 4096n);
}

function time(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function number(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
function usage(info) {
  const t = info?.tokens;
  if (!t) return null;
  const result = { input: number(t.input), output: number(t.output), reasoning: number(t.reasoning), cacheRead: number(t.cache?.read), cacheWrite: number(t.cache?.write) };
  return Object.values(result).some(v => v !== null) ? result : null;
}

// Model identifiers are used only as in-memory lookup keys and are never logged.
function modelKey(providerID, modelID) {
  const ok = v => typeof v === "string" && v.length > 0 && v.length <= 256;
  return ok(providerID) && ok(modelID) ? JSON.stringify([providerID, modelID]) : null;
}

// Kilo's disjoint token fields, summed as KiloSessionOverflow.count does.
// This is the footprint of the previous response, not current occupancy.
function footprint(u) {
  if (!u || Object.values(u).some(v => v === null)) return null;
  if (u.input + u.cacheRead + u.cacheWrite === 0) return null;
  return u.input + u.output + u.reasoning + u.cacheRead + u.cacheWrite;
}

// The token count at which Kilo v7.8.40 would compact, from session/overflow.ts
// usable() and kilocode/session/overflow.ts limit(). The host's output-token
// override flag is not visible to plugins, so this remains an estimate.
function compactionCapacity(limit, config) {
  const maxOutput = Math.min(limit.output, OUTPUT_TOKEN_MAX) || OUTPUT_TOKEN_MAX;
  const reserved = config.reserved ?? Math.min(COMPACTION_BUFFER, maxOutput);
  const usable = limit.input
    ? Math.max(0, limit.input - reserved)
    : Math.max(0, limit.context - maxOutput);
  return config.thresholdPercent === null
    ? usable
    : Math.min(usable, Math.floor(limit.context * (config.thresholdPercent / 100)));
}

function nextLevel(percent, previous) {
  let level = previous;
  while (level > 0 && percent < ENTER[level] - HYSTERESIS) level--;
  while (level < LEVELS.length - 1 && percent >= ENTER[level + 1]) level++;
  return level;
}

// Classifies the v7.8.40 named-error shape { name, data: { message } }.
// Returns only allowlisted values; the message itself never leaves this function.
function classify(error) {
  const name = error?.name;
  const data = error?.data;
  const message = typeof data?.message === "string" ? data.message : "";
  if (name === "ContextOverflowError") {
    if (data?.responseBody === undefined) {
      if (message === EXHAUSTION) return { type: "compaction_exhausted", hostReportedAttempts: 3 };
      if (OVERSIZED.has(message)) return { type: "compaction_input_too_large" };
    }
    return { type: "context_overflow" };
  }
  if (name === "APIError" && data?.isRetryable === true && data.responseBody === undefined && SUMMARY_FAILURES.has(message)) {
    return { type: "compaction_summary_failed" };
  }
  return null;
}

async function server({ client }) {
  const sessions = new Map();
  const deleted = new Set();
  const config = { auto: true, reserved: null, thresholdPercent: null };
  let pendingLogs = 0;
  let droppedLogs = 0;

  function remember(map, key, value, max) {
    map.delete(key);
    if (map.size >= max) map.delete(map.keys().next().value);
    map.set(key, value);
    return value;
  }

  function first(set, key, max) {
    if (set.has(key)) return false;
    if (set.size >= max) set.delete(set.values().next().value);
    set.add(key);
    return true;
  }

  function state(sid) {
    return remember(sessions, sid, sessions.get(sid) ?? {
      requests: new Map(), eventIDs: new Set(), markerIDs: new Set(), unidentified: new Set(),
      latest: null, model: null, pressure: null, level: 0, over: false, unknown: null,
      cycle: 0, pending: null, completed: null, incidents: 0, sinceProgress: 0,
      exhaustion: null, recoveredAt: null
    }, MAX_SESSIONS);
  }

  // Bound host I/O independently of session state. No queue, wait or retry.
  async function log(message, extra = {}, level = "info") {
    if (pendingLogs >= MAX_PENDING_LOGS) {
      droppedLogs = Math.min(droppedLogs + 1, Number.MAX_SAFE_INTEGER);
      return;
    }
    const omitted = droppedLogs;
    droppedLogs = 0;
    pendingLogs++;
    try {
      await client.app.log({
        body: { service: SERVICE, level, message, extra: { version: VERSION, ...extra, ...(omitted ? { droppedLogs: omitted } : {}) } }
      });
    } catch {
      // Diagnostics must never break the host.
    } finally {
      pendingLogs--;
    }
  }

  function unknownPressure(sid, s, reason) {
    if (s.unknown === reason) return;
    s.unknown = reason;
    void log("context.pressure.unknown", { sessionID: sid, reason });
  }

  function resetPressure(s) {
    s.pressure = null;
    s.level = 0;
    s.over = false;
  }

  function unavailablePressure(sid, s, reason) {
    resetPressure(s);
    if (s.exhaustion) s.exhaustion.reference = null;
    unknownPressure(sid, s, reason);
    return null;
  }

  function pressure(sid, s, info, u) {
    const key = modelKey(info.providerID, info.modelID);
    if (s.model !== key) {
      if (s.model !== null && key !== null) void log("context.model.changed", { sessionID: sid, reset: true });
      s.model = key;
      s.unknown = null;
      resetPressure(s);
      if (s.exhaustion) s.exhaustion.reference = null;
    }

    const parent = messageID(info.parentID);
    const limit = key && parent ? s.requests.get(JSON.stringify([parent, key])) : undefined;
    if (limit === undefined) return unavailablePressure(sid, s, "model_limit_not_observed");
    if (limit === null) return unavailablePressure(sid, s, "model_limit_ambiguous");
    if (limit.context === 0) return unavailablePressure(sid, s, "model_limit_untracked");
    const capacity = compactionCapacity(limit, config);
    if (capacity <= 0) return unavailablePressure(sid, s, "capacity_not_positive");
    const tokens = footprint(u);
    if (tokens === null || !Number.isFinite(tokens)) return unavailablePressure(sid, s, "usage_unavailable");
    const percent = (tokens / capacity) * 100;
    if (!Number.isFinite(percent)) return unavailablePressure(sid, s, "capacity_not_positive");

    const budget = JSON.stringify([key, limit.context, limit.input, limit.output, config.reserved, config.thresholdPercent, config.auto]);
    if (s.pressure && s.pressure.budget !== budget) resetPressure(s);
    s.unknown = null;
    const previous = s.level;
    s.level = nextLevel(percent, previous);
    const crossed = percent >= 100 && !s.over;
    if (s.level !== previous || crossed) {
      const extra = {
        sessionID: sid, percent: Number(percent.toFixed(2)), estimatedTokens: tokens, compactionThreshold: capacity,
        estimate: "ESTIMATED", source: "previous_response", autoCompactionEnabled: config.auto,
        thresholdKind: config.thresholdPercent === null ? "post_step_safety" : "preflight_economic"
      };
      if (s.level > previous) {
        void log(s.level === 3 ? "context.usage.critical" : "context.usage.warning", { ...extra, level: LEVELS[s.level] }, "warn");
      } else if (s.level < previous) {
        void log("context.usage.decreased", { ...extra, level: LEVELS[s.level], previousLevel: LEVELS[previous] });
      }
      if (crossed) void log("context.usage.over.threshold", extra, "warn");
    }
    if (crossed) s.over = true;
    else if (percent < 100 - HYSTERESIS) s.over = false;
    s.pressure = { budget, percent };
    return s.pressure;
  }

  function afterBoundary(response, boundary) {
    const startedAfter = response.created > milliseconds(boundary)
      || (response.created === milliseconds(boundary) && response.createdOrder > boundary);
    return response.order > boundary && startedAfter;
  }

  function observeRecovery(sid, s, info, response, estimated) {
    const exhaustion = s.exhaustion;
    if (!exhaustion || exhaustion.order === null || !afterBoundary(response, exhaustion.order)) return;
    if (info.finish === "stop" && !exhaustion.reported) {
      exhaustion.reported = true;
      void log("compaction.exhaustion.response.observed", { sessionID: sid, pressure: estimated ? "ESTIMATED" : "UNKNOWN" });
    }
    if (!estimated) return;
    if (estimated.percent >= ENTER[1]) {
      exhaustion.reference = estimated;
      return;
    }
    if (info.finish !== "stop" || estimated.percent >= ENTER[1] - HYSTERESIS || exhaustion.reference?.budget !== estimated.budget) return;
    void log("compaction.exhaustion.progress.observed", {
      sessionID: sid, clearedIncidents: s.sinceProgress, contextRecovery: "ESTIMATED"
    });
    s.sinceProgress = 0;
    s.exhaustion = null;
    s.recoveredAt = response.createdOrder ?? BigInt(response.created) * 4096n;
  }

  function onMessage(sid, info, stamp) {
    if (info?.role !== "assistant" || info.summary || info.agent === "compaction" || info.mode === "compaction" || info.error) return;
    if (info.time?.completed === undefined) return;
    const s = state(sid);
    const id = messageID(info.id);
    const created = time(info.time.created);
    const completed = time(info.time.completed);
    if (id === null || stamp === null || created === null || completed === null || created > completed || completed > milliseconds(stamp)) {
      return unknownPressure(sid, s, "message_order_unavailable");
    }

    const generatedOrder = order(generated(id, "msg_"), created);
    const createdOrder = generatedOrder !== null && milliseconds(generatedOrder) === created ? generatedOrder : null;
    const latest = s.latest;
    if (latest && (id === latest.id || stamp <= latest.order || completed < latest.completed || created < latest.created
      || (created === latest.created && (createdOrder === null || latest.createdOrder === null || createdOrder <= latest.createdOrder)))) return;

    const tokens = usage(info);
    const response = { id, order: stamp, created, createdOrder, completed, tokens };
    s.latest = response;
    const estimated = pressure(sid, s, info, tokens);
    observeRecovery(sid, s, info, response, estimated);

    if (s.completed && tokens && afterBoundary(response, s.completed.order)) {
      void log("compaction.next.response.usage", { sessionID: sid, cycle: s.completed.cycle, responseUsage: tokens });
      s.completed = null;
    }
  }

  function incident(sid, s, found, stamp) {
    s.incidents = Math.min(s.incidents + 1, Number.MAX_SAFE_INTEGER);
    if (stamp === null || s.recoveredAt === null || stamp > s.recoveredAt) {
      s.sinceProgress = Math.min(s.sinceProgress + 1, Number.MAX_SAFE_INTEGER);
      if (stamp === null || !s.exhaustion || (s.exhaustion.order !== null && stamp > s.exhaustion.order)) {
        const high = stamp !== null && s.pressure?.percent >= ENTER[1] && s.latest.order < stamp;
        s.exhaustion = { order: stamp, reported: false, reference: high ? s.pressure : null };
      }
    }
    const extra = { sessionID: sid, hostReportedAttempts: found.hostReportedAttempts, observedCompactionCycles: s.cycle, incidentsInSession: s.incidents, incidentsSinceProgress: s.sinceProgress };
    void log("compaction.exhausted", extra, "error");
    if (s.incidents > 1) void log("compaction.exhaustion.repeated", extra, "error");
  }

  function onError(sid, error, eventID, stamp) {
    const found = classify(error);
    if (!found && !sessions.has(sid)) return;
    const s = state(sid);
    if (eventID !== null && !first(s.eventIDs, eventID, MAX_EVENT_IDS)) return;
    if (eventID === null && found) {
      if (found.type === "compaction_exhausted" && s.exhaustion) {
        s.exhaustion = { order: null, reported: false, reference: null };
      }
      if (!first(s.unidentified, found.type, 4)) return;
    }

    const pending = stamp !== null && s.pending && milliseconds(stamp) > s.pending.started;
    const completed = stamp !== null && s.completed && stamp > s.completed.order;
    const cycle = pending ? (s.pending.ambiguous ? null : s.pending.cycle) : completed ? s.completed.cycle : null;
    if (pending || completed) void log("compaction.related.session.error", { sessionID: sid, cycle, pending: Boolean(pending) }, "warn");
    if (!found) return;

    const { type } = found;
    if (type !== "compaction_summary_failed") {
      const terminal = type !== "context_overflow" || config.auto === false ? true : "unknown";
      void log("context.overflow.detected", { sessionID: sid, type, terminal, cycle }, "warn");
    }
    if (type === "compaction_input_too_large" || type === "compaction_summary_failed") {
      void log("compaction.failed", { sessionID: sid, type, cycle }, "warn");
    }
    if (type === "compaction_exhausted") {
      if (eventID !== null) return incident(sid, s, found, stamp);
      void log("compaction.exhaustion.identity.unknown", { sessionID: sid }, "warn");
    }
  }

  function onCompacted(sid, eventID, stamp) {
    const s = state(sid);
    if (eventID !== null && !first(s.eventIDs, eventID, MAX_EVENT_IDS)) return;
    const pending = s.pending;
    const eventTime = stamp === null ? null : milliseconds(stamp);
    if (pending && (eventTime === null || eventTime === pending.started)) pending.ambiguous = true;
    if (!pending || pending.ambiguous || eventTime === null || eventTime <= pending.started) {
      void log("compaction.completed.event", { sessionID: sid, cycle: null, elapsedMs: null });
      return;
    }
    s.pending = null;
    s.completed = { cycle: pending.cycle, order: stamp };
    void log("compaction.completed.event", { sessionID: sid, cycle: pending.cycle, elapsedMs: eventTime - pending.started });
  }

  function onEvent(event) {
    if (!OBSERVED_EVENTS.has(event?.type)) return;
    const p = event?.properties ?? {};
    const sid = sessionID(p.sessionID ?? p.info?.sessionID ?? p.part?.sessionID);
    if (!sid || deleted.has(sid)) return;

    if (event.type === "session.deleted") {
      if (p.info?.id !== undefined && p.info.id !== sid) return;
      sessions.delete(sid);
      first(deleted, sid, MAX_SESSIONS);
    } else if (event.type === "message.updated") {
      if (p.info?.sessionID === sid) onMessage(sid, p.info, order(generated(event.id, "evt_")));
    } else if (event.type === "message.part.updated" && p.part?.type === "compaction") {
      const marker = p.part.id;
      if (p.part.sessionID !== sid || typeof marker !== "string" || !/^prt_[A-Za-z0-9_-]{1,156}$/.test(marker)) return;
      if (!first(state(sid).markerIDs, marker, MAX_MARKER_IDS)) return;
      void log("compaction.request.observed", {
        sessionID: sid, auto: typeof p.part.auto === "boolean" ? p.part.auto : null,
        ...(typeof p.part.overflow === "boolean" ? { overflow: p.part.overflow } : {})
      });
    } else if (event.type === "session.compacted") {
      const eventID = generated(event.id, "evt_");
      onCompacted(sid, eventID, order(eventID));
    } else if (event.type === "session.error") {
      const eventID = generated(event.id, "evt_");
      onError(sid, p.error, eventID, order(eventID));
    } else if (event.type === "session.idle") {
      const s = sessions.get(sid);
      const stamp = order(generated(event.id, "evt_"));
      if (s?.pending && stamp !== null && milliseconds(stamp) > s.pending.started) {
        void log("compaction.idle.without.observed.completion", { sessionID: sid, cycle: s.pending.ambiguous ? null : s.pending.cycle }, "warn");
        s.pending = null;
      }
    }
  }

  const guard = fn => async (...args) => {
    try {
      fn(...args);
    } catch {
      // Malformed host data is ignored.
    }
  };

  void log("plugin.loaded");
  return {
    config: guard(cfg => {
      const c = cfg?.compaction;
      const percent = number(c?.threshold_percent);
      config.auto = c?.auto !== false;
      config.reserved = Number.isSafeInteger(c?.reserved) ? number(c.reserved) : null;
      config.thresholdPercent = percent > 0 && percent <= 100 ? percent : null;
    }),

    "chat.params": guard(input => {
      const sid = sessionID(input?.sessionID);
      const parent = messageID(input?.message?.id);
      const model = input?.model;
      const key = modelKey(model?.providerID, model?.id);
      if (!sid || deleted.has(sid) || !key || !parent || input.message.sessionID !== sid) return;
      const { requests } = state(sid);
      const request = JSON.stringify([parent, key]);
      const previous = requests.get(request);
      const context = number(model.limit?.context);
      const output = number(model.limit?.output);
      const inputLimit = number(model.limit?.input);
      if (context === null || output === null || (inputLimit === null && model.limit.input !== undefined)) {
        if (previous !== undefined) remember(requests, request, null, MAX_REQUESTS);
        return;
      }
      const limit = { context, output, input: inputLimit };
      const conflict = previous === null || (previous !== undefined
        && (context !== previous.context || output !== previous.output || inputLimit !== previous.input));
      remember(requests, request, conflict ? null : limit, MAX_REQUESTS);
    }),

    "experimental.session.compacting": guard((input, output) => {
      if (Array.isArray(output?.context)) output.context.push(RECOVERY);
      const sid = sessionID(input?.sessionID);
      if (!sid || deleted.has(sid)) return;
      const s = state(sid);
      s.cycle = Math.min(s.cycle + 1, Number.MAX_SAFE_INTEGER);
      s.pending = { cycle: s.cycle, started: Date.now(), ambiguous: s.pending !== null };
      s.completed = null;
      void log("compaction.started", { sessionID: sid, cycle: s.cycle, previousResponseUsage: s.latest?.tokens ?? null });
    }),

    "experimental.compaction.autocontinue": guard((input, output) => {
      const sid = sessionID(input?.sessionID);
      if (!sid || deleted.has(sid)) return;
      void log("compaction.autocontinue.observed", { sessionID: sid, enabledAtHook: typeof output?.enabled === "boolean" ? output.enabled : null, overflow: typeof input?.overflow === "boolean" ? input.overflow : null });
    }),

    event: guard(input => onEvent(input?.event))
  };
}

export default { id: SERVICE, server };

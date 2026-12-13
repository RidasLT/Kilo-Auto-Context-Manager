// Kilo Auto Context Manager v0.1.0 — observational, project-local.
// No shell execution, network requests, timers, or permission changes.
const VERSION = "0.1.0";
const SERVICE = "kilo-auto-context-manager";
const RECOVERY = [
  "## Preserve the authorized task across compaction",
  "Retain the original objective, current mode, STOP requirement, scope and permissions, completed work, actual test results, blockers and exact next step.",
  "If the interrupted task is an explicitly authorized active multi-stage development task, after compaction read PROJECT_RULES.md, OVERNIGHT_TASKS.md and OVERNIGHT_PROGRESS.md if present. Verify the relevant files and resume the first safe unfinished task.",
  "Do not start new work merely because a task file exists. Do not switch an audit or read-only task into implementation. Do not override STOP, denials, or the owner's latest instruction.",
  "Do not treat a stage checkpoint as overall task completion. Before finalizing an active multi-stage task, check its task queue. Stop if complete, blocked or requested by the owner."
].join("\n");

function id(value) {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,160}$/.test(value) ? value : null;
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

async function server({ client }) {
  const sessions = new Map();
  function state(sid) {
    if (!sessions.has(sid)) {
      if (sessions.size >= 128) sessions.delete(sessions.keys().next().value);
      sessions.set(sid, { latest: null, cycle: 0, pending: false, completed: false, marker: null });
    }
    return sessions.get(sid);
  }
  async function log(message, extra = {}, level = "info") {
    try {
      await client.app.log({ body: { service: SERVICE, level, message, extra: { version: VERSION, ...extra } } });
    } catch {
      // Diagnostics must not break the host or retry indefinitely.
    }
  }
  await log("plugin.loaded");
  return {
    "experimental.session.compacting": async (input, output) => {
      if (Array.isArray(output?.context)) output.context.push(RECOVERY);
      const sid = id(input?.sessionID);
      if (!sid) return;
      const s = state(sid);
      s.cycle++;
      s.pending = true;
      s.completed = false;
      s.started = Date.now();
      await log("compaction.started", { sessionID: sid, cycle: s.cycle, previousResponseUsage: s.latest });
    },
    "experimental.compaction.autocontinue": async (input, output) => {
      const sid = id(input?.sessionID);
      if (!sid) return;
      // Observe the decision at this hook only. Never force continuation.
      await log("compaction.autocontinue.observed", { sessionID: sid, enabledAtHook: typeof output?.enabled === "boolean" ? output.enabled : null, overflow: typeof input?.overflow === "boolean" ? input.overflow : null });
    },
    event: async ({ event }) => {
      const p = event?.properties ?? {};
      const sid = id(p.sessionID ?? p.info?.sessionID ?? p.part?.sessionID);
      if (!sid) return;
      const s = state(sid);
      if (event.type === "message.part.updated" && p.part?.type === "compaction") {
        const marker = id(p.part.id);
        if (marker && marker !== s.marker) {
          s.marker = marker;
          await log("compaction.request.observed", { sessionID: sid, auto: typeof p.part.auto === "boolean" ? p.part.auto : null });
        }
      } else if (event.type === "session.compacted") {
        s.pending = false;
        s.completed = true;
        await log("compaction.completed.event", { sessionID: sid, cycle: s.cycle || null, elapsedMs: s.started ? Date.now() - s.started : null });
      } else if (event.type === "message.updated") {
        const info = p.info;
        if (info?.role !== "assistant" || !info.time?.completed || info.summary || info.agent === "compaction" || info.error) return;
        const u = usage(info);
        if (!u) return;
        s.latest = u;
        if (s.completed) {
          s.completed = false;
          await log("compaction.next.response.usage", { sessionID: sid, cycle: s.cycle || null, responseUsage: u });
        }
      } else if (event.type === "session.error" && (s.pending || s.completed)) {
        await log("compaction.related.session.error", { sessionID: sid, cycle: s.cycle || null, pending: s.pending }, "warn");
      } else if (event.type === "session.idle" && s.pending) {
        await log("compaction.idle.without.observed.completion", { sessionID: sid, cycle: s.cycle }, "warn");
      } else if (event.type === "session.deleted") {
        sessions.delete(sid);
      }
    }
  };
}

export default { id: SERVICE, server };

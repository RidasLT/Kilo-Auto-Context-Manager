# Compatibility Matrix

## Kilo Code v7.8.40

Source: `Kilo-Org/kilocode`, tag `v7.8.40` (ref `c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56`). Paths are under `packages/`. Line numbers refer to that tag. **Native runtime: partially verified.** With the binary bundled in the Kilo 7.8.40 VS Code extension, plugin loading, `chat.params`, `message.updated`, `session.idle` and context pressure diagnostics were observed. Compaction hooks and events were not observed. The binary was not compared with the source.

| Item | Source | Shape and required fields | If missing |
| --- | --- | --- | --- |
| Plugin module | `opencode/src/plugin/shared.ts:283-327` | default export `{ id, server }`; `id` required for file plugins | not loaded |
| Hook declarations | `plugin/src/index.ts:226,227,249,307,318` | see rows below | n/a |
| Hook dispatch | `opencode/src/plugin/index.ts:254-307` | hooks awaited in order; `event` not awaited, filtered by directory | n/a |
| Event envelope and identity | `opencode/src/plugin/index.ts:265-271`, `core/src/event.ts:430-446`, `schema/src/event.ts:9-13` | `{ event: { id, type, properties } }`; default publications generate `evt_` IDs | classified errors can be reported once without counting an incident |
| `config` | `core/src/v1/config/config.ts:295-305` | optional `compaction.auto`, `threshold_percent`; `reserved` as read at `session/overflow.ts:16` | Kilo defaults |
| `chat.params` | `opencode/src/session/llm/request.ts:140-148` | `{ sessionID, agent, model, provider, message }` | pressure unknown |
| Model limit | `opencode/src/provider/provider.ts:1105-1109` | `limit.context`, `limit.output`; `input` optional | pressure unknown |
| Assistant message | `schema/src/v1/session.ts:499-531`, `opencode/src/session/processor.ts:918-926` | `id`, `parentID`, `role`, `time.created`, `modelID`, `providerID`, `mode`, `agent`, `tokens`; `time.completed`, `error`, `summary`, `finish` optional | ordered completion and usable token fields are needed for an estimate |
| Request match | `opencode/src/session/llm/request.ts:140-148`, `opencode/src/session/prompt.ts:1726-1739` | the standard assistant's `parentID` is the hook's user `message.id`; its provider and model match the model lookup | pressure unknown |
| User message | `schema/src/v1/session.ts:374` | `id`, `role`; `model` is an object | ignored |
| Token fields | `opencode/src/session/session.ts:420-464` | disjoint `input, output, reasoning, cache.read, cache.write` | pressure unknown |
| Per-step tokens | `opencode/src/session/processor.ts:721-722` | replaced, not accumulated | n/a |
| `message.updated` | `schema/src/v1/session.ts:644` | `{ sessionID, info }` | ignored |
| Compaction part | `schema/src/v1/session.ts:195-201,660` | `{ sessionID, part: { id, type, auto, overflow? }, time }` | ignored |
| `session.error` | `schema/src/v1/session.ts:699` | `{ sessionID?, error? }` | ignored |
| Named error | `core/src/util/error.ts:55-60` | `{ name, data }` | not classified |
| Exhaustion | `opencode/src/kilocode/session/prompt.ts:601-625`, `session/prompt.ts:1684-1697,1940-1950` | `ContextOverflowError`, one event after 3 compactions in a turn | n/a |
| Input too large | `opencode/src/session/compaction.ts:555-570` | `ContextOverflowError` | n/a |
| Recoverable overflow | `opencode/src/session/processor.ts:945-962` | `ContextOverflowError` published before compaction | n/a |
| Summary failure | `opencode/src/kilocode/session/compaction-chunks.ts:30-41`, `compaction.ts:737` | `APIError` with a fixed message | n/a |
| Threshold | `opencode/src/session/overflow.ts:11-21`, `kilocode/session/overflow.ts:89-98`, `provider/transform.ts:23,1796-1798` | see Context budget | n/a |
| `session.compacted` | `schema/src/session-compaction-event.ts:6-11`, `opencode/src/session/compaction.ts:789-795` | `{ sessionID }` with no cycle ID | `cycle` and `elapsedMs` remain `null` without an unambiguous observed start |
| `session.idle` (deprecated upstream) | `schema/src/session-status-event.ts:59-64` | `{ sessionID }` | no idle warning |
| `session.deleted` | `schema/src/v1/session.ts:635-642`, `opencode/src/session/session.ts:730-748` | `{ sessionID, info }` | without a delete event, the record follows bounded eviction |
| `compacting` hook | `opencode/src/session/compaction.ts:443-447` | input `{ sessionID }` only | n/a |
| `autocontinue` hook | `opencode/src/session/compaction.ts:663-670`, `plugin/src/index.ts:318-328` | input has `sessionID, overflow`; output `enabled` | logged as null |
| `client.app.log` | `sdk/js/src/gen/sdk.gen.ts:840-853`, `opencode/src/server/routes/instance/httpapi/handlers/control.ts:42-55` | `body.service, level, message, extra?`; the handler writes the message and extra annotations | failure ignored; use message and version to search the host log |

The [official plugin page](https://kilo.ai/docs/automate/extending/plugins) names these hooks and events but not their payloads, and says `experimental.` hooks may change between releases. Other Kilo versions were not checked.

## Differences from v0.1.0

The v0.1.0 recovery text and lifecycle event names remain available. Marker entries may have `overflow`; completion or related error entries may have a null cycle when no association can be made.

Two read-only hooks capture config and request limits. Logging is independent of hook completion and has bounded outstanding calls. Error and completion delivery are deduplicated by the retained event ID; the event ID stays in memory. [Kilo identifier implementation](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/schema/src/identifier.ts#L1-L30), [Plugin dispatch](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/plugin/index.ts#L254-L307)

## Task Completion Guard

The plugin never continues a session. No implementation of the separate guard was available, so integration is **not verified**.

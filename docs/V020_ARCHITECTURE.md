# v0.2.0 Architecture

One JavaScript file and no dependencies. The only external call is the Kilo client's `app.log`. The plugin appends fixed text to the existing compaction context, reads the final merged Kilo config and observes host decisions.

| Hook | Use | Host object changes |
| --- | --- | --- |
| `config` | Capture merged compaction settings | None |
| `chat.params` | Capture model limits for the session, user message, provider and model | None |
| `experimental.session.compacting` | Append recovery guidance and observe a start | Appends to `output.context` |
| `experimental.compaction.autocontinue` | Record the decision visible at the hook | None |
| `event` | Observe eligible assistant responses, errors and lifecycle | None |

## Causal evidence

Kilo generates `evt_` identities for default publications. The first 12 hexadecimal characters encode the low 48 bits of the millisecond clock times 4096 plus a counter. The remaining random characters participate in identity only. RC2 resolves the short clock around the current host time and validates that the result is plausible. The `msg_` generator also uses this format for generated messages; the assistant's source `time.created` and `time.completed` supply message timing. RC2 uses the `msg_` prefix solely to disambiguate generated assistants with the same creation millisecond. `ses_` IDs are descending and never compared for order. Imports, extreme clock skew, counter wrap within a millisecond, and history outside the nearest clock window can limit ordering. [ID generator](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/schema/src/identifier.ts#L1-L30), [Event publication](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/core/src/event.ts#L430-L446), [Assistant completion](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/session/processor.ts#L918-L926)

`chat.params` carries the user message and the active model. Assistant `parentID` identifies that same user message in the standard prompt path. A snapshot from a different turn cannot substitute for this one; conflicting limits within a turn leave pressure unknown. A completion envelope without a cycle ID is associated with the sole pending observed start only when it clearly postdates the start and no ambiguous overlap or completion intervened. The same rule limits when post-compaction response usage can consume the association. [Chat hook](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/session/llm/request.ts#L140-L148), [Assistant parent ID](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/session/prompt.ts#L1726-L1739), [Compaction event](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/schema/src/session-compaction-event.ts#L6-L11)

## State and logging

Each instance holds up to 128 active sessions using least recent activity eviction and 128 recently deleted session IDs. Each active session has eight request snapshots, 64 retained error or completion IDs, 16 marker IDs, at most four unidentified error types, one latest assistant response, two safe-integer incident counters, one pending compaction and one eligible completion marker. No persistent files or periodic timers are used.

Hooks update state synchronously. Up to 32 host logging calls may be outstanding. Additional log observations are dropped without a waiting queue; the next admitted entry includes `droppedLogs`. A logger failure is swallowed without retries. A permanently stuck logger can suppress further entries while host hooks continue. The host controls log retention and delivery order.

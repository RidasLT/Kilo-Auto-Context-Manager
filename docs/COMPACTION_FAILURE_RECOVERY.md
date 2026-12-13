# Compaction Failure Diagnostics

The plugin observes host events and appends fixed advisory recovery text during Kilo's compaction hook. Kilo controls compaction, retries and continuation.

## Classification

| Kilo event | Diagnostic type |
| --- | --- |
| `ContextOverflowError` with the exact v7.8.40 exhaustion text and no provider body | `compaction_exhausted`, terminal |
| `ContextOverflowError` with one of Kilo's exact oversized-history messages and no provider body | `compaction_input_too_large`, terminal |
| Other `ContextOverflowError` | `context_overflow`, terminal when automatic compaction is disabled for the active config, otherwise unknown |
| Retryable `APIError` with Kilo's exact empty or truncated summary text and no provider body | `compaction_summary_failed` |

Other errors may appear as generic events near a compaction. The plugin never writes the message or provider body. The host's exhaustion message reports three attempts within a turn. `observedCompactionCycles` counts seen compaction hook calls across the tracked session. [Exhaustion guard](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/kilocode/session/prompt.ts#L597-L625), [Overflow processing](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/session/processor.ts#L945-L962), [Summary errors](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/kilocode/session/compaction-chunks.ts#L30-L64)

## Incident identity and recovery evidence

- A retained generated `event.id` counts once in its own session. Distinct source publications with identical text count individually. Missing or invalid IDs allow one diagnostic per class during the tracked lifetime. Exhaustion with no trusted ID is flagged and uncounted. An exhaustion whose order is unknown prevents automatic clearance of the affected outstanding episode.
- `incidentsInSession` is the total during the retained session lifetime. It clears on deletion, eviction or restart. `incidentsSinceProgress` counts outstanding identified incidents. A distinct delayed publication ordered before the response that cleared an episode increments only the total. A delayed incident during or after that response remains outstanding.
- An assistant update with a completion timestamp can provide a token estimate. A later ordered response with `finish: "stop"` after an incident can additionally produce `compaction.exhaustion.response.observed`. This is evidence of operational progress, including when its pressure is unknown.
- To clear outstanding incidents, an ordered successful response must have started after the latest ordered exhaustion, and its raw estimate must be below 65% following a comparable estimate of at least 70%. Comparison requires the same provider, model, model limits and effective budget settings. A changed model, budget or unavailable estimate invalidates the comparison. The plugin reports `contextRecovery: "ESTIMATED"` when these conditions hold. The estimate concerns two previous-response footprints.
- Host `session.compacted` confirms that Kilo published a completion. It does not clear incidents. When a completion lacks an unambiguous observed start, `cycle` and `elapsedMs` are both `null`. Pending cycle state is limited to one start; overlapping starts invalidate attribution until a later ordered idle boundary or a new retained session.

## Limitations

The plugin retains up to 64 error or completion IDs per active session. Earlier replays can be counted once those IDs are evicted. Deletion removes active state and suppresses late events while a bounded deletion record remains. Temporary storage is empty after a restart. Timing relies on local v7.8.40 publications and a consistent wall clock. Lost events, changed host error text and independent process clocks can reduce available evidence.

When exhaustion appears, inspect the configured model limits and consider reducing large attachments or tool output before starting a new session. Kilo and its operator own the recovery actions.

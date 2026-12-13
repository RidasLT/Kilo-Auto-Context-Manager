# Context Budget Diagnostics

Entries estimate the previous response's footprint against a reference budget. A later user message, tool result or provider request can change the context. The plugin reads token counts and limits only.

## Inputs

| Value | Source |
| --- | --- |
| Model limits `context`, `input?`, `output` | `chat.params.model.limit` associated with the session, user message ID and provider/model |
| `auto`, `reserved`, `threshold_percent` | Kilo's merged config at plugin initialization |
| Previous provider usage | Completed assistant `message.updated.info.tokens`; `parentID` identifies the request's user message |

Conflicting snapshots for one request invalidate that snapshot. A provider/model switch or changed budget invalidates the previous measurement for comparisons. An older assistant update cannot reapply its model or usage.

## Calculation

```text
tokens    = input + output + reasoning + cache.read + cache.write
maxOutput = min(limit.output, 32000) || 32000
reserved  = compaction.reserved ?? min(20000, maxOutput)
usable    = limit.input ? max(0, limit.input - reserved) : max(0, limit.context - maxOutput)
reference = threshold_percent set ? min(usable, floor(context * threshold_percent / 100)) : usable
percent   = tokens / reference * 100
```

Kilo uses the post-step safety limit (`usable`) for its provider-reported usage check. Its optional economic preflight uses the percentage-capped limit and projects the outgoing request, including new messages and system/tool overhead. It skips economic preflight on tool continuations. RC2 labels the reference `post_step_safety` or `preflight_economic`. When `autoCompactionEnabled` is false, both host checks are disabled and the plugin's ratio is advisory. [Post-step safety](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/session/overflow.ts#L9-L36), [Economic preflight](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/kilocode/session/overflow.ts#L89-L155), [Call site](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/session/llm.ts#L182-L212)

Kilo normalizes the fields so input excludes cache and output excludes reasoning. Its post-step counter falls back to `tokens.total` when the five-field sum is zero. The plugin requires all five fields and a positive prompt-side count, consistent with the host's decision to reject a report without a prompt-side baseline before projection. The token counts describe the most recent reported request step. The Kilo runtime output maximum override is unavailable through these hooks. A provider's final request output cap can differ from the host's safety calculation and the plugin's estimate. [Usage normalization](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/session/session.ts#L420-L464), [Host count and baseline](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/kilocode/session/overflow.ts#L71-L87), [Output flag](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/effect/runtime-flags.ts#L67)

## Levels and unavailable estimates

| Level | Enter | Leave |
| --- | --- | --- |
| advisory | 70% | below 65% |
| warning | 80% | below 75% |
| critical | 90% | below 85% |

`context.usage.over.threshold` fires at 100% and re-arms below 95%. Comparisons use the raw ratio. The diagnostic percentage is rounded to at most two decimal places.

An estimate stays unknown when the matching limits are missing, conflicting or untracked, capacity is nonpositive, the response lacks a usable token report, or ordering metadata is missing. Unordered messages leave the last ordered observation in place. A newer ordered message with unknown pressure invalidates the recovery comparison and cannot clear an incident.

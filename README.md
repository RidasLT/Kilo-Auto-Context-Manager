# Kilo Auto Context Manager

Experimental project-local JavaScript plugin for Kilo Code. It adds task recovery guidance to Kilo's native compaction and writes diagnostic log entries about compaction, estimated context pressure and overflow errors. It only observes: it cannot prevent or repair a Kilo compaction failure.

Long coding sessions accumulate tool results, decisions, and partial work. When Kilo summarizes the conversation to free context, the next turn can lose track of the authorized objective, completed stages, or the next step. This plugin appends a fixed reminder to Kilo's compaction context asking the summary to retain those details, along with actual test results, blockers, permission boundaries, and STOP. For an explicitly authorized active multi-stage task, the reminder asks the agent to consult `PROJECT_RULES.md`, `OVERNIGHT_TASKS.md`, and `OVERNIGHT_PROGRESS.md` if they exist. The host and model handle the summary and any subsequent actions.

The owner reports successful automatic compaction in multiple local AI development projects without artificial three-second pauses. This is practical experience. Compaction, recovery, and continuation depend on the Kilo build, provider, model, session, and permissions.

## Releases

| Version | Status |
| --- | --- |
| [v0.1.0](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.1.0) | **Stable release.** The project is experimental; this is the version to use unless you want to help test. |
| [v0.2.0 RC2](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.2.0-rc.2) | **Experimental pre-release** (tag `v0.2.0-rc.2`) for public testing. |
| v0.2.0 | Future stable release. Not published. |

The RC2 plugin reports version `0.2.0` in `plugin.loaded` and in every log entry. The `rc.2` suffix exists only in the Git tag, release and ZIP name. To tell RC2 apart from a later stable 0.2.0, compare the SHA-256 of `kilo-auto-context-manager.js`:

```text
1bfd1bfa55c4fc615c19d8b45b98c7e968a192f23068b8accb6c01ef3fecc488
```

## New in v0.2.0 RC2

- **Context budget diagnostics** and **estimated context pressure warnings**, only when the model limits were observed. The estimate comes from the previous response and is labelled `ESTIMATED`.
- **`ContextOverflowError` classification**, including failed compaction summaries.
- **Compaction exhaustion diagnostics** and **repeated incident tracking** per session.
- **Event deduplication** and **delayed event protection**.
- **UNKNOWN state handling**: missing data is reported as unknown and does not clear incidents.
- **Bounded session storage** and **bounded asynchronous logging**.
- The **task recovery guidance** from v0.1.0, unchanged in purpose.

## Verification status

| Check | Result |
| --- | --- |
| Automated tests | 72 of 72 passed (mock host, Node 24) |
| Code audits | Independent audits of the candidates were completed; no CRITICAL or HIGH findings remain in RC2. They were performed with AI coding agents, not by a third-party human reviewer. |
| Native plugin loading | Verified with Kilo Code 7.8.40 |
| Native context pressure diagnostics | Verified with a local model and a deliberately very low threshold |
| Native automatic compaction and recovery after it | **Not verified** |
| Overall native compatibility gate (G12) | **PARTIAL** |

One native test attempt made no response progress for 60 seconds and was stopped; the cause was not determined. Compatibility with other Kilo versions and model providers is not guaranteed. The plugin detects compaction failures that Kilo reports; it does not guarantee to prevent or repair them, and it does not fix the upstream Kilo `ContextOverflowError` behavior.

### Known limitations (LOW severity)

- After an overflow, Kilo can publish a response with all-zero token counts. The plugin may then show a zero previous-response footprint and repeat a pressure warning.
- One exhaustion event without a usable ID stops incident counts from clearing for the rest of that session.
- The `droppedLogs` count can be lost if the log call carrying it fails.
- Three internal safeguards have no direct automated test.
- After a model change, estimates from the new model can clear an incident that happened on the previous model.

## Help test RC2

If you see `ContextOverflowError`, "compaction exhausted after multiple attempts", lost task context after compaction, or context pressure problems with smaller models, please [open an issue](https://github.com/RidasLT/Kilo-Auto-Context-Manager/issues) with:

- Kilo Code version
- Model and provider
- Configured context size
- Whether compaction was automatic or manual
- Sanitized diagnostic events
- Steps to reproduce

Do not send credentials, raw conversations or private source code.

## Install and verify

See [Installation](INSTALL.md) for installation, upgrade, rollback, verification and removal.

## Diagnostic events

The plugin sends entries to Kilo's logging API with service `kilo-auto-context-manager`. Search for the event message and `version` in the backend log. All events except `plugin.loaded` carry the Kilo `sessionID`. After a logging burst, the next admitted entry can carry `droppedLogs`, the number of observations omitted while the client was busy.

### Compaction lifecycle

| Event | Additional fields and meaning |
| --- | --- |
| `plugin.loaded` | The plugin initialized. |
| `compaction.request.observed` | `auto`, and `overflow` when Kilo supplies it, from the compaction marker. |
| `compaction.started` | `cycle` (compaction hook calls seen for the session), `previousResponseUsage`. |
| `compaction.autocontinue.observed` | `enabledAtHook`, `overflow`. |
| `compaction.completed.event` | `cycle`, `elapsedMs`. Both fields are `null` when there is no unambiguous start. This event records a host completion. |
| `compaction.next.response.usage` | `cycle`, `responseUsage`. |
| `compaction.related.session.error` | `cycle`, `pending`: a session error around an observed cycle. |
| `compaction.idle.without.observed.completion` | `cycle`. Missing or reordered events can also cause this. |

### Estimated context pressure

| Event | Additional fields and meaning |
| --- | --- |
| `context.usage.warning` | Entered `advisory` (70%) or `warning` (80%). |
| `context.usage.critical` | Entered `critical` (90%). |
| `context.usage.decreased` | `level`, `previousLevel`. A level is left 5 points below its entry value. |
| `context.usage.over.threshold` | The estimate reached 100% of the compaction threshold; once per crossing. |
| `context.pressure.unknown` | `reason`: `model_limit_not_observed`, `model_limit_ambiguous`, `model_limit_untracked`, `capacity_not_positive`, `usage_unavailable` or `message_order_unavailable`. |
| `context.model.changed` | `reset: true`. Model names are not logged. |

Level events carry `percent`, `estimatedTokens`, `compactionThreshold`, `estimate: "ESTIMATED"`, `source: "previous_response"`, `autoCompactionEnabled` and `thresholdKind`. With automatic compaction disabled, the ratio remains an advisory estimate against a reference budget. See [Context budget](docs/CONTEXT_BUDGET.md).

### Errors

| Event | Additional fields and meaning |
| --- | --- |
| `context.overflow.detected` | `type` (`context_overflow`, `compaction_exhausted`, `compaction_input_too_large`), `terminal` (`true` or `"unknown"`), `cycle`. |
| `compaction.exhausted` | `hostReportedAttempts` (the number in Kilo's message, not counted by the plugin), `observedCompactionCycles`, `incidentsInSession`, `incidentsSinceProgress`. |
| `compaction.exhaustion.repeated` | Same fields, from the second incident in a session. |
| `compaction.exhaustion.identity.unknown` | An exhaustion publication lacked a usable event ID. It is uncounted. |
| `compaction.exhaustion.response.observed` | A later assistant response finished successfully. `pressure` is `ESTIMATED` or `UNKNOWN`. |
| `compaction.exhaustion.progress.observed` | `clearedIncidents`, `contextRecovery: "ESTIMATED"`. A newer successful response fell below 65% following an estimate of at least 70% for the same provider, model and budget. Unknown estimates leave incident counts open. |
| `compaction.failed` | `type` (`compaction_input_too_large`, `compaction_summary_failed`), `cycle`. |

Usage fields are `input`, `output`, `reasoning`, `cacheRead` and `cacheWrite`, as supplied by Kilo. In Kilo v7.8.40 they do not overlap. They describe one response, not current context occupancy or tokens saved.

## Privacy, permissions, and limitations

- The fields in the diagnostics table are the plugin's complete application-level log payload, together with the service, level, event name, and plugin version. Kilo controls storage and may attach its own log metadata. Treat session IDs as sensitive correlation identifiers and redact them before sharing excerpts. Entries are built from fixed field lists; error messages, model names, paths and conversation text are never copied into them.
- Each plugin instance retains up to 128 active session records and separately remembers up to 128 deleted session IDs. Per active session it retains at most eight request limit snapshots, 64 error or completion event IDs, and 16 marker IDs. Event, message and marker IDs stay in memory. Only default Kilo-generated session IDs are eligible for logging.
- The plugin uses Kilo's verified event envelope and response timestamps to reject stale updates. Associations with insufficient timing evidence are reported as unknown. Eviction and restart end the retained deduplication history. See [Compaction failure diagnostics](docs/COMPACTION_FAILURE_RECOVERY.md).
- The plugin appends fixed text to Kilo's compaction context. It reads diagnostic fields including identifiers, timestamps, usage counts, limits, compaction settings and error classification fields. It checks for a provider error body without retaining or logging it and reads no project files or environment variables. Kilo's existing compaction flow can send the added text to the configured model provider.
- The plugin makes no independent network requests, invokes no shell, changes no permissions, and leaves Kilo's auto-continue decision to the host. STOP and the owner's current authorization remain authoritative. Prompt guidance is advisory and cannot enforce a STOP or sandbox.
- Native auto-compaction can run without this plugin. The plugin cannot force compaction, ensure uninterrupted execution, restart an inference server, or address every host compaction bug. Missing, reordered, or changed experimental events can affect measurements. Another plugin can replace Kilo's compaction prompt and prevent the appended context from being used.

## Report a problem

Include your Kilo version, platform, provider and model family if shareable, whether compaction was automatic or manual, steps to reproduce, and the event names you observed. Share a minimal sanitized excerpt, with session IDs, paths, and any private contents removed. Use [GitHub Issues](https://github.com/RidasLT/Kilo-Auto-Context-Manager/issues) for public reports or follow [SECURITY.md](SECURITY.md) for vulnerabilities.

## Run the tests

Use Node.js 20 or newer from the repository root. No dependency installation is needed. The tests are in the source repository, not in the release ZIP.

```text
npm test
npm run check
```

`npm test` uses Node's built-in runner and a mock Kilo log client. It includes eight v0.1.0 regression tests, 34 RC1 scenarios and 30 RC2 scenarios, with fixtures derived from Kilo v7.8.40 and synthetic edge cases. `npm run check` validates JavaScript syntax.

## Documentation

- [v0.2.0 Architecture](docs/V020_ARCHITECTURE.md) — System design and state
- [Context Budget Diagnostics](docs/CONTEXT_BUDGET.md) — Estimate method, thresholds, unknown states
- [Compaction Failure Recovery](docs/COMPACTION_FAILURE_RECOVERY.md) — Error classification, incidents
- [Compatibility Matrix](docs/COMPATIBILITY_MATRIX.md) — Kilo source references and v0.1.0 differences
- [Test Report](docs/TEST_REPORT.md) — Full test suite results

## License

[MIT](LICENSE)

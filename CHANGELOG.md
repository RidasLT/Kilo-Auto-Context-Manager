# Changelog

## 0.2.0 RC2 (experimental pre-release, tag `v0.2.0-rc.2`)

The plugin reports version `0.2.0`. A stable 0.2.0 has not been released. Verified natively with Kilo Code 7.8.40: plugin loading and context pressure diagnostics. Not verified: automatic compaction and recovery after it.

- Adds estimated context pressure from the previous response against a documented reference threshold, with 70/80/90% levels and 5-point hysteresis. Unknown inputs stay unknown, and the entries identify when automatic compaction is disabled.
- Adds read-only `config` and `chat.params` hooks to learn compaction settings and model limits.
- Adds classification of `ContextOverflowError` (overflow, exhaustion, input too large) and of failed compaction summaries.
- Adds bounded exhaustion incident counting by Kilo event identity. A successful response and estimated recovery have separate entries. Recovery requires a newer comparable pressure estimate.
- Handles delayed messages and reports unknown cycle association when completion timing is ambiguous. Host log calls run independently of the hooks, with a ceiling on outstanding calls.
- Preserves the v0.1.0 recovery guidance, host control of continuation and the existing lifecycle event names. Selected lifecycle fields can be `null` when attribution is unavailable.

## 0.1.0

- Initial experimental release of the project-local plugin.
- Adds fixed task recovery guidance to native Kilo compaction.
- Logs compaction events and available response token counts through Kilo.
- Includes manual installation instructions and dependency-free automated tests.

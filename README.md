# Kilo Auto Context Manager

<div align="center">

## 🚀 Newest version: v0.2.0 RC2 — Public Preview

<a href="https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/download/v0.2.0-rc.2/Kilo-Auto-Context-Manager-v0.2.0-rc.2.zip"><img src="https://img.shields.io/badge/%E2%AC%87_Download_ZIP-v0.2.0_RC2-2ea44f?style=for-the-badge" alt="Download ZIP (v0.2.0 RC2)" height="44"></a>

<a href="https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.2.0-rc.2"><img src="https://img.shields.io/badge/Latest_version-v0.2.0_RC2-orange?style=for-the-badge" alt="Latest version: v0.2.0 RC2"></a>
<a href="https://github.com/RidasLT/Kilo-Auto-Context-Manager/blob/v0.2.0-rc.2/INSTALL.md"><img src="https://img.shields.io/badge/Installation-Guide-0969da?style=for-the-badge" alt="Installation Guide"></a>
<a href="https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.2.0-rc.2"><img src="https://img.shields.io/badge/Release-Notes-8250df?style=for-the-badge" alt="Release Notes"></a>

**RC2 is an experimental public preview, not a stable release. InferSSD is not required.**

Previous version: [v0.1.0 release](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.1.0) · [v0.1.0 ZIP](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/download/v0.1.0/Kilo-Auto-Context-Manager-v0.1.0.zip)

</div>

- The plugin is designed for local and cloud-hosted models through Kilo Code.
- Provider-specific compatibility remains unverified unless documented.
- 72 automated tests passed (against a mocked host).
- Native context diagnostics have been verified (Kilo Code 7.8.40, one local model).
- Native automatic compaction and recovery remain **unverified**.
- The plugin does not fix upstream Kilo compaction bugs.

---

> The sections below, and the code on the `main` branch, describe the previous version, **v0.1.0**.

Experimental project-local JavaScript plugin for Kilo Code. It adds task recovery guidance to Kilo's native compaction and records a small set of diagnostics.

Long coding sessions accumulate tool results, decisions, and partial work. When Kilo summarizes the conversation to free context, the next turn can lose track of the authorized objective, completed stages, or the next step. This plugin appends a fixed reminder to Kilo's compaction context asking the summary to retain those details, along with actual test results, blockers, permission boundaries, and STOP. For an explicitly authorized active multi-stage task, the reminder asks the agent to consult `PROJECT_RULES.md`, `OVERNIGHT_TASKS.md`, and `OVERNIGHT_PROGRESS.md` if they exist. The host and model handle the summary and any subsequent actions.

The owner reports successful automatic compaction in multiple local AI development projects without artificial three-second pauses. This is practical experience. Compaction, recovery, and continuation depend on the Kilo build, provider, model, session, and permissions.

## Install and verify

See [Installation](INSTALL.md) for ZIP installation, Kilo settings, startup verification, troubleshooting, and removal.

The [Kilo plugin API](https://kilo.ai/docs/automate/extending/plugins) documents the relevant server hooks and project-local JavaScript plugin loading for the CLI and VS Code extension. The automated tests run against a mocked host. This release declares no natively tested Kilo version or provider compatibility range.

## Diagnostic events

Kilo receives the entries through its host logging API under service `kilo-auto-context-manager`. Each entry carries plugin `version`; all entries except startup can carry a validated Kilo `sessionID`.

| Event | Additional fields and meaning |
| --- | --- |
| `plugin.loaded` | The plugin initialized and attempted to record this startup entry. |
| `compaction.request.observed` | `auto` records the marker's automatic/manual flag when available. Markers are deduplicated against the latest marker for the session. |
| `compaction.started` | `cycle` is the per-session count of compaction hook calls. `previousResponseUsage` is the latest eligible assistant response's usage in memory, or null. |
| `compaction.autocontinue.observed` | `enabledAtHook` is the value at this hook, and `overflow` indicates context overflow when supplied. Either can be null. Later host decisions can differ. |
| `compaction.completed.event` | `cycle` may be null; `elapsedMs` is wall-clock time since the last recorded start for that session, or null if none was observed. |
| `compaction.next.response.usage` | `cycle` may be null. `responseUsage` describes the next eligible completed assistant response after the completion event. |
| `compaction.related.session.error` | Warning with `cycle` and `pending` for a session error observed during a pending cycle or while waiting for an eligible response after completion. Exception details are excluded. |
| `compaction.idle.without.observed.completion` | Warning with `cycle` when a session goes idle while a compaction is still marked pending. Missing or reordered events can produce this warning. |

Usage fields are `input`, `output`, `reasoning`, `cacheRead`, and `cacheWrite`. These are the nonnegative finite counts supplied by Kilo for a completed assistant response. An absent or invalid field is null. Cache accounting and field availability vary by provider. Compare responses only with that accounting in mind. These samples cannot establish the full context size, compaction-summary cost, or tokens saved. The usage observer excludes summaries, compaction-agent responses, and errored or incomplete assistant messages.

## Privacy, permissions, and limitations

- The fields in the diagnostics table are the plugin's complete application-level log payload, together with the service, level, event name, and plugin version. Kilo controls storage and may attach its own log metadata. Treat session IDs as sensitive correlation identifiers and redact them before sharing excerpts.
- The plugin retains diagnostic state for up to 128 sessions per plugin instance in memory. It uses an opaque compaction part ID internally for deduplication and excludes that ID from its log entries.
- The plugin appends fixed text to Kilo's compaction context. It does not read conversation contents, project files, or environment secrets. Kilo's existing compaction flow can send the added text to the configured model provider.
- The plugin makes no independent network requests, invokes no shell, changes no permissions, and leaves Kilo's auto-continue decision to the host. STOP and the owner's current authorization remain authoritative. Prompt guidance is advisory and cannot enforce a STOP or sandbox.
- Native auto-compaction can run without this plugin. The plugin cannot force compaction, ensure uninterrupted execution, restart an inference server, or address every host compaction bug. Missing, reordered, or changed experimental events can affect measurements. Another plugin can replace Kilo's compaction prompt and prevent the appended context from being used.

## Report a problem

Include your Kilo version, platform, provider and model family if shareable, whether compaction was automatic or manual, steps to reproduce, and the event names you observed. Share a minimal sanitized excerpt, with session IDs, paths, and any private contents removed. Use [GitHub Issues](https://github.com/RidasLT/Kilo-Auto-Context-Manager/issues) for public reports or follow [SECURITY.md](SECURITY.md) for vulnerabilities.

## Run the tests

Use Node.js 20 or newer from the repository root. No dependency installation is needed.

```text
npm test
npm run check
```

`npm test` uses Node's built-in runner and a mock Kilo log client. The suite checks recovery guidance, diagnostic fields, event filtering, session isolation and deletion, and failure handling. `npm run check` validates JavaScript syntax.

## License

[MIT](LICENSE)

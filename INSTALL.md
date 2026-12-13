# Install Kilo Auto Context Manager

## Which version

| Version | Use it for |
| --- | --- |
| **v0.1.0** (stable release) | Normal work |
| **v0.2.0 RC2** (pre-release `v0.2.0-rc.2`) | Experimental testing |
| v0.2.0 | Not published yet |

## Install

1. Download the ZIP and extract it:
   - RC2: `Kilo-Auto-Context-Manager-v0.2.0-rc.2.zip` from the [RC2 pre-release](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.2.0-rc.2).
   - Stable: `Kilo-Auto-Context-Manager-v0.1.0.zip` from the [v0.1.0 release](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.1.0).
2. Create `.kilo/plugin/` in your project root if needed.
3. Copy `kilo-auto-context-manager.js` into it.
4. Restart the Kilo session backend (CLI: exit and reopen from the project root; VS Code: **Developer: Reload Window**).

```text
Your project/
└── .kilo/
    └── plugin/
        └── kilo-auto-context-manager.js
```

## Avoid activating it twice

Keep exactly one active copy. Check that there is none in the legacy `.kilocode/plugin/` folder, in a global Kilo plugin folder, or listed again under `plugin` in a Kilo config file. Do not leave a renamed `.js` backup inside a plugin folder. See the [Kilo plugin documentation](https://kilo.ai/docs/automate/extending/plugins) for plugin locations. After a restart there should be one `plugin.loaded` entry per project backend.

## Upgrade from v0.1.0

1. Copy the installed `kilo-auto-context-manager.js` to a folder **outside** any plugin folder, for example `kilo-plugin-backup/`.
2. Overwrite the installed file with the RC2 file.
3. Restart the backend and check the version.

## Check the version

Search the Kilo backend log for `plugin.loaded`: it shows `version: "0.2.0"` for RC2 and `"0.1.0"` for the stable release. RC2 does not report the `rc.2` suffix. To confirm the exact file, compare its SHA-256 with `1bfd1bfa55c4fc615c19d8b45b98c7e968a192f23068b8accb6c01ef3fecc488`:

```powershell
Get-FileHash .kilo/plugin/kilo-auto-context-manager.js -Algorithm SHA256
```

```bash
sha256sum .kilo/plugin/kilo-auto-context-manager.js
```

## Find the diagnostic logs

The plugin writes to Kilo's own log; it creates no files. With the CLI, start from the project root with `kilo --print-logs --log-level DEBUG`. Search for the event names in the [event table](README.md#diagnostic-events). In VS Code, see [Kilo extension troubleshooting](https://kilo.ai/docs/getting-started/troubleshooting/troubleshooting-extension).

## Report a problem

Open an issue at https://github.com/RidasLT/Kilo-Auto-Context-Manager/issues with your Kilo version, model and provider, configured context size, whether compaction was automatic or manual, steps to reproduce, and sanitized diagnostic events. Remove session IDs and paths. Do not send credentials, raw conversations or private source code. Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Roll back to v0.1.0

1. Overwrite the installed file with your backup, or with the file from the [v0.1.0 release ZIP](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.1.0).
2. Restart the backend and confirm `plugin.loaded` shows `version: "0.1.0"`.

The plugin stores nothing on disk, so there is no data to migrate or clean up.

## Enable native automatic compaction

In the Kilo VS Code extension, open **Settings → Context** and enable automatic compaction. In the CLI or for shared project configuration, use the `compaction` key in your project-root `kilo.jsonc` or existing `kilo.json`. For a new file, the following is sufficient. If a config already exists, merge the `auto` setting into it and preserve the other settings.

```json
{
  "compaction": {
    "auto": true
  }
}
```

Kilo documents `compaction.auto` as enabled by default. The behavior and controls are described in [Kilo's context compaction documentation](https://github.com/Kilo-Org/kilocode/blob/main/packages/kilo-docs/pages/customize/context/context-condensing.md).

## Verify and troubleshoot

- Search the new Kilo backend log for message `plugin.loaded` and the expected `version` after restart. The v7.8.40 `/log` route may omit the request's `service` field from persisted entries. With the CLI installed, start it from the project root with `kilo --print-logs --log-level DEBUG` to print logs. Use host logging settings that include informational entries. [Kilo log handler](https://github.com/Kilo-Org/kilocode/blob/c0b44ac0b63b4c8354db3b36ac0ed19a552ccc56/packages/opencode/src/server/routes/instance/httpapi/handlers/control.ts#L42-L55), [Kilo extension troubleshooting](https://kilo.ai/docs/getting-started/troubleshooting/troubleshooting-extension)
- To exercise compaction deliberately, use a disposable session and run Kilo's `/compact` command where supported, or use the extension's compaction control. Check for `compaction.started` and `compaction.completed.event`. This is a manual check. Automatic compaction can be observed separately in a session that reaches the host threshold.
- If there is no load record, check the project root, file extension, duplicate copies, Kilo startup errors, and whether `KILO_PURE=1` disables external plugins. Older Kilo builds may lack the documented plugin loader or experimental hooks.
- If startup works but there are no compaction entries, check that the session compacted, that native auto-compaction is enabled for an automatic test, and that the Kilo build emits the relevant hooks and events.
- If usage is null or a warning appears without a visible failure, compare the observed event order with the [event table](README.md#diagnostic-events). Keep session identifiers and raw logs private.

## Uninstall

Remove `kilo-auto-context-manager.js` from the project plugin folder and restart Kilo. Kilo retains its own compaction preferences and controls the lifecycle of any previously written log entries.

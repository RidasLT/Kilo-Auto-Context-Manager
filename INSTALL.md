# Install Kilo Auto Context Manager

## Copy the plugin into one project

1. Download `Kilo-Auto-Context-Manager-v0.1.0.zip` from the [GitHub release](https://github.com/RidasLT/Kilo-Auto-Context-Manager/releases/tag/v0.1.0) and extract it. On Windows, right-click the ZIP and choose **Extract All**.
2. Open the folder you use as the project root in Kilo. In VS Code, use that same folder with **File → Open Folder**. Create a folder named `.kilo` there if needed, then a folder named `plugin` inside it. On macOS or Linux, show hidden files if you cannot see `.kilo`.
3. Copy `kilo-auto-context-manager.js` into the `plugin` folder. If you already have this plugin installed, keep a backup outside the plugin folder before replacing it. Leave only one active copy. On Windows, show file name extensions in Explorer to confirm the file ends in `.js`.
4. Restart the Kilo session backend so it reads the new plugin. In the CLI, exit and reopen Kilo from the project root. In VS Code, run **Developer: Reload Window** with the project open.

The result is the same on each platform.

```text
Your project/
└── .kilo/
    └── plugin/
        └── kilo-auto-context-manager.js
```

Kilo discovers the file at startup. The [Kilo plugin documentation](https://kilo.ai/docs/automate/extending/plugins) also lists the legacy `.kilocode/plugin/` location. Use one installation location.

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

- Search Kilo's backend logs for service `kilo-auto-context-manager` and message `plugin.loaded` after restart. With the CLI installed, start it from the project root with `kilo --print-logs --log-level DEBUG` to print logs. In VS Code, consult the [Kilo extension troubleshooting guide](https://kilo.ai/docs/getting-started/troubleshooting/troubleshooting-extension) to locate the Kilo logs. Use host logging settings that include informational entries.
- To exercise compaction deliberately, use a disposable session and run Kilo's `/compact` command where supported, or use the extension's compaction control. Check for `compaction.started` and `compaction.completed.event`. This is a manual check. Automatic compaction can be observed separately in a session that reaches the host threshold.
- If there is no load record, check the project root, file extension, duplicate copies, Kilo startup errors, and whether `KILO_PURE=1` disables external plugins. Older Kilo builds may lack the documented plugin loader or experimental hooks.
- If startup works but there are no compaction entries, check that the session compacted, that native auto-compaction is enabled for an automatic test, and that the Kilo build emits the relevant hooks and events.
- If usage is null or a warning appears without a visible failure, compare the observed event order with the [event table](README.md#diagnostic-events). Keep session identifiers and raw logs private.

## Uninstall

Remove `kilo-auto-context-manager.js` from the project plugin folder and restart Kilo. Kilo retains its own compaction preferences and controls the lifecycle of any previously written log entries.

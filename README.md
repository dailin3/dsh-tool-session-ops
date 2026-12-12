# dsh-tool-session-ops

Agent-facing **session management tools** for [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) (DSH). It registers two tools that any agent in the profile can call to manage *other* sessions through the official Host services — no direct file edits, no risky storage writes.

| Tool | What it does |
|---|---|
| `session_rename(session_id, title)` | Rename a session to a new title (`ctx.sessionController.rename`). |
| `session_archive(session_id, archived, stop_activity?)` | Archive or restore a session (`ctx.workspaceRegistry.archiveSession` / `unarchiveSession`). |

> The names and capabilities come from DSH's own Host APIs. Sessions in *other workspaces* are reachable too, subject to what the controller accepts.

## Install

Install it as a bundle into a DSH profile (Web/Desktop). The recommended, supported path is the profile's **plugin manager**, which installs the package *and* mounts the bundle's tool row for you:

- **Web GUI:** **Plugins** page → **Add plugin** → enter the published package name `dsh-tool-session-ops`.
- **Programmatically:** `plugin_manager` with `action: install_bundle` and `target: dsh-tool-session-ops`.

For a manual install, add the published package to the profile and mount its row in `cordis.patch.yml`:

```yaml
- insert:
    - id: tool-session-ops
      name: 'dsh-tool-session-ops'
```

After installing, start a **new session** — each session's tool set is fixed at creation, so the new tools appear there.

## Usage

Once installed, your agent gains the tools automatically. Typical model turns:

```
session_rename({ session_id: "session-abc", title: "Recap of Sept" })
session_archive({ session_id: "session-abc", archived: true })
session_archive({ session_id: "session-abc", archived: false })
```

- `session_rename` requires a nonblank `title`.
- `session_archive` with `archived: true` archives; `false` restores.
- `stop_activity: true` also stops the session's running work instead of refusing when archiving an active session.
- Renaming an already-archived session fails with `SESSION_OPS_ARCHIVED`.

## Implementation notes

- Uses only the official Host services injected into the plugin (`ctx.sessionController`, `ctx.workspaceRegistry`). It never reads or edits `$DSH_HOME/sessions` directly.
- Written as plain ESM JavaScript — no build step required.
- Requires the profile to already mount `@deepseek-ai/dsh-api-session-controller` and `@deepseek-ai/dsh-workspace` (the standard `dsh-web-app` bundle provides both).

## Development

```bash
# validate entry syntax + locale JSON
npm run prepublishOnly
```

See the DeepSeek Harness `official-plugins` skill or `docs/plugin-development.md` for how bundles are installed.

## License

MIT

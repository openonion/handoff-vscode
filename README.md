# Handoff — Session Handoff

Hand a Codex or Claude Code session to a teammate from VS Code, Cursor or Windsurf. Review the draft in your editor, confirm delivery, then check whether your teammate accepted it.

[Handoff website](https://handoff.openonion.ai) · [Handoff source and skill](https://github.com/openonion/handoff)

## Send a session

1. Install [ConnectOnion](https://pypi.org/project/connectonion/) on the machine running the extension. Check `co handoff --help` and configure your account with `co auth`. If the editor cannot find `co`, check its PATH and restart it. You can also install the optional agent skill with `npx skills add openonion/handoff`.
2. Open the trusted folder where you ran the session. From the Command Palette, choose **Handoff: Send session to teammate**. Enter a contact, email or agent address and a topic. In a multi-root workspace, choose the session folder.
3. Confirm **Create preview**. The CLI reads the session, may use a model and writes a local draft. This step does not deliver the handoff.
4. Review the recipient, messages, redactions and code in the read-only result. For long sessions the CLI may abbreviate the preview. Check the full draft at the path it prints and any code it lists before approving. If the draft changes, create a fresh preview.
5. With the preview active, run **Handoff: Confirm and send draft**. Check the command and choose **Send draft** to authorize delivery. Read the CLI result for delivery details. A closed preview, an unrecognized draft ID or a failed preview cannot authorize a send.

The extension delegates session selection, redaction, storage, authentication and delivery to the installed CLI. It stores no credentials or keys. Treat preview and delivery tabs as sensitive.

## Commands

Search for **Handoff** in the Command Palette. Each result shows its command on the first line. Use the editor toolbar or **Handoff: Copy command** to copy it. In a confirmation dialog, **Copy command** copies and exits without running anything. Running a copied command in a shell bypasses editor confirmation.

| Handoff action | Command |
| --- | --- |
| Send session to teammate | `co handoff send <recipient> "<topic>"` |
| Confirm and send draft | `co handoff send <recipient> --draft <id> --yes` |
| Status | `co handoff status <id>` or `co handoff status <id> --wait` |
| Withdraw | `co handoff withdraw <id>` |
| Load inbox | `co handoff inbox` |
| List CLI commands | `co commands` |

**Explorer → Recent Handoffs** shows up to 30 entries in memory for this editor session. Load the inbox to include incoming handoffs. Select a sent or incoming ID to check status. The CLI has no sent-history listing, so use **Status** with an older ID to bring it back. Sidebar summaries depend on CLI output formatting. The result tab shows the full command output. Withdrawal requires confirmation and disables pickup, but delivered mail remains in the recipient's mailbox.

## Local development

Use Node.js 22 and npm. Run these commands from the repository root.

```sh
npm ci
npm run typecheck
npm run build
npm test
```

Press F5 in VS Code to launch the Extension Development Host. Rebuild and reload that window after edits. Tests exercise the bundled commands with simulated VS Code and CLI interfaces. They never send a session. Check `co commands` and `co handoff <command> --help` when updating command mappings.

## Package

Run `npm run package` or `npx @vscode/vsce package --no-dependencies`. The prepublish hook builds the bundle. Install the resulting `handoff-<version>.vsix` with **Extensions: Install from VSIX**. CI runs on pushes and pull requests and uploads the VSIX as the **handoff-vsix** artifact.

## Release

Configure repository secrets under **Settings → Secrets and variables → Actions**. Each account needs publishing rights for `openonion`.

- **VSCE_PAT** — Create an [Azure DevOps personal access token](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#_get-a-personal-access-token) for **All accessible organizations** with **Marketplace → Manage**.
- **OVSX_PAT** — Sign in to [Open VSX](https://open-vsx.org/), complete the publisher agreement and generate an access token in user settings. See the [Open VSX publishing guide](https://github.com/eclipse-openvsx/openvsx/wiki/Publishing-Extensions).

To rehearse, run **Actions → Release → Run workflow** with **Package without publishing** checked (the default). For a release, update the version in package.json and package-lock.json and record changes in CHANGELOG.md. A pushed tag matching `v<version>` triggers the release. The workflow rejects mismatched tag versions, checks and packages the extension, then publishes the same artifact to both stores. A missing secret skips its store with a warning. Unchecking the manual package-only option also enables live publishing from the selected ref.

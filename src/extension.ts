import { execFile } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
import * as vscode from 'vscode';

const { window, workspace, commands, env, Uri } = vscode;
const copy = 'Copy command';
const scheme = 'handoff-output';
type Draft = { recipient: string; id: string; cwd: string };
type Output = { command: string; text: string; draft?: Draft };

function quote(value: string): string {
  if (/^[a-zA-Z0-9_./@+:=-]+$/.test(value)) return value;
  return "'" + value.replaceAll("'", process.platform === 'win32' ? "''" : "'\\''") + "'";
}

async function input(prompt: string, id = false) {
  const validateInput = (raw: string) => {
    const value = raw.trim();
    if (!value || /^-/.test(value) || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value))
      return 'Enter text without control characters or a leading dash.';
    if (id && !/^ho-[\w-]+$/.test(value)) return 'Enter a handoff ID such as ho-1a2b3c4d.';
  };
  const value = await window.showInputBox({ prompt, validateInput });
  return value && !validateInput(value) ? value.trim() : undefined;
}

async function install() {
  const action = await window.showErrorMessage(
    'Handoff needs the ConnectOnion CLI (co) on PATH. Install it on the extension host and restart the editor. Optional skill: npx skills add openonion/handoff',
    'Install ConnectOnion', 'Copy skill command');
  if (action === 'Install ConnectOnion') await env.openExternal(Uri.parse('https://pypi.org/project/connectonion/'));
  if (action === 'Copy skill command') await env.clipboard.writeText('npx skills add openonion/handoff');
}

function execute(args: string[], cwd: string, command: string) {
  return window.withProgress({
    location: vscode.ProgressLocation.Notification, title: command, cancellable: !args.includes('--yes') && args[1] !== 'withdraw'
  }, (_, token) => new Promise<{ stdout: string; stderr: string; ok: boolean } | undefined>(resolve => {
    const child = execFile('co', args, {
      cwd, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1', COLUMNS: '180' }
    }, (error, stdout, stderr) => {
      if (error?.code === 'ENOENT') {
        void install();
        return resolve(undefined);
      }
      resolve({
        stdout: stripVTControlCharacters(stdout),
        stderr: stripVTControlCharacters(stderr) + (error ? '\n' + error.message : ''),
        ok: !error
      });
    });
    child.stdin?.end();
    token.onCancellationRequested(() => child.kill());
  }));
}

export function activate(context: vscode.ExtensionContext) {
  const outputs = new Map<string, Output>();
  const recent = new Map<string, string>();
  const changes = new vscode.EventEmitter<void>();
  let sequence = 0;
  const current = (uri = window.activeTextEditor?.document.uri) => uri && outputs.get(uri.toString());

  function remember(id: string, state: string) {
    recent.delete(id);
    recent.set(id, state);
    if (recent.size > 30) recent.delete(recent.keys().next().value!);
    changes.fire();
  }

  context.subscriptions.push(changes,
    workspace.registerTextDocumentContentProvider(scheme, {
      provideTextDocumentContent: uri => current(uri)?.text
    }),
    workspace.onDidCloseTextDocument(doc => outputs.delete(doc.uri.toString())),
    window.registerTreeDataProvider('handoff.recent', {
      onDidChangeTreeData: changes.event,
      getChildren: () => [...recent.keys()].reverse(),
      getTreeItem(id: string) {
        const item = new vscode.TreeItem(id);
        item.description = recent.get(id);
        if (item.description !== 'Draft' && item.description !== 'Withdrawn')
          item.command = { command: 'handoff.status', title: 'Status', arguments: [id] };
        return item;
      }
    })
  );

  async function run(args: string[], title: string, confirm?: string, directory?: string) {
    const folders = workspace.workspaceFolders;
    const cwd = directory ?? (folders?.length === 1 ? folders[0] :
      folders?.length ? await window.showWorkspaceFolderPick() : undefined)?.uri.fsPath;
    if (!cwd) {
      if (!folders?.length) void window.showInformationMessage('Open the session folder to use Handoff.');
      return;
    }
    const command = ['co', ...args].map(quote).join(' ');
    if (confirm) {
      const choice = await window.showWarningMessage(confirm, { modal: true, detail: command }, title, copy);
      if (choice === copy) await env.clipboard.writeText(command);
      if (choice !== title) return;
    }
    const result = await execute(args, cwd, command);
    if (!result) return;
    const { stdout, stderr, ok } = result;
    const output: Output = { command, text: [command, stdout, stderr].filter(Boolean).join('\n\n') };
    const uri = Uri.from({ scheme, path: '/' + title + ' ' + ++sequence });
    outputs.set(uri.toString(), output);
    await window.showTextDocument(await workspace.openTextDocument(uri), { preview: false });
    if (!ok) {
      void window.showErrorMessage('Handoff command failed or was cancelled. See the command output.');
      return;
    }
    if (args[1] === 'send' && !args.includes('--yes')) {
      // Only trust the CLI's final instruction, never an ID quoted in session text.
      const id = /--draft (ho-[\w-]+) --yes$/.exec(stdout.trimEnd())?.[1];
      if (!id || !stdout.includes('Preview only.')) {
        void window.showWarningMessage('No draft identified in the CLI preview. Sending is disabled for this result.');
        return;
      }
      output.draft = { recipient: args[2], id, cwd };
      remember(id, 'Draft');
      void window.showInformationMessage('Review this preview, then use Handoff: Confirm and send draft while it is active.');
    } else if (args[1] === 'send') {
      remember(args[4], /Sent handoff /.test(stdout) ? 'Sent' : 'See delivery output');
    } else if (args[1] === 'withdraw') {
      remember(args[2], 'Withdrawn');
    } else if (args[1] === 'status') {
      const state = stdout.match(/^(Not accepted yet\.|Accepted by .*|Done, .*|Handoff .*\(received\))/gm);
      remember(args[2], state?.at(-1)?.slice(0, 80) ?? 'Status checked');
    } else if (args[1] === 'inbox') {
      const rows = [...stdout.matchAll(/^(ho-[\w-]+)\s+from .+$/gm)];
      for (const [line, id] of rows.slice(0, 30).reverse())
        remember(id, line.includes('· opened') ? 'Opened' : 'Incoming');
    }
    return true;
  }

  function register(name: string, callback: (...args: any[]) => unknown) {
    context.subscriptions.push(commands.registerCommand('handoff.' + name, callback));
  }
  register('copy', async (uri?: vscode.Uri) => {
    const output = current(uri);
    if (output) await env.clipboard.writeText(output.command);
    else void window.showInformationMessage('Open a Handoff result to copy its command.');
  });
  register('commands', () => run(['commands'], 'CLI commands'));
  register('inbox', () => run(['handoff', 'inbox'], 'Inbox'));
  register('send', async () => {
    const recipient = await input('Contact name, email or agent address');
    if (!recipient) return;
    const topic = await input('What should your teammate continue?');
    if (topic) await run(['handoff', 'send', recipient, topic], 'Create preview',
      'Let co read this session and write a local draft? Drafting can use a model. This does not send the handoff.');
  });
  register('confirm', async () => {
    const output = current();
    const draft = output?.draft;
    if (!output || !draft) {
      void window.showInformationMessage('Open an unsent preview from Handoff: Send session to teammate first.');
      return;
    }
    // Reserve this preview while the modal and CLI are active to prevent double sends.
    delete output.draft;
    const { recipient, id, cwd } = draft;
    const sent = await run(['handoff', 'send', recipient, '--draft', id, '--yes'], 'Send draft',
      `Send ${id} to ${recipient}? Confirm you reviewed the preview and any omitted text or code in the local draft.`, cwd);
    if (!sent) output.draft = draft;
  });
  register('status', async (selected?: string) => {
    const id = typeof selected === 'string' && recent.has(selected) ? selected : await input('Handoff ID', true);
    if (!id) return;
    const choice = await window.showQuickPick(['Check now', 'Wait for an update'], { title: 'Handoff status' });
    if (choice) await run(['handoff', 'status', id, ...(choice === 'Check now' ? [] : ['--wait'])], 'Status');
  });
  register('withdraw', async () => {
    const id = await input('Handoff ID to withdraw', true);
    if (id) await run(['handoff', 'withdraw', id], 'Withdraw',
      `Disable the page and pickup for ${id}? Delivered mail stays in the recipient’s mailbox.`);
  });
}

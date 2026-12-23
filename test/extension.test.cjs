const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const preview = 'Handoff ho-12345678 to sam\nPreview only. Nothing has been sent.\n' +
  'Next: once the person approves this preview, co handoff send sam --draft ho-12345678 --yes\n';

function host({ inputs = [], choices = [], stdout = preview, error = null } = {}) {
  const calls = [], copies = [], warnings = [], errors = [], handlers = {};
  let provider, tree;
  const window = {
    showInputBox: () => inputs.shift(),
    showQuickPick: () => choices.shift(),
    showWarningMessage(message, options) {
      warnings.push({ message, options });
      return choices.shift();
    },
    showErrorMessage: (...items) => { errors.push(items); },
    showInformationMessage() {},
    registerTreeDataProvider: (_, value) => { tree = value; },
    showTextDocument: document => { window.activeTextEditor = { document }; },
    withProgress: (_, fn) => fn({}, { onCancellationRequested() {} })
  };
  const vscode = {
    window,
    commands: { registerCommand: (name, fn) => { handlers[name] = fn; } },
    workspace: {
      workspaceFolders: [{ uri: { fsPath: '/project' } }],
      registerTextDocumentContentProvider: (_, value) => { provider = value; },
      onDidCloseTextDocument() {},
      openTextDocument: uri => ({ uri, text: provider.provideTextDocumentContent(uri) })
    },
    Uri: { from: ({ scheme, path }) => scheme + ':' + path },
    EventEmitter: class { fire() {} },
    TreeItem: class {},
    ProgressLocation: { Notification: 15 },
    env: { clipboard: { writeText: text => copies.push(text) } }
  };
  const child = {
    execFile(file, args, options, callback) {
      assert.equal(file, 'co');
      assert.equal(options.cwd, '/project');
      assert.ok(!options.shell);
      calls.push(Array.from(args));
      callback(error, stdout, '');
      return {};
    }
  };
  const module = {};
  vm.runInNewContext(fs.readFileSync('dist/extension.js', 'utf8'), {
    module, process,
    require: name => name === 'vscode' ? vscode : name === 'node:child_process' ? child : require(name)
  });
  module.exports.activate({ subscriptions: [] });
  return { calls, copies, warnings, errors, window, tree, run: name => handlers['handoff.' + name]() };
}

test('preview approval, copy, cancellation, explicit send and duplicate prevention', async () => {
  const topic = "review $(date) & sam's work";
  const h = host({ inputs: ['sam', topic], choices: ['Create preview', 'Copy command', undefined, 'Send draft'] });
  await h.run('confirm');
  assert.equal(h.calls.length, 0);
  await h.run('send');
  assert.deepEqual(h.calls, [['handoff', 'send', 'sam', topic]]);
  assert.equal(h.warnings[0].options.modal, true);
  assert.ok(h.window.activeTextEditor.document.text.includes(preview));
  await h.run('copy');
  assert.equal(h.copies[0], h.warnings[0].options.detail);
  await h.run('confirm');
  assert.equal(h.copies[1], 'co handoff send sam --draft ho-12345678 --yes');
  await h.run('confirm');
  assert.equal(h.calls.length, 1);
  const original = h.window.activeTextEditor;
  await h.run('confirm');
  assert.deepEqual(h.calls[1], ['handoff', 'send', 'sam', '--draft', 'ho-12345678', '--yes']);
  h.window.activeTextEditor = original;
  await h.run('confirm');
  assert.equal(h.calls.length, 2);
});

test('invalid arguments and cancelled writes never execute', async () => {
  for (const inputs of [['--yes'], ['sam', '--yes'], ['sam', 'topic'], ['sam', 'text\n--yes']]) {
    const h = host({ inputs });
    await h.run('send');
    assert.equal(h.calls.length, 0);
  }
  const h = host({ inputs: ['ho-1234', 'ho-1234'], choices: [undefined, 'Withdraw'] });
  await h.run('withdraw');
  assert.equal(h.calls.length, 0);
  await h.run('withdraw');
  assert.deepEqual(h.calls, [['handoff', 'withdraw', 'ho-1234']]);
});

test('failed previews and quoted instructions cannot enable sending', async () => {
  for (const result of [{ stdout: preview + 'other text' }, { error: new Error('failed') }]) {
    const h = host({ ...result, inputs: ['sam', 'topic'], choices: ['Create preview', 'Send draft'] });
    await h.run('send');
    await h.run('confirm');
    assert.equal(h.calls.length, 1);
  }
});

test('inbox and status use one invocation each and update the tree', async () => {
  const h = host({ stdout: 'ho-1234  from sam  2026-01-01 · opened\nNot accepted yet.\n',
    inputs: ['ho-1234', 'ho-1234'], choices: ['Check now', 'Wait for an update'] });
  await h.run('inbox');
  assert.equal(h.tree.getTreeItem('ho-1234').description, 'Opened');
  await h.run('status');
  await h.run('status');
  assert.equal(h.tree.getTreeItem('ho-1234').description, 'Not accepted yet.');
  assert.deepEqual(h.calls, [['handoff', 'inbox'], ['handoff', 'status', 'ho-1234'], ['handoff', 'status', 'ho-1234', '--wait']]);
});

test('missing co offers installation and skill instructions', async () => {
  const h = host({ error: { code: 'ENOENT' } });
  await h.run('commands');
  assert.ok(h.errors[0].includes('Install ConnectOnion'));
  assert.match(h.errors[0][0], /npx skills add openonion\/handoff/);
});

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  detectInstalledAgents,
  expandHome,
  formatDeliveryPayload,
  formatMessageText,
  injectPathEnv,
  resolveExecutable,
  resolveLaunch,
  validateCwd,
} from '../src/main/launch';

export function runLaunchTests() {
  // Cross-platform launch resolution
  assert.deepStrictEqual(resolveLaunch('claude', [], 'win32', {}), [
    'cmd.exe',
    ['/c', 'claude'],
  ]);
  assert.deepStrictEqual(resolveLaunch('', [], 'win32', {}), [
    'powershell.exe',
    ['-NoLogo'],
  ]);
  assert.deepStrictEqual(resolveLaunch('agy', ['--flag'], 'linux', { SHELL: '/bin/zsh' }), [
    '/bin/zsh',
    ['-lic', 'agy --flag'],
  ]);
  assert.deepStrictEqual(resolveLaunch('', [], 'linux', {}), ['/bin/bash', ['-l']]);

  // Home expansion
  assert.strictEqual(expandHome('~/.local/bin/agy', '/home/user'), path.join('/home/user', '.local/bin/agy'));

  // Installed agent detection with synthetic PATH
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-launch-'));
  try {
    const fakeCmd = path.join(tmpDir, 'codex.cmd');
    fs.writeFileSync(fakeCmd, '@echo off\r\n', 'utf8');

    const detected = detectInstalledAgents(
      [
        { name: 'Shell', command: '' },
        { name: 'Codex', command: 'codex' },
        { name: 'Missing', command: 'nao-existe-xyz-999' },
      ],
      'win32',
      { PATH: tmpDir, PATHEXT: '.EXE;.CMD;.BAT' },
      tmpDir
    );
    assert.strictEqual(detected[0].installed, true);
    assert.strictEqual(detected[1].installed, true);
    assert.strictEqual(detected[1].resolvedPath, fakeCmd);
    assert.strictEqual(detected[2].installed, false);

    // Direct path resolution
    assert.strictEqual(resolveExecutable(fakeCmd, 'win32', {}, tmpDir), fakeCmd);

    // cwd validation: existing dir resolves absolute; anything else is rejected
    assert.strictEqual(validateCwd(tmpDir), path.resolve(tmpDir));
    assert.strictEqual(validateCwd('.'), process.cwd());
    assert.throws(
      () => validateCwd(path.join(tmpDir, 'nao-existe')),
      /Invalid cwd: directory does not exist/
    );
    assert.throws(() => validateCwd(fakeCmd), /Invalid cwd: not a directory/);
    assert.throws(() => validateCwd(''), /Invalid cwd/);
    assert.throws(
      () => resolveLaunch('claude', [], 'win32', {}, tmpDir, path.join(tmpDir, 'nope')),
      /Invalid cwd: directory does not exist/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Paste & message formatting
  assert.strictEqual(
    formatDeliveryPayload('ola mundo\r\n', 'bracketed'),
    '\x1b[200~ola mundo\x1b[201~'
  );
  assert.strictEqual(formatDeliveryPayload('ola\n', 'plain'), 'ola');
  assert.strictEqual(
    formatMessageText('Codex-1', 'revise app.ts'),
    '[Mensagem de Codex-1]: revise app.ts'
  );
  assert.strictEqual(formatMessageText('Codex-1', 'echo 1', undefined, true), 'echo 1');

  // Windows Path key preservation without duplicate PATH/Path keys
  const merged = injectPathEnv({ Path: 'C:\\Windows' }, 'C:\\Maestro\\bin', { FOO: 'bar' }, 'win32');
  assert.strictEqual(merged.Path, 'C:\\Maestro\\bin;C:\\Windows');
  assert.strictEqual(merged.PATH, undefined);
  assert.strictEqual(merged.FOO, 'bar');

  console.log('  [ok] launch.test.ts');
}

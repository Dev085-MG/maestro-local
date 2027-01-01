import esbuild from 'esbuild';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

async function main() {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-tests-'));
  try {
    await esbuild.build({
      entryPoints: [
        path.join(__dirname, 'launch.test.ts'),
        path.join(__dirname, 'storage.test.ts'),
        path.join(__dirname, 'ipcBroker.test.ts'),
        path.join(__dirname, 'ptyManager.test.ts'),
        path.join(__dirname, 'mainHardening.test.ts'),
        path.join(__dirname, 'agentQuota.test.ts'),
      ],
      outdir: outDir,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['node-pty', 'electron'],
    });

    console.log('Executando testes Maestro local...');
    require(path.join(outDir, 'launch.test.js')).runLaunchTests();
    require(path.join(outDir, 'storage.test.js')).runStorageTests();
    await require(path.join(outDir, 'ipcBroker.test.js')).runIpcBrokerTests();
    await require(path.join(outDir, 'ptyManager.test.js')).runPtyManagerTests();
    await require(path.join(outDir, 'mainHardening.test.js')).runMainHardeningTests();
    require(path.join(outDir, 'agentQuota.test.js')).runAgentQuotaTests();
    console.log('Todos os testes passaram!');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

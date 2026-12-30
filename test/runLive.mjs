import esbuild from 'esbuild';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

async function main() {
  const outDir = path.join(__dirname, '..', 'dist', '.test-live');
  fs.mkdirSync(outDir, { recursive: true });
  try {
    await esbuild.build({
      entryPoints: [path.join(__dirname, 'ptyLive.test.ts')],
      outdir: outDir,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['node-pty', 'electron'],
    });
    await require(path.join(outDir, 'ptyLive.test.js')).runLivePtyTest();
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});

import esbuild from 'esbuild';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

async function main() {
  const outDir = path.join(__dirname, '..', 'dist', '.test-diag');
  fs.mkdirSync(outDir, { recursive: true });
  try {
    await esbuild.build({
      entryPoints: [path.join(__dirname, 'diagLive.ts')],
      outdir: outDir,
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      external: ['node-pty', 'electron'],
    });
    await require(path.join(outDir, 'diagLive.js'));
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}
main().catch(e => { console.error(e); process.exit(1); });

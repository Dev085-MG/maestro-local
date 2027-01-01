import esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, 'dist');

async function verifyResources() {
  const requiredFiles = ['bin/enviar.js', 'bin/enviar', 'bin/enviar.cmd', 'bin/portal.js', 'bin/portal', 'bin/portal.cmd', 'agents.json'];
  for (const file of requiredFiles) {
    const fullPath = path.join(__dirname, file);
    if (!fs.existsSync(fullPath)) {
      throw new Error(`Missing required resource: ${file}`);
    }
  }
}

async function verifyBuild() {
  const main = path.join(outDir, 'main/main.js');
  const preload = path.join(outDir, 'main/preload.js');
  const renderer = path.join(outDir, 'renderer/renderer.js');
  const html = path.join(outDir, 'renderer/index.html');

  for (const file of [main, preload, renderer, html]) {
    if (!fs.existsSync(file)) {
      throw new Error(`Build verification failed: ${file} not found`);
    }
  }
}

async function build() {
  const isDev = !process.argv.includes('--prod') && process.env.NODE_ENV !== 'production';

  // Clean dist/ first so production builds never inherit stale dev .map files
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'main'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'renderer'), { recursive: true });

  // Pre-build: ensure required resources exist before compiling
  await verifyResources();

  // 1. Main process (CommonJS, Node/Electron)
  await esbuild.build({
    entryPoints: [
      path.join(__dirname, 'src/main/main.ts'),
      path.join(__dirname, 'src/main/preload.ts'),
    ],
    outdir: path.join(outDir, 'main'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: isDev,
    minify: !isDev,
    external: ['electron', 'node-pty'],
  });

  // 2. Renderer process (Browser bundle + CSS)
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'src/renderer/index.tsx')],
    outfile: path.join(outDir, 'renderer/renderer.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
    sourcemap: isDev,
    minify: !isDev,
    loader: {
      '.css': 'css',
      '.woff': 'dataurl',
      '.woff2': 'dataurl',
      '.ttf': 'dataurl',
      '.svg': 'dataurl',
    },
  });

  // 3. Copy renderer HTML
  fs.copyFileSync(
    path.join(__dirname, 'src/renderer/index.html'),
    path.join(outDir, 'renderer/index.html')
  );

  // 4. Ensure Linux enviar wrapper has executable permissions where supported
  if (process.platform !== 'win32') {
    const enviarPath = path.join(__dirname, 'bin/enviar');
    try {
      fs.chmodSync(enviarPath, 0o755);
    } catch (err) {
      console.warn(`Could not set executable permission on ${enviarPath}:`, err?.message || String(err));
    }
  }

  console.log(`✅ Build concluido em dist/ (${isDev ? 'dev' : 'production'})`);
}

build()
  .then(() => verifyResources())
  .then(() => verifyBuild())
  .catch(err => {
    console.error('❌ Build failed:', {
      message: err?.message || String(err),
      location: err?.location || 'unknown',
      notes: err?.notes || [],
    });
    process.exit(1);
  });

import * as esbuild from 'esbuild';
import * as fs from 'node:fs';
import * as path from 'node:path';

const args = new Set(process.argv.slice(2));
const isWatch = args.has('--watch');
const buildTests = args.has('--tests');
const isProd = args.has('--production');

/** @type {esbuild.BuildOptions} */
const extensionConfig = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: !isProd,
  minify: isProd,
};

/** @type {esbuild.BuildOptions} */
const webviewConfig = {
  entryPoints: ['src/webview/main.ts'],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  outfile: 'dist/webview.js',
  sourcemap: !isProd,
  minify: isProd,
};

async function buildTestFiles() {
  const testDir = path.resolve('test');
  if (!fs.existsSync(testDir)) return;
  const entries = fs
    .readdirSync(testDir)
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => path.join('test', f));
  if (entries.length === 0) return;

  await esbuild.build({
    entryPoints: entries,
    bundle: true,
    format: 'cjs',
    platform: 'node',
    target: 'node20',
    outdir: 'dist/test',
    external: ['vscode'],
    sourcemap: true,
  });
}

async function main() {
  if (buildTests) {
    await buildTestFiles();
    console.log('Built test bundles to dist/test/');
    return;
  }

  if (isWatch) {
    const extCtx = await esbuild.context(extensionConfig);
    const webCtx = await esbuild.context(webviewConfig);
    await Promise.all([extCtx.watch(), webCtx.watch()]);
    console.log('Watching extension and webview...');
    return;
  }

  await Promise.all([esbuild.build(extensionConfig), esbuild.build(webviewConfig)]);
  console.log('Built dist/extension.js and dist/webview.js');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

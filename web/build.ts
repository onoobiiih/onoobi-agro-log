// Compila o app web (PWA) para web/dist usando o bundler do Bun.
// Uso: bun run build      (ou: bun build.ts --watch para desenvolvimento)
import { cpSync, mkdirSync, rmSync } from 'node:fs';

const out = new URL('./dist', import.meta.url).pathname;
async function build() {
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const res = await Bun.build({
    entrypoints: [new URL('./src/main.tsx', import.meta.url).pathname],
    outdir: out,
    naming: { entry: 'app.[ext]', asset: '[name].[ext]' },
    minify: process.env.NODE_ENV !== 'development',
    sourcemap: 'linked',
    target: 'browser',
    define: { 'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production') },
  });
  if (!res.success) {
    for (const l of res.logs) console.error(l);
    throw new Error('Falha na compilação');
  }
  // CSS
  const css = await Bun.build({ entrypoints: [new URL('./src/styles.css', import.meta.url).pathname], outdir: out, naming: 'app.css', minify: true });
  if (!css.success) throw new Error('Falha no CSS');
  cpSync(new URL('./public', import.meta.url).pathname, out, { recursive: true });
  const size = res.outputs.reduce((s, o) => s + o.size, 0);
  console.log(`[web] compilado em ${out} (${(size / 1024).toFixed(0)} KB de JS)`);
}

await build();
if (process.argv.includes('--watch')) {
  const { watch } = await import('node:fs');
  watch(new URL('./src', import.meta.url).pathname, { recursive: true }, () => build().catch((e) => console.error(e.message)));
  console.log('[web] observando alterações…');
}

// Compila a DEMONSTRAÇÃO WEB somente leitura (abre em qualquer navegador, inclusive no celular,
// sem servidor): o app real + respostas da API capturadas (scripts/capture-demo.mjs).
// Uso: bun build-demo.ts [fixtures.json] [saída]     → padrão: demo-dist/
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const here = (p: string) => new URL(p, import.meta.url).pathname;
const fixtures = process.argv[2] ?? here('./demo-dist/fixtures.json');
const out = process.argv[3] ?? here('./demo-dist');
if (!existsSync(fixtures)) throw new Error(`Arquivo de dados não encontrado: ${fixtures} (rode scripts/capture-demo.mjs)`);
const fixturesData = readFileSync(fixtures);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const js = await Bun.build({
  entrypoints: [here('./src/demo-main.tsx')], outdir: out, naming: { entry: 'app.[ext]' }, minify: true, target: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
if (!js.success) { for (const l of js.logs) console.error(l); throw new Error('Falha na compilação'); }
const css = await Bun.build({ entrypoints: [here('./src/styles.css')], outdir: out, naming: 'app.css', minify: true });
if (!css.success) throw new Error('Falha no CSS');
writeFileSync(`${out}/fixtures.json`, fixturesData);
copyFileSync(here('./public/icon.svg'), `${out}/icon.svg`);
writeFileSync(`${out}/index.html`, `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ONOOBI AGRO LOG — Demonstração</title>
  <meta name="description" content="Demonstração navegável (somente leitura, dados fictícios) do ONOOBI AGRO LOG" />
  <meta name="theme-color" content="#0d3b2e" />
  <link rel="icon" href="icon.svg" type="image/svg+xml" />
  <link rel="stylesheet" href="app.css" />
</head>
<body>
  <div id="root"></div>
  <noscript>Ative o JavaScript para ver a demonstração.</noscript>
  <script type="module" src="app.js"></script>
</body>
</html>
`);
const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
console.log(`[demo] ${out}: app.js ${kb(js.outputs[0].size)}, fixtures ${kb(fixturesData.length)}`);

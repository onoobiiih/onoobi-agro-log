// Gera docs/API.md a partir das rotas registradas no servidor.  Uso: bun scripts/gen-api-doc.ts
import { Router } from '../server/src/http';
import { registerAdmin } from '../server/src/routes/admin';
import { registerAuth } from '../server/src/routes/auth';
import { registerComms } from '../server/src/routes/comms';
import { registerFarms } from '../server/src/routes/farms';
import { registerFinance } from '../server/src/routes/finance';
import { registerFleet } from '../server/src/routes/fleet';
import { registerFreights } from '../server/src/routes/freights';
import { registerInfo } from '../server/src/routes/info';
import { registerPatio } from '../server/src/routes/patio';
import { registerStock } from '../server/src/routes/stock';
import { registerTelemetry } from '../server/src/routes/telemetry';
import { registerStaff } from '../server/src/routes/staff';
import { registerProdutor } from '../server/src/routes/produtor';
import { registerAgro } from '../server/src/routes/agro';
import { registerPublicidade } from '../server/src/routes/publicidade';
import { registerFrota } from '../server/src/routes/frota';

const ACCESS: Record<string, string> = { public: 'pública', user: 'usuário', admin: 'admin' };
const sections: [string, (r: Router) => void][] = [
  ['Saúde e tela de entrada', (r) => { r.get('/api/health', 'public', async () => ({})); r.get('/api/public-info', 'public', async () => ({})); }],
  ['Administração', registerAdmin], ['Autenticação e diretórios', registerAuth], ['Fazendas e operações', registerFarms],
  ['Carteira, banco e demonstrativos', registerFinance], ['Máquinas, transportadoras e indústrias', registerFleet], ['Fretes e cargas', registerFreights],
  ['Mercado, clima, notificações e dashboard', registerInfo], ['Silos, estoque e comércio', registerStock], ['Telemetria e ONOOBI CONNECT', registerTelemetry],
  ['Pátio, GPS, copiloto e documentos', registerPatio], ['Comunicação: chat e rádio PX', registerComms],
  ['Cargos, painéis, documentos de todos, vídeo-anúncio e ajuda (v0.3)', registerStaff],
  ['Produtor Rural e arquivos dos anúncios (v0.4)', registerProdutor],
  ['Agronegócio: monitoramento agronômico, imóveis rurais e arrendamento (v0.5)', registerAgro],
  ['MEDIA & ADVERTISING CENTER e ONOOBI BROADCAST (v0.6)', registerPublicidade],
  ['Rastreador, central de frota, risco, tacógrafo e central de setores (v0.7)', registerFrota],
];
let out = `# API REST

Base: \`/api\`. Autenticação: cabeçalho \`Authorization: Bearer <token>\` (obtido em \`POST /api/auth/login\`). Respostas em JSON; erros no formato \`{"erro": {"codigo", "mensagem"}}\` com códigos de negócio em português (ex.: \`SALDO_INSUFICIENTE\`, \`CAPACIDADE_EXCEDIDA\`, \`EXCESSO_DE_PESO\`, \`TRANSICAO_INVALIDA\`, \`USE_O_PATIO\`, \`ASSINATURA_PENDENTE\`, \`SILENCIADO\`).

Tempo real: \`GET /ws?token=<token>\` (WebSocket). Mensagens: \`notification\`, \`telemetry\`, \`tick\`, \`clock\`, \`freight_created\`, \`freight_updated\`, \`farm_updated\`, \`stock_updated\`, \`industry_updated\`, \`load_updated\`, \`yard\` (fila do pátio: \`fila\`, \`posicao\`, \`inicio\`, \`concluido\`, \`espera\`), \`trip\` (GPS: \`desvio\`, \`poi\`, \`retomada\`, \`chegada\`, \`pane_seca\`, \`abastecido\`), \`documents\`, \`chat\`, \`chat_deleted\`, \`radio\`.
Comando do cliente: \`{"op":"radio","ch":19}\` sintoniza o rádio PX (\`ch: null\` desliga).

Operações que movimentam dinheiro ou criam fretes aceitam \`request_key\` (idempotência): repetir a chamada devolve o mesmo resultado sem duplicar.

Ingestão de telemetria: \`POST /api/connect/ingest\` com cabeçalhos \`x-onoobi-device\`, \`x-onoobi-timestamp\` (ms) e \`x-onoobi-signature\` = HMAC-SHA256 hex de \`"<timestamp>.<corpo>"\` com o segredo do dispositivo; corpo \`{ seq, plugin, game, packets: [{ t, k: state|config|gameplay|session, d }] }\`.
`;
let total = 0;
for (const [title, reg] of sections) {
  const r = new Router();
  reg(r);
  const routes = (r as any).routes as { method: string; parts: string[]; access: string }[];
  total += routes.length;
  out += `\n\n## ${title}\n\n| Método | Rota | Acesso |\n|---|---|---|\n`;
  for (const x of routes) out += `| ${x.method} | \`/${x.parts.join('/')}\` | ${ACCESS[x.access] ?? x.access} |\n`;
}
await Bun.write(new URL('../docs/API.md', import.meta.url).pathname, out);
console.log(`docs/API.md: ${total} rotas`);

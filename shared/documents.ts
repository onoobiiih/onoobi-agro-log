// Documentos VIRTUAIS do ONOOBI (módulo puro, servidor e navegador).
// Seguem o leiaute e os campos dos documentos reais do transporte e do agro (DANFE, DACTE, DAMDFE,
// CIOT, vale-pedágio, ticket de balança, laudo, romaneio, CNH, CRLV, RNTRC, CAR, CCIR…), mas:
//  • valores em ONC (moeda virtual, sem conversão);
//  • identificadores fictícios com letras (não são CNPJ/CPF/chave de acesso válidos);
//  • nenhum protocolo de SEFAZ/órgão público — apenas registro interno do jogo;
//  • marca d'água e rodapé de SIMULAÇÃO — SEM VALOR FISCAL.
import { hash32, rng } from './roads';

export type DocKind =
  | 'nfe' | 'cte' | 'mdfe' | 'ciot' | 'vale_pedagio' | 'ordem_carregamento' | 'ticket_pesagem' | 'laudo_classificacao'
  | 'romaneio' | 'comprovante_entrega' | 'recibo_frete' | 'cnh' | 'toxicologico' | 'rntrc' | 'crlv' | 'cronotacografo'
  | 'apolice_rctrc' | 'car' | 'ccir' | 'itr' | 'ie_produtor' | 'alvara' | 'licenca_operacao' | 'avcb' | 'certificado_armazem'
  | 'receituario' | 'matricula';

export type DocGroup = 'Fiscais' | 'Transporte' | 'Pátio' | 'Motorista' | 'Veículo' | 'Empresa' | 'Propriedade' | 'Agronômico';
export const DOC_KINDS: Record<DocKind, { name: string; group: DocGroup; about: string }> = {
  nfe: { name: 'Nota fiscal (DANFE virtual)', group: 'Fiscais', about: 'No mundo real, a NF-e modelo 55 acompanha a mercadoria e o DANFE é a sua representação impressa. Aqui é emitida ao fim do carregamento por quem expede a carga.' },
  cte: { name: 'Conhecimento de transporte (DACTE virtual)', group: 'Fiscais', about: 'No mundo real, o CT-e documenta a prestação do serviço de transporte por uma transportadora.' },
  mdfe: { name: 'Manifesto de documentos (DAMDFE virtual)', group: 'Fiscais', about: 'No mundo real, o MDF-e reúne os documentos da viagem, o percurso por UF, o veículo e o condutor.' },
  ciot: { name: 'CIOT (frete com autônomo)', group: 'Transporte', about: 'No mundo real, o CIOT identifica a operação de transporte contratada com transportador autônomo (TAC).' },
  vale_pedagio: { name: 'Comprovante de vale-pedágio', group: 'Transporte', about: 'No mundo real, o embarcador antecipa o pedágio ao transportador (vale-pedágio obrigatório).' },
  ordem_carregamento: { name: 'Ordem de carregamento', group: 'Pátio', about: 'Autoriza o caminhão a entrar na fila e carregar na doca indicada.' },
  ticket_pesagem: { name: 'Ticket de pesagem (balança)', group: 'Pátio', about: 'Registra tara, peso bruto e peso líquido na balança rodoviária.' },
  laudo_classificacao: { name: 'Laudo de classificação', group: 'Pátio', about: 'Resultado da amostragem: umidade, impurezas e avariados.' },
  romaneio: { name: 'Romaneio de carregamento', group: 'Pátio', about: 'Conferência do que foi carregado: produto, lotes, pesos e responsáveis.' },
  comprovante_entrega: { name: 'Comprovante de entrega (canhoto)', group: 'Transporte', about: 'Confirma o recebimento da carga no destino, com assinatura do recebedor.' },
  recibo_frete: { name: 'Recibo de pagamento do frete', group: 'Transporte', about: 'Valores do frete liquidados em ONC após a entrega.' },
  cnh: { name: 'CNH (virtual)', group: 'Motorista', about: 'Habilitação do motorista no jogo. Categoria E para combinações de veículos.' },
  toxicologico: { name: 'Exame toxicológico (virtual)', group: 'Motorista', about: 'No mundo real é exigido de motoristas das categorias C, D e E.' },
  rntrc: { name: 'Registro RNTRC (virtual)', group: 'Empresa', about: 'No mundo real, o Registro Nacional de Transportadores Rodoviários de Cargas é feito na ANTT (TAC ou ETC).' },
  crlv: { name: 'CRLV (virtual)', group: 'Veículo', about: 'Certificado de registro e licenciamento do veículo.' },
  cronotacografo: { name: 'Certificado do cronotacógrafo (virtual)', group: 'Veículo', about: 'No mundo real, o cronotacógrafo de veículos de carga passa por verificação metrológica periódica.' },
  apolice_rctrc: { name: 'Apólice de seguro RCTR-C (virtual)', group: 'Empresa', about: 'No mundo real, o seguro de responsabilidade civil do transportador rodoviário de carga é obrigatório.' },
  car: { name: 'CAR — Cadastro Ambiental Rural (virtual)', group: 'Propriedade', about: 'Registro ambiental do imóvel rural.' },
  ccir: { name: 'CCIR (virtual)', group: 'Propriedade', about: 'Certificado de cadastro do imóvel rural.' },
  itr: { name: 'ITR — recibo da declaração (virtual)', group: 'Propriedade', about: 'Imposto territorial rural (aqui sem cobrança real).' },
  ie_produtor: { name: 'Inscrição estadual de produtor (virtual)', group: 'Propriedade', about: 'Cadastro do produtor rural no estado.' },
  matricula: { name: 'Certidão de matrícula do imóvel (virtual)', group: 'Propriedade', about: 'No mundo real, a matrícula no cartório de registro de imóveis prova quem é o dono da terra. Aqui é emitida na compra da terra ou na área inicial da fazenda.' },
  alvara: { name: 'Alvará de funcionamento (virtual)', group: 'Empresa', about: 'Licença municipal para operar.' },
  licenca_operacao: { name: 'Licença de operação ambiental (virtual)', group: 'Empresa', about: 'Licença ambiental da unidade.' },
  avcb: { name: 'Auto de vistoria do Corpo de Bombeiros (virtual)', group: 'Empresa', about: 'Vistoria de prevenção de incêndio.' },
  certificado_armazem: { name: 'Certificado de unidade armazenadora (virtual)', group: 'Empresa', about: 'No mundo real, armazéns que prestam serviço a terceiros seguem o sistema de certificação previsto na Lei 9.973/2000.' },
  receituario: { name: 'Receituário agronômico (virtual)', group: 'Agronômico', about: 'No mundo real, defensivos só são vendidos e aplicados com receita de profissional habilitado.' },
};

export const WATERMARK = 'SIMULAÇÃO — SEM VALOR FISCAL';
export const DISCLAIMER = 'Documento virtual do jogo ONOOBI AGRO LOG. Não é documento fiscal nem oficial, não foi autorizado por SEFAZ, ANTT, DETRAN ou qualquer órgão e não tem validade fiscal ou jurídica. Valores em ONC (moeda virtual, sem conversão para dinheiro).';

export interface Party { name: string; reg: string; ie?: string | null; addr: string; city: string; uf: string }
export interface DocField { l: string; v: string; w?: number; mono?: boolean; strong?: boolean }
export interface SigSlot { key: string; role: string; name: string; auto?: boolean }
export interface DocSection {
  title?: string; fields?: DocField[]; table?: { cols: string[]; rows: string[][]; right?: number[] }; text?: string; sigs?: SigSlot[];
}
export interface DocBody {
  kind: DocKind; title: string; subtitle?: string; number?: string; series?: string; key?: string; issuer?: string;
  header?: DocField[]; sections: DocSection[]; footer: string;
}
export interface Signature { at: string; name: string; mode: 'cursiva' | 'desenho' | 'carimbo'; path?: string | null; hash: string; user_id?: string | null }

// ---------------------------------------------------------------------------
// Formatação e identificadores fictícios
// ---------------------------------------------------------------------------
const TZ = 'America/Sao_Paulo';
export const fmt = {
  n: (x: number | null | undefined, d = 0) => (x == null || !Number.isFinite(x) ? '—' : x.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })),
  onc: (x: number | null | undefined) => (x == null ? '—' : `${fmt.n(x, 2)} ONC`),
  date: (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('pt-BR', { timeZone: TZ }) : '—'),
  time: (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' }) : '—'),
  dt: (iso: string | null | undefined) => (iso ? `${fmt.date(iso)} ${fmt.time(iso)}` : '—'),
  addDays: (iso: string, days: number) => new Date(new Date(iso).getTime() + days * 86_400_000).toISOString(),
};
const digits = (seed: string, n: number) => { const r = rng(hash32(seed)); let s = ''; for (let i = 0; i < n; i++) s += Math.floor(r() * 10); return s; };
/** Identificador fictício de pessoa jurídica/física (com letras: não é CNPJ/CPF). */
export function fakeReg(id: string, kind: 'PJ' | 'PF'): string {
  const d = digits(`reg:${id}`, 11);
  return kind === 'PJ' ? `ONB-PJ ${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/0001` : `ONB-PF ${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}`;
}
export const fakeIE = (id: string) => `V-${digits(`ie:${id}`, 9)}`;
export const fakeRntrc = (id: string) => `V${digits(`rntrc:${id}`, 8)}`;
export const fakeCnh = (id: string) => `V-${digits(`cnh:${id}`, 10)}`;
export const fakeRenavam = (id: string) => `V-${digits(`renavam:${id}`, 10)}`;
export const UF_CODE: Record<string, string> = {
  RO: '11', AC: '12', AM: '13', RR: '14', PA: '15', AP: '16', TO: '17', MA: '21', PI: '22', CE: '23', RN: '24', PB: '25', PE: '26', AL: '27', SE: '28',
  BA: '29', MG: '31', ES: '32', RJ: '33', SP: '35', PR: '41', SC: '42', RS: '43', MS: '50', MT: '51', GO: '52', DF: '53',
};
/** "Chave" virtual no formato visual da chave de acesso, com letras — não é uma chave válida. */
export function virtualKey(model: string, uf: string, simAt: string, emitter: string, series: number, num: number): string {
  const d = new Date(simAt);
  const aamm = `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  const raw = `${UF_CODE[uf] ?? '00'}${aamm}ONOOBI${digits(`k:${emitter}`, 8)}${model}${String(series).padStart(3, '0')}${String(num).padStart(9, '0')}V${digits(`c:${emitter}:${num}:${model}`, 9)}`;
  return raw.match(/.{1,4}/g)!.join(' ');
}

// ---------------------------------------------------------------------------
// Documentos da carga
// ---------------------------------------------------------------------------
export interface LoadDocCtx {
  load: { id: string; code: string; quantity: number; qty_kg: number };
  order: { code: string; distance_km: number; deadline_sim: string; price_per_t_onc: number; tolls_onc: number; contractor: Party };
  trade?: { code: string; kind: string } | null;
  product: { code: string; name: string; unit: string; ncm: string | null; category: string; unit_price_onc: number };
  fiscal: { cfop: string; natureza: string; frete_modalidade: string; cfop_transporte: string };
  emitente: Party; destinatario: Party; transportador: Party | null;
  motorista: { id: string; name: string; reg: string; cnh: string; rntrc: string | null };
  veiculo: { plate: string; uf: string; brand: string; model: string; config: string; axles: number; tare_kg: number; max_gross_kg: number; rntrc: string };
  origem: { facility: string; city: string; uf: string; org: string }; destino: { facility: string; city: string; uf: string; org: string };
  route_ufs: string[]; sim_at: string; freight_value_onc: number;
  numbers: Partial<Record<DocKind, number>>;
  quality?: { umidade: number | null; impureza: number | null; avariados: number | null } | null;
  queue?: { position: number; dock: number; service_min: number } | null;
  received?: { sim_at: string; qty_kg: number; damage_pct: number; net_payment_onc: number | null; penalty_onc: number | null;
               commission_onc: number | null; payee: string; payer: string; verification: string } | null;
}

const especie = (cat: string, unit: string) => (unit === 'L' ? 'GRANEL LÍQUIDO' : ['grao', 'subproduto', 'corretivo', 'fertilizante'].includes(cat) ? 'GRANEL SÓLIDO' : 'VOLUMES');
const partyFields = (p: Party, label: string): DocField[] => [
  { l: label, v: p.name, w: 6, strong: true }, { l: 'CNPJ/CPF (fictício)', v: p.reg, w: 3, mono: true }, { l: 'Inscrição estadual (fictícia)', v: p.ie ?? '—', w: 3, mono: true },
  { l: 'Endereço', v: p.addr, w: 6 }, { l: 'Município', v: p.city, w: 4 }, { l: 'UF', v: p.uf, w: 2 },
];
const qtyTxt = (c: LoadDocCtx) => `${fmt.n(c.load.quantity, c.product.unit === 'kg' ? 0 : 0)} ${c.product.unit}`;

export function buildNfe(c: LoadDocCtx): DocBody {
  const num = c.numbers.nfe ?? 0;
  const total = c.load.quantity * c.product.unit_price_onc;
  const key = virtualKey('55', c.emitente.uf, c.sim_at, c.emitente.reg, 1, num);
  const gross = c.load.qty_kg + c.veiculo.tare_kg;
  return {
    kind: 'nfe', title: 'DANFE — Documento auxiliar da nota fiscal (virtual)', subtitle: WATERMARK, number: String(num).padStart(9, '0').replace(/(\d{3})(\d{3})(\d{3})/, '$1.$2.$3'),
    series: '001', key, issuer: c.emitente.name,
    header: [
      { l: 'Entrada/saída', v: '1 — Saída', w: 2 }, { l: 'Nº', v: String(num).padStart(9, '0'), w: 2, mono: true }, { l: 'Série', v: '001', w: 1 }, { l: 'Folha', v: '1/1', w: 1 },
      { l: 'Chave de acesso (VIRTUAL — contém letras, não é válida)', v: key, w: 6, mono: true },
    ],
    sections: [
      { title: 'Canhoto', text: `Recebemos de ${c.emitente.name} os produtos constantes da nota fiscal virtual nº ${String(num).padStart(9, '0')} série 001 indicada ao lado.`,
        fields: [{ l: 'Data de recebimento', v: c.received ? fmt.dt(c.received.sim_at) : '____/____/______', w: 4 }],
        sigs: [{ key: 'recebedor', role: 'Identificação e assinatura do recebedor', name: c.destinatario.name, auto: true }] },
      { title: 'Emitente', fields: [...partyFields(c.emitente, 'Razão social'),
        { l: 'Natureza da operação', v: c.fiscal.natureza, w: 6, strong: true },
        { l: 'Registro da emissão (ONOOBI — não é protocolo SEFAZ)', v: `ONB ${digits(`prot:${key}`, 15)} — ${fmt.dt(c.sim_at)}`, w: 6, mono: true }] },
      { title: 'Destinatário / remetente', fields: [...partyFields(c.destinatario, 'Nome/razão social'),
        { l: 'Data da emissão', v: fmt.date(c.sim_at), w: 3 }, { l: 'Data da saída', v: fmt.date(c.sim_at), w: 3 }, { l: 'Hora da saída', v: fmt.time(c.sim_at), w: 3 },
        { l: 'Local de entrega', v: `${c.destino.facility} — ${c.destino.city}/${c.destino.uf}`, w: 3 }] },
      { title: 'Fatura', fields: [{ l: 'Pagamento', v: 'Liquidação em ONC pelo razão ONOOBI (sem duplicatas bancárias)', w: 12 }] },
      { title: 'Cálculo do imposto (tributos não simulados nesta versão)', fields: [
        { l: 'Base de cálculo do ICMS', v: fmt.onc(0), w: 2 }, { l: 'Valor do ICMS', v: fmt.onc(0), w: 2 }, { l: 'Base de cálculo ICMS ST', v: fmt.onc(0), w: 2 },
        { l: 'Valor do ICMS ST', v: fmt.onc(0), w: 2 }, { l: 'Valor total dos produtos', v: fmt.onc(total), w: 4, strong: true },
        { l: 'Valor do frete', v: fmt.onc(0), w: 2 }, { l: 'Valor do seguro', v: fmt.onc(0), w: 2 }, { l: 'Desconto', v: fmt.onc(0), w: 2 },
        { l: 'Outras despesas', v: fmt.onc(0), w: 2 }, { l: 'Valor total do IPI', v: fmt.onc(0), w: 2 }, { l: 'Valor total da nota', v: fmt.onc(total), w: 2, strong: true }] },
      { title: 'Transportador / volumes transportados', fields: [
        { l: 'Razão social', v: c.transportador?.name ?? `${c.motorista.name} (transportador autônomo)`, w: 5, strong: true },
        { l: 'Frete por conta', v: c.fiscal.frete_modalidade, w: 3 }, { l: 'Código ANTT / RNTRC (fictício)', v: c.veiculo.rntrc, w: 2, mono: true },
        { l: 'Placa do veículo', v: c.veiculo.plate, w: 1, mono: true }, { l: 'UF', v: c.veiculo.uf, w: 1 },
        { l: 'CNPJ/CPF (fictício)', v: c.transportador?.reg ?? c.motorista.reg, w: 4, mono: true },
        { l: 'Endereço', v: c.transportador?.addr ?? '—', w: 4 }, { l: 'Município/UF', v: c.transportador ? `${c.transportador.city}/${c.transportador.uf}` : '—', w: 4 },
        { l: 'Quantidade', v: '1', w: 1 }, { l: 'Espécie', v: especie(c.product.category, c.product.unit), w: 3 }, { l: 'Marca', v: '—', w: 2 }, { l: 'Numeração', v: '—', w: 2 },
        { l: 'Peso bruto', v: `${fmt.n(gross)} kg`, w: 2 }, { l: 'Peso líquido', v: `${fmt.n(c.load.qty_kg)} kg`, w: 2 }] },
      { title: 'Dados do produto', table: {
        cols: ['Código', 'Descrição', 'NCM/SH', 'CFOP', 'Un.', 'Qtde.', 'Valor unit. (ONC)', 'Valor total (ONC)', 'BC ICMS', 'Valor ICMS', 'Alíq. ICMS'],
        rows: [[c.product.code.toUpperCase(), c.product.name, c.product.ncm ?? 'não cadastrado', c.fiscal.cfop, c.product.unit.toUpperCase(), fmt.n(c.load.quantity, 0),
                fmt.n(c.product.unit_price_onc, 4), fmt.n(total, 2), '0,00', '0,00', '0%']], right: [5, 6, 7, 8, 9] } },
      { title: 'Dados adicionais', fields: [{ l: 'Informações complementares', w: 12, v: [
        `Carga ${c.load.code} · frete ${c.order.code}${c.trade ? ` · pedido ${c.trade.code}` : ''}.`,
        `Origem: ${c.origem.facility} (${c.origem.city}/${c.origem.uf}). Destino: ${c.destino.facility} (${c.destino.city}/${c.destino.uf}).`,
        c.quality ? `Classificação na origem: umidade ${fmt.n(c.quality.umidade, 1)}%, impurezas ${fmt.n(c.quality.impureza, 1)}%, avariados ${fmt.n(c.quality.avariados, 1)}%.` : '',
        `Motorista: ${c.motorista.name} — CNH (virtual) ${c.motorista.cnh}.`,
        c.product.ncm ? 'NCM de referência — conferir na tabela vigente.' : 'NCM não cadastrado para este produto (admin → Cadastros → Produtos).',
        DISCLAIMER].filter(Boolean).join(' ') }, { l: 'Reservado ao fisco', v: '— (não se aplica: documento virtual)', w: 12 }] },
      { title: 'Retirada pelo transportador (campo da simulação)', text: 'Declaro ter recebido a carga descrita nesta nota para transporte até o destino indicado.',
        sigs: [{ key: 'motorista', role: 'Motorista', name: c.motorista.name }, { key: 'expedicao', role: 'Expedição', name: c.origem.org, auto: true }] },
    ],
    footer: DISCLAIMER,
  };
}

export function buildCte(c: LoadDocCtx): DocBody {
  const num = c.numbers.cte ?? 0;
  const t = c.transportador!;
  const key = virtualKey('57', t.uf, c.sim_at, t.reg, 1, num);
  const value = c.load.quantity * c.product.unit_price_onc;
  return {
    kind: 'cte', title: 'DACTE — Documento auxiliar do conhecimento de transporte (virtual)', subtitle: WATERMARK, number: String(num).padStart(9, '0'), series: '001', key, issuer: t.name,
    header: [{ l: 'Modelo', v: '57 (virtual)', w: 2 }, { l: 'Série', v: '001', w: 1 }, { l: 'Número', v: String(num).padStart(9, '0'), w: 2, mono: true },
      { l: 'Emissão', v: fmt.dt(c.sim_at), w: 2 }, { l: 'Chave (VIRTUAL)', v: key, w: 5, mono: true }],
    sections: [
      { title: 'Emitente (transportadora)', fields: [...partyFields(t, 'Razão social'), { l: 'RNTRC (fictício)', v: c.veiculo.rntrc, w: 3, mono: true },
        { l: 'Modal', v: 'Rodoviário', w: 3 }, { l: 'Tipo do CT-e', v: 'Normal', w: 3 }, { l: 'Tipo do serviço', v: 'Normal', w: 3 }] },
      { title: 'Prestação', fields: [{ l: 'CFOP — natureza da prestação', v: `${c.fiscal.cfop_transporte} — Prestação de serviço de transporte`, w: 6 },
        { l: 'Início da prestação', v: `${c.origem.city}/${c.origem.uf}`, w: 3 }, { l: 'Término da prestação', v: `${c.destino.city}/${c.destino.uf}`, w: 3 }] },
      { title: 'Remetente', fields: partyFields(c.emitente, 'Remetente') },
      { title: 'Destinatário', fields: partyFields(c.destinatario, 'Destinatário') },
      { title: 'Tomador do serviço', fields: partyFields(c.order.contractor, 'Tomador') },
      { title: 'Carga', fields: [{ l: 'Produto predominante', v: c.product.name, w: 4 }, { l: 'Outras características', v: especie(c.product.category, c.product.unit), w: 3 },
        { l: 'Valor total da carga', v: fmt.onc(value), w: 3 }, { l: 'Peso bruto (kg)', v: fmt.n(c.load.qty_kg), w: 2 }] },
      { title: 'Componentes do valor da prestação', table: { cols: ['Componente', 'Valor'], rows: [
        ['Frete peso', fmt.onc(c.freight_value_onc - c.order.tolls_onc)], ['Pedágio', fmt.onc(c.order.tolls_onc)], ['Valor total do serviço', fmt.onc(c.freight_value_onc)],
        ['Valor a receber', fmt.onc(c.freight_value_onc)]], right: [1] } },
      { title: 'Documentos originários', fields: [{ l: 'NF virtual', v: `nº ${String(c.numbers.nfe ?? 0).padStart(9, '0')} — emitente ${c.emitente.name}`, w: 12 }] },
      { title: 'Rodoviário', fields: [{ l: 'Placa', v: c.veiculo.plate, w: 2, mono: true }, { l: 'Veículo', v: `${c.veiculo.brand} ${c.veiculo.model} — ${c.veiculo.config}`, w: 6 },
        { l: 'Previsão de entrega', v: fmt.date(c.order.deadline_sim), w: 4 }, { l: 'Motorista', v: c.motorista.name, w: 6 }, { l: 'CNH (virtual)', v: c.motorista.cnh, w: 6, mono: true }] },
      { title: 'Observações', text: DISCLAIMER },
    ],
    footer: DISCLAIMER,
  };
}

export function buildMdfe(c: LoadDocCtx): DocBody {
  const num = c.numbers.mdfe ?? 0;
  const issuer = c.transportador ?? c.emitente;
  const key = virtualKey('58', issuer.uf, c.sim_at, issuer.reg, 1, num);
  return {
    kind: 'mdfe', title: 'DAMDFE — Documento auxiliar do manifesto de documentos fiscais (virtual)', subtitle: WATERMARK, number: String(num).padStart(9, '0'), series: '001', key, issuer: issuer.name,
    header: [{ l: 'Modelo', v: '58 (virtual)', w: 2 }, { l: 'Série', v: '001', w: 1 }, { l: 'Número', v: String(num).padStart(9, '0'), w: 2, mono: true },
      { l: 'Emissão', v: fmt.dt(c.sim_at), w: 2 }, { l: 'Chave (VIRTUAL)', v: key, w: 5, mono: true }],
    sections: [
      { title: 'Emitente', text: c.transportador ? 'Emitido pela transportadora.' : 'Transporte com autônomo (TAC): manifesto emitido pelo remetente da mercadoria (regra simplificada).',
        fields: partyFields(issuer, 'Razão social') },
      { title: 'Percurso', fields: [{ l: 'UF de carregamento', v: c.origem.uf, w: 2 }, { l: 'Município de carregamento', v: c.origem.city, w: 4 },
        { l: 'UF de descarregamento', v: c.destino.uf, w: 2 }, { l: 'Município de descarregamento', v: c.destino.city, w: 4 },
        { l: 'UFs de percurso', v: c.route_ufs.join(' → '), w: 12 }] },
      { title: 'Totais', fields: [{ l: 'Qtd. CT-e', v: c.transportador ? '1' : '0', w: 2 }, { l: 'Qtd. NF-e', v: '1', w: 2 },
        { l: 'Peso total da carga (kg)', v: fmt.n(c.load.qty_kg), w: 4 }, { l: 'Valor total da carga', v: fmt.onc(c.load.quantity * c.product.unit_price_onc), w: 4 }] },
      { title: 'Veículo de tração', fields: [{ l: 'Placa', v: c.veiculo.plate, w: 2, mono: true }, { l: 'RNTRC (fictício)', v: c.veiculo.rntrc, w: 3, mono: true },
        { l: 'Configuração', v: `${c.veiculo.config} (${c.veiculo.axles} eixos)`, w: 4 }, { l: 'Tara (kg)', v: fmt.n(c.veiculo.tare_kg), w: 3 }] },
      { title: 'Condutor', fields: [{ l: 'Nome', v: c.motorista.name, w: 6 }, { l: 'Registro (fictício)', v: c.motorista.reg, w: 6, mono: true }] },
      { title: 'Vale-pedágio', fields: [{ l: 'Responsável pelo pagamento', v: c.order.contractor.name, w: 6 }, { l: 'Fornecedor', v: 'ValePed Virtual (fictício)', w: 3 },
        { l: 'Valor', v: fmt.onc(c.order.tolls_onc), w: 3 }] },
      { title: 'Seguro da carga', fields: [{ l: 'Seguradora', v: 'Seguradora Estrada Segura (fictícia)', w: 6 }, { l: 'Apólice', v: `V-${digits(`apol:${issuer.reg}`, 8)}`, w: 3, mono: true },
        { l: 'Averbação', v: `AV-${digits(`av:${c.load.code}`, 10)}`, w: 3, mono: true }] },
      { title: 'Documentos vinculados', fields: [{ l: 'NF virtual', v: `nº ${String(c.numbers.nfe ?? 0).padStart(9, '0')}`, w: 6 },
        { l: 'CT-e virtual', v: c.transportador ? `nº ${String(c.numbers.cte ?? 0).padStart(9, '0')}` : '— (TAC)', w: 6 }] },
    ],
    footer: DISCLAIMER,
  };
}

export function buildCiot(c: LoadDocCtx): DocBody {
  return {
    kind: 'ciot', title: 'CIOT — Operação de transporte com autônomo (virtual)', subtitle: WATERMARK, number: `${digits(`ciot:${c.load.code}`, 12)}/${digits(`ciotv:${c.load.code}`, 4)}`,
    issuer: 'ONOOBI Pagamentos de Frete (instituição fictícia)',
    sections: [
      { title: 'Contratante', fields: partyFields(c.order.contractor, 'Contratante') },
      { title: 'Contratado (TAC)', fields: [{ l: 'Nome', v: c.motorista.name, w: 6 }, { l: 'Registro (fictício)', v: c.motorista.reg, w: 3, mono: true },
        { l: 'RNTRC (fictício)', v: c.motorista.rntrc ?? c.veiculo.rntrc, w: 3, mono: true }, { l: 'Veículo', v: `${c.veiculo.plate} — ${c.veiculo.config}`, w: 12 }] },
      { title: 'Operação', fields: [{ l: 'Origem', v: `${c.origem.city}/${c.origem.uf}`, w: 4 }, { l: 'Destino', v: `${c.destino.city}/${c.destino.uf}`, w: 4 },
        { l: 'Distância', v: `${fmt.n(c.order.distance_km)} km`, w: 4 }, { l: 'Produto', v: c.product.name, w: 6 }, { l: 'Peso', v: `${fmt.n(c.load.qty_kg)} kg`, w: 3 },
        { l: 'Valor do frete', v: fmt.onc(c.freight_value_onc), w: 3, strong: true }, { l: 'Forma de pagamento', v: 'Crédito na carteira ONC do motorista após a entrega', w: 12 }] },
    ],
    footer: DISCLAIMER,
  };
}

export function buildValePedagio(c: LoadDocCtx): DocBody {
  return {
    kind: 'vale_pedagio', title: 'Comprovante de vale-pedágio (virtual)', subtitle: WATERMARK, number: `VP-${digits(`vp:${c.load.code}`, 10)}`, issuer: 'ValePed Virtual (fictício)',
    sections: [{ fields: [{ l: 'Embarcador', v: c.order.contractor.name, w: 6 }, { l: 'Transportador', v: c.transportador?.name ?? c.motorista.name, w: 6 },
      { l: 'Placa', v: c.veiculo.plate, w: 3, mono: true }, { l: 'Eixos', v: String(c.veiculo.axles), w: 2 }, { l: 'Percurso', v: `${c.origem.city}/${c.origem.uf} → ${c.destino.city}/${c.destino.uf}`, w: 7 },
      { l: 'Valor antecipado', v: fmt.onc(c.order.tolls_onc), w: 4, strong: true }, { l: 'Emissão', v: fmt.dt(c.sim_at), w: 4 }, { l: 'Validade', v: fmt.date(c.order.deadline_sim), w: 4 }] }],
    footer: DISCLAIMER,
  };
}

export function buildOrdemCarregamento(c: LoadDocCtx): DocBody {
  return {
    kind: 'ordem_carregamento', title: 'Ordem de carregamento', subtitle: WATERMARK, number: `OC-${c.load.code}`, issuer: c.origem.org,
    sections: [{ fields: [{ l: 'Unidade', v: `${c.origem.facility} — ${c.origem.city}/${c.origem.uf}`, w: 8 }, { l: 'Emissão', v: fmt.dt(c.sim_at), w: 4 },
      { l: 'Produto', v: c.product.name, w: 6 }, { l: 'Quantidade', v: qtyTxt(c), w: 3 }, { l: 'Frete', v: c.order.code, w: 3 },
      { l: 'Motorista', v: c.motorista.name, w: 6 }, { l: 'Placa', v: c.veiculo.plate, w: 3, mono: true }, { l: 'Configuração', v: c.veiculo.config, w: 3 },
      { l: 'Posição na fila', v: c.queue ? `${c.queue.position}º` : '—', w: 3 }, { l: 'Doca/bica', v: c.queue ? `nº ${c.queue.dock}` : '—', w: 3 },
      { l: 'Tempo estimado de carregamento', v: c.queue ? `${fmt.n(c.queue.service_min, 1)} min` : '—', w: 6 }],
      text: 'Aguarde a chamada pelo app. Ao ser chamado, siga para a balança e depois para a doca indicada.' }],
    footer: DISCLAIMER,
  };
}

export function buildTicket(c: LoadDocCtx, stage: 'carregamento' | 'descarga'): DocBody {
  const at = stage === 'descarga' ? c.received!.sim_at : c.sim_at;
  const net = stage === 'descarga' ? c.received!.qty_kg : c.load.qty_kg;
  const gross = net + c.veiculo.tare_kg;
  const inAt = new Date(new Date(at).getTime() - 40 * 60_000).toISOString();
  const place = stage === 'descarga' ? c.destino : c.origem;
  const over = gross - c.veiculo.max_gross_kg;
  return {
    kind: 'ticket_pesagem', title: `Ticket de pesagem — ${stage === 'descarga' ? 'recebimento' : 'expedição'}`, subtitle: WATERMARK,
    number: `TP-${stage === 'descarga' ? 'D' : 'C'}-${c.load.code}`, issuer: place.org,
    sections: [
      { fields: [{ l: 'Balança', v: `Balança rodoviária 1 — ${place.facility} (simulação)`, w: 8 }, { l: 'Placa', v: c.veiculo.plate, w: 4, mono: true },
        { l: 'Motorista', v: c.motorista.name, w: 6 }, { l: 'Produto', v: c.product.name, w: 6 }] },
      { table: { cols: ['Pesagem', 'Data/hora', 'Peso (kg)'], right: [2], rows: stage === 'descarga'
        ? [['1ª (bruto, entrada)', fmt.dt(inAt), fmt.n(gross)], ['2ª (tara, saída)', fmt.dt(at), fmt.n(c.veiculo.tare_kg)], ['Líquido', '', fmt.n(net)]]
        : [['1ª (tara, entrada)', fmt.dt(inAt), fmt.n(c.veiculo.tare_kg)], ['2ª (bruto, saída)', fmt.dt(at), fmt.n(gross)], ['Líquido', '', fmt.n(net)]] } },
      { fields: [{ l: 'PBT máximo da configuração', v: `${fmt.n(c.veiculo.max_gross_kg)} kg`, w: 6 },
        { l: 'Situação', v: over > 0 ? `EXCESSO de ${fmt.n(over)} kg` : 'Dentro do limite', w: 6, strong: over > 0 }],
        sigs: [{ key: 'balanceiro', role: 'Balanceiro', name: place.org, auto: true }, { key: 'motorista', role: 'Motorista', name: c.motorista.name }] },
    ],
    footer: DISCLAIMER,
  };
}

export function buildLaudo(c: LoadDocCtx, stage: 'carregamento' | 'descarga'): DocBody {
  const q = c.quality ?? { umidade: null, impureza: null, avariados: null };
  const r = rng(hash32(`laudo:${c.load.code}:${stage}`));
  const jitter = (x: number | null) => (x == null ? null : Math.max(0, x + (stage === 'descarga' ? (r() - 0.4) * 0.6 : 0)));
  const place = stage === 'descarga' ? c.destino : c.origem;
  return {
    kind: 'laudo_classificacao', title: `Laudo de classificação — ${stage === 'descarga' ? 'recebimento' : 'expedição'}`, subtitle: WATERMARK,
    number: `LC-${stage === 'descarga' ? 'D' : 'C'}-${c.load.code}`, issuer: place.org,
    sections: [
      { fields: [{ l: 'Unidade', v: `${place.facility} — ${place.city}/${place.uf}`, w: 8 }, { l: 'Data', v: fmt.dt(stage === 'descarga' ? c.received!.sim_at : c.sim_at), w: 4 },
        { l: 'Produto', v: c.product.name, w: 6 }, { l: 'Carga', v: c.load.code, w: 3 }, { l: 'Placa', v: c.veiculo.plate, w: 3, mono: true }] },
      { table: { cols: ['Determinação', 'Resultado'], right: [1], rows: [
        ['Umidade', `${fmt.n(jitter(q.umidade), 1)} %`], ['Impurezas e matérias estranhas', `${fmt.n(jitter(q.impureza), 1)} %`],
        ['Avariados (total)', `${fmt.n(jitter(q.avariados), 1)} %`]] } },
      { text: 'Amostragem e classificação simuladas, inspiradas nos padrões oficiais de classificação vegetal (simplificados).',
        sigs: [{ key: 'classificador', role: 'Classificador(a) credenciado(a) — fictício', name: place.org, auto: true }] },
    ],
    footer: DISCLAIMER,
  };
}

export function buildRomaneio(c: LoadDocCtx): DocBody {
  return {
    kind: 'romaneio', title: 'Romaneio de carregamento', subtitle: WATERMARK, number: `ROM-${c.load.code}`, issuer: c.origem.org,
    sections: [
      { fields: [{ l: 'Unidade', v: `${c.origem.facility} — ${c.origem.city}/${c.origem.uf}`, w: 8 }, { l: 'Data', v: fmt.dt(c.sim_at), w: 4 },
        { l: 'Destino', v: `${c.destino.facility} — ${c.destino.city}/${c.destino.uf}`, w: 8 }, { l: 'Frete', v: c.order.code, w: 4 }] },
      { table: { cols: ['Produto', 'Quantidade', 'Peso líquido (kg)', 'Espécie'], right: [1, 2], rows: [[c.product.name, qtyTxt(c), fmt.n(c.load.qty_kg), especie(c.product.category, c.product.unit)]] } },
      { fields: [{ l: 'Motorista', v: c.motorista.name, w: 6 }, { l: 'Placa', v: c.veiculo.plate, w: 3, mono: true }, { l: 'Configuração', v: c.veiculo.config, w: 3 },
        { l: 'Lona/lacres', v: c.product.unit === 'L' ? `Lacres V-${digits(`lacre:${c.load.code}`, 6)} a V-${digits(`lacre2:${c.load.code}`, 6)}` : 'Carga enlonada', w: 12 }],
        sigs: [{ key: 'conferente', role: 'Conferente', name: c.origem.org, auto: true }, { key: 'motorista', role: 'Motorista', name: c.motorista.name }] },
    ],
    footer: DISCLAIMER,
  };
}

export function buildComprovanteEntrega(c: LoadDocCtx): DocBody {
  const rcv = c.received!;
  return {
    kind: 'comprovante_entrega', title: 'Comprovante de entrega (canhoto)', subtitle: WATERMARK, number: `CE-${c.load.code}`, issuer: c.destino.org,
    sections: [{ fields: [{ l: 'Nota fiscal virtual', v: `nº ${String(c.numbers.nfe ?? 0).padStart(9, '0')} — ${c.emitente.name}`, w: 8 }, { l: 'Recebido em', v: fmt.dt(rcv.sim_at), w: 4 },
      { l: 'Local', v: `${c.destino.facility} — ${c.destino.city}/${c.destino.uf}`, w: 8 }, { l: 'Quantidade recebida', v: `${fmt.n(rcv.qty_kg)} kg`, w: 4 },
      { l: 'Avaria constatada', v: `${fmt.n(rcv.damage_pct, 1)} %`, w: 4 }, { l: 'Verificação da viagem', v: rcv.verification, w: 8 }],
      sigs: [{ key: 'recebedor', role: 'Recebedor', name: c.destino.org, auto: true }, { key: 'motorista', role: 'Motorista', name: c.motorista.name }] }],
    footer: DISCLAIMER,
  };
}

export function buildReciboFrete(c: LoadDocCtx): DocBody {
  const rcv = c.received!;
  return {
    kind: 'recibo_frete', title: 'Recibo de pagamento do frete', subtitle: WATERMARK, number: `RF-${c.load.code}`, issuer: rcv.payer,
    sections: [{ fields: [{ l: 'Pagador', v: rcv.payer, w: 6 }, { l: 'Recebedor', v: rcv.payee, w: 6 }, { l: 'Carga', v: c.load.code, w: 3 }, { l: 'Frete', v: c.order.code, w: 3 },
      { l: 'Data', v: fmt.dt(rcv.sim_at), w: 6 }] },
      { table: { cols: ['Item', 'Valor'], right: [1], rows: [['Valor bruto do frete', fmt.onc(c.freight_value_onc)], ['Penalidades', fmt.onc(-(rcv.penalty_onc ?? 0))],
        ['Comissão da transportadora', fmt.onc(-(rcv.commission_onc ?? 0))], ['Líquido creditado', fmt.onc(rcv.net_payment_onc)]] },
        text: 'Pago em ONC pelo razão ONOOBI (moeda virtual, sem conversão para dinheiro).' }],
    footer: DISCLAIMER,
  };
}

// ---------------------------------------------------------------------------
// Documentos de cadastro (motorista, veículo, empresa, propriedade)
// ---------------------------------------------------------------------------
export function buildCnh(u: { id: string; name: string; since: string }, simNow: string): DocBody {
  return { kind: 'cnh', title: 'Carteira nacional de habilitação (VIRTUAL)', subtitle: WATERMARK, number: fakeCnh(u.id), issuer: 'Departamento de Trânsito do jogo (fictício)',
    sections: [{ fields: [{ l: 'Nome', v: u.name, w: 12, strong: true }, { l: 'Registro (fictício)', v: fakeCnh(u.id), w: 4, mono: true }, { l: 'Categoria', v: 'E', w: 2 },
      { l: 'Observações', v: 'EAR — exerce atividade remunerada', w: 6 }, { l: '1ª habilitação', v: fmt.date(fmt.addDays(u.since, -3650)), w: 4 },
      { l: 'Emissão', v: fmt.date(u.since), w: 4 }, { l: 'Validade', v: fmt.date(fmt.addDays(simNow, 1825)), w: 4 }, { l: 'Identificação', v: fakeReg(u.id, 'PF'), w: 12, mono: true }],
      sigs: [{ key: 'titular', role: 'Assinatura do titular', name: u.name }] }], footer: DISCLAIMER };
}
export function buildToxicologico(u: { id: string; name: string; since: string }): DocBody {
  return { kind: 'toxicologico', title: 'Exame toxicológico de larga janela (VIRTUAL)', subtitle: WATERMARK, number: `TOX-${digits(`tox:${u.id}`, 8)}`, issuer: 'Laboratório Vida na Estrada (fictício)',
    sections: [{ fields: [{ l: 'Nome', v: u.name, w: 8 }, { l: 'CNH (virtual)', v: fakeCnh(u.id), w: 4, mono: true }, { l: 'Data da coleta', v: fmt.date(u.since), w: 4 },
      { l: 'Resultado', v: 'NEGATIVO (simulado)', w: 4, strong: true }, { l: 'Validade', v: fmt.date(fmt.addDays(u.since, 912)), w: 4 }] }], footer: DISCLAIMER };
}
export function buildRntrc(e: { id: string; name: string; tipo: 'TAC' | 'ETC'; city: string; uf: string; since: string }): DocBody {
  return { kind: 'rntrc', title: 'Registro de transportador rodoviário de cargas (VIRTUAL)', subtitle: WATERMARK, number: fakeRntrc(e.id), issuer: 'Cadastro de transportadores do jogo (fictício)',
    sections: [{ fields: [{ l: 'Transportador', v: e.name, w: 8, strong: true }, { l: 'Categoria', v: e.tipo === 'TAC' ? 'TAC — autônomo' : 'ETC — empresa', w: 4 },
      { l: 'RNTRC (fictício)', v: fakeRntrc(e.id), w: 4, mono: true }, { l: 'Situação', v: 'ATIVO', w: 4 }, { l: 'Município', v: `${e.city}/${e.uf}`, w: 4 },
      { l: 'Cadastro', v: fmt.date(e.since), w: 6 }, { l: 'Validade', v: fmt.date(fmt.addDays(e.since, 1825)), w: 6 }] }], footer: DISCLAIMER };
}
export function buildCrlv(v: { id: string; plate: string; brand: string; model: string; config: string; axles: number; max_gross_kg: number; tare_kg: number; owner: string; owner_reg: string; city: string; uf: string; year: number }): DocBody {
  return { kind: 'crlv', title: 'Certificado de registro e licenciamento de veículo (VIRTUAL)', subtitle: WATERMARK, number: fakeRenavam(v.id), issuer: 'Departamento de Trânsito do jogo (fictício)',
    sections: [{ fields: [{ l: 'Placa', v: v.plate, w: 3, mono: true, strong: true }, { l: 'Código Renavam (fictício)', v: fakeRenavam(v.id), w: 5, mono: true }, { l: 'Exercício', v: String(v.year), w: 4 },
      { l: 'Marca/modelo', v: `${v.brand} ${v.model}`, w: 6 }, { l: 'Espécie/tipo', v: 'CARGA / CAMINHÃO TRATOR', w: 6 }, { l: 'Configuração', v: v.config, w: 6 },
      { l: 'Eixos', v: String(v.axles), w: 2 }, { l: 'PBT/PBTC (kg)', v: fmt.n(v.max_gross_kg), w: 2 }, { l: 'Tara (kg)', v: fmt.n(v.tare_kg), w: 2 },
      { l: 'Proprietário', v: v.owner, w: 8 }, { l: 'CNPJ/CPF (fictício)', v: v.owner_reg, w: 4, mono: true }, { l: 'Local', v: `${v.city}/${v.uf}`, w: 12 }] }], footer: DISCLAIMER };
}
export function buildCronotacografo(v: { id: string; plate: string; since: string }): DocBody {
  return { kind: 'cronotacografo', title: 'Certificado de verificação do cronotacógrafo (VIRTUAL)', subtitle: WATERMARK, number: `CV-${digits(`crono:${v.id}`, 9)}`, issuer: 'Posto de verificação metrológica do jogo (fictício)',
    sections: [{ fields: [{ l: 'Placa', v: v.plate, w: 4, mono: true }, { l: 'Nº de série do instrumento', v: `TC-${digits(`serie:${v.id}`, 8)}`, w: 4, mono: true },
      { l: 'Resultado', v: 'APROVADO (simulado)', w: 4, strong: true }, { l: 'Verificação', v: fmt.date(v.since), w: 6 }, { l: 'Validade', v: fmt.date(fmt.addDays(v.since, 730)), w: 6 }] }], footer: DISCLAIMER };
}
export function buildApolice(o: { id: string; name: string; reg: string; since: string }): DocBody {
  return { kind: 'apolice_rctrc', title: 'Apólice de seguro RCTR-C (VIRTUAL)', subtitle: WATERMARK, number: `V-${digits(`apol:${o.reg}`, 8)}`, issuer: 'Seguradora Estrada Segura (fictícia)',
    sections: [{ fields: [{ l: 'Segurado', v: o.name, w: 8 }, { l: 'CNPJ (fictício)', v: o.reg, w: 4, mono: true }, { l: 'Ramo', v: 'RCTR-C — responsabilidade civil do transportador rodoviário de carga', w: 12 },
      { l: 'Limite máximo por embarque', v: fmt.onc(2_000_000), w: 6 }, { l: 'Vigência', v: `${fmt.date(o.since)} a ${fmt.date(fmt.addDays(o.since, 365))}`, w: 6 }] }], footer: DISCLAIMER };
}
export function buildPropertyDoc(kind: 'car' | 'ccir' | 'itr', p: { id: string; name: string; owner: string; owner_reg: string; city: string; uf: string; area_ha: number; since: string; year: number }): DocBody {
  const base = [{ l: 'Imóvel', v: p.name, w: 8, strong: true }, { l: 'Município', v: `${p.city}/${p.uf}`, w: 4 }, { l: 'Titular', v: p.owner, w: 8 },
    { l: 'CNPJ/CPF (fictício)', v: p.owner_reg, w: 4, mono: true }, { l: 'Área total', v: `${fmt.n(p.area_ha, 2)} ha`, w: 4 }] as DocField[];
  if (kind === 'car') return { kind, title: 'Recibo de inscrição no CAR (VIRTUAL)', subtitle: WATERMARK, number: `${p.uf}-${digits(`car:${p.id}`, 7)}-V${digits(`car2:${p.id}`, 6)}`, issuer: 'Cadastro ambiental do jogo (fictício)',
    sections: [{ fields: [...base, { l: 'Situação', v: 'ATIVO (simulado)', w: 4 }, { l: 'Inscrição', v: fmt.date(p.since), w: 4 }],
      text: 'Áreas de preservação e reserva legal não são simuladas nesta versão.' }], footer: DISCLAIMER };
  if (kind === 'ccir') return { kind, title: 'Certificado de cadastro de imóvel rural (VIRTUAL)', subtitle: WATERMARK, number: `V${digits(`ccir:${p.id}`, 12)}`, issuer: 'Cadastro rural do jogo (fictício)',
    sections: [{ fields: [...base, { l: 'Código do imóvel (fictício)', v: `V${digits(`imovel:${p.id}`, 12)}`, w: 4, mono: true }, { l: 'Exercício', v: String(p.year), w: 4 }] }], footer: DISCLAIMER };
  return { kind, title: 'Recibo da declaração do ITR (VIRTUAL)', subtitle: WATERMARK, number: `ITR-${p.year}-${digits(`itr:${p.id}`, 8)}`, issuer: 'Receita do jogo (fictícia)',
    sections: [{ fields: [...base, { l: 'Exercício', v: String(p.year), w: 4 }, { l: 'Imposto devido', v: `${fmt.onc(0)} (não simulado)`, w: 4 }] }], footer: DISCLAIMER };
}
export function buildMatricula(p: { id: string; name: string; owner: string; owner_reg: string; city: string; uf: string; area_ha: number; since: string;
  price_onc: number; origem: 'compra' | 'cessao'; seller?: string }): DocBody {
  return { kind: 'matricula', title: 'Certidão de matrícula do imóvel rural (VIRTUAL)', subtitle: WATERMARK, number: `MAT-${digits(`mat:${p.id}`, 6)}`,
    issuer: 'Cartório de registro de imóveis do jogo (fictício)',
    sections: [
      { fields: [{ l: 'Imóvel', v: p.name, w: 8, strong: true }, { l: 'Município', v: `${p.city}/${p.uf}`, w: 4 }, { l: 'Proprietário', v: p.owner, w: 8 },
        { l: 'CNPJ/CPF (fictício)', v: p.owner_reg, w: 4, mono: true }, { l: 'Área', v: `${fmt.n(p.area_ha, 2)} ha`, w: 4 }, { l: 'Data do registro', v: fmt.date(p.since), w: 4 },
        { l: 'Valor da transação', v: p.origem === 'cessao' ? 'Cessão inicial (sem valor)' : fmt.onc(p.price_onc), w: 4 }] },
      { text: p.origem === 'compra'
        ? `R-1 — Compra e venda: o imóvel foi adquirido de ${p.seller ?? 'vendedor fictício'} por ${fmt.onc(p.price_onc)} (moeda virtual do jogo).`
        : 'R-1 — Cessão: área inicial cedida ao produtor pelo jogo para começar a produzir, sem valor de revenda.' },
    ],
    footer: DISCLAIMER };
}

export function buildOrgDoc(kind: 'ie_produtor' | 'alvara' | 'licenca_operacao' | 'avcb' | 'certificado_armazem',
  o: { id: string; name: string; reg: string; unit: string; city: string; uf: string; since: string; activity: string; capacity_t?: number | null }): DocBody {
  const titles: Record<typeof kind, string> = {
    ie_produtor: 'Comprovante de inscrição estadual de produtor rural (VIRTUAL)', alvara: 'Alvará de licença e funcionamento (VIRTUAL)',
    licenca_operacao: 'Licença de operação ambiental (VIRTUAL)', avcb: 'Auto de vistoria do Corpo de Bombeiros (VIRTUAL)', certificado_armazem: 'Certificado de unidade armazenadora (VIRTUAL)',
  };
  const issuer: Record<typeof kind, string> = {
    ie_produtor: 'Secretaria da Fazenda do jogo (fictícia)', alvara: 'Prefeitura do jogo (fictícia)', licenca_operacao: 'Órgão ambiental do jogo (fictício)',
    avcb: 'Corpo de Bombeiros do jogo (fictício)', certificado_armazem: 'Organismo certificador do jogo (fictício)',
  };
  const valid = kind === 'ie_produtor' ? null : fmt.addDays(o.since, kind === 'licenca_operacao' ? 1460 : kind === 'certificado_armazem' ? 1095 : 365);
  return { kind, title: titles[kind], subtitle: WATERMARK, number: kind === 'ie_produtor' ? fakeIE(o.id) : `${kind.slice(0, 3).toUpperCase()}-${digits(`${kind}:${o.id}:${o.unit}`, 8)}`, issuer: issuer[kind],
    sections: [{ fields: [{ l: 'Razão social / titular', v: o.name, w: 8, strong: true }, { l: 'CNPJ/CPF (fictício)', v: o.reg, w: 4, mono: true },
      { l: 'Unidade', v: o.unit, w: 8 }, { l: 'Município', v: `${o.city}/${o.uf}`, w: 4 }, { l: 'Atividade', v: o.activity, w: 8 },
      ...(o.capacity_t ? [{ l: 'Capacidade estática', v: `${fmt.n(o.capacity_t)} t`, w: 4 }] : []),
      { l: 'Emissão', v: fmt.date(o.since), w: 4 }, { l: 'Validade', v: valid ? fmt.date(valid) : 'indeterminada', w: 4 }, { l: 'Situação', v: 'REGULAR (simulado)', w: 4 }] }],
    footer: DISCLAIMER };
}
export function buildReceituario(r: { id: string; farm: string; owner_reg: string; field: string; city: string; uf: string; crop: string; area_ha: number;
  product: string; dose: string; total: string; op: string; sim_at: string }): DocBody {
  return { kind: 'receituario', title: 'Receituário agronômico (VIRTUAL)', subtitle: WATERMARK, number: `RA-${digits(`ra:${r.id}`, 8)}`, issuer: 'Responsável técnico fictício',
    sections: [
      { fields: [{ l: 'Produtor / propriedade', v: r.farm, w: 8 }, { l: 'CNPJ/CPF (fictício)', v: r.owner_reg, w: 4, mono: true }, { l: 'Talhão', v: r.field, w: 4 },
        { l: 'Município', v: `${r.city}/${r.uf}`, w: 4 }, { l: 'Cultura', v: r.crop, w: 4 }, { l: 'Área a tratar', v: `${fmt.n(r.area_ha, 2)} ha`, w: 4 }, { l: 'Operação', v: r.op, w: 8 }] },
      { table: { cols: ['Produto (genérico)', 'Dose', 'Quantidade total', 'Modo de aplicação'], rows: [[r.product, r.dose, r.total, r.op]] } },
      { text: 'Use EPI completo, respeite o intervalo de reentrada indicado em bula e as condições de vento e temperatura. Produtos genéricos e doses de simulação — não use como recomendação real.',
        sigs: [{ key: 'responsavel', role: 'Eng. agrônomo(a) responsável — fictício(a), registro V-' + digits(`crea:${r.id}`, 6), name: 'Responsável técnico', auto: true },
               { key: 'produtor', role: 'Produtor', name: r.farm, auto: true }] },
    ],
    footer: DISCLAIMER };
}

/** Lista de assinaturas pendentes de um documento para quem tem a vaga indicada. */
export function sigSlots(body: DocBody): SigSlot[] { return body.sections.flatMap((s) => s.sigs ?? []); }

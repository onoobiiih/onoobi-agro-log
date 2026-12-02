// Gerador de PDF simples (sem dependências) para os relatórios de publicidade: A4, Helvetica com acentos (WinAnsi),
// títulos, tabelas e barras. Abre em qualquer celular ou computador e pode ser enviado ao patrocinador.

const W = 595.28, H = 841.89, M = 40;
const WIN: Record<string, number> = { '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c,
  'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f };

function winAnsi(s: string): number[] {
  const out: number[] = [];
  for (const ch of s.normalize('NFC')) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c < 127) out.push(c);
    else if (c >= 160 && c <= 255) out.push(c);
    else if (WIN[ch]) out.push(WIN[ch]);
    else out.push(63); // '?'
  }
  return out;
}
const pdfStr = (s: string) => {
  let o = '(';
  for (const b of winAnsi(s)) {
    if (b === 40 || b === 41 || b === 92) o += '\\' + String.fromCharCode(b);
    else if (b < 128) o += String.fromCharCode(b);
    else o += '\\' + b.toString(8).padStart(3, '0');
  }
  return o + ')';
};
// larguras aproximadas da Helvetica (por mil) para quebrar linhas
const approxW = (s: string, size: number, bold = false) => [...s].reduce((n, ch) => n + (/[ilIj.,:;!'|]/.test(ch) ? 0.28 : /[mwMW]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.66 : 0.54), 0) * size * (bold ? 1.06 : 1);
const rgb = (hex: string) => { const n = parseInt(hex.replace('#', ''), 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255].map((x) => x.toFixed(3)).join(' '); };

export class PdfReport {
  private pages: string[] = [];
  private ops: string[] = [];
  y = H - M;
  constructor(private title: string, private subtitle = '', private header = 'ONOOBI AGRO LOG — MEDIA & ADVERTISING CENTER') { this.newPage(); }

  private newPage() {
    if (this.ops.length) this.pages.push(this.ops.join('\n'));
    this.ops = [];
    this.y = H - M;
    // cabeçalho
    this.rect(0, H - 6, W, 6, '#2e7d32');
    this.raw(M, H - 28, 9, this.header, true, '#2e7d32');
    this.raw(W - M - approxW(this.title, 9), H - 28, 9, this.title, false, '#555555');
    this.y = H - 50;
  }
  private raw(x: number, y: number, size: number, text: string, bold = false, color = '#1d2a1f') {
    this.ops.push(`BT ${rgb(color)} rg /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td ${pdfStr(text)} Tj ET`);
  }
  rect(x: number, y: number, w: number, h: number, color: string) { this.ops.push(`${rgb(color)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`); }
  private need(h: number) { if (this.y - h < M) this.newPage(); }

  heading(text: string, size = 15) { this.need(size + 14); this.y -= size + 6; this.raw(M, this.y, size, text, true); this.y -= 6; return this; }
  text(text: string, size = 10, opts: { bold?: boolean; color?: string } = {}) {
    const maxW = W - 2 * M;
    for (const para of String(text).split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/)) {
        const t = line ? `${line} ${word}` : word;
        if (approxW(t, size, opts.bold) > maxW && line) { this.need(size + 4); this.y -= size + 4; this.raw(M, this.y, size, line, opts.bold, opts.color); line = word; }
        else line = t;
      }
      this.need(size + 4); this.y -= size + 4; this.raw(M, this.y, size, line, opts.bold, opts.color);
    }
    return this;
  }
  space(h = 8) { this.y -= h; return this; }
  /** Reserva uma faixa de altura h na página (quebra se preciso) e devolve a coordenada y da base. */
  block(h: number) { this.need(h); this.y -= h; return this.y; }
  get width() { return W - 2 * M; }
  get margin() { return M; }
  /** Texto em posição livre (para gráficos). */
  label(x: number, y: number, size: number, text: string, color = '#1d2a1f', bold = false) { this.raw(x, y, size, text, bold, color); return this; }
  /** Linha/polilinha (traço). */
  line(points: [number, number][], color = '#1d2a1f', width = 1, close = false) {
    if (points.length < 2) return this;
    this.ops.push(`${rgb(color)} RG ${width.toFixed(2)} w 1 J 1 j ${points.map(([x, y], i) => `${x.toFixed(2)} ${y.toFixed(2)} ${i ? 'l' : 'm'}`).join(' ')}${close ? ' h' : ''} S`);
    return this;
  }

  /** Cartões de números (2 a 4 por linha). */
  stats(items: [string, string][]) {
    const per = Math.min(4, items.length), gap = 8, w = (W - 2 * M - gap * (per - 1)) / per, h = 46;
    for (let i = 0; i < items.length; i += per) {
      this.need(h + 8);
      this.y -= h;
      items.slice(i, i + per).forEach(([label, value], j) => {
        const x = M + j * (w + gap);
        this.rect(x, this.y, w, h, '#f1efe7');
        this.raw(x + 8, this.y + h - 15, 8, label, false, '#555555');
        this.raw(x + 8, this.y + 10, 15, value, true);
      });
      this.y -= 8;
    }
    return this;
  }

  /** Tabela simples (colunas com larguras relativas; números à direita). */
  table(head: string[], rows: (string | number)[][], widths?: number[]) {
    const total = W - 2 * M, ws = (widths ?? head.map(() => 1)), sum = ws.reduce((a, b) => a + b, 0);
    const cols = ws.map((w) => (w / sum) * total), size = 8.5, rh = 15;
    const draw = (cells: (string | number)[], bold: boolean, fill?: string) => {
      this.need(rh);
      this.y -= rh;
      if (fill) this.rect(M, this.y - 3, total, rh, fill);
      let x = M;
      cells.forEach((c, i) => {
        let s = String(c ?? '');
        while (s.length > 2 && approxW(s, size, bold) > cols[i] - 6) s = s.slice(0, -2) + '…';
        const right = typeof c === 'number' || /^[\d.,%\s-]+(s|min)?$/.test(s);
        this.raw(right ? x + cols[i] - 4 - approxW(s, size, bold) : x + 3, this.y + 1, size, s, bold);
        x += cols[i];
      });
    };
    draw(head, true, '#e3eadf');
    rows.forEach((r, i) => draw(r, false, i % 2 ? '#f7f6f1' : undefined));
    this.y -= 6;
    return this;
  }

  /** Barras horizontais (ex.: exibições por dia). */
  bars(items: { label: string; value: number }[], color = '#2e7d32', fmt = (n: number) => n.toLocaleString('pt-BR')) {
    const max = Math.max(1, ...items.map((i) => i.value)), lw = 90, bw = W - 2 * M - lw - 60, rh = 13;
    for (const it of items) {
      this.need(rh);
      this.y -= rh;
      this.raw(M, this.y + 2, 8, it.label);
      this.rect(M + lw, this.y + 1, Math.max(1, (it.value / max) * bw), 9, color);
      this.raw(M + lw + Math.max(1, (it.value / max) * bw) + 4, this.y + 2, 8, fmt(it.value));
    }
    this.y -= 6;
    return this;
  }

  toBytes(): Uint8Array {
    this.pages.push(this.ops.join('\n'));
    this.ops = [];
    const objs: (string | Uint8Array)[] = [];
    const add = (o: string) => { objs.push(o); return objs.length; };
    const catalog = add(''), pagesObj = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids: number[] = [];
    this.pages.forEach((content, i) => {
      const footer = `BT 0.45 0.45 0.45 rg /F1 8 Tf ${M} 22 Td ${pdfStr(`${this.subtitle}  ·  página ${i + 1} de ${this.pages.length}`)} Tj ET`;
      const stream = `${content}\n${footer}`;
      const bytes = new Uint8Array(winAnsiBytes(stream));
      const s = add(`<< /Length ${bytes.length} >>\nstream\n`);
      objs[s - 1] = concatStream(objs[s - 1] as string, bytes);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${s} 0 R >>`));
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    const info = add(`<< /Title ${pdfStr(this.title)} /Producer (ONOOBI AGRO LOG) /CreationDate (D:${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}Z) >>`);
    const chunks: Uint8Array[] = [];
    let len = 0;
    const push = (b: Uint8Array) => { chunks.push(b); len += b.length; };
    const latin = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0) & 255));
    push(latin('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n'));
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(len);
      push(latin(`${i + 1} 0 obj\n`));
      push(typeof o === 'string' ? latin(o) : o);
      push(latin('\nendobj\n'));
    });
    const xref = len;
    push(latin(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`));
    push(latin(`trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`));
    const out = new Uint8Array(len);
    let p = 0;
    for (const c of chunks) { out.set(c, p); p += c.length; }
    return out;
  }
}

// o conteúdo da página já vem com os textos convertidos (pdfStr gera só ASCII + escapes octais)
function winAnsiBytes(s: string): number[] { return [...s].map((c) => c.charCodeAt(0) & 255); }
function concatStream(head: string, body: Uint8Array): Uint8Array {
  const h = new Uint8Array([...head].map((c) => c.charCodeAt(0) & 255));
  const tail = new Uint8Array([...'\nendstream'].map((c) => c.charCodeAt(0)));
  const out = new Uint8Array(h.length + body.length + tail.length);
  out.set(h); out.set(body, h.length); out.set(tail, h.length + body.length);
  return out;
}

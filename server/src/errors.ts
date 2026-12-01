export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (msg: string, code = 'REQUISICAO_INVALIDA') => new AppError(400, code, msg);
export const unauthorized = (msg = 'Faça login para continuar') => new AppError(401, 'NAO_AUTENTICADO', msg);
export const forbidden = (msg = 'Você não tem permissão para esta ação') => new AppError(403, 'SEM_PERMISSAO', msg);
export const notFound = (msg = 'Registro não encontrado') => new AppError(404, 'NAO_ENCONTRADO', msg);
export const conflict = (msg: string, code = 'CONFLITO') => new AppError(409, code, msg);

const VALIDATION_CODES = new Set([
  'QUANTIDADE_INVALIDA', 'VALOR_INVALIDO', 'PRAZO_INVALIDO', 'PRODUTO_INCOMPATIVEL', 'CARRETA_INCOMPATIVEL',
  'EXCESSO_DE_PESO', 'ORIGEM_INVALIDA', 'DESTINO_INVALIDO', 'ACAO_INVALIDA', 'CARGA_MINIMA', 'TRANSFERENCIA_INVALIDA',
]);

/** Converte erros do Postgres (RAISE 'CODIGO: mensagem') em respostas amigáveis. */
export function fromDbError(e: any): AppError | null {
  const errno = e?.errno ?? e?.code;
  const message: string = e?.message ?? '';
  if (errno === 'P0001') {
    const m = /^([A-Z_]+): (.*)$/s.exec(message);
    if (m) return new AppError(VALIDATION_CODES.has(m[1]) ? 422 : 409, m[1], m[2]);
    return new AppError(409, 'REGRA_DE_NEGOCIO', message);
  }
  if (errno === '23505') return new AppError(409, 'DUPLICADO', 'Registro duplicado');
  if (errno === '23503') return new AppError(422, 'REFERENCIA_INVALIDA', 'Referência a um registro inexistente');
  if (errno === '23514') return new AppError(422, 'RESTRICAO_VIOLADA', 'Valor fora das regras permitidas');
  if (errno === '22P02') return new AppError(400, 'IDENTIFICADOR_INVALIDO', 'Identificador ou valor em formato inválido');
  if (errno === '40P01' || errno === '40001') return new AppError(503, 'TENTE_NOVAMENTE', 'Operação concorrente; tente novamente');
  return null;
}

import { api, type Lead } from './api';

export type Funil = 'pj' | 'pf';
export type SituacaoNegociacao = 'aberta' | 'ganha' | 'perdida';
export type Modalidade = 'fixo' | 'mensal' | 'hora' | 'exito';
export interface Etapa { id: string; nome: string }

export interface Negociacao {
  id: number;
  funil: Funil;
  etapa: string;
  situacao: SituacaoNegociacao;
  nome: string;
  contato_nome: string | null;
  telefone: string | null;
  email: string | null;
  assunto: string;
  area: string | null;
  origem: string;
  indicado_por: string | null;
  modalidade: Modalidade;
  /** null = sem valor ou a pessoa não vê valores (ve_valores) */
  valor_centavos: number | null;
  observacoes: string | null;
  motivo_perda: string | null;
  motivo_perda_nome: string | null;
  detalhe_perda: string | null;
  responsavel_id: number | null;
  responsavel_nome: string | null;
  lead_id: number | null;
  cliente_id: number | null;
  cliente_nome: string | null;
  caso_id: number | null;
  caso_titulo: string | null;
  etapa_desde: string;
  encerrada_em: string | null;
  criado_em: string;
  proxima_acao: { id: number; titulo: string; vencimento: string | null; responsavel_id: number | null } | null;
  proposta: { versao: number; situacao: SituacaoProposta; validade: string | null } | null;
}
export type SituacaoProposta = 'rascunho' | 'enviada' | 'aceita' | 'recusada' | 'substituida';
export interface Proposta {
  id: number;
  versao: number;
  descricao: string;
  modalidade: Modalidade;
  valor_centavos: number | null;
  valor_percentual: number | null;
  validade: string | null;
  situacao: SituacaoProposta;
  enviada_em: string | null;
}
export interface QuadroCrm {
  funil: Funil;
  etapas: Etapa[];
  motivos: Array<{ id: string; nome: string }>;
  contagem: Record<Funil, number>;
  oportunidades: Negociacao[];
  ve_valores: boolean;
  resumo: {
    abertas: number; sem_acao: number; atrasadas: number; valor_centavos: number | null; valor_mensal_centavos: number | null;
    dias: number; ganhas: number; perdidas: number; conversao: number | null; motivos: Array<{ id: string; nome: string; total: number }>;
  };
  contatos: Array<Pick<Lead, 'id' | 'nome' | 'telefone' | 'email' | 'mensagem' | 'origem'> & { area: string | null; resumo: string | null; urgente: boolean; ultima_entrada_em: string }>;
}
export interface FichaCrm {
  oportunidade: Negociacao;
  propostas: Proposta[];
  historico: Array<{ id: number; tipo: string; texto: string; criado_em: string; usuario_nome: string | null }>;
  etapas: Etapa[];
  ve_valores: boolean;
}
export type DadosNegociacao = Partial<Pick<Negociacao, 'funil' | 'nome' | 'contato_nome' | 'telefone' | 'email' | 'assunto' | 'area' | 'origem'
  | 'indicado_por' | 'modalidade' | 'valor_centavos' | 'observacoes' | 'responsavel_id'>>;
export interface AcaoCrm { titulo?: string; vencimento?: string; responsavel_id?: number; concluir_atual?: boolean }
export type DadosProposta = Pick<Proposta, 'descricao' | 'modalidade' | 'valor_centavos' | 'valor_percentual' | 'validade'>;

const N = '/api/crm/oportunidades';
export const crmApi = {
  quadro: (funil: Funil, situacao: SituacaoNegociacao, minhas: boolean) =>
    api<QuadroCrm>(`/api/crm?funil=${funil}&situacao=${situacao}${minhas ? '&responsavel=eu' : ''}`),
  ficha: (id: number) => api<FichaCrm>(`${N}/${id}`),
  criar: (d: DadosNegociacao & { lead_id?: number; cliente_id?: number; proxima_acao?: AcaoCrm }) =>
    api<{ oportunidade: Negociacao }>(N, { method: 'POST', body: d }),
  editar: (id: number, d: DadosNegociacao) => api<FichaCrm>(`${N}/${id}`, { method: 'PATCH', body: d }),
  apagar: (id: number) => api<{ id: number }>(`${N}/${id}`, { method: 'DELETE' }),
  mover: (id: number, etapa: string) => api<FichaCrm>(`${N}/${id}/etapa`, { method: 'POST', body: { etapa } }),
  acao: (id: number, d: AcaoCrm) => api<FichaCrm>(`${N}/${id}/proxima-acao`, { method: 'POST', body: d }),
  nota: (id: number, texto: string) => api<FichaCrm>(`${N}/${id}/nota`, { method: 'POST', body: { texto } }),
  ganhar: (id: number, d: { abrir_caso: boolean; cliente_id?: number; cliente_novo?: boolean }) =>
    api<FichaCrm & { cliente_id: number; caso_id: number | null }>(`${N}/${id}/ganhar`, { method: 'POST', body: d }),
  perder: (id: number, motivo: string, detalhe: string) => api<FichaCrm>(`${N}/${id}/perder`, { method: 'POST', body: { motivo, detalhe: detalhe || undefined } }),
  reabrir: (id: number) => api<FichaCrm>(`${N}/${id}/reabrir`, { method: 'POST' }),
  proposta: (id: number, d: DadosProposta) => api<FichaCrm>(`${N}/${id}/propostas`, { method: 'POST', body: d }),
  situacaoProposta: (id: number, situacao: 'enviada' | 'aceita' | 'recusada') => api<FichaCrm>(`/api/crm/propostas/${id}`, { method: 'PATCH', body: { situacao } }),
};

import { api } from './api';
import type { Modalidade } from './api-crm';

export type SituacaoContrato = 'minuta' | 'revisao' | 'assinatura' | 'vigente' | 'encerrado' | 'cancelado';
export type LadoContrato = 'escritorio' | 'cliente';
export type Recorrencia = 'unica' | 'mensal' | 'trimestral' | 'semestral' | 'anual';
export type Risco = 'alto' | 'medio' | 'baixo';

export interface Contrato {
  id: number; lado: LadoContrato; tipo: string; tipo_nome: string; titulo: string; objeto: string | null; situacao: SituacaoContrato;
  contrato_pai_id: number | null; pai_titulo: string | null; cliente_id: number | null; cliente_nome: string | null;
  contraparte_nome: string | null; contraparte_documento: string | null; caso_id: number | null; caso_titulo: string | null; oportunidade_id: number | null;
  peca_id: number | null; peca_titulo: string | null; peca_versao: number | null; documento_id: number | null; documento_nome: string | null;
  modalidade: Modalidade | null; valor_centavos: number | null; valor_percentual: number | null;
  inicio: string | null; fim: string | null; renovacao: 'expressa' | 'automatica'; renovacao_meses: number | null; aviso_previo_dias: number | null;
  limite_aviso: string | null; indice_reajuste: string | null; proximo_reajuste: string | null; ultimo_reajuste: string | null;
  aprovado_em: string | null; aprovado_por_nome: string | null; aprovacao_valida: boolean; assinado_em: string | null; encerrado_em: string | null;
  motivo_encerramento: string | null; observacoes: string | null; responsavel_id: number | null; responsavel_nome: string | null; honorario_id: number | null;
  signatarios_total: number; signatarios_assinaram: number; riscos_altos: number; obrigacoes_abertas: number; proxima_obrigacao: string | null;
  aviso: { texto: string; quando: string } | null;
}
export interface Signatario { id: number; nome: string; email: string | null; papel: 'parte' | 'testemunha' | 'interveniente'; assinou_em: string | null }
export interface Clausula { id: number; clausula: string; orientacao: string | null; risco: Risco | null; analise: string | null; redacao: string | null; resolvida: boolean }
export interface Obrigacao { id: number; descricao: string; quem: 'nos' | 'contraparte'; recorrencia: Recorrencia; vencimento: string; situacao: 'aberta' | 'cumprida' | 'cancelada'; responsavel_nome: string | null }
export interface FichaContrato {
  contrato: Contrato; ve_valores: boolean; pode_decidir: boolean; signatarios: Signatario[]; clausulas: Clausula[]; obrigacoes: Obrigacao[];
  historico: Array<{ id: number; texto: string; nota: boolean; criado_em: string; usuario_nome: string | null }>;
  aditivos: Array<{ id: number; titulo: string; situacao: SituacaoContrato; assinado_em: string | null }>; campos_pendentes: string[];
}
export type FiltroContratos = 'vigente' | 'elaboracao' | 'decidir' | 'encerrado' | 'cancelado';
export interface ListaContratos {
  contratos: Contrato[]; tipos: Array<{ id: string; nome: string }>; ve_valores: boolean; pode_decidir: boolean;
  resumo: { vigentes: number; elaboracao: number; assinatura: number; decidir: number; obrigacoes_atrasadas: number; sem_via: number; mensal_centavos: number | null };
}
export type DadosContrato = Partial<Pick<Contrato, 'lado' | 'tipo' | 'titulo' | 'objeto' | 'cliente_id' | 'contraparte_nome' | 'contraparte_documento' | 'modalidade' | 'valor_centavos'
  | 'valor_percentual' | 'inicio' | 'fim' | 'renovacao' | 'renovacao_meses' | 'aviso_previo_dias' | 'indice_reajuste' | 'proximo_reajuste' | 'observacoes' | 'responsavel_id'>>;

const post = (caminho: string, body: object = {}) => api<FichaContrato>(`/api/contratos/${caminho}`, { method: 'POST', body });
export const contratosApi = {
  listar: (situacao: FiltroContratos, lado: LadoContrato | '') => api<ListaContratos>(`/api/contratos?situacao=${situacao}${lado ? `&lado=${lado}` : ''}`),
  ficha: (id: number) => api<FichaContrato>(`/api/contratos/${id}`),
  criar: (d: DadosContrato & { oportunidade_id?: number; contrato_pai_id?: number; ja_assinado?: boolean; assinado_em?: string }) => api<FichaContrato>('/api/contratos', { method: 'POST', body: d }),
  editar: (id: number, d: DadosContrato) => api<FichaContrato>(`/api/contratos/${id}`, { method: 'PATCH', body: d }),
  apagar: (id: number) => api<{ apagado: boolean }>(`/api/contratos/${id}`, { method: 'DELETE', body: {} }),
  acao: (id: number, acao: string, d: object = {}) => post(`${id}/${acao}`, d),
  clausula: (id: number, d: Partial<Clausula>) => api<FichaContrato>(`/api/contratos/clausulas/${id}`, { method: 'PATCH', body: d }),
  assinou: (id: number, data: string | null) => api<FichaContrato>(`/api/contratos/signatarios/${id}`, { method: 'PATCH', body: { assinou_em: data } }),
  cumprir: (id: number) => post(`obrigacoes/${id}/cumprir`),
  remover: (tipo: 'clausulas' | 'signatarios' | 'obrigacoes', id: number) => api<FichaContrato>(`/api/contratos/${tipo}/${id}`, { method: 'DELETE', body: {} }),
};

/** abre a tela Contratos já na ficha (usado pelo CRM) */
export function abrirContrato(id: number) {
  sessionStorage.setItem('rito-contrato', String(id));
  window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'contratos' }));
}

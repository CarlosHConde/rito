import { api } from './api';

export interface DuasEtapas { ligada: boolean; desde: string | null; reservas: number }
export interface Resumo { ligado: boolean; hora: number; ultimo: string | null; erro: string | null; disponivel: boolean; email: string }
export interface LinhaPlanilha { linha: number; nome: string | null; motivo: string }
export interface PreviaImportacao {
  total: number; entram: number; pulados: LinhaPlanilha[]; erros: LinhaPlanilha[]; avisos: LinhaPlanilha[]; colunas: string[]; ignoradas: string[]; gravado: boolean;
  amostra: Array<{ nome: string; tipo_pessoa: 'PF' | 'PJ'; telefone: string | null; email: string | null }>;
}

export const usoApi = {
  duasEtapas: () => api<DuasEtapas>('/api/eu/duas-etapas'),
  iniciarDuasEtapas: (senha: string) => api<{ segredo: string; endereco: string }>('/api/eu/duas-etapas/iniciar', { method: 'POST', body: { senha } }),
  confirmarDuasEtapas: (codigo: string) => api<{ codigos_reserva: string[] }>('/api/eu/duas-etapas/confirmar', { method: 'POST', body: { codigo } }),
  desligarDuasEtapas: (senha: string, codigo: string) => api<{ ligada: boolean }>('/api/eu/duas-etapas/desligar', { method: 'POST', body: { senha, codigo } }),
  destravarPessoa: (id: number) => api<{ ok: boolean }>(`/api/equipe/${id}/duas-etapas/desligar`, { method: 'POST', body: {} }),
  resumo: () => api<Resumo>('/api/eu/resumo'),
  salvarResumo: (ligado: boolean, hora: number) => api<Resumo>('/api/eu/resumo', { method: 'PUT', body: { ligado, hora } }),
  testarResumo: () => api<{ enviado: boolean; email: string }>('/api/eu/resumo/testar', { method: 'POST', body: {} }),
  agenda: () => api<{ ligada: boolean }>('/api/eu/agenda'),
  gerarAgenda: () => api<{ caminho: string; endereco: string | null }>('/api/eu/agenda', { method: 'POST', body: {} }),
  desligarAgenda: () => api<{ ligada: boolean }>('/api/eu/agenda', { method: 'DELETE', body: {} }),
  importarClientes: (texto: string, so_previa: boolean) => api<PreviaImportacao>('/api/clientes/importar', { method: 'POST', body: { texto, so_previa } }),
};

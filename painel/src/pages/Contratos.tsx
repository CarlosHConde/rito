// Contratos (CLM): do escritório e dos clientes. A ficha conduz pelas etapas: minuta, revisão, assinatura e vigência,
// com um único próximo passo em destaque. Minuta abre no editor de peças; avisos e obrigações viram tarefas.
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { AlertTriangle, CalendarClock, Check, FileSignature, FileText, ListChecks, Paperclip, Pencil, Plus, Trash2, Wallet } from 'lucide-react';
import { ErroApi, cargoPode, clientesApi, arquivosApi, equipeApi, type Cliente, type MembroEquipe, type SessaoRito } from '../lib/api';
import {
  contratosApi, type Clausula, type Contrato, type DadosContrato, type FichaContrato, type FiltroContratos, type LadoContrato, type ListaContratos, type Recorrencia, type Risco, type SituacaoContrato,
} from '../lib/api-contratos';
import type { Modalidade } from '../lib/api-crm';
import { diffDiasIso, formatarCentavosInput, formatarCpfCnpj, hojeIso, parseReaisParaCentavos } from '../lib/format';
import { SeletorCliente } from '../components/SeletorCliente';
import { Botao, Busca, Campo, Chips, Grupo, Kpi, Modal, Pagina, Pilula, Tabela, Topo, Vazio, dataBr, reais } from '../ui/kit';
import './crm.css';
import './contratos.css';

const SITUACAO: Record<SituacaoContrato, { nome: string; tom?: 'ok' | 'urgente' | 'alerta' | 'suave' }> = {
  minuta: { nome: 'Minuta', tom: 'suave' }, revisao: { nome: 'Em revisão' }, assinatura: { nome: 'Em assinatura', tom: 'alerta' },
  vigente: { nome: 'Vigente', tom: 'ok' }, encerrado: { nome: 'Encerrado', tom: 'suave' }, cancelado: { nome: 'Cancelado', tom: 'suave' },
};
const PASSOS: SituacaoContrato[] = ['minuta', 'revisao', 'assinatura', 'vigente'];
const MODALIDADE: Record<Modalidade, string> = { fixo: 'Valor fixo', mensal: 'Mensal', hora: 'Por hora', exito: 'Êxito' };
const REPETE: Record<Recorrencia, string> = { unica: 'Uma vez', mensal: 'Todo mês', trimestral: 'A cada 3 meses', semestral: 'A cada 6 meses', anual: 'Todo ano' };
const RISCO: Record<Risco, string> = { alto: 'Alto', medio: 'Médio', baixo: 'Baixo' };
const PAPEL = { parte: 'Parte', testemunha: 'Testemunha', interveniente: 'Interveniente' } as const;
const CAMPO_MINUTA: Record<string, string> = {
  'cliente.qualificacao': 'qualificação do cliente', 'cliente.nome': 'nome do cliente', 'contraparte.nome': 'outra parte', 'contraparte.documento': 'documento da outra parte', 'contrato.objeto': 'objeto',
  'contrato.valor': 'valor', 'contrato.vigencia': 'vigência', 'escritorio.cidade': 'cidade do escritório', 'advogado.oab': 'OAB do advogado',
};
const msg = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const sufixo = (m: Modalidade | null) => (m === 'mensal' ? '/mês' : m === 'hora' ? '/hora' : '');
const valorDe = (c: Contrato) => [c.valor_centavos != null && `${reais(c.valor_centavos)}${sufixo(c.modalidade)}`, c.valor_percentual != null && `${c.valor_percentual.toLocaleString('pt-BR')}% de êxito`].filter(Boolean).join(' + ');
const outraParte = (c: Contrato) => (c.lado === 'cliente' ? [c.cliente_nome, c.contraparte_nome].filter(Boolean).join(' × ') : c.cliente_nome || c.contraparte_nome || '');
const abrirPeca = (id: number) => window.dispatchEvent(new CustomEvent('rito:abrir-peca', { detail: id }));

export function PaginaContratos({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo?: () => void }) {
  const [filtro, setFiltro] = useState<FiltroContratos>('vigente');
  const [lado, setLado] = useState<LadoContrato | ''>('');
  const [busca, setBusca] = useState('');
  const [l, setL] = useState<ListaContratos | null>(null);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [nova, setNova] = useState(false);
  const [aberto, setAberto] = useState<number | null>(() => { const id = Number(sessionStorage.getItem('rito-contrato')) || null; sessionStorage.removeItem('rito-contrato'); return id; });
  const podeCriar = cargoPode(sessao, 'contratos', 'criar');

  const carregar = useCallback(async () => {
    try { setL(await contratosApi.listar(filtro, lado)); setErro(null); } catch (e) { setErro(msg(e, 'Não foi possível carregar os contratos.')); }
  }, [filtro, lado]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => null); }, []);
  useEffect(() => { if (!aviso) return undefined; const t = setTimeout(() => setAviso(null), 6000); return () => clearTimeout(t); }, [aviso]);
  const mudou = useCallback(() => { void carregar(); onAtualizarResumo?.(); }, [carregar, onAtualizarResumo]);

  const termo = busca.trim().toLowerCase();
  const lista = useMemo(() => (l?.contratos || []).filter((c) => !termo || [c.titulo, c.cliente_nome, c.contraparte_nome, c.tipo_nome, c.objeto].some((x) => x?.toLowerCase().includes(termo))), [l, termo]);
  const r = l?.resumo;

  return (
    <Pagina>
      <Topo titulo="Contratos" sub="Do rascunho ao encerramento, com aviso antes de vencer, renovar ou reajustar."
        acoes={podeCriar && <Botao escuro icone={Plus} onClick={() => setNova(true)}>Novo contrato</Botao>} />

      {erro && <div className="k-aviso mt-3" data-tom="urgente" role="alert"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{erro}</div>}
      {aviso && <div className="k-aviso mt-3" data-tom="ok" role="status"><Check className="w-4 h-4 mt-0.5 shrink-0" />{aviso}</div>}

      {r && (
        <div className={`k-grade mt-3 crm-kpis ${l.ve_valores ? 'k-g4' : 'k-g3'}`}>
          <Kpi icone={FileSignature} rotulo="Vigentes" valor={r.vigentes} nota={r.sem_via ? `${r.sem_via} sem a via assinada` : r.vigentes ? 'todos com a via guardada' : 'nenhum ainda'} />
          <Kpi icone={CalendarClock} rotulo="Pedem decisão" valor={r.decidir} nota={r.decidir ? 'renovar ou encerrar' : 'nenhum por agora'} tom={r.decidir ? 'alerta' : undefined} onClick={() => setFiltro('decidir')} />
          <Kpi icone={ListChecks} rotulo="Obrigações atrasadas" valor={r.obrigacoes_atrasadas} nota={r.obrigacoes_atrasadas ? 'conferir hoje' : 'em dia'} tom={r.obrigacoes_atrasadas ? 'urgente' : undefined} />
          {l.ve_valores && <Kpi icone={Wallet} rotulo="Honorários mensais" valor={reais(r.mensal_centavos || 0, true)} nota="contratos mensais vigentes" />}
        </div>
      )}

      <div className="crm-filtros mt-3">
        <Chips valor={filtro} onChange={(f) => { setFiltro(f); setL((x) => (x ? { ...x, contratos: [] } : x)); }} opcoes={[
          { id: 'vigente', rotulo: 'Vigentes' }, { id: 'elaboracao', rotulo: `Em elaboração${r?.elaboracao ? ` (${r.elaboracao})` : ''}` }, { id: 'decidir', rotulo: 'Pedem decisão' },
          { id: 'encerrado', rotulo: 'Encerrados' }, { id: 'cancelado', rotulo: 'Cancelados' }]} />
        <select aria-label="De quem é o contrato" value={lado} onChange={(e) => setLado(e.target.value as LadoContrato | '')}>
          <option value="">Todos</option><option value="escritorio">Do escritório</option><option value="cliente">De clientes</option>
        </select>
        <div className="crm-busca"><Busca valor={busca} onChange={setBusca} placeholder="Título, cliente ou outra parte" /></div>
      </div>

      <Grupo icone={FileSignature} titulo="Contratos" pasta className="mt-3">
        {!l && !erro ? <div className="k-vazio">Carregando…</div> : (
          <Tabela linhas={lista} chave={(c) => c.id} onLinha={(c) => setAberto(c.id)} reiniciarCom={`${filtro}${lado}${termo}`} rotulo="contratos"
            vazio={<Vazio icone={FileSignature} titulo={termo ? 'Nada com essa busca' : filtro === 'vigente' ? 'Nenhum contrato vigente' : 'Nada por aqui'}>
              {filtro === 'vigente' && !termo ? 'Comece cadastrando os contratos já assinados: o Rito passa a avisar antes de vencerem.' : 'Troque o filtro para ver os outros.'}</Vazio>}
            colunas={[
              { id: 'titulo', titulo: 'Contrato', celula: (c: Contrato) => <div className="ct-linha"><b>{c.titulo}</b><small>{[outraParte(c), c.tipo_nome].filter(Boolean).join(' · ')}</small><div className="ct-so-cel"><Pilula tom={SITUACAO[c.situacao].tom}>{SITUACAO[c.situacao].nome}</Pilula><OQueVem c={c} />{l?.ve_valores && valorDe(c) && <span>{valorDe(c)}</span>}</div></div> },
              { id: 'situacao', classe: 'ct-so-largo', titulo: 'Situação', celula: (c: Contrato) => <Pilula tom={SITUACAO[c.situacao].tom}>{SITUACAO[c.situacao].nome}</Pilula> },
              { id: 'atencao', classe: 'ct-so-largo', titulo: 'O que vem', celula: (c: Contrato) => <OQueVem c={c} /> },
              ...(l?.ve_valores ? [{ id: 'valor', classe: 'ct-so-largo', titulo: 'Valor', celula: (c: Contrato) => <span className="tabular-nums">{valorDe(c) || '—'}</span> }] : []),
            ]} />
        )}
      </Grupo>

      {nova && l && <NovoContrato tipos={l.tipos} equipe={equipe} sessao={sessao} veValores={l.ve_valores} podeDecidir={l.pode_decidir} onFechar={() => setNova(false)}
        onCriado={(f) => { setNova(false); setFiltro(f.contrato.situacao === 'vigente' ? 'vigente' : 'elaboracao'); setAberto(f.contrato.id); mudou(); }} />}
      {aberto && l && <Ficha key={aberto} id={aberto} sessao={sessao} tipos={l.tipos} equipe={equipe} onFechar={() => setAberto(null)} onMudou={mudou} onAviso={setAviso} onAbrir={setAberto} />}
    </Pagina>
  );
}

function OQueVem({ c }: { c: Contrato }) {
  if (c.situacao === 'encerrado' || c.situacao === 'cancelado') return <span className="k-suave">{dataBr(c.encerrado_em)}</span>;
  if (c.situacao === 'assinatura') return <span>{c.signatarios_assinaram} de {c.signatarios_total} assinaram</span>;
  if (c.situacao !== 'vigente') return <span>{c.riscos_altos ? <span className="k-texto-urgente">{c.riscos_altos} de risco alto</span> : c.aprovacao_valida ? 'Aprovado, falta assinar' : 'Falta aprovar'}</span>;
  if (c.contrato_pai_id) return <span className="k-suave">Aditivo</span>;
  const hoje = hojeIso();
  const agora = c.aviso && c.aviso.quando <= hoje;
  return (
    <div className="ct-linha">
      <span className={agora ? (c.fim && c.fim < hoje ? 'k-texto-urgente' : 'k-texto-alerta') : undefined}>{c.aviso?.texto || 'Prazo indeterminado'}</span>
      {c.proxima_obrigacao && <small className={c.proxima_obrigacao < hoje ? 'k-texto-urgente' : undefined}>Obrigação: {dataBr(c.proxima_obrigacao)}</small>}
    </div>
  );
}

// ---------- formulário de dados ----------
type Form = { lado: LadoContrato; tipo: string; titulo: string; objeto: string; cliente_id: string; contraparte_nome: string; contraparte_documento: string; modalidade: string; valor: string; percentual: string;
  inicio: string; fim: string; renovacao: 'expressa' | 'automatica'; renovacao_meses: string; aviso_previo_dias: string; indice_reajuste: string; proximo_reajuste: string; observacoes: string; responsavel_id: string };
const formDe = (c?: Contrato, responsavel?: number): Form => ({
  lado: c?.lado ?? 'escritorio', tipo: c?.tipo ?? 'honorarios', titulo: c?.titulo ?? '', objeto: c?.objeto ?? '', cliente_id: c?.cliente_id ? String(c.cliente_id) : '', contraparte_nome: c?.contraparte_nome ?? '',
  contraparte_documento: c?.contraparte_documento ?? '', modalidade: c?.modalidade ?? '', valor: c?.valor_centavos != null ? formatarCentavosInput(c.valor_centavos) : '', percentual: c?.valor_percentual != null ? String(c.valor_percentual).replace('.', ',') : '',
  inicio: c?.inicio ?? '', fim: c?.fim ?? '', renovacao: c?.renovacao ?? 'expressa', renovacao_meses: c?.renovacao_meses ? String(c.renovacao_meses) : '', aviso_previo_dias: c?.aviso_previo_dias != null ? String(c.aviso_previo_dias) : '',
  indice_reajuste: c?.indice_reajuste ?? '', proximo_reajuste: c?.proximo_reajuste ?? '', observacoes: c?.observacoes ?? '', responsavel_id: c ? (c.responsavel_id ? String(c.responsavel_id) : '') : responsavel ? String(responsavel) : '',
});
const n = (v: string) => (v.trim() ? Number(v) : null);
function lerReais(v: string) {
  if (!v.trim()) return null;
  const c = parseReaisParaCentavos(v);
  if (c == null) throw new Error('Valor inválido. Use, por exemplo, 1.500,00.');
  return c;
}
function paraApi(f: Form, veValores: boolean): DadosContrato {
  const pct = f.percentual.trim() ? Number(f.percentual.replace(',', '.')) : null;
  if (pct != null && !Number.isFinite(pct)) throw new Error('Percentual inválido. Use, por exemplo, 30.');
  return {
    lado: f.lado, tipo: f.tipo, titulo: f.titulo, objeto: f.objeto || null, cliente_id: n(f.cliente_id), contraparte_nome: f.contraparte_nome || null, contraparte_documento: f.contraparte_documento || null,
    inicio: f.inicio || null, fim: f.fim || null, renovacao: f.renovacao, renovacao_meses: f.renovacao === 'automatica' ? n(f.renovacao_meses) : null, aviso_previo_dias: f.renovacao === 'automatica' ? n(f.aviso_previo_dias) : null,
    indice_reajuste: f.indice_reajuste || null, proximo_reajuste: f.proximo_reajuste || null, observacoes: f.observacoes || null, responsavel_id: n(f.responsavel_id),
    ...(veValores ? { modalidade: (f.modalidade || null) as Modalidade | null, valor_centavos: lerReais(f.valor), valor_percentual: pct } : {}),
  };
}

function CamposContrato({ f, set, tipos, equipe, clientes, veValores }: { f: Form; set: (p: Partial<Form>) => void; tipos: ListaContratos['tipos']; equipe: MembroEquipe[]; clientes: Cliente[]; veValores: boolean }) {
  const honorarios = f.lado === 'escritorio' && f.tipo === 'honorarios';
  const precisaCliente = honorarios || f.lado === 'cliente';
  return (
    <>
      <div className="k-form k-form-2">
        <Campo rotulo="Tipo"><select value={f.tipo} onChange={(e) => set({ tipo: e.target.value })}>{tipos.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}</select></Campo>
        <Campo rotulo="Responsável"><select value={f.responsavel_id} onChange={(e) => set({ responsavel_id: e.target.value })}><option value="">Ninguém</option>{equipe.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></Campo>
      </div>
      <Campo rotulo="Título"><input className="k-input" required maxLength={200} value={f.titulo} onChange={(e) => set({ titulo: e.target.value })} placeholder={honorarios ? 'Honorários: registro de marca' : 'Licença de uso da marca'} /></Campo>
      <div className="k-campo"><span>{f.lado === 'cliente' ? 'Cliente dono do contrato' : 'Cliente'}</span><SeletorCliente clientes={clientes} valor={f.cliente_id} onChange={(v) => set({ cliente_id: v })} vazio={precisaCliente ? 'Escolha o cliente' : 'Não é com cliente'} largo /></div>
      {!honorarios && <div className="k-form k-form-2">
        <Campo rotulo="Outra parte"><input className="k-input" maxLength={200} value={f.contraparte_nome} onChange={(e) => set({ contraparte_nome: e.target.value })} /></Campo>
        <Campo rotulo="CPF ou CNPJ da outra parte"><input className="k-input" maxLength={20} value={f.contraparte_documento} onChange={(e) => set({ contraparte_documento: e.target.value })} /></Campo>
      </div>}
      <Campo rotulo="Objeto"><textarea className="k-textarea" rows={2} maxLength={5000} value={f.objeto} onChange={(e) => set({ objeto: e.target.value })} placeholder="O que foi combinado. Entra na minuta." /></Campo>
      <div className="k-form k-form-2">
        {veValores && <Campo rotulo="Cobrança"><select value={f.modalidade} onChange={(e) => set({ modalidade: e.target.value })}><option value="">Não se aplica</option>{Object.entries(MODALIDADE).map(([id, t]) => <option key={id} value={id}>{t}</option>)}</select></Campo>}
        {veValores && f.modalidade && <Campo rotulo={f.modalidade === 'mensal' ? 'Valor por mês (R$)' : f.modalidade === 'hora' ? 'Valor da hora (R$)' : 'Valor (R$)'}><input className="k-input" inputMode="decimal" value={f.valor} onChange={(e) => set({ valor: e.target.value })} /></Campo>}
        {veValores && f.modalidade === 'exito' && <Campo rotulo="Percentual de êxito (%)"><input className="k-input" inputMode="decimal" value={f.percentual} onChange={(e) => set({ percentual: e.target.value })} /></Campo>}
        <Campo rotulo="Início"><input className="k-input" type="date" value={f.inicio} onChange={(e) => set({ inicio: e.target.value })} /></Campo>
        <Campo rotulo="Fim (vazio = indeterminado)"><input className="k-input" type="date" value={f.fim} onChange={(e) => set({ fim: e.target.value })} /></Campo>
        {f.fim && <Campo rotulo="Ao terminar"><select value={f.renovacao} onChange={(e) => set({ renovacao: e.target.value as Form['renovacao'] })}><option value="expressa">Acaba, se ninguém renovar</option><option value="automatica">Renova sozinho</option></select></Campo>}
        {f.fim && f.renovacao === 'automatica' && <Campo rotulo="Renova por quantos meses"><input className="k-input" type="number" min={1} max={240} value={f.renovacao_meses} onChange={(e) => set({ renovacao_meses: e.target.value })} /></Campo>}
        {f.fim && f.renovacao === 'automatica' && <Campo rotulo="Aviso para não renovar (dias antes)"><input className="k-input" type="number" min={0} max={730} required value={f.aviso_previo_dias} onChange={(e) => set({ aviso_previo_dias: e.target.value })} /></Campo>}
        <Campo rotulo="Índice de reajuste"><input className="k-input" maxLength={40} value={f.indice_reajuste} onChange={(e) => set({ indice_reajuste: e.target.value })} placeholder="IPCA" /></Campo>
        <Campo rotulo="Próximo reajuste"><input className="k-input" type="date" value={f.proximo_reajuste} onChange={(e) => set({ proximo_reajuste: e.target.value })} /></Campo>
      </div>
      <Campo rotulo="Observações internas"><textarea className="k-textarea" rows={2} maxLength={5000} value={f.observacoes} onChange={(e) => set({ observacoes: e.target.value })} /></Campo>
    </>
  );
}
function useClientes() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  useEffect(() => { clientesApi.listar('', 'ativos', 500).then((r) => setClientes(r.clientes)).catch(() => null); }, []);
  return clientes;
}

function NovoContrato({ tipos, equipe, sessao, veValores, podeDecidir, onFechar, onCriado }: {
  tipos: ListaContratos['tipos']; equipe: MembroEquipe[]; sessao: SessaoRito; veValores: boolean; podeDecidir: boolean; onFechar: () => void; onCriado: (f: FichaContrato) => void;
}) {
  const clientes = useClientes();
  const [f, setF] = useState<Form>(() => formDe(undefined, sessao.usuario.id));
  const [assinado, setAssinado] = useState(false);
  const [em, setEm] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const set = (p: Partial<Form>) => setF((x) => ({ ...x, ...p }));
  async function enviar(e: FormEvent) {
    e.preventDefault(); setSalvando(true); setErro(null);
    try { onCriado(await contratosApi.criar({ ...paraApi(f, veValores), ...(assinado ? { ja_assinado: true, assinado_em: em } : {}) })); } catch (x) { setErro(msg(x, 'Não foi possível criar.')); setSalvando(false); }
  }
  return (
    <Modal titulo="Novo contrato" onFechar={onFechar} largura={680}>
      <form className="k-form" onSubmit={(e) => void enviar(e)}>
        <Chips valor={f.lado} onChange={(v) => set({ lado: v, tipo: v === 'escritorio' ? 'honorarios' : f.tipo === 'honorarios' ? 'prestacao_servicos' : f.tipo })} opcoes={[{ id: 'escritorio', rotulo: 'Do escritório' }, { id: 'cliente', rotulo: 'De um cliente' }]} />
        <CamposContrato f={f} set={set} tipos={f.lado === 'cliente' ? tipos.filter((t) => t.id !== 'honorarios') : tipos} equipe={equipe} clientes={clientes} veValores={veValores} />
        {podeDecidir && <label className="crm-minhas"><input type="checkbox" checked={assinado} onChange={(e) => setAssinado(e.target.checked)} />Já está assinado, quero só acompanhar</label>}
        {assinado && <Campo rotulo="Assinado em"><input className="k-input" type="date" required max={hojeIso()} value={em} onChange={(e) => setEm(e.target.value)} /></Campo>}
        {erro && <p className="k-modal-erro" role="alert">{erro}</p>}
        <div className="k-modal-rodape"><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit" disabled={salvando}>{salvando ? 'Criando…' : assinado ? 'Cadastrar' : 'Criar minuta'}</Botao></div>
      </form>
    </Modal>
  );
}

// ---------- ficha ----------
type Painel = 'editar' | 'minuta' | 'clausula' | 'signatario' | 'obrigacao' | 'renovar' | 'reajustar' | 'honorarios' | 'encerrar' | 'cancelar' | null;

function Ficha({ id, sessao, tipos, equipe, onFechar, onMudou, onAviso, onAbrir }: {
  id: number; sessao: SessaoRito; tipos: ListaContratos['tipos']; equipe: MembroEquipe[]; onFechar: () => void; onMudou: () => void; onAviso: (t: string) => void; onAbrir: (id: number) => void;
}) {
  const clientes = useClientes();
  const [f, setF] = useState<FichaContrato | null>(null);
  const [painel, setPainel] = useState<Painel>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nota, setNota] = useState('');
  const edita = cargoPode(sessao, 'contratos', 'editar');
  useEffect(() => { contratosApi.ficha(id).then(setF).catch((e) => setErro(msg(e, 'Não foi possível abrir.'))); }, [id]);

  async function agir(fn: () => Promise<FichaContrato>, aviso?: string): Promise<boolean> {
    setOcupado(true); setErro(null);
    try { setF(await fn()); setPainel(null); onMudou(); if (aviso) onAviso(aviso); return true; }
    catch (e) { setErro(msg(e, 'Não foi possível concluir.')); return false; } finally { setOcupado(false); }
  }
  const acao = (nome: string, d: object = {}, aviso?: string) => void agir(() => contratosApi.acao(id, nome, d), aviso);
  async function guardarVia(arquivo: File) {
    if (!f) return;
    await agir(async () => {
      if (!f.contrato.cliente_id) throw new Error('Ligue o contrato a um cliente para guardar a via assinada em Documentos.');
      const conteudo = await new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('Não foi possível ler o arquivo.')); r.readAsDataURL(arquivo); });
      const d = await arquivosApi.enviar({ cliente_id: f.contrato.cliente_id, titulo: `Via assinada: ${f.contrato.titulo}`.slice(0, 200), nome_arquivo: arquivo.name, conteudo_base64: conteudo, assinado: true });
      return contratosApi.acao(id, 'documento', { documento_id: d.documento.id });
    }, 'Via assinada guardada em Documentos.');
  }
  async function mandarAssinar() {
    setOcupado(true); setErro(null);
    try { setF(await contratosApi.acao(id, 'assinar')); onMudou(); }
    catch (e) {
      const falta = e instanceof ErroApi ? (e.dados as { colchetes?: string[] } | null)?.colchetes : undefined;
      if (falta?.length && window.confirm(`${msg(e, '')}\n\nMandar para assinatura assim mesmo?`)) { await agir(() => contratosApi.acao(id, 'assinar', { ciente: true })); return; }
      setErro(msg(e, 'Não foi possível enviar.'));
    } finally { setOcupado(false); }
  }
  async function apagar() {
    if (!window.confirm('Apagar este contrato? Só dá para apagar o que nunca foi assinado, e não tem volta.')) return;
    setOcupado(true);
    try { await contratosApi.apagar(id); onMudou(); onAviso('Contrato apagado.'); onFechar(); } catch (e) { setErro(msg(e, 'Não foi possível apagar.')); setOcupado(false); }
  }
  if (!f) return <Modal titulo="Contrato" onFechar={onFechar}>{erro ? <p className="k-modal-erro">{erro}</p> : <p className="k-suave">Carregando…</p>}</Modal>;

  const c = f.contrato;
  const elaboracao = PASSOS.indexOf(c.situacao) >= 0 && c.situacao !== 'vigente';
  const vigente = c.situacao === 'vigente';
  const vivo = elaboracao || vigente;
  const indice = PASSOS.indexOf(c.situacao);
  const decide = f.pode_decidir && edita;
  const faltamAssinar = f.signatarios.filter((s) => !s.assinou_em).length;

  return (
    <Modal titulo={c.titulo} sub={[c.tipo_nome, outraParte(c)].filter(Boolean).join(' · ')} onFechar={onFechar} largura={800}>
      {vivo ? (
        <ol className="crm-passos ct-passos" aria-label="Etapas">
          {PASSOS.map((s, i) => <li key={s} data-feita={i < indice} data-atual={i === indice}><button type="button" disabled aria-current={i === indice ? 'step' : undefined}>{SITUACAO[s].nome}</button></li>)}
        </ol>
      ) : <div className="k-aviso crm-encerrada"><span className="flex-1">{SITUACAO[c.situacao].nome} em {dataBr(c.encerrado_em)}. {c.motivo_encerramento}</span></div>}

      {vivo && edita && (
        <section className="crm-bloco crm-proxima ct-passo">
          <ProximoPasso f={f} decide={decide} assinar={() => void mandarAssinar()} ocupado={ocupado} faltam={faltamAssinar} acao={acao} abrir={setPainel}
            aprovar={() => {
              if (c.riscos_altos && !window.confirm(`Há ${c.riscos_altos} ponto(s) de risco alto em aberto. Aprovar mesmo assim?`)) return;
              acao('aprovar', { versao: c.peca_versao ?? undefined, ciente: c.riscos_altos > 0 }, 'Contrato aprovado.');
            }} />
          {painel === 'minuta' && <FormMinuta honorarios={c.tipo === 'honorarios'} nda={c.tipo === 'confidencialidade'} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(modelo) => acao('minuta', { modelo }, 'Minuta criada no editor de peças.')} />}
          {painel === 'renovar' && <FormData rotulo="Nova data de fim" botao="Registrar renovação" opcional={c.renovacao_meses ? `vazio = mais ${c.renovacao_meses} meses` : undefined} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(d) => acao('renovar', { fim: d || undefined }, 'Renovação registrada.')} />}
          {painel === 'reajustar' && <FormReajuste c={c} ocupado={ocupado} onErro={setErro} onCancelar={() => setPainel(null)} onSalvar={(d) => acao('reajustar', d, 'Reajuste registrado.')} />}
          {painel === 'honorarios' && <FormHonorarios c={c} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(d) => acao('honorarios', d, 'Honorários lançados no Financeiro.')} />}
        </section>
      )}

      {erro && <p className="k-modal-erro mt-3" role="alert">{erro}</p>}

      <section className="crm-bloco">
        <div className="crm-bloco-cab"><h3>Dados</h3>
          {edita && vivo && c.situacao !== 'assinatura' && painel !== 'editar' && (!vigente || decide) && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setPainel('editar')}><Pencil className="w-3.5 h-3.5" /> Editar</button>}
        </div>
        {painel === 'editar' ? <FormEditar c={c} tipos={tipos} equipe={equipe} clientes={clientes} veValores={f.ve_valores} ocupado={ocupado} onErro={setErro} onCancelar={() => setPainel(null)} onSalvar={(d) => void agir(() => contratosApi.editar(id, d))} /> : (
          <dl className="crm-dados">
            {c.cliente_nome && <Dado rotulo="Cliente">{c.cliente_nome}</Dado>}
            {c.contraparte_nome && <Dado rotulo="Outra parte">{c.contraparte_nome}{c.contraparte_documento ? ` (${formatarCpfCnpj(c.contraparte_documento)})` : ''}</Dado>}
            {f.ve_valores && <Dado rotulo={c.modalidade ? MODALIDADE[c.modalidade] : 'Valor'}>{valorDe(c) || 'não informado'}</Dado>}
            <Dado rotulo="Vigência">{c.inicio ? dataBr(c.inicio) : 'da assinatura'} {c.fim ? `a ${dataBr(c.fim)}` : 'em diante'}</Dado>
            {c.fim && <Dado rotulo="Ao terminar">{c.renovacao === 'automatica' ? `renova sozinho${c.renovacao_meses ? ` por ${c.renovacao_meses} meses` : ''}` : 'acaba, se ninguém renovar'}</Dado>}
            {c.limite_aviso && <Dado rotulo="Último dia para não renovar"><b>{dataBr(c.limite_aviso)}</b></Dado>}
            {(c.indice_reajuste || c.proximo_reajuste) && <Dado rotulo="Reajuste">{[c.indice_reajuste, c.proximo_reajuste && `em ${dataBr(c.proximo_reajuste)}`].filter(Boolean).join(' ')}</Dado>}
            {c.assinado_em && <Dado rotulo="Assinado em">{dataBr(c.assinado_em)}</Dado>}
            {c.aprovado_em && <Dado rotulo="Aprovado">{c.aprovado_por_nome ?? ''}, {dataBr(c.aprovado_em)}{!c.aprovacao_valida && elaboracao && <span className="k-texto-alerta"> (a minuta mudou depois)</span>}</Dado>}
            <Dado rotulo="Responsável">{c.responsavel_nome || 'ninguém'}</Dado>
            {c.pai_titulo && <Dado rotulo="Aditivo de"><button type="button" className="underline cursor-pointer" onClick={() => onAbrir(c.contrato_pai_id!)}>{c.pai_titulo}</button></Dado>}
            {c.objeto && <div className="crm-obs"><dt>Objeto</dt><dd>{c.objeto}</dd></div>}
            {c.observacoes && <div className="crm-obs"><dt>Observações internas</dt><dd>{c.observacoes}</dd></div>}
          </dl>
        )}
      </section>

      <section className="crm-bloco">
        <div className="crm-bloco-cab"><h3>Documentos</h3></div>
        <div className="ct-item">
          <div><span><FileText className="inline w-4 h-4 mr-1.5 k-suave" strokeWidth={1.7} />{c.peca_id ? `Minuta, versão ${c.peca_versao}` : 'Sem minuta'}</span>
            {f.campos_pendentes.length > 0 && elaboracao && <small className="k-texto-alerta">Falta preencher: {f.campos_pendentes.map((x) => CAMPO_MINUTA[x] || x).join(', ')}</small>}</div>
          <div className="ct-acoes">
            {c.peca_id && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => { onFechar(); abrirPeca(c.peca_id!); }}>Abrir no editor</button>}
          </div>
        </div>
        {(vigente || c.situacao === 'encerrado' || c.documento_id) && <div className="ct-item">
          <div><span><Paperclip className="inline w-4 h-4 mr-1.5 k-suave" strokeWidth={1.7} />{c.documento_nome || 'Via assinada ainda não guardada'}</span></div>
          <div className="ct-acoes">
            {c.documento_id && <a className="sl-btn-claro sl-btn-mini ct-borda" href={arquivosApi.urlDownload(c.documento_id)}>Baixar</a>}
            {decide && !c.documento_id && <label className="sl-btn-claro sl-btn-mini cursor-pointer ct-borda">Guardar PDF<input type="file" accept="application/pdf" className="sr-only" disabled={ocupado} onChange={(e) => { const a = e.target.files?.[0]; if (a) void guardarVia(a); e.target.value = ''; }} /></label>}
          </div>
        </div>}
      </section>

      <section className="crm-bloco">
        <div className="crm-bloco-cab"><h3>Pontos de risco{c.riscos_altos > 0 && <span className="k-texto-urgente"> · {c.riscos_altos} alto em aberto</span>}</h3>
          {edita && vivo && <div className="ct-acoes">
            {!f.clausulas.length && <button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado} onClick={() => acao('roteiro')}><ListChecks className="w-3.5 h-3.5" /> Usar roteiro</button>}
            <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setPainel('clausula')}><Plus className="w-3.5 h-3.5" /> Cláusula</button>
          </div>}
        </div>
        {painel === 'clausula' && <FormTexto rotulo="Cláusula ou tema" ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(t) => acao('clausulas', { clausula: t })} />}
        {!f.clausulas.length && painel !== 'clausula' && <p className="k-suave text-[13.5px]">O roteiro traz o que conferir em cada cláusula deste tipo de contrato. Quem classifica é você.</p>}
        {f.clausulas.map((q) => <LinhaClausula key={q.id} q={q} edita={edita && vivo} ocupado={ocupado} onSalvar={(d) => agir(() => contratosApi.clausula(q.id, d))} onApagar={cargoPode(sessao, 'contratos', 'apagar') ? () => void agir(() => contratosApi.remover('clausulas', q.id)) : undefined} />)}
      </section>

      {(elaboracao || f.signatarios.length > 0) && <section className="crm-bloco">
        <div className="crm-bloco-cab"><h3>Quem assina</h3>
          {edita && elaboracao && c.situacao !== 'assinatura' && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setPainel('signatario')}><Plus className="w-3.5 h-3.5" /> Pessoa</button>}
        </div>
        {painel === 'signatario' && <FormSignatario ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(d) => acao('signatarios', d)} />}
        {!f.signatarios.length && painel !== 'signatario' && <p className="k-suave text-[13.5px]">A assinatura acontece fora do Rito (gov.br, certificado digital ou plataforma). Aqui fica o registro de quem assinou e quando.</p>}
        {f.signatarios.map((s) => <LinhaSignatario key={s.id} s={s} registra={decide && c.situacao === 'assinatura'} ocupado={ocupado} onAssinou={(d) => void agir(() => contratosApi.assinou(s.id, d))}
          onApagar={edita && cargoPode(sessao, 'contratos', 'apagar') && elaboracao && c.situacao !== 'assinatura' ? () => void agir(() => contratosApi.remover('signatarios', s.id)) : undefined} />)}
      </section>}

      <section className="crm-bloco">
        <div className="crm-bloco-cab"><h3>Obrigações</h3>
          {edita && vivo && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setPainel('obrigacao')}><Plus className="w-3.5 h-3.5" /> Obrigação</button>}
        </div>
        {painel === 'obrigacao' && <FormObrigacao equipe={equipe} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(d) => acao('obrigacoes', d)} />}
        {!f.obrigacoes.length && painel !== 'obrigacao' && <p className="k-suave text-[13.5px]">Entregas, relatórios, pagamentos, seguros: cada uma vira tarefa quando o contrato começa a valer.</p>}
        {f.obrigacoes.map((o) => {
          const d = diffDiasIso(o.vencimento);
          return (
            <div key={o.id} className="ct-item">
              <div><span className={o.situacao === 'aberta' ? undefined : 'k-suave'}>{o.descricao}</span>
                <small>{[o.quem === 'contraparte' ? 'da outra parte' : 'nossa', REPETE[o.recorrencia].toLowerCase(), o.situacao === 'aberta' ? dataBr(o.vencimento) : o.situacao].join(' · ')}{o.situacao === 'aberta' && vigente && d < 0 && <span className="k-texto-urgente"> · atrasada</span>}</small></div>
              {o.situacao === 'aberta' && edita && <div className="ct-acoes">
                {vigente && <button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado} onClick={() => void agir(() => contratosApi.cumprir(o.id))}><Check className="w-3.5 h-3.5" /> Cumprida</button>}
                {cargoPode(sessao, 'contratos', 'apagar') && <button type="button" className="sl-btn-claro sl-btn-mini" aria-label={`Cancelar obrigação ${o.descricao}`} disabled={ocupado} onClick={() => void agir(() => contratosApi.remover('obrigacoes', o.id))}><Trash2 className="w-3.5 h-3.5" /></button>}
              </div>}
            </div>
          );
        })}
      </section>

      {(f.aditivos.length > 0 || (vigente && !c.contrato_pai_id)) && <section className="crm-bloco">
        <div className="crm-bloco-cab"><h3>Aditivos</h3>
          {edita && vigente && !c.contrato_pai_id && cargoPode(sessao, 'contratos', 'criar') && <button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado} onClick={() => {
            setOcupado(true); contratosApi.criar({ contrato_pai_id: id }).then((x) => { onMudou(); onAbrir(x.contrato.id); }).catch((e) => { setErro(msg(e, 'Não foi possível criar.')); setOcupado(false); });
          }}><Plus className="w-3.5 h-3.5" /> Aditivo</button>}
        </div>
        {f.aditivos.map((a) => <div key={a.id} className="ct-item"><div>{a.titulo}<small>{SITUACAO[a.situacao].nome}{a.assinado_em ? ` em ${dataBr(a.assinado_em)}` : ''}</small></div><button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => onAbrir(a.id)}>Abrir</button></div>)}
        {!f.aditivos.length && <p className="k-suave text-[13.5px]">Quando assinado, o aditivo atualiza o prazo e o valor deste contrato.</p>}
      </section>}

      <section className="crm-bloco">
        <h3>Histórico</h3>
        {edita && <form className="crm-nota" onSubmit={(e) => { e.preventDefault(); if (nota.trim()) void agir(() => contratosApi.acao(id, 'nota', { texto: nota.trim() })).then((ok) => { if (ok) setNota(''); }); }}>
          <input className="k-input" value={nota} maxLength={2000} onChange={(e) => setNota(e.target.value)} placeholder="Anotar" aria-label="Anotação" /><Botao type="submit" disabled={ocupado || !nota.trim()}>Anotar</Botao>
        </form>}
        <ul className="crm-historico">{f.historico.map((h) => <li key={h.id} data-nota={h.nota}><span>{h.texto}</span><small>{h.usuario_nome ? `${h.usuario_nome}, ` : ''}{dataBr(h.criado_em)}</small></li>)}</ul>
      </section>

      {decide && vivo && (painel === 'encerrar' || painel === 'cancelar'
        ? <section className="crm-bloco"><FormTexto rotulo={painel === 'encerrar' ? 'Motivo do encerramento' : 'Motivo do cancelamento'} botao={painel === 'encerrar' ? 'Encerrar contrato' : 'Cancelar contrato'} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(t) => acao(painel, { motivo: t })} /></section>
        : <div className="k-modal-rodape crm-fim">
          {!c.assinado_em && cargoPode(sessao, 'contratos', 'apagar') && <Botao icone={Trash2} disabled={ocupado} onClick={() => void apagar()}>Apagar</Botao>}
          {vigente ? <Botao disabled={ocupado} onClick={() => setPainel('encerrar')}>Encerrar contrato</Botao> : <Botao disabled={ocupado} onClick={() => setPainel('cancelar')}>Cancelar contrato</Botao>}
        </div>)}
    </Modal>
  );
}

/** um passo por vez: o que falta para o contrato andar */
function ProximoPasso({ f, decide, ocupado, faltam, acao, aprovar, assinar, abrir }: {
  f: FichaContrato; decide: boolean; ocupado: boolean; faltam: number; acao: (n: string, d?: object, aviso?: string) => void; aprovar: () => void; assinar: () => void; abrir: (p: Painel) => void;
}) {
  const c = f.contrato;
  const b = (texto: string, fn: () => void, escuro = false) => <button key={texto} type="button" className={`${escuro ? 'sl-btn-escuro' : 'sl-btn-claro'} sl-btn-mini`} disabled={ocupado} onClick={fn}>{texto}</button>;
  let texto: ReactNode = ''; const botoes: ReactNode[] = [];
  if (c.situacao === 'minuta' || c.situacao === 'revisao') {
    if (!c.peca_id) { texto = 'Criar a minuta a partir de um modelo'; botoes.push(b('Criar minuta', () => abrir('minuta'), true)); }
    else if (c.situacao === 'minuta') { texto = f.campos_pendentes.length ? 'Completar a minuta e enviar para revisão' : 'Enviar para revisão'; botoes.push(b('Enviar para revisão', () => acao('revisar'), true)); }
    if (c.situacao === 'revisao' && c.peca_id) {
      if (!c.aprovacao_valida) { texto = c.aprovado_em ? 'A minuta mudou: conferir e aprovar de novo' : 'Conferir os riscos e aprovar'; if (decide) botoes.push(b('Aprovar', aprovar, true)); }
      else if (!f.signatarios.length) texto = 'Aprovado. Falta dizer quem assina';
      else { texto = 'Aprovado. Mandar para assinatura'; if (decide) botoes.push(b('Enviar para assinatura', assinar, true)); }
      if (!c.signatarios_assinaram) botoes.push(b('Voltar para minuta', () => acao('voltar')));
    } else if (!c.peca_id && decide && !c.aprovacao_valida) botoes.push(b('Minuta é de fora: aprovar', aprovar));
    else if (!c.peca_id && decide && c.aprovacao_valida) { texto = f.signatarios.length ? 'Aprovado. Mandar para assinatura' : 'Aprovado. Falta dizer quem assina'; if (f.signatarios.length) botoes.push(b('Enviar para assinatura', assinar, true)); }
  } else if (c.situacao === 'assinatura') {
    texto = faltam ? `Falta${faltam > 1 ? 'm' : ''} ${faltam} assinatura${faltam > 1 ? 's' : ''}` : 'Todos assinaram';
    if (decide) { if (!faltam) botoes.push(b('Começar a valer', () => acao('vigorar', {}, 'Contrato vigente. Os avisos já estão na Agenda.'), true)); if (!c.signatarios_assinaram) botoes.push(b('Voltar para revisão', () => acao('voltar'))); }
  } else {
    const agora = c.aviso && c.aviso.quando <= hojeIso();
    texto = c.aviso ? c.aviso.texto : c.contrato_pai_id ? 'Aditivo em vigor' : 'Em vigor, sem data para acabar';
    if (decide && !c.contrato_pai_id) {
      if (c.fim) botoes.push(b('Registrar renovação', () => abrir('renovar'), !!agora));
      if (f.ve_valores && c.valor_centavos != null) botoes.push(b('Registrar reajuste', () => abrir('reajustar')));
      if (f.ve_valores && c.lado === 'escritorio' && c.tipo === 'honorarios' && !c.honorario_id && c.modalidade && c.modalidade !== 'hora') botoes.push(b('Lançar honorários', () => abrir('honorarios')));
    }
  }
  return <><div className="flex-1 min-w-0"><h3>{c.situacao === 'vigente' ? 'O que vem' : 'Próximo passo'}</h3><p><b>{texto}</b></p></div>{botoes.length > 0 && <div className="ct-acoes">{botoes}</div>}</>;
}

const Dado = ({ rotulo, children }: { rotulo: string; children: ReactNode }) => <div><dt>{rotulo}</dt><dd>{children}</dd></div>;
const Rodape = ({ ocupado, botao, onCancelar }: { ocupado: boolean; botao: string; onCancelar: () => void }) => (
  <div className="ct-acoes"><Botao escuro type="submit" disabled={ocupado}>{botao}</Botao><Botao onClick={onCancelar}>Voltar</Botao></div>
);

function LinhaClausula({ q, edita, ocupado, onSalvar, onApagar }: { q: Clausula; edita: boolean; ocupado: boolean; onSalvar: (d: Partial<Clausula>) => Promise<boolean>; onApagar?: () => void }) {
  const [aberta, setAberta] = useState(false);
  const [analise, setAnalise] = useState(q.analise ?? '');
  const [redacao, setRedacao] = useState(q.redacao ?? '');
  return (
    <div className="ct-clausula" data-resolvida={q.resolvida}>
      <div className="ct-clausula-cab"><b>{q.clausula}</b>
        {edita ? <span className="ct-riscos" role="group" aria-label={`Risco: ${q.clausula}`}>{(['alto', 'medio', 'baixo'] as Risco[]).map((r) => <button key={r} type="button" data-risco={r} aria-pressed={q.risco === r} disabled={ocupado} onClick={() => void onSalvar({ risco: q.risco === r ? null : r })}>{RISCO[r]}</button>)}</span>
          : q.risco && <Pilula tom={q.risco === 'alto' ? 'urgente' : q.risco === 'medio' ? 'alerta' : 'suave'} semPonto>Risco {RISCO[q.risco].toLowerCase()}</Pilula>}
      </div>
      {q.orientacao && <p className="k-suave">{q.orientacao}</p>}
      {!aberta && q.analise && <p>{q.analise}</p>}
      {!aberta && q.redacao && <blockquote className="crm-mensagem mt-2">{q.redacao}</blockquote>}
      {aberta ? <form className="k-form mt-2" onSubmit={(e) => { e.preventDefault(); void onSalvar({ analise: analise || null, redacao: redacao || null }).then((ok) => { if (ok) setAberta(false); }); }}>
        <Campo rotulo="Análise"><textarea className="k-textarea" rows={2} maxLength={5000} value={analise} onChange={(e) => setAnalise(e.target.value)} /></Campo>
        <Campo rotulo="Redação que propomos"><textarea className="k-textarea" rows={3} maxLength={10000} value={redacao} onChange={(e) => setRedacao(e.target.value)} /></Campo>
        <Rodape ocupado={ocupado} botao="Salvar" onCancelar={() => setAberta(false)} />
      </form> : edita && <div className="ct-acoes mt-2 ct-clausula-cab">
        <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setAberta(true)}>{q.analise || q.redacao ? 'Editar' : 'Analisar'}</button>
        {q.risco && <button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado} onClick={() => void onSalvar({ resolvida: !q.resolvida })}>{q.resolvida ? 'Reabrir' : 'Resolvido'}</button>}
        {onApagar && <button type="button" className="sl-btn-claro sl-btn-mini" aria-label={`Tirar ${q.clausula}`} disabled={ocupado} onClick={onApagar}><Trash2 className="w-3.5 h-3.5" /></button>}
      </div>}
    </div>
  );
}

function LinhaSignatario({ s, registra, ocupado, onAssinou, onApagar }: { s: FichaContrato['signatarios'][number]; registra: boolean; ocupado: boolean; onAssinou: (d: string | null) => void; onApagar?: () => void }) {
  const [em, setEm] = useState(hojeIso());
  return (
    <div className="ct-item">
      <div>{s.nome}<small>{[PAPEL[s.papel], s.email, s.assinou_em ? `assinou em ${dataBr(s.assinou_em)}` : null].filter(Boolean).join(' · ')}</small></div>
      {registra && !s.assinou_em && <div className="ct-acoes"><input className="k-input" style={{ width: 150 }} type="date" max={hojeIso()} value={em} onChange={(e) => setEm(e.target.value)} aria-label={`Data em que ${s.nome} assinou`} /><button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado || !em} onClick={() => onAssinou(em)}>Assinou</button></div>}
      {registra && s.assinou_em && <button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado} onClick={() => onAssinou(null)}>Desfazer</button>}
      {onApagar && <button type="button" className="sl-btn-claro sl-btn-mini" aria-label={`Tirar ${s.nome}`} disabled={ocupado} onClick={onApagar}><Trash2 className="w-3.5 h-3.5" /></button>}
    </div>
  );
}

// ---------- formulários curtos ----------
type PropsForm<T> = { ocupado: boolean; onCancelar: () => void; onSalvar: (d: T) => void };
const ao = (fn: () => void) => (e: FormEvent) => { e.preventDefault(); fn(); };

function FormTexto({ rotulo, botao = 'Adicionar', ...p }: PropsForm<string> & { rotulo: string; botao?: string }) {
  const [t, setT] = useState('');
  return <form className="k-form ct-form" onSubmit={ao(() => p.onSalvar(t.trim()))}><Campo rotulo={rotulo}><input className="k-input" required maxLength={200} value={t} onChange={(e) => setT(e.target.value)} autoFocus /></Campo><Rodape ocupado={p.ocupado} botao={botao} onCancelar={p.onCancelar} /></form>;
}
function FormData({ rotulo, botao, opcional, ...p }: PropsForm<string> & { rotulo: string; botao: string; opcional?: string }) {
  const [d, setD] = useState('');
  return <form className="k-form ct-form w-full" onSubmit={ao(() => p.onSalvar(d))}><Campo rotulo={opcional ? `${rotulo} (${opcional})` : rotulo}><input className="k-input" type="date" required={!opcional} value={d} onChange={(e) => setD(e.target.value)} /></Campo><Rodape ocupado={p.ocupado} botao={botao} onCancelar={p.onCancelar} /></form>;
}
function FormMinuta({ honorarios, nda, ...p }: PropsForm<string> & { honorarios: boolean; nda: boolean }) {
  const [modelos, setModelos] = useState<Array<{ id: string | number; nome: string; tipo?: string }>>([]);
  const [m, setM] = useState(honorarios ? 'padrao:contrato_honorarios' : nda ? 'padrao:confidencialidade' : '');
  useEffect(() => { import('../lib/api').then(({ pecasApi }) => pecasApi.modelos()).then((r) => setModelos(r.modelos.filter((x) => x.tipo === 'contrato'))).catch(() => null); }, []);
  return <form className="k-form ct-form w-full" onSubmit={ao(() => p.onSalvar(m))}>
    <Campo rotulo="Modelo"><select value={m} onChange={(e) => setM(e.target.value)}><option value="">Documento em branco</option>{modelos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select></Campo>
    <p className="k-campo-dica">Para usar o seu modelo em Word, importe em Peças, Modelos, com o tipo Contrato.</p>
    <Rodape ocupado={p.ocupado} botao="Criar minuta" onCancelar={p.onCancelar} /></form>;
}
function FormSignatario(p: PropsForm<object>) {
  const [d, setD] = useState({ nome: '', email: '', papel: 'parte' });
  return <form className="k-form ct-form" onSubmit={ao(() => p.onSalvar({ ...d, email: d.email || null }))}><div className="k-form k-form-2">
    <Campo rotulo="Nome"><input className="k-input" required maxLength={200} value={d.nome} onChange={(e) => setD({ ...d, nome: e.target.value })} autoFocus /></Campo>
    <Campo rotulo="E-mail"><input className="k-input" type="email" maxLength={200} value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></Campo>
    <Campo rotulo="Assina como"><select value={d.papel} onChange={(e) => setD({ ...d, papel: e.target.value })}>{Object.entries(PAPEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
  </div><Rodape ocupado={p.ocupado} botao="Adicionar" onCancelar={p.onCancelar} /></form>;
}
function FormObrigacao({ equipe, ...p }: PropsForm<object> & { equipe: MembroEquipe[] }) {
  const [d, setD] = useState({ descricao: '', quem: 'nos', recorrencia: 'unica', vencimento: '', responsavel_id: '' });
  return <form className="k-form ct-form" onSubmit={ao(() => p.onSalvar({ ...d, responsavel_id: n(d.responsavel_id) }))}>
    <Campo rotulo="O que precisa ser cumprido"><input className="k-input" required maxLength={160} value={d.descricao} onChange={(e) => setD({ ...d, descricao: e.target.value })} autoFocus /></Campo>
    <div className="k-form k-form-2">
      <Campo rotulo="De quem é"><select value={d.quem} onChange={(e) => setD({ ...d, quem: e.target.value })}><option value="nos">Nossa (escritório ou cliente)</option><option value="contraparte">Da outra parte</option></select></Campo>
      <Campo rotulo="Repete"><select value={d.recorrencia} onChange={(e) => setD({ ...d, recorrencia: e.target.value })}>{Object.entries(REPETE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Campo>
      <Campo rotulo={d.recorrencia === 'unica' ? 'Vencimento' : 'Primeiro vencimento'}><input className="k-input" type="date" required value={d.vencimento} onChange={(e) => setD({ ...d, vencimento: e.target.value })} /></Campo>
      <Campo rotulo="Quem acompanha"><select value={d.responsavel_id} onChange={(e) => setD({ ...d, responsavel_id: e.target.value })}><option value="">Responsável pelo contrato</option>{equipe.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></Campo>
    </div><Rodape ocupado={p.ocupado} botao="Adicionar" onCancelar={p.onCancelar} /></form>;
}
function FormReajuste({ c, onErro, ...p }: PropsForm<object> & { c: Contrato; onErro: (t: string) => void }) {
  const [v, setV] = useState(''); const [d, setD] = useState(c.proximo_reajuste ?? hojeIso());
  return <form className="k-form ct-form w-full" onSubmit={ao(() => { try { p.onSalvar({ valor_centavos: lerReais(v), data: d }); } catch (e) { onErro(msg(e, 'Valor inválido.')); } })}><div className="k-form k-form-2">
    <Campo rotulo={`Valor novo (hoje ${reais(c.valor_centavos || 0)})`}><input className="k-input" inputMode="decimal" required value={v} onChange={(e) => setV(e.target.value)} autoFocus /></Campo>
    <Campo rotulo="Vale a partir de"><input className="k-input" type="date" required value={d} onChange={(e) => setD(e.target.value)} /></Campo>
  </div><p className="k-campo-dica">O índice não é calculado aqui: confira o percentual na fonte oficial.</p><Rodape ocupado={p.ocupado} botao="Registrar reajuste" onCancelar={p.onCancelar} /></form>;
}
function FormHonorarios({ c, ...p }: PropsForm<object> & { c: Contrato }) {
  const [parcelas, setParcelas] = useState(c.modalidade === 'mensal' ? '12' : '1'); const [venc, setVenc] = useState('');
  return <form className="k-form ct-form w-full" onSubmit={ao(() => p.onSalvar({ parcelas: c.modalidade === 'exito' ? undefined : n(parcelas), vencimento: venc || null }))}><div className="k-form k-form-2">
    {c.modalidade !== 'exito' && <Campo rotulo={c.modalidade === 'mensal' ? 'Quantos meses lançar' : 'Em quantas parcelas'}><input className="k-input" type="number" min={1} max={120} required value={parcelas} onChange={(e) => setParcelas(e.target.value)} /></Campo>}
    <Campo rotulo="Primeiro vencimento"><input className="k-input" type="date" required={c.modalidade !== 'exito'} value={venc} onChange={(e) => setVenc(e.target.value)} /></Campo>
  </div>{c.modalidade === 'mensal' && c.valor_centavos != null && <p className="k-campo-dica">Total lançado: {reais(c.valor_centavos * (Number(parcelas) || 0))}.</p>}<Rodape ocupado={p.ocupado} botao="Lançar no Financeiro" onCancelar={p.onCancelar} /></form>;
}
function FormEditar({ c, tipos, equipe, clientes, veValores, onErro, ...p }: PropsForm<DadosContrato> & { c: Contrato; tipos: ListaContratos['tipos']; equipe: MembroEquipe[]; clientes: Cliente[]; veValores: boolean; onErro: (t: string) => void }) {
  const [f, setF] = useState<Form>(() => formDe(c));
  return <form className="k-form" onSubmit={ao(() => { try { p.onSalvar(paraApi(f, veValores)); } catch (e) { onErro(msg(e, 'Confira os campos.')); } })}>
    <CamposContrato f={f} set={(x) => setF((a) => ({ ...a, ...x }))} tipos={tipos} equipe={equipe} clientes={clientes} veValores={veValores} />
    {c.aprovado_em && c.situacao !== 'vigente' && <p className="k-campo-dica">Mudar os termos pede nova aprovação.</p>}
    <Rodape ocupado={p.ocupado} botao="Salvar" onCancelar={p.onCancelar} /></form>;
}

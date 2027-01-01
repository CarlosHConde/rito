// CRM: funil de empresas e funil de pessoas. O contato chega (site, WhatsApp, indicação), vira negociação, anda pelas
// etapas com uma próxima ação sempre marcada e termina em cliente (com o caso aberto) ou com o motivo de não ter fechado.
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle, Building2, CalendarClock, Check, FileSignature, Handshake, MessageSquarePlus, Pencil, Plus, RotateCcw, Send, Target, Trash2, UserRound, Wallet, X,
} from 'lucide-react';
import { ErroApi, cargoPode, clientesApi, equipeApi, type Cliente, type MembroEquipe, type SessaoRito } from '../lib/api';
import {
  crmApi, type AcaoCrm, type DadosNegociacao, type FichaCrm, type Funil, type Modalidade, type Negociacao, type Proposta, type QuadroCrm, type SituacaoNegociacao,
} from '../lib/api-crm';
import { diffDiasIso, formatarCentavosInput, hojeIso, parseReaisParaCentavos, somarDiasIso } from '../lib/format';
import { abrirContrato, contratosApi } from '../lib/api-contratos';
import { SeletorCliente } from '../components/SeletorCliente';
import { Avatar, Botao, Busca, Campo, Chips, Grupo, Kpi, Modal, Pagina, Pilula, Topo, Vazio, dataBr, reais } from '../ui/kit';
import './crm.css';

const FUNIL: Record<Funil, { nome: string; um: string; icone: typeof Building2; exemplo: string }> = {
  pj: { nome: 'Empresas', um: 'empresa', icone: Building2, exemplo: 'Registro de marca, Lei do Bem, contrato mensal' },
  pf: { nome: 'Pessoas', um: 'pessoa', icone: UserRound, exemplo: 'Aposentadoria por idade, auxílio, revisão' },
};
const MODALIDADE: Record<Modalidade, string> = { fixo: 'Valor fixo', mensal: 'Mensal', hora: 'Por hora', exito: 'Êxito' };
const ORIGEM: Record<string, string> = { site: 'Site', whatsapp: 'WhatsApp', indicacao: 'Indicação', meta_ads: 'Anúncio', instagram: 'Instagram', cliente: 'Já é cliente', outro: 'Outro' };
const PROPOSTA: Record<Proposta['situacao'], { nome: string; tom?: 'ok' | 'urgente' | 'alerta' | 'suave' }> = {
  rascunho: { nome: 'Rascunho', tom: 'suave' }, enviada: { nome: 'Enviada', tom: 'alerta' }, aceita: { nome: 'Aceita', tom: 'ok' },
  recusada: { nome: 'Recusada', tom: 'urgente' }, substituida: { nome: 'Substituída', tom: 'suave' },
};
const msg = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);
const sufixo = (m: Modalidade) => (m === 'mensal' ? '/mês' : m === 'hora' ? '/hora' : '');
const valorDe = (n: Pick<Negociacao, 'valor_centavos' | 'modalidade'>) => (n.valor_centavos == null ? null : `${reais(n.valor_centavos)}${sufixo(n.modalidade)}`);

function prazoAcao(venc: string | null): { texto: string; tom?: 'urgente' | 'alerta' } {
  if (!venc) return { texto: 'sem data' };
  const d = diffDiasIso(venc);
  if (d < 0) return { texto: d === -1 ? 'era ontem' : `atrasada ${-d} dias`, tom: 'urgente' };
  if (d === 0) return { texto: 'hoje', tom: 'alerta' };
  if (d === 1) return { texto: 'amanhã' };
  return { texto: d <= 14 ? `em ${d} dias` : dataBr(venc) };
}

export function PaginaCrm({ sessao, onAtualizarResumo, onAbrirCaso }: { sessao: SessaoRito; onAtualizarResumo?: () => void; onAbrirCaso?: (id: number) => void }) {
  const [funil, setFunil] = useState<Funil>(() => (sessionStorage.getItem('rito-crm-funil') === 'pf' ? 'pf' : 'pj'));
  const [situacao, setSituacao] = useState<SituacaoNegociacao>('aberta');
  const [minhas, setMinhas] = useState(false);
  const [busca, setBusca] = useState('');
  const [q, setQ] = useState<QuadroCrm | null>(null);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [nova, setNova] = useState<{ funil: Funil; contato?: QuadroCrm['contatos'][number] } | null>(null);
  const [aberta, setAberta] = useState<number | null>(null);
  const [etapaCel, setEtapaCel] = useState<string>('contato'); // no celular, uma etapa por vez
  const [arrastando, setArrastando] = useState<number | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const podeCriar = cargoPode(sessao, 'clientes', 'criar');
  const podeEditar = cargoPode(sessao, 'clientes', 'editar');

  const carregar = useCallback(async () => {
    try { setQ(await crmApi.quadro(funil, situacao, minhas)); setErro(null); } catch (e) { setErro(msg(e, 'Não foi possível carregar o CRM.')); }
  }, [funil, situacao, minhas]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => { equipeApi.listar().then((r) => setEquipe(r.equipe.filter((m) => m.ativo))).catch(() => null); }, []);
  useEffect(() => { if (!aviso) return undefined; const t = setTimeout(() => setAviso(null), 6000); return () => clearTimeout(t); }, [aviso]);
  function trocarFunil(f: Funil) {
    sessionStorage.setItem('rito-crm-funil', f);
    setFunil(f); setEtapaCel('contato'); setQ(null);
  }
  const mudou = useCallback(() => { void carregar(); onAtualizarResumo?.(); }, [carregar, onAtualizarResumo]);

  async function mover(id: number, etapa: string) {
    setSobre(null); setArrastando(null);
    const n = q?.oportunidades.find((o) => o.id === id);
    if (!q || !n || n.etapa === etapa) return;
    setQ({ ...q, oportunidades: q.oportunidades.map((o) => (o.id === id ? { ...o, etapa } : o)) });
    try { await crmApi.mover(id, etapa); } catch (e) { setErro(msg(e, 'Não foi possível mover.')); }
    void carregar();
  }

  const termo = busca.trim().toLowerCase();
  const lista = useMemo(() => (q?.oportunidades || []).filter((o) => !termo
    || [o.nome, o.assunto, o.contato_nome, o.telefone, o.email, o.area, o.indicado_por].some((x) => x?.toLowerCase().includes(termo))), [q, termo]);
  const r = q?.resumo;

  return (
    <Pagina>
      <Topo titulo="CRM" sub="Quem procurou o escritório, em que pé está e qual é o próximo passo."
        acoes={podeCriar && <Botao escuro icone={Plus} onClick={() => setNova({ funil })}>Nova negociação</Botao>} />

      <div className="crm-filtros">
        <div className="crm-funis" role="tablist" aria-label="Funil">
          {(['pj', 'pf'] as const).map((f) => {
            const I = FUNIL[f].icone;
            return (
              <button key={f} type="button" role="tab" aria-selected={f === funil} data-ativo={f === funil} onClick={() => trocarFunil(f)}>
                <I className="w-[18px] h-[18px]" strokeWidth={1.7} />{FUNIL[f].nome}{q && <span>{q.contagem[f]}</span>}
              </button>
            );
          })}
        </div>
        <Chips valor={situacao} onChange={setSituacao} opcoes={[{ id: 'aberta', rotulo: 'Em andamento' }, { id: 'ganha', rotulo: 'Contrataram' }, { id: 'perdida', rotulo: 'Não contrataram' }]} />
        <label className="crm-minhas"><input type="checkbox" checked={minhas} onChange={(e) => setMinhas(e.target.checked)} />Só as minhas</label>
        <div className="crm-busca"><Busca valor={busca} onChange={setBusca} placeholder="Nome, assunto ou telefone" /></div>
      </div>

      {erro && <div className="k-aviso mt-3" data-tom="urgente" role="alert"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{erro}</div>}
      {aviso && <div className="k-aviso mt-3" data-tom="ok" role="status"><Check className="w-4 h-4 mt-0.5 shrink-0" />{aviso}</div>}

      {r && (
        <div className={`k-grade mt-3 crm-kpis ${q.ve_valores ? 'k-g4' : 'k-g3'}`}>
          <Kpi icone={Handshake} rotulo="Em andamento" valor={r.abertas} nota={r.sem_acao ? `${r.sem_acao} sem próximo passo` : r.abertas ? 'todas com próximo passo' : 'nenhuma negociação'} tom={r.sem_acao ? 'alerta' : undefined} />
          <Kpi icone={CalendarClock} rotulo="Ações atrasadas" valor={r.atrasadas} nota={r.atrasadas ? 'retomar hoje' : 'em dia'} tom={r.atrasadas ? 'urgente' : undefined} />
          {q.ve_valores && <Kpi icone={Wallet} rotulo="Em negociação" valor={reais(r.valor_centavos || 0, true)} nota={r.valor_mensal_centavos ? `mais ${reais(r.valor_mensal_centavos)} por mês` : 'fixo e êxito estimado'} />}
          <Kpi icone={Target} rotulo={`Contratação, ${r.dias} dias`} valor={r.conversao == null ? '—' : r.conversao} unidade={r.conversao == null ? undefined : '%'}
            nota={r.ganhas + r.perdidas ? `${r.ganhas} de ${r.ganhas + r.perdidas}${r.motivos[0] ? ` · mais comum: ${r.motivos[0].nome.toLowerCase()}` : ''}` : 'nada encerrado ainda'} />
        </div>
      )}

      {q && situacao === 'aberta' && q.contatos.length > 0 && podeCriar && (
        <Grupo icone={MessageSquarePlus} titulo={`Chegaram e ainda não estão no funil (${q.contatos.length})`} className="mt-3">
          <div className="crm-contatos">
            {q.contatos.slice(0, 6).map((c) => (
              <div key={c.id} className="crm-contato">
                <div className="min-w-0">
                  <b>{c.nome || c.telefone || c.email || 'Sem nome'}</b>
                  <small>{[ORIGEM[c.origem] || c.origem, dataBr(c.ultima_entrada_em)].join(' · ')}{c.urgente && <span className="k-texto-urgente"> · urgente</span>}</small>
                  {(c.resumo || c.mensagem) && <p>{c.resumo || c.mensagem}</p>}
                </div>
                <div className="crm-contato-acoes">
                  <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setNova({ funil: 'pj', contato: c })}>É empresa</button>
                  <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setNova({ funil: 'pf', contato: c })}>É pessoa</button>
                </div>
              </div>
            ))}
          </div>
          {q.contatos.length > 6 && <p className="k-suave text-[13px] mt-3">E mais {q.contatos.length - 6} em Clientes, na aba Contatos.</p>}
        </Grupo>
      )}

      {!q && !erro && <div className="k-vazio mt-3">Carregando…</div>}
      {q && situacao === 'aberta' && (
        <>
          <div className="crm-etapas-cel" role="tablist" aria-label="Etapa">
            {q.etapas.map((e) => (
              <button key={e.id} type="button" role="tab" className="k-chip" aria-selected={e.id === etapaCel} data-ativo={e.id === etapaCel} onClick={() => setEtapaCel(e.id)}>
                {e.nome}<span>{lista.filter((o) => o.etapa === e.id).length}</span>
              </button>
            ))}
          </div>
          <div className="crm-quadro">
            {q.etapas.map((e) => {
              const daEtapa = lista.filter((o) => o.etapa === e.id);
              return (
                <section key={e.id} className="crm-coluna" data-cel={e.id === etapaCel} data-sobre={sobre === e.id} aria-label={e.nome}
                  onDragOver={(ev) => { if (arrastando) { ev.preventDefault(); setSobre(e.id); } }}
                  onDragLeave={(ev) => { if (!ev.currentTarget.contains(ev.relatedTarget as Node)) setSobre(null); }}
                  onDrop={(ev) => { ev.preventDefault(); if (arrastando) void mover(arrastando, e.id); }}>
                  <h2>{e.nome}<span>{daEtapa.length}</span></h2>
                  {daEtapa.map((o) => (
                    <Cartao key={o.id} o={o} arrastavel={podeEditar} onAbrir={() => setAberta(o.id)}
                      onArrastar={(v) => { setArrastando(v ? o.id : null); if (!v) setSobre(null); }} />
                  ))}
                  {!daEtapa.length && <p className="crm-coluna-vazia">{termo ? 'Nada com essa busca' : 'Ninguém nesta etapa'}</p>}
                </section>
              );
            })}
          </div>
        </>
      )}
      {q && situacao !== 'aberta' && (
        <div className="crm-lista mt-3">
          {lista.map((o) => <Cartao key={o.id} o={o} onAbrir={() => setAberta(o.id)} />)}
          {!lista.length && <Vazio icone={Handshake} titulo={situacao === 'ganha' ? 'Nenhuma contratação por aqui' : 'Nenhuma perda registrada'}>As negociações encerradas ficam guardadas aqui.</Vazio>}
        </div>
      )}

      {nova && <NovaNegociacao inicial={nova} equipe={equipe} sessao={sessao} veValores={!!q?.ve_valores} onFechar={() => setNova(null)}
        onCriada={(o) => { setNova(null); if (o.funil !== funil) trocarFunil(o.funil); else void carregar(); setSituacao('aberta'); setEtapaCel('contato'); onAtualizarResumo?.(); setAviso(`${o.nome} entrou no funil de ${FUNIL[o.funil].nome.toLowerCase()}.`); }} />}
      {aberta && q && <Ficha id={aberta} sessao={sessao} equipe={equipe} motivos={q.motivos} podeEditar={podeEditar} onFechar={() => setAberta(null)} onMudou={mudou} onAviso={setAviso}
        onAbrirCaso={onAbrirCaso} />}
    </Pagina>
  );
}

function Cartao({ o, onAbrir, arrastavel, onArrastar }: { o: Negociacao; onAbrir: () => void; arrastavel?: boolean; onArrastar?: (v: boolean) => void }) {
  const a = o.proxima_acao ? prazoAcao(o.proxima_acao.vencimento) : null;
  const v = valorDe(o);
  return (
    <button type="button" className="crm-cartao" onClick={onAbrir} draggable={arrastavel}
      onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(o.id)); onArrastar?.(true); }} onDragEnd={() => onArrastar?.(false)}>
      <b>{o.nome}</b>
      <span className="crm-assunto">{o.assunto}</span>
      {v && <span className="crm-valor">{v}</span>}
      {o.situacao === 'aberta' && (
        <span className="crm-acao" data-tom={a ? a.tom : 'alerta'}>
          <CalendarClock className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
          <span>{o.proxima_acao ? <>{o.proxima_acao.titulo} <em>{a!.texto}</em></> : <em>Sem próximo passo</em>}</span>
        </span>
      )}
      {o.situacao === 'ganha' && <span className="crm-acao">Contratou em {dataBr(o.encerrada_em)}</span>}
      {o.situacao === 'perdida' && <span className="crm-acao">{o.motivo_perda_nome} · {dataBr(o.encerrada_em)}</span>}
      <span className="crm-rodape">
        {o.proposta && o.situacao === 'aberta' ? <span>Proposta {o.proposta.versao}: {PROPOSTA[o.proposta.situacao].nome.toLowerCase()}</span> : <span>{ORIGEM[o.origem] || o.origem}</span>}
        {o.responsavel_nome && <span title={`Responsável: ${o.responsavel_nome}`}><Avatar nome={o.responsavel_nome} tamanho={24} /></span>}
      </span>
    </button>
  );
}

/** campos comuns de criar e editar */
function CamposNegociacao({ d, set, funil, equipe, veValores }: {
  d: DadosNegociacao & { valor: string }; set: (p: Partial<DadosNegociacao & { valor: string }>) => void; funil: Funil; equipe: MembroEquipe[]; veValores: boolean;
}) {
  return (
    <>
      <Campo rotulo={funil === 'pj' ? 'Empresa' : 'Nome da pessoa'}><input className="k-input" required maxLength={200} value={d.nome ?? ''} onChange={(e) => set({ nome: e.target.value })} /></Campo>
      <Campo rotulo="Assunto"><input className="k-input" required maxLength={200} value={d.assunto ?? ''} onChange={(e) => set({ assunto: e.target.value })} placeholder={FUNIL[funil].exemplo} /></Campo>
      <div className="k-form k-form-2">
        {funil === 'pj' && <Campo rotulo="Com quem falar"><input className="k-input" maxLength={200} value={d.contato_nome ?? ''} onChange={(e) => set({ contato_nome: e.target.value })} /></Campo>}
        <Campo rotulo="Telefone"><input className="k-input" type="tel" maxLength={30} value={d.telefone ?? ''} onChange={(e) => set({ telefone: e.target.value })} /></Campo>
        <Campo rotulo="E-mail"><input className="k-input" type="email" maxLength={200} value={d.email ?? ''} onChange={(e) => set({ email: e.target.value })} /></Campo>
        <Campo rotulo="Como chegou"><select value={d.origem ?? 'outro'} onChange={(e) => set({ origem: e.target.value })}>
          {Object.entries(ORIGEM).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></Campo>
        {d.origem === 'indicacao' && <Campo rotulo="Quem indicou"><input className="k-input" maxLength={200} value={d.indicado_por ?? ''} onChange={(e) => set({ indicado_por: e.target.value })} /></Campo>}
        {veValores && <Campo rotulo="Cobrança"><select value={d.modalidade ?? 'fixo'} onChange={(e) => set({ modalidade: e.target.value as Modalidade })}>
          {Object.entries(MODALIDADE).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></Campo>}
        {veValores && <Campo rotulo={d.modalidade === 'mensal' ? 'Valor por mês (R$)' : d.modalidade === 'hora' ? 'Valor da hora (R$)' : 'Valor estimado (R$)'}>
          <input className="k-input" inputMode="decimal" value={d.valor} onChange={(e) => set({ valor: e.target.value })} placeholder="opcional" /></Campo>}
        <Campo rotulo="Responsável"><select value={d.responsavel_id ?? ''} onChange={(e) => set({ responsavel_id: e.target.value ? Number(e.target.value) : null })}>
          <option value="">Ninguém</option>{equipe.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></Campo>
      </div>
    </>
  );
}
function lerValor(v: string): number | null {
  if (!v.trim()) return null;
  const n = parseReaisParaCentavos(v);
  if (n == null) throw new ErroApi('Valor inválido. Use, por exemplo, 1.500,00.', 400);
  return n;
}

function NovaNegociacao({ inicial, equipe, sessao, veValores, onFechar, onCriada }: {
  inicial: { funil: Funil; contato?: QuadroCrm['contatos'][number] }; equipe: MembroEquipe[]; sessao: SessaoRito; veValores: boolean; onFechar: () => void; onCriada: (o: Negociacao) => void;
}) {
  const c = inicial.contato;
  const [funil, setFunil] = useState<Funil>(inicial.funil);
  const [d, setD] = useState<DadosNegociacao & { valor: string }>({
    nome: c?.nome ?? '', assunto: '', telefone: c?.telefone ?? '', email: c?.email ?? '', origem: c?.origem ?? 'indicacao', modalidade: inicial.funil === 'pf' ? 'exito' : 'fixo',
    responsavel_id: sessao.usuario.id, valor: '',
  });
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteId, setClienteId] = useState('');
  const [acao, setAcao] = useState('Retornar o contato');
  const [quando, setQuando] = useState(somarDiasIso(hojeIso(), 1));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));
  useEffect(() => { if (!c) clientesApi.listar('', 'ativos', 500).then((r) => setClientes(r.clientes)).catch(() => null); }, [c]);
  function escolherCliente(id: string) {
    setClienteId(id);
    const k = clientes.find((x) => String(x.id) === id);
    if (!k) return;
    setFunil(k.tipo_pessoa === 'PJ' ? 'pj' : 'pf');
    set({ nome: k.nome, telefone: k.telefone ?? '', email: k.email ?? '', origem: 'cliente' });
  }
  async function enviar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true); setErro(null);
    try {
      const { valor, ...resto } = d;
      const r = await crmApi.criar({ ...resto, ...(veValores ? { valor_centavos: lerValor(valor) } : {}), funil, lead_id: c?.id, cliente_id: clienteId ? Number(clienteId) : undefined,
        proxima_acao: acao.trim() ? { titulo: acao.trim(), vencimento: quando, responsavel_id: d.responsavel_id ?? undefined } : undefined });
      onCriada(r.oportunidade);
    } catch (x) { setErro(msg(x, 'Não foi possível criar.')); setSalvando(false); }
  }
  return (
    <Modal titulo="Nova negociação" sub={c ? `Contato recebido: ${ORIGEM[c.origem] || c.origem}` : undefined} onFechar={onFechar} largura={620}>
      <form className="k-form" onSubmit={(e) => void enviar(e)}>
        <Chips valor={funil} onChange={setFunil} opcoes={[{ id: 'pj', rotulo: 'Empresa' }, { id: 'pf', rotulo: 'Pessoa' }]} />
        {!c && clientes.length > 0 && <div className="k-campo"><span>Já é cliente?</span><SeletorCliente clientes={clientes} valor={clienteId} onChange={escolherCliente} vazio="Não, é contato novo" largo /></div>}
        {c?.mensagem && <blockquote className="crm-mensagem">{c.mensagem}</blockquote>}
        <CamposNegociacao d={d} set={set} funil={funil} equipe={equipe} veValores={veValores} />
        <div className="k-form k-form-2">
          <Campo rotulo="Próximo passo"><input className="k-input" maxLength={120} value={acao} onChange={(e) => setAcao(e.target.value)} /></Campo>
          <Campo rotulo="Quando"><input className="k-input" type="date" required={!!acao.trim()} value={quando} onChange={(e) => setQuando(e.target.value)} /></Campo>
        </div>
        <p className="k-campo-dica">O próximo passo vira uma tarefa e aparece no Radar e na Agenda.</p>
        {erro && <p className="k-modal-erro" role="alert">{erro}</p>}
        <div className="k-modal-rodape"><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit" disabled={salvando}>{salvando ? 'Criando…' : 'Criar negociação'}</Botao></div>
      </form>
    </Modal>
  );
}

type Painel = 'editar' | 'acao' | 'proposta' | 'ganhar' | 'perder' | null;

function Ficha({ id, sessao, equipe, motivos, podeEditar, onFechar, onMudou, onAviso, onAbrirCaso }: {
  id: number; sessao: SessaoRito; equipe: MembroEquipe[]; motivos: QuadroCrm['motivos']; podeEditar: boolean; onFechar: () => void; onMudou: () => void;
  onAviso: (t: string) => void; onAbrirCaso?: (id: number) => void;
}) {
  const [f, setF] = useState<FichaCrm | null>(null);
  const [painel, setPainel] = useState<Painel>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nota, setNota] = useState('');
  useEffect(() => { crmApi.ficha(id).then(setF).catch((e) => setErro(msg(e, 'Não foi possível abrir.'))); }, [id]);

  /** roda a ação, atualiza a ficha e o quadro; devolve false se deu erro (o formulário continua aberto) */
  async function agir(fn: () => Promise<FichaCrm>, aviso?: string): Promise<boolean> {
    setOcupado(true); setErro(null);
    try { setF(await fn()); setPainel(null); onMudou(); if (aviso) onAviso(aviso); return true; }
    catch (e) { setErro(msg(e, 'Não foi possível concluir.')); return false; } finally { setOcupado(false); }
  }
  /** cria o contrato com os dados da negociação; se já existe, abre o que existe */
  async function irAoContrato() {
    setOcupado(true); setErro(null);
    try { abrirContrato((await contratosApi.criar({ oportunidade_id: id })).contrato.id); }
    catch (e) {
      const ja = e instanceof ErroApi ? Number((e.dados as { contrato_id?: number } | null)?.contrato_id) : 0;
      if (ja) abrirContrato(ja); else { setErro(msg(e, 'Não foi possível criar o contrato.')); setOcupado(false); }
    }
  }
  async function apagar() {
    if (!window.confirm('Apagar de vez esta negociação e os dados do contato? Use quando a pessoa pedir a exclusão (LGPD). Não dá para desfazer.')) return;
    setOcupado(true);
    try { await crmApi.apagar(id); onMudou(); onAviso('Negociação e dados do contato apagados.'); onFechar(); } catch (e) { setErro(msg(e, 'Não foi possível apagar.')); setOcupado(false); }
  }
  if (!f) return <Modal titulo="Negociação" onFechar={onFechar}>{erro ? <p className="k-modal-erro">{erro}</p> : <p className="k-suave">Carregando…</p>}</Modal>;

  const o = f.oportunidade;
  const aberta = o.situacao === 'aberta';
  const advogado = sessao.permissoes.advogado;
  const indice = f.etapas.findIndex((e) => e.id === o.etapa);
  const a = o.proxima_acao ? prazoAcao(o.proxima_acao.vencimento) : null;
  const fone = (o.telefone || '').replace(/\D/g, '');

  return (
    <Modal titulo={o.nome} sub={`${o.assunto} · ${FUNIL[o.funil].um}`} onFechar={onFechar} largura={760}>
      {!aberta && (
        <div className="k-aviso crm-encerrada" data-tom={o.situacao === 'ganha' ? 'ok' : undefined}>
          <span className="flex-1">{o.situacao === 'ganha' ? `Contratou em ${dataBr(o.encerrada_em)}.` : `Não contratou: ${o.motivo_perda_nome?.toLowerCase()} (${dataBr(o.encerrada_em)}).${o.detalhe_perda ? ` ${o.detalhe_perda}` : ''}`}</span>
          {o.caso_id && onAbrirCaso && sessao.permissoes.juridico && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => { onFechar(); onAbrirCaso(o.caso_id!); }}>Abrir caso</button>}
          {o.situacao === 'ganha' && o.cliente_id && sessao.permissoes.juridico && cargoPode(sessao, 'contratos', 'criar') && <button type="button" className="sl-btn-escuro sl-btn-mini" disabled={ocupado} onClick={() => void irAoContrato()}><FileSignature className="w-3.5 h-3.5" /> Contrato</button>}
          {podeEditar && <button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado} onClick={() => void agir(() => crmApi.reabrir(id))}><RotateCcw className="w-3.5 h-3.5" /> Reabrir</button>}
        </div>
      )}

      {aberta && (
        <ol className="crm-passos" aria-label="Etapas">
          {f.etapas.map((e, i) => (
            <li key={e.id} data-feita={i < indice} data-atual={i === indice}>
              <button type="button" disabled={!podeEditar || ocupado || i === indice} aria-current={i === indice ? 'step' : undefined} onClick={() => void agir(() => crmApi.mover(id, e.id))}>{e.nome}</button>
            </li>
          ))}
        </ol>
      )}

      {aberta && (
        <section className="crm-bloco crm-proxima" data-tom={a?.tom}>
          <div className="flex-1 min-w-0">
            <h3>Próximo passo</h3>
            {o.proxima_acao ? <p><b>{o.proxima_acao.titulo}</b> <span>{a!.texto}</span></p> : <p>Nenhum marcado. Sem próximo passo, a negociação esfria.</p>}
          </div>
          {podeEditar && painel !== 'acao' && <div className="flex gap-2 flex-wrap">
            {o.proxima_acao && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => setPainel('acao')}><Check className="w-3.5 h-3.5" /> Feito</button>}
            {!o.proxima_acao && <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => setPainel('acao')}>Marcar</button>}
          </div>}
          {painel === 'acao' && <FormAcao temAtual={!!o.proxima_acao} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(d) => void agir(() => crmApi.acao(id, d))} />}
        </section>
      )}

      <section className="crm-bloco">
        <div className="crm-bloco-cab"><h3>Dados</h3>
          {podeEditar && aberta && painel !== 'editar' && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setPainel('editar')}><Pencil className="w-3.5 h-3.5" /> Editar</button>}
        </div>
        {painel === 'editar'
          ? <FormEditar o={o} equipe={equipe} veValores={f.ve_valores} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(d) => agir(() => crmApi.editar(id, d))} onErro={setErro} />
          : (
            <dl className="crm-dados">
              {o.contato_nome && <Dado rotulo="Falar com">{o.contato_nome}</Dado>}
              <Dado rotulo="Telefone">{o.telefone ? <a href={`tel:${fone}`}>{o.telefone}</a> : '—'}</Dado>
              <Dado rotulo="E-mail">{o.email ? <a href={`mailto:${o.email}`}>{o.email}</a> : '—'}</Dado>
              <Dado rotulo="Como chegou">{ORIGEM[o.origem] || o.origem}{o.indicado_por ? `: ${o.indicado_por}` : ''}</Dado>
              {f.ve_valores && <Dado rotulo={MODALIDADE[o.modalidade]}>{valorDe(o) || 'a definir'}</Dado>}
              <Dado rotulo="Responsável">{o.responsavel_nome || 'ninguém'}</Dado>
              {o.cliente_nome && <Dado rotulo="Cliente">{o.cliente_nome}</Dado>}
              <Dado rotulo="Nesta etapa desde">{dataBr(o.etapa_desde)}</Dado>
              {o.observacoes && <div className="crm-obs"><dt>Observações</dt><dd>{o.observacoes}</dd></div>}
            </dl>
          )}
      </section>

      {f.ve_valores && (
        <section className="crm-bloco">
          <div className="crm-bloco-cab"><h3>Propostas</h3>
            {podeEditar && aberta && painel !== 'proposta' && <button type="button" className="sl-btn-claro sl-btn-mini" onClick={() => setPainel('proposta')}><Plus className="w-3.5 h-3.5" /> {f.propostas.length ? 'Nova versão' : 'Criar proposta'}</button>}
          </div>
          {painel === 'proposta' && <FormProposta base={f.propostas[0]} funil={o.funil} ocupado={ocupado} onErro={setErro} onCancelar={() => setPainel(null)} onSalvar={(d) => void agir(() => crmApi.proposta(id, d))} />}
          {!f.propostas.length && painel !== 'proposta' && <p className="k-suave text-[13.5px]">Nenhuma proposta ainda.</p>}
          {f.propostas.map((p) => (
            <div key={p.id} className="crm-proposta" data-apagada={p.situacao === 'substituida'}>
              <FileSignature className="w-4 h-4 mt-0.5 shrink-0 k-suave" strokeWidth={1.7} />
              <div className="flex-1 min-w-0">
                <b>Proposta {p.versao}</b> <Pilula tom={PROPOSTA[p.situacao].tom} semPonto>{PROPOSTA[p.situacao].nome}</Pilula>
                <p>{[p.valor_centavos != null && `${reais(p.valor_centavos)}${sufixo(p.modalidade)}`, p.valor_percentual != null && `${p.valor_percentual.toLocaleString('pt-BR')}% de êxito`, p.validade && `válida até ${dataBr(p.validade)}`].filter(Boolean).join(' · ')}</p>
                <p className="k-suave whitespace-pre-line">{p.descricao}</p>
              </div>
              {aberta && podeEditar && (p.situacao === 'rascunho' || p.situacao === 'enviada') && (
                <div className="flex gap-2 flex-wrap justify-end">
                  {p.situacao === 'rascunho' && <button type="button" className="sl-btn-escuro sl-btn-mini" disabled={ocupado} onClick={() => void agir(() => crmApi.situacaoProposta(p.id, 'enviada'))}><Send className="w-3.5 h-3.5" /> Marcar enviada</button>}
                  {p.situacao === 'enviada' && <>
                    <button type="button" className="sl-btn-escuro sl-btn-mini" disabled={ocupado} onClick={() => void agir(() => crmApi.situacaoProposta(p.id, 'aceita'))}>Aceita</button>
                    <button type="button" className="sl-btn-claro sl-btn-mini" disabled={ocupado} onClick={() => void agir(() => crmApi.situacaoProposta(p.id, 'recusada'))}>Recusada</button>
                  </>}
                </div>
              )}
            </div>
          ))}
        </section>
      )}

      <section className="crm-bloco">
        <h3>Histórico</h3>
        {podeEditar && <form className="crm-nota" onSubmit={(e) => { e.preventDefault(); if (nota.trim()) void agir(() => crmApi.nota(id, nota.trim())).then((ok) => { if (ok) setNota(''); }); }}>
          <input className="k-input" value={nota} maxLength={2000} onChange={(e) => setNota(e.target.value)} placeholder="Anotar uma conversa" aria-label="Anotação" />
          <Botao type="submit" disabled={ocupado || !nota.trim()}>Anotar</Botao>
        </form>}
        {podeEditar && o.funil === 'pf' && <p className="k-campo-dica mb-2">Laudo e diagnóstico não entram aqui: guarde em Documentos, depois de cadastrar o cliente.</p>}
        <ul className="crm-historico">
          {f.historico.map((h) => <li key={h.id} data-nota={h.tipo === 'nota'}><span>{h.texto}</span><small>{dataBr(h.criado_em)}{h.usuario_nome ? ` · ${h.usuario_nome}` : ''}</small></li>)}
        </ul>
      </section>

      {erro && <p className="k-modal-erro" role="alert">{erro}</p>}
      {painel === 'ganhar' && <FormGanhar o={o} ocupado={ocupado} onCancelar={() => setPainel(null)} onConcluir={(r) => { setF(r); setPainel(null); onMudou(); onAviso(`${o.nome} agora é cliente.`); }} />}
      {painel === 'perder' && <FormPerder motivos={motivos} ocupado={ocupado} onCancelar={() => setPainel(null)} onSalvar={(m, d) => void agir(() => crmApi.perder(id, m, d))} />}
      {aberta && podeEditar && painel !== 'ganhar' && painel !== 'perder' && (
        <div className="k-modal-rodape crm-fim">
          {sessao.permissoes.admin && !o.cliente_id && <button type="button" className="sl-icone-btn mr-auto" title="Apagar (pedido de exclusão, LGPD)" aria-label="Apagar negociação" disabled={ocupado} onClick={() => void apagar()}><Trash2 className="w-4 h-4" /></button>}
          <Botao icone={X} onClick={() => setPainel('perder')}>Não contratou</Botao>
          {advogado && cargoPode(sessao, 'clientes', 'criar') && <Botao escuro icone={Check} onClick={() => setPainel('ganhar')}>Contratou</Botao>}
        </div>
      )}
      {!aberta && sessao.permissoes.admin && !o.cliente_id && <div className="k-modal-rodape"><Botao icone={Trash2} disabled={ocupado} onClick={() => void apagar()}>Apagar dados (LGPD)</Botao></div>}
    </Modal>
  );
}

const Dado = ({ rotulo, children }: { rotulo: string; children: ReactNode }) => <div><dt>{rotulo}</dt><dd>{children}</dd></div>;

function FormAcao({ temAtual, ocupado, onCancelar, onSalvar }: { temAtual: boolean; ocupado: boolean; onCancelar: () => void; onSalvar: (d: AcaoCrm) => void }) {
  const [titulo, setTitulo] = useState('');
  const [quando, setQuando] = useState(somarDiasIso(hojeIso(), 3));
  return (
    <form className="crm-form-acao" onSubmit={(e) => { e.preventDefault(); onSalvar({ concluir_atual: temAtual, ...(titulo.trim() ? { titulo: titulo.trim(), vencimento: quando } : {}) }); }}>
      <Campo rotulo={temAtual ? 'E agora, qual é o próximo?' : 'O que fazer'}><input className="k-input" autoFocus required={!temAtual} maxLength={120} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Enviar proposta, ligar, pedir documento" /></Campo>
      <Campo rotulo="Quando"><input className="k-input" type="date" required={!!titulo.trim()} value={quando} onChange={(e) => setQuando(e.target.value)} /></Campo>
      <div className="flex gap-2 items-end"><Botao escuro type="submit" disabled={ocupado}>{temAtual && !titulo.trim() ? 'Só concluir' : 'Salvar'}</Botao><Botao onClick={onCancelar}>Cancelar</Botao></div>
    </form>
  );
}

function FormEditar({ o, equipe, veValores, ocupado, onCancelar, onSalvar, onErro }: {
  o: Negociacao; equipe: MembroEquipe[]; veValores: boolean; ocupado: boolean; onCancelar: () => void; onSalvar: (d: DadosNegociacao) => Promise<boolean>; onErro: (t: string) => void;
}) {
  const [funil, setFunil] = useState<Funil>(o.funil);
  const [d, setD] = useState<DadosNegociacao & { valor: string }>({
    nome: o.nome, assunto: o.assunto, contato_nome: o.contato_nome, telefone: o.telefone, email: o.email, origem: o.origem, indicado_por: o.indicado_por, modalidade: o.modalidade,
    responsavel_id: o.responsavel_id, observacoes: o.observacoes, valor: o.valor_centavos == null ? '' : formatarCentavosInput(o.valor_centavos),
  });
  return (
    <form className="k-form" onSubmit={(e) => {
      e.preventDefault();
      try {
        const { valor, modalidade, ...resto } = d;
        void onSalvar({ ...resto, ...(veValores ? { modalidade, valor_centavos: lerValor(valor) } : {}), ...(funil !== o.funil ? { funil } : {}) });
      } catch (x) { onErro(msg(x, 'Valor inválido.')); }
    }}>
      <Chips valor={funil} onChange={setFunil} opcoes={[{ id: 'pj', rotulo: 'Empresa' }, { id: 'pf', rotulo: 'Pessoa' }]} />
      {funil !== o.funil && <p className="k-campo-dica">Ao trocar de funil, a negociação recomeça em “Primeiro contato”.</p>}
      <CamposNegociacao d={d} set={(p) => setD((x) => ({ ...x, ...p }))} funil={funil} equipe={equipe} veValores={veValores} />
      <Campo rotulo="Observações"><textarea className="k-textarea" maxLength={5000} value={d.observacoes ?? ''} onChange={(e) => setD((x) => ({ ...x, observacoes: e.target.value }))} /></Campo>
      <div className="flex gap-2 justify-end"><Botao onClick={onCancelar}>Cancelar</Botao><Botao escuro type="submit" disabled={ocupado}>Salvar</Botao></div>
    </form>
  );
}

function FormProposta({ base, funil, ocupado, onCancelar, onSalvar, onErro }: {
  base?: Proposta; funil: Funil; ocupado: boolean; onCancelar: () => void; onSalvar: (d: { descricao: string; modalidade: Modalidade; valor_centavos: number | null; valor_percentual: number | null; validade: string | null }) => void; onErro: (t: string) => void;
}) {
  const [modalidade, setModalidade] = useState<Modalidade>(base?.modalidade ?? (funil === 'pf' ? 'exito' : 'fixo'));
  const [descricao, setDescricao] = useState(base?.descricao ?? '');
  const [valor, setValor] = useState(base?.valor_centavos != null ? formatarCentavosInput(base.valor_centavos) : '');
  const [pct, setPct] = useState(base?.valor_percentual != null ? String(base.valor_percentual).replace('.', ',') : '');
  const [validade, setValidade] = useState(somarDiasIso(hojeIso(), 15));
  return (
    <form className="k-form crm-form-proposta" onSubmit={(e) => {
      e.preventDefault();
      try {
        const p = modalidade === 'exito' && pct.trim() ? Number(pct.replace(',', '.')) : null;
        if (p !== null && !Number.isFinite(p)) throw new ErroApi('Percentual inválido.', 400);
        onSalvar({ descricao, modalidade, valor_centavos: lerValor(valor), valor_percentual: p, validade: validade || null });
      } catch (x) { onErro(msg(x, 'Confira os valores.')); }
    }}>
      <Campo rotulo="O que está incluído"><textarea className="k-textarea" required maxLength={5000} value={descricao} onChange={(e) => setDescricao(e.target.value)} /></Campo>
      <div className="k-form k-form-2">
        <Campo rotulo="Cobrança"><select value={modalidade} onChange={(e) => setModalidade(e.target.value as Modalidade)}>{Object.entries(MODALIDADE).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></Campo>
        {modalidade === 'exito' && <Campo rotulo="Percentual de êxito (%)"><input className="k-input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} /></Campo>}
        <Campo rotulo={modalidade === 'mensal' ? 'Valor por mês (R$)' : modalidade === 'hora' ? 'Valor da hora (R$)' : modalidade === 'exito' ? 'Estimativa (R$), opcional' : 'Valor (R$)'}>
          <input className="k-input" inputMode="decimal" required={modalidade !== 'exito'} value={valor} onChange={(e) => setValor(e.target.value)} /></Campo>
        <Campo rotulo="Válida até"><input className="k-input" type="date" min={hojeIso()} value={validade} onChange={(e) => setValidade(e.target.value)} /></Campo>
      </div>
      <div className="flex gap-2 justify-end"><Botao onClick={onCancelar}>Cancelar</Botao><Botao escuro type="submit" disabled={ocupado}>Salvar rascunho</Botao></div>
    </form>
  );
}

function FormGanhar({ o, onCancelar, onConcluir }: { o: Negociacao; ocupado: boolean; onCancelar: () => void; onConcluir: (r: FichaCrm) => void }) {
  const [caso, setCaso] = useState(true);
  const [parecidos, setParecidos] = useState<Array<{ id: number; nome: string; ativo: boolean }>>([]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  async function concluir(extra: { cliente_id?: number; cliente_novo?: boolean } = {}) {
    setEnviando(true); setErro(null);
    try { onConcluir(await crmApi.ganhar(o.id, { abrir_caso: caso, ...extra })); } catch (e) {
      const d = e instanceof ErroApi ? (e.dados as { clientes_parecidos?: typeof parecidos } | null) : null;
      if (d?.clientes_parecidos?.length) setParecidos(d.clientes_parecidos); else setErro(msg(e, 'Não foi possível concluir.'));
      setEnviando(false);
    }
  }
  return (
    <section className="crm-bloco crm-destaque">
      <h3>{o.nome} contratou</h3>
      <p>{o.cliente_nome ? `A negociação fica ligada ao cliente ${o.cliente_nome}.` : 'O cadastro de cliente é criado com estes dados. Depois complete o CPF ou CNPJ.'} Antes de assinar, confira conflito de interesses.</p>
      <label className="crm-minhas my-3"><input type="checkbox" checked={caso} onChange={(e) => setCaso(e.target.checked)} />Abrir também o caso “{o.assunto}”</label>
      {parecidos.length > 0 && (
        <div className="crm-parecidos" role="alert">
          <p>Já existe cadastro com este telefone ou e-mail. É a mesma pessoa?</p>
          {parecidos.map((c) => <button key={c.id} type="button" className="sl-btn-claro sl-btn-mini" disabled={enviando} onClick={() => void concluir({ cliente_id: c.id })}>Sim, é {c.nome}{c.ativo ? '' : ' (inativo)'}</button>)}
          <button type="button" className="sl-btn-claro sl-btn-mini" disabled={enviando} onClick={() => void concluir({ cliente_novo: true })}>Não, cadastrar novo</button>
        </div>
      )}
      {erro && <p className="k-modal-erro" role="alert">{erro}</p>}
      <div className="flex gap-2 justify-end"><Botao onClick={onCancelar}>Cancelar</Botao>{!parecidos.length && <Botao escuro disabled={enviando} onClick={() => void concluir()}>Confirmar contratação</Botao>}</div>
    </section>
  );
}

function FormPerder({ motivos, ocupado, onCancelar, onSalvar }: { motivos: QuadroCrm['motivos']; ocupado: boolean; onCancelar: () => void; onSalvar: (motivo: string, detalhe: string) => void }) {
  const [motivo, setMotivo] = useState('');
  const [detalhe, setDetalhe] = useState('');
  return (
    <form className="crm-bloco crm-destaque k-form" onSubmit={(e) => { e.preventDefault(); onSalvar(motivo, detalhe.trim()); }}>
      <h3>Por que não contratou?</h3>
      <div className="k-form k-form-2">
        <Campo rotulo="Motivo"><select required autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)}><option value="">Escolha</option>{motivos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</select></Campo>
        <Campo rotulo="Detalhe, se ajudar"><input className="k-input" maxLength={1000} value={detalhe} onChange={(e) => setDetalhe(e.target.value)} /></Campo>
      </div>
      <div className="flex gap-2 justify-end"><Botao onClick={onCancelar}>Cancelar</Botao><Botao escuro type="submit" disabled={ocupado || !motivo}>Encerrar negociação</Botao></div>
    </form>
  );
}

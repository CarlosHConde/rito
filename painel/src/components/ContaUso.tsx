// Minha conta: verificação em duas etapas, resumo do dia por e-mail e agenda no celular.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import qrcode from 'qrcode-generator';
import { AlertTriangle, CalendarClock, Check, Copy, Mail, ShieldCheck } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { usoApi, type DuasEtapas, type Resumo } from '../lib/api-uso';
import { Botao, Campo, Pilula, dataBr } from '../ui/kit';

const msg = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

function Bloco({ icone: I, titulo, estado, children }: { icone: typeof Mail; titulo: string; estado?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-[22px] bg-[var(--sl-interno)] px-5 py-4 space-y-3">
      <h3 className="flex items-center gap-2.5 text-[15px] font-medium"><I className="w-[18px] h-[18px] k-suave" strokeWidth={1.7} /><span className="flex-1">{titulo}</span>{estado}</h3>
      {children}
    </section>
  );
}
const Aviso = ({ tom, children }: { tom: 'urgente' | 'ok'; children: ReactNode }) => (
  <div className="k-aviso" data-tom={tom} role={tom === 'ok' ? 'status' : 'alert'}>{tom === 'ok' ? <Check className="w-4 h-4 mt-0.5 shrink-0" /> : <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />}<span>{children}</span></div>
);
function Copiar({ texto, rotulo = 'Copiar' }: { texto: string; rotulo?: string }) {
  const [ok, setOk] = useState(false);
  return <Botao icone={ok ? Check : Copy} onClick={() => { navigator.clipboard.writeText(texto).then(() => { setOk(true); setTimeout(() => setOk(false), 2000); }).catch(() => null); }}>{ok ? 'Copiado' : rotulo}</Botao>;
}
function Qr({ texto }: { texto: string }) {
  const { caminho, n } = useMemo(() => {
    const q = qrcode(0, 'M'); q.addData(texto); q.make();
    const t = q.getModuleCount(); let d = '';
    for (let y = 0; y < t; y++) for (let x = 0; x < t; x++) if (q.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { caminho: d, n: t + 8 };
  }, [texto]);
  return <svg viewBox={`0 0 ${n} ${n}`} width={196} height={196} role="img" aria-label="QR code para o aplicativo autenticador" style={{ background: '#fff', borderRadius: 14 }} shapeRendering="crispEdges"><path d={caminho} fill="#000" /></svg>;
}

export function ContaUso() {
  return <><BlocoDuasEtapas /><BlocoResumo /><BlocoAgenda /></>;
}

function BlocoDuasEtapas() {
  const [d, setD] = useState<DuasEtapas | null>(null);
  const [passo, setPasso] = useState<'nada' | 'senha' | 'codigo' | 'reservas' | 'desligar'>('nada');
  const [segredo, setSegredo] = useState<{ segredo: string; endereco: string } | null>(null);
  const [reservas, setReservas] = useState<string[]>([]);
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const carregar = () => usoApi.duasEtapas().then(setD).catch((e) => setErro(msg(e, 'Não foi possível ler.')));
  useEffect(() => { void carregar(); }, []);
  const rodar = (fn: () => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault(); setOcupado(true); setErro(null);
    try { await fn(); } catch (x) { setErro(msg(x, 'Não deu certo. Tente de novo.')); } finally { setOcupado(false); }
  };
  const limpar = () => { setPasso('nada'); setSenha(''); setCodigo(''); setErro(null); setSegredo(null); setReservas([]); };
  const campoCodigo = (rotulo: string) => <Campo rotulo={rotulo}><input className="k-input k-mono" required autoFocus inputMode={passo === 'codigo' ? 'numeric' : undefined} autoComplete="one-time-code" maxLength={14} value={codigo} onChange={(e) => setCodigo(e.target.value)} /></Campo>;
  return (
    <Bloco icone={ShieldCheck} titulo="Verificação em duas etapas" estado={d && <Pilula tom={d.ligada ? 'ok' : 'alerta'}>{d.ligada ? 'Ligada' : 'Desligada'}</Pilula>}>
      {passo === 'nada' && <p className="text-[13.5px] k-suave">{d?.ligada ? `Ligada em ${dataBr(d.desde)}. Restam ${d.reservas} códigos de reserva.` : 'Além da senha, o login pede um código do seu celular. Quem descobrir a senha não entra.'}</p>}
      {erro && <Aviso tom="urgente">{erro}</Aviso>}
      {passo === 'nada' && d && <Botao escuro={!d.ligada} onClick={() => setPasso(d.ligada ? 'desligar' : 'senha')}>{d.ligada ? 'Desligar' : 'Ligar'}</Botao>}
      {passo === 'senha' && <form className="k-form" onSubmit={(e) => void rodar(async () => { setSegredo(await usoApi.iniciarDuasEtapas(senha)); setSenha(''); setPasso('codigo'); })(e)}>
        <Campo rotulo="Sua senha"><input className="k-input" type="password" required autoFocus autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} /></Campo>
        <div className="flex gap-2"><Botao escuro type="submit" disabled={ocupado}>Continuar</Botao><Botao onClick={limpar}>Cancelar</Botao></div>
      </form>}
      {passo === 'codigo' && segredo && <form className="k-form" onSubmit={(e) => void rodar(async () => { setReservas((await usoApi.confirmarDuasEtapas(codigo)).codigos_reserva); setCodigo(''); setSegredo(null); setPasso('reservas'); void carregar(); })(e)}>
        <p className="text-[13.5px]">No aplicativo autenticador (Google, Microsoft ou o seu gerenciador de senhas), adicione uma conta e leia este código. Se está no celular, <a className="underline" href={segredo.endereco}>toque aqui para abrir o aplicativo</a>.</p>
        <div className="flex gap-4 flex-wrap items-center"><Qr texto={segredo.endereco} />
          <div className="space-y-2 min-w-0 flex-1 basis-[200px]"><p className="text-[12.5px] k-suave">Ou digite esta chave:</p><p className="k-mono text-[14px] break-all">{segredo.segredo.match(/.{1,4}/g)!.join(' ')}</p><Copiar texto={segredo.segredo} rotulo="Copiar chave" /></div></div>
        {campoCodigo('Código de 6 dígitos que apareceu')}
        <div className="flex gap-2"><Botao escuro type="submit" disabled={ocupado}>Confirmar e ligar</Botao><Botao onClick={limpar}>Cancelar</Botao></div>
      </form>}
      {passo === 'reservas' && <div className="space-y-3">
        <Aviso tom="ok">Ligada. Guarde estes códigos fora do celular: cada um entra uma vez, se você perder o aparelho. Eles não aparecem de novo.</Aviso>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 k-mono text-[14.5px] max-w-[320px]">{reservas.map((r) => <li key={r}>{r}</li>)}</ul>
        <div className="flex gap-2"><Copiar texto={reservas.join('\n')} rotulo="Copiar códigos" /><Botao escuro onClick={limpar}>Já guardei</Botao></div>
      </div>}
      {passo === 'desligar' && <form className="k-form" onSubmit={(e) => void rodar(async () => { await usoApi.desligarDuasEtapas(senha, codigo); limpar(); void carregar(); })(e)}>
        <Campo rotulo="Sua senha"><input className="k-input" type="password" required autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} /></Campo>
        {campoCodigo('Código do aplicativo ou de reserva')}
        <div className="flex gap-2"><Botao type="submit" disabled={ocupado}>Desligar</Botao><Botao escuro onClick={limpar}>Manter ligada</Botao></div>
      </form>}
    </Bloco>
  );
}

function BlocoResumo() {
  const [r, setR] = useState<Resumo | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { usoApi.resumo().then(setR).catch((e) => setErro(msg(e, 'Não foi possível ler.'))); }, []);
  async function rodar(fn: () => Promise<string | null>) {
    setOcupado(true); setErro(null); setOk(null);
    try { setOk(await fn()); } catch (e) { setErro(msg(e, 'Não deu certo. Tente de novo.')); } finally { setOcupado(false); }
  }
  const salvar = (ligado: boolean, hora: number) => void rodar(async () => { setR(await usoApi.salvarResumo(ligado, hora)); return null; });
  return (
    <Bloco icone={Mail} titulo="Resumo do dia por e-mail" estado={r && <Pilula tom={r.ligado ? 'ok' : 'suave'}>{r.ligado ? 'Ligado' : 'Desligado'}</Pilula>}>
      <p className="text-[13.5px] k-suave">Prazos, intimações, agenda e tarefas dos próximos 7 dias{r ? `, em ${r.email}` : ''}. O Rito não põe nome de cliente nem número de processo.</p>
      {erro && <Aviso tom="urgente">{erro}</Aviso>}{ok && <Aviso tom="ok">{ok}</Aviso>}{r?.erro && <Aviso tom="urgente">{r.erro}</Aviso>}
      {r && !r.disponivel && <p className="text-[13.5px]">Falta configurar o e-mail de saída no servidor (SMTP_HOST e SMTP_REMETENTE). O guia de instalação mostra como.</p>}
      {r?.disponivel && <div className="flex gap-3 flex-wrap items-end">
        <Campo rotulo="Hora"><select value={r.hora} disabled={ocupado} onChange={(e) => salvar(r.ligado, Number(e.target.value))}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</select></Campo>
        <Botao escuro={!r.ligado} disabled={ocupado} onClick={() => salvar(!r.ligado, r.hora)}>{r.ligado ? 'Desligar' : 'Ligar'}</Botao>
        <Botao disabled={ocupado} onClick={() => void rodar(async () => `Enviado para ${(await usoApi.testarResumo()).email}. Se não chegar, olhe o spam.`)}>Enviar um agora</Botao>
      </div>}
    </Bloco>
  );
}

function BlocoAgenda() {
  const [ligada, setLigada] = useState<boolean | null>(null);
  const [endereco, setEndereco] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => { usoApi.agenda().then((a) => setLigada(a.ligada)).catch((e) => setErro(msg(e, 'Não foi possível ler.'))); }, []);
  async function rodar(fn: () => Promise<void>) { setOcupado(true); setErro(null); try { await fn(); } catch (e) { setErro(msg(e, 'Não deu certo. Tente de novo.')); } finally { setOcupado(false); } }
  const gerar = () => {
    if (ligada && !window.confirm('Gerar outro endereço? O atual para de funcionar em todos os aparelhos.')) return;
    void rodar(async () => { const a = await usoApi.gerarAgenda(); setEndereco(a.endereco || `${window.location.origin}${a.caminho}`); setLigada(true); });
  };
  return (
    <Bloco icone={CalendarClock} titulo="Agenda no celular" estado={ligada !== null && <Pilula tom={ligada ? 'ok' : 'suave'}>{ligada ? 'Ligada' : 'Desligada'}</Pilula>}>
      <p className="text-[13.5px] k-suave">Seus prazos, audiências e tarefas no Google Agenda, no iPhone ou no Outlook, só para leitura. Não vai nome de cliente.</p>
      {erro && <Aviso tom="urgente">{erro}</Aviso>}
      {endereco && <div className="space-y-3">
        <p className="k-mono text-[12.5px] break-all rounded-2xl p-3" style={{ background: 'var(--k-campo, var(--sl-grupo))' }}>{endereco}</p>
        <div className="flex gap-2 flex-wrap"><Copiar texto={endereco} rotulo="Copiar endereço" /><a className="sl-btn-claro border border-[var(--sl-linha)]" href={endereco.replace(/^https?:/, 'webcal:')}>Abrir na agenda do aparelho</a></div>
        <p className="text-[13.5px]">No Google Agenda, pelo computador: Outras agendas, Por URL, e cole o endereço. Quem tiver este endereço vê a sua agenda, e ele não aparece de novo.</p>
        <p className="text-[13.5px] k-suave">O Google pode levar horas para atualizar. Prazo do dia, confira no Radar.</p>
      </div>}
      {ligada !== null && !endereco && <div className="flex gap-2 flex-wrap"><Botao escuro={!ligada} disabled={ocupado} onClick={gerar}>{ligada ? 'Gerar outro endereço' : 'Ligar'}</Botao>
        {ligada && <Botao disabled={ocupado} onClick={() => void rodar(async () => { await usoApi.desligarAgenda(); setLigada(false); })}>Desligar</Botao>}</div>}
    </Bloco>
  );
}

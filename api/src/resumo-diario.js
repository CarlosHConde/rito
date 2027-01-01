// Resumo do dia por e-mail: o que está no Radar de cada pessoa, na hora que ela escolheu. Opcional, por pessoa.
// Serve para o aviso chegar mesmo quando ninguém abre o painel. Sai pelo e-mail do próprio escritório (SMTP_* no .env).
// Dia útil sem nada pendente também recebe uma linha: se o e-mail não chegar, é sinal de que algo parou.
// O e-mail leva tipo, data e o título do prazo ou da tarefa. O Rito não põe nome de cliente nem número de processo.
import nodemailer from 'nodemailer';
import { banco, comConta, linha, linhas } from './db.js';
import { booleano, falha, inteiro } from './http.js';
import { contextoProcessos, PAPEIS } from './auth.js';
import { cargoDoUsuario, comCargo, pode } from './cargos.js';
import { somarDias } from './datas.js';
import { lerAjustes } from './ajustes.js';
import { radarDe } from './radar.js';
import { situacaoBackup } from './backup.js';

const ROTINA_MS = 5 * 60 * 1000;
const DIAS = 7;
const MAX_POR_GRUPO = 15;
const GRUPOS = [
  ['prazo', 'Prazos'], ['intimacao', 'Intimações novas'], ['compromisso', 'Agenda'], ['tarefa', 'Tarefas'], ['movimentacao', 'Movimentações'],
];

export function smtpConfigurado(env = process.env) { return !!(env.SMTP_HOST && env.SMTP_REMETENTE); }
let transporte = null;
function transporteAtual(env = process.env) {
  const porta = Number(env.SMTP_PORTA) || 587;
  const local = /^(localhost|127\.0\.0\.1)$/.test(env.SMTP_HOST);
  transporte ??= nodemailer.createTransport({
    host: env.SMTP_HOST, port: porta, secure: porta === 465,
    requireTLS: porta !== 465 && !local, // nunca manda a senha nem o resumo em texto aberto pela internet
    auth: env.SMTP_USUARIO ? { user: env.SMTP_USUARIO, pass: env.SMTP_SENHA || '' } : undefined,
    connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
  });
  return transporte;
}
export const _reiniciarTransporte = () => { transporte = null; };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const br = (iso) => String(iso).slice(0, 10).split('-').reverse().join('/');
// o título do Radar pode levar nome de cliente (contato, conversa, atendimento, tarefa do CRM): no e-mail vai sem ele
const NEUTRO = { lead: 'Contato novo esperando resposta', whatsapp: 'Conversa de WhatsApp esperando resposta', novo_processo: 'Cliente apareceu em processo novo' };
const titulo = (i, fuso) => {
  if (NEUTRO[i.tipo]) return NEUTRO[i.tipo];
  if (i.tipo === 'tarefa') return i.titulo.split(' · ')[0];
  if (i.tipo === 'compromisso') return `${i.titulo}, ${new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' }).format(new Date(i.quando))}`;
  return i.titulo;
};

/** monta assunto, texto e HTML a partir do Radar já recortado para a pessoa */
export function montarEmail({ nome, radar, endereco, alerta = null }) {
  const hoje = radar.hoje;
  const grupos = GRUPOS.map(([tipo, rotulo]) => [rotulo, radar.itens.filter((i) => i.tipo === tipo)]);
  const conhecidos = new Set(GRUPOS.map(([t]) => t));
  grupos.push(['Outros avisos', radar.itens.filter((i) => !conhecidos.has(i.tipo))]);
  const com = grupos.filter(([, l]) => l.length);
  const prazos = radar.itens.filter((i) => i.tipo === 'prazo');
  const vencidos = prazos.filter((i) => String(i.quando).slice(0, 10) < hoje).length;
  const deHoje = prazos.filter((i) => String(i.quando).slice(0, 10) === hoje).length;
  const assunto = `Rito ${br(hoje)}: ${vencidos ? `${vencidos} prazo${vencidos > 1 ? 's' : ''} vencido${vencidos > 1 ? 's' : ''}` : deHoje ? `${deHoje} prazo${deHoje > 1 ? 's' : ''} hoje` : com.length ? `${radar.itens.length} ${radar.itens.length > 1 ? 'itens' : 'item'} no Radar` : 'nada pendente'}`;
  const data = (i) => {
    // só o que tem dia marcado: nos outros, "quando" é a hora em que o aviso chegou
    if (!['prazo', 'compromisso', 'tarefa'].includes(i.tipo) || !i.quando) return '';
    const d = i.quando;
    const dia = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : new Intl.DateTimeFormat('en-CA', { timeZone: radar.fuso }).format(new Date(d));
    return dia < hoje ? `${i.tipo === 'prazo' ? 'VENCIDO' : 'atrasada, era'} ${i.tipo === 'prazo' ? 'em ' : ''}${br(dia)}` : dia === hoje ? 'hoje' : br(dia);
  };
  const linhas = com.map(([t, l]) => [t, l.slice(0, MAX_POR_GRUPO), l.length - MAX_POR_GRUPO]);
  const texto = [`Bom dia, ${nome}.`, '', ...(alerta ? [`ATENÇÃO: ${alerta}`, ''] : []), ...(linhas.length ? linhas.flatMap(([t, l, mais]) => [`${t}:`, ...l.map((i) => `- ${[data(i), titulo(i, radar.fuso)].filter(Boolean).join(': ')}`), ...(mais > 0 ? [`- e mais ${mais}`] : []), '']) : [`Nada pendente para os próximos ${DIAS} dias.`, '']),
    endereco ? `Abrir o Rito: ${endereco}` : 'Abra o Rito para ver os detalhes.', 'Para mudar a hora ou desligar: Configurações, Minha conta.'].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;color:#18181b;max-width:600px"><p>Bom dia, ${esc(nome)}.</p>${alerta ? `<p style="color:#b91c1c"><b>Atenção:</b> ${esc(alerta)}</p>` : ''}${linhas.length
    ? linhas.map(([t, l, mais]) => `<h3 style="font-size:15px;margin:18px 0 6px">${esc(t)}</h3><ul style="margin:0;padding-left:20px">${l.map((i) => {
      const d = data(i);
      return `<li>${d ? `<b${d.startsWith('VENCIDO') ? ' style="color:#b91c1c"' : ''}>${esc(d)}</b>: ` : ''}${esc(titulo(i, radar.fuso))}</li>`;
    }).join('')}${mais > 0 ? `<li>e mais ${mais}</li>` : ''}</ul>`).join('')
    : `<p>Nada pendente para os próximos ${DIAS} dias.</p>`}<p style="margin-top:22px">${endereco ? `<a href="${esc(endereco)}" style="color:#18181b">Abrir o Rito</a>` : 'Abra o Rito para ver os detalhes.'}</p><p style="font-size:12.5px;color:#71717a">Para mudar a hora ou desligar: Configurações, Minha conta.</p></div>`;
  return { assunto, texto, html };
}

const ROTULO = { atendimento: 'Atendimento', audiencia: 'Audiência', pericia: 'Perícia', outro: 'Compromisso' };
/**
 * O Radar só mostra a audiência que falta confirmar e a tarefa que já venceu: para planejar a semana, a agenda e as tarefas
 * dos próximos dias saem direto do banco (as da pessoa e as sem responsável).
 */
async function completar(u, radar) {
  radar.itens = radar.itens.filter((i) => i.tipo !== 'compromisso' && i.tipo !== 'tarefa');
  if (comCargo(u) && !pode(u.cargo.permissoes, 'agenda')) return radar;
  const ate = somarDias(radar.hoje, DIAS);
  for (const c of await linhas(`SELECT id, tipo, inicio FROM compromissos WHERE situacao IN ('agendado', 'confirmado') AND (responsavel_id = $1 OR responsavel_id IS NULL)
    AND (inicio AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date ORDER BY inicio LIMIT 200`, [u.id, radar.fuso, radar.hoje, ate])) {
    radar.itens.push({ id: `compromisso:${c.id}`, tipo: 'compromisso', titulo: ROTULO[c.tipo] || ROTULO.outro, quando: c.inicio });
  }
  for (const t of await linhas(`SELECT id, titulo, vencimento FROM tarefas WHERE situacao = 'aberta' AND vencimento <= $2::date AND (responsavel_id = $1 OR responsavel_id IS NULL)
    ORDER BY vencimento LIMIT 200`, [u.id, ate])) radar.itens.push({ id: `tarefa:${t.id}`, tipo: 'tarefa', titulo: t.titulo, quando: t.vencimento });
  return radar;
}

const CAMPOS = 'u.id, u.conta_id, u.nome, u.email, u.papel, u.oab, u.acesso_processos, u.permissoes_extras, u.cargo_id';
async function enviarPara(u) {
  u.cargo = await cargoDoUsuario(u);
  const radar = await comConta(u.conta_id, async () => completar(u, await radarDe(u, { headers: {} }, { de: PAPEIS[u.papel].juridico ? 'eu' : 'todos', dias: DIAS })), contextoProcessos(u));
  // backup parado só aparece para quem responde pelo escritório
  const b = u.papel === 'dono' ? await situacaoBackup() : null;
  const alerta = b?.atrasado ? `o backup não roda ${b.ultimo ? `desde ${br(b.ultimo)}` : 'nesta instalação ainda'}. Confira o servidor.` : null;
  const m = montarEmail({ nome: u.nome.split(' ')[0], radar, endereco: process.env.RITO_URL_PUBLICA || null, alerta });
  await transporteAtual().sendMail({ from: process.env.SMTP_REMETENTE, to: u.email, subject: m.assunto, text: m.texto, html: m.html });
  return radar.itens.length;
}

/** uma rodada: quem pediu, já passou da hora e ainda não recebeu hoje (no fuso do escritório) */
export async function rodadaResumo(agora = new Date()) {
  if (!smtpConfigurado()) return { enviados: 0, falhas: 0 };
  const r = { enviados: 0, falhas: 0 };
  const pessoas = (await banco().query(`SELECT ${CAMPOS}, u.resumo_hora, u.resumo_em FROM usuarios u JOIN contas c ON c.id = u.conta_id
    WHERE u.resumo_email AND u.ativo AND c.ativo`)).rows;
  for (const u of pessoas) {
    const { fuso } = await comConta(u.conta_id, lerAjustes);
    const dia = new Intl.DateTimeFormat('en-CA', { timeZone: fuso }).format(agora);
    const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: fuso, hour: '2-digit', hourCycle: 'h23' }).format(agora));
    if (hora < u.resumo_hora || (u.resumo_em && String(u.resumo_em).slice(0, 10) >= dia)) continue;
    // marca antes de enviar: dois servidores (ou duas rodadas) não mandam o mesmo resumo. Se falhar, desmarca e tenta na próxima
    const meu = await banco().query('UPDATE usuarios SET resumo_em = $2 WHERE id = $1 AND (resumo_em IS NULL OR resumo_em < $2)', [u.id, dia]);
    if (!meu.rowCount) continue;
    try {
      await enviarPara(u);
      await banco().query('UPDATE usuarios SET resumo_erro = NULL WHERE id = $1', [u.id]);
      r.enviados++;
    } catch (e) {
      r.falhas++;
      console.error(`Resumo por e-mail (usuário ${u.id}):`, e.message);
      await banco().query('UPDATE usuarios SET resumo_em = $2, resumo_erro = $3 WHERE id = $1', [u.id, u.resumo_em, 'O último resumo não saiu. O servidor vai tentar de novo.']).catch(() => {});
    }
  }
  return r;
}
export function iniciarResumoDiario() {
  if (!smtpConfigurado()) { console.log('Resumo por e-mail desligado: faltam SMTP_HOST e SMTP_REMETENTE no .env.'); return; }
  let rodando = false;
  const rodar = () => {
    if (rodando) return;
    rodando = true;
    rodadaResumo().catch((e) => console.error('Resumo por e-mail:', e.message)).finally(() => { rodando = false; });
  };
  setInterval(rodar, ROTINA_MS).unref();
  setTimeout(rodar, 20000).unref();
}

const testes = new Map(); // usuário → última vez (um teste por minuto)
export async function rotasResumoDiario(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/eu/resumo')) return null;
  const ler = async () => {
    const x = await linha('SELECT resumo_email, resumo_hora, resumo_em, resumo_erro FROM usuarios WHERE id = $1', [u.id]);
    return { ligado: x.resumo_email, hora: x.resumo_hora, ultimo: x.resumo_em, erro: x.resumo_erro, disponivel: smtpConfigurado(), email: u.email };
  };
  if (caminho === '/api/eu/resumo' && req.method === 'GET') return [200, await ler()];
  if (u.via_token) falha(403, 'Faça isso com login, não com token de API.');
  if (caminho === '/api/eu/resumo' && req.method === 'PUT') {
    const ligado = booleano(corpo.ligado, false);
    if (ligado && !smtpConfigurado()) falha(409, 'O e-mail de saída ainda não foi configurado no servidor.');
    await linha('UPDATE usuarios SET resumo_email = $2, resumo_hora = $3, resumo_erro = NULL WHERE id = $1 RETURNING id', [u.id, ligado, inteiro(corpo.hora, { campo: 'hora', min: 0, max: 23 }) ?? 7]);
    return [200, await ler()];
  }
  if (caminho === '/api/eu/resumo/testar' && req.method === 'POST') {
    if (!smtpConfigurado()) falha(409, 'O e-mail de saída ainda não foi configurado no servidor.');
    if (Date.now() - (testes.get(u.id) || 0) < 60000) falha(429, 'Espere um minuto para testar de novo.');
    testes.set(u.id, Date.now());
    try { return [200, { enviado: true, itens: await enviarPara({ ...u }), email: u.email }]; } catch (e) {
      console.error(`Teste do resumo (usuário ${u.id}):`, e.message);
      return falha(502, 'O servidor de e-mail recusou o envio. Confira os dados SMTP no servidor.');
    }
  }
  return null;
}

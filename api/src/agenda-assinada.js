// Agenda assinada (.ics): o Google Agenda, o iPhone e o Outlook mostram os prazos, as audiências e as tarefas da pessoa.
// Só leitura: nada volta para o Rito. O endereço leva um segredo por pessoa; quem tem o endereço vê a agenda, então dá para
// trocar ou desligar a qualquer hora. O Rito não põe no arquivo nome de cliente, número de
// processo nem observações (o título do prazo ou da tarefa sai como foi escrito).
// O Google atualiza agendas assinadas quando quer (pode levar horas): prazo do dia se confere no Radar.
import crypto from 'node:crypto';
import { banco, comConta, linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { contextoProcessos, ehJuridico } from './auth.js';
import { cargoDoUsuario, comCargo, pode } from './cargos.js';
import { somarDias } from './datas.js';

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const ROTA = /^\/api\/agenda\/([A-Za-z0-9_-]{43})\.ics$/;
const DURACAO_MIN = 60;

const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[;,]/g, (c) => `\\${c}`);
/** linha de até 75 bytes (RFC 5545), sem cortar letra acentuada no meio */
export function dobrar(l) {
  const out = [];
  let atual = '', bytes = 0;
  for (const c of l) {
    const b = Buffer.byteLength(c);
    if (bytes + b > (out.length ? 74 : 75)) { out.push(atual); atual = ''; bytes = 0; }
    atual += c; bytes += b;
  }
  out.push(atual);
  return out.join('\r\n ');
}
const utc = (d) => new Date(d).toISOString().replace(/[-:]|\.\d{3}/g, '');
const dia = (d) => String(d).slice(0, 10).replaceAll('-', '');
const evento = (uid, campos, alarme) => ['BEGIN:VEVENT', `UID:${uid}@rito`, `DTSTAMP:${utc(Date.now())}`, ...campos, ...(alarme ? ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Rito', `TRIGGER:${alarme}`, 'END:VALARM'] : []), 'END:VEVENT'];
const diaInteiro = (d) => [`DTSTART;VALUE=DATE:${dia(d)}`, `DTEND;VALUE=DATE:${dia(somarDias(String(d).slice(0, 10), 1))}`, 'TRANSP:TRANSPARENT'];
const TIPO = { atendimento: 'Atendimento', audiencia: 'Audiência', pericia: 'Perícia', outro: 'Compromisso' };

async function montar(u) {
  const ve = (m) => !comCargo(u) || pode(u.cargo.permissoes, m);
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Rito//Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Rito', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'];
  if (ehJuridico(u) && ve('processos')) {
    for (const z of await linhas(`SELECT id, descricao, vencimento FROM prazos WHERE situacao = 'aberto' AND (responsavel_id = $1 OR responsavel_id IS NULL) ORDER BY vencimento LIMIT 500`, [u.id])) {
      // alarme às 9h da véspera (o evento de dia inteiro começa à meia-noite)
      out.push(...evento(`prazo-${z.id}`, [...diaInteiro(z.vencimento), `SUMMARY:${esc(`PRAZO: ${z.descricao}`)}`], '-PT15H'));
    }
  }
  if (ve('agenda')) {
    for (const c of await linhas(`SELECT id, tipo, inicio, modalidade FROM compromissos WHERE situacao IN ('agendado', 'confirmado') AND (responsavel_id = $1 OR responsavel_id IS NULL)
      AND inicio > now() - interval '30 days' ORDER BY inicio LIMIT 500`, [u.id])) {
      const fim = new Date(new Date(c.inicio).getTime() + DURACAO_MIN * 60000);
      out.push(...evento(`compromisso-${c.id}`, [`DTSTART:${utc(c.inicio)}`, `DTEND:${utc(fim)}`, `SUMMARY:${esc(`${TIPO[c.tipo] || 'Compromisso'} (${c.modalidade})`)}`], '-PT1H'));
    }
    for (const t of await linhas(`SELECT id, titulo, vencimento, oportunidade_id, contrato_id FROM tarefas WHERE situacao = 'aberta' AND vencimento IS NOT NULL AND (responsavel_id = $1 OR responsavel_id IS NULL)
      AND vencimento > current_date - 30 ORDER BY vencimento LIMIT 500`, [u.id])) {
      // tarefa do CRM e de contrato leva o nome depois do ponto: aqui ele não sai
      const titulo = t.oportunidade_id || t.contrato_id ? t.titulo.split(' · ')[0] : t.titulo;
      out.push(...evento(`tarefa-${t.id}`, [...diaInteiro(t.vencimento), `SUMMARY:${esc(titulo)}`]));
    }
  }
  out.push('END:VCALENDAR');
  return `${out.map(dobrar).join('\r\n')}\r\n`;
}

/** rota pública: o aplicativo de agenda não faz login. Devolve true se atendeu. */
export async function rotaAgendaAssinada(req, res, caminho) {
  const m = caminho.match(ROTA);
  if (!m || req.method !== 'GET') return false;
  const u = (await banco().query(`SELECT u.id, u.conta_id, u.nome, u.papel, u.acesso_processos, u.cargo_id FROM usuarios u JOIN contas c ON c.id = u.conta_id
    WHERE u.agenda_hash = $1 AND u.ativo AND c.ativo`, [sha(m[1])])).rows[0];
  if (!u) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end('Agenda não encontrada.'); return true; }
  u.cargo = await cargoDoUsuario(u);
  const corpo = Buffer.from(await comConta(u.conta_id, () => montar(u), contextoProcessos(u)));
  res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Length': corpo.length, 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  res.end(corpo);
  return true;
}

export async function rotasAgendaAssinada(req, caminho, corpo, u) {
  if (caminho !== '/api/eu/agenda') return null;
  if (req.method === 'GET') return [200, { ligada: !!(await linha('SELECT agenda_hash FROM usuarios WHERE id = $1', [u.id])).agenda_hash }];
  if (u.via_token) falha(403, 'Faça isso com login, não com token de API.');
  // gerar de novo invalida o endereço anterior; ele só aparece nesta resposta
  if (req.method === 'POST') {
    const segredo = crypto.randomBytes(32).toString('base64url');
    await query('UPDATE usuarios SET agenda_hash = $2 WHERE id = $1', [u.id, sha(segredo)]);
    return [201, { ligada: true, caminho: `/api/agenda/${segredo}.ics`, endereco: process.env.RITO_URL_PUBLICA ? `${process.env.RITO_URL_PUBLICA.replace(/\/$/, '')}/api/agenda/${segredo}.ics` : null }];
  }
  if (req.method === 'DELETE') {
    await query('UPDATE usuarios SET agenda_hash = NULL WHERE id = $1', [u.id]);
    return [200, { ligada: false }];
  }
  return null;
}

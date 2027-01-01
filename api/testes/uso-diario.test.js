// Uso diário: duas etapas no login, resumo por e-mail, agenda assinada, importação de clientes e calendários de Goiás.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
    RITO_CHAVE_SEGREDOS: 'chave-de-teste-com-mais-de-16-caracteres',
    RITO_URL_PUBLICA: 'https://painel.exemplo.test',
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const A = sessao(); // dono do escritório A
const B = sessao(); // dono do escritório B
const ADV = sessao();
const SEC = sessao();
const ctx = {};
// direto no banco, sem RLS (a sessão do banco de teste é uma só: volta ao papel da aplicação no fim)
async function comoDono(sql) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}
const dias = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

async function entrar(s, papel, email) {
  const r = await A('POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal((await s('POST', '/api/auth/entrar', { email, senha: r.corpo.senha_provisoria })).status, 200);
  if (papel === 'advogado') ctx.senhaAdv = r.corpo.senha_provisoria;
  return r.corpo.usuario.id;
}

const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.corpo)); return r.corpo; };
const SENHA = 'SenhaForte2026';

test('prepara', async () => {
  for (const [s, n] of [[A, 'a'], [B, 'b']]) ok(await s('POST', '/api/auth/cadastro', { escritorio: `Escritório ${n}`, nome: `Dono ${n}`, email: `dono-${n}@uso.test`, senha: SENHA }), 201);
  ctx.adv = await entrar(ADV, 'advogado', 'adv@uso.test');
  ctx.sec = await entrar(SEC, 'secretaria', 'sec@uso.test');
});

test('TOTP confere com os vetores da RFC 6238', async () => {
  const { base32, codigoTotp, conferirTotp } = await import('../src/duas-etapas.js');
  const s = base32(Buffer.from('12345678901234567890'));
  assert.equal(s, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [t, c] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) assert.equal(codigoTotp(s, Math.floor(t / 30)), c);
  assert.equal(conferirTotp(s, '287082', 59000 + 30000), 1, 'relógio 30 s adiantado');
  assert.equal(conferirTotp(s, '287082', 59000 + 90000), null);
});

test('duas etapas: liga com código, exige no login, não aceita o mesmo código duas vezes', async () => {
  const { codigoTotp } = await import('../src/duas-etapas.js');
  const passo = () => Math.floor(Date.now() / 30000);
  assert.equal((await A('POST', '/api/eu/duas-etapas/iniciar', { senha: 'errada' })).status, 400);
  const { segredo, endereco } = ok(await A('POST', '/api/eu/duas-etapas/iniciar', { senha: SENHA }));
  assert.match(endereco, /^otpauth:\/\/totp\/Rito%3Adono-a%40uso\.test\?secret=/);
  const [g] = await comoDono(`SELECT totp_segredo FROM usuarios WHERE email = 'dono-a@uso.test'`);
  assert.ok(g.totp_segredo.startsWith('v2:') && !g.totp_segredo.includes(segredo), 'guardado cifrado');
  // sem confirmar, o login continua só com a senha
  ok(await sessao()('POST', '/api/auth/entrar', { email: 'dono-a@uso.test', senha: SENHA }));
  assert.equal((await A('POST', '/api/eu/duas-etapas/confirmar', { codigo: '000000' })).status, 400);
  const outra = sessao();
  ok(await outra('POST', '/api/auth/entrar', { email: 'dono-a@uso.test', senha: SENHA }));
  const usado = codigoTotp(segredo, passo());
  const { codigos_reserva: reservas } = ok(await A('POST', '/api/eu/duas-etapas/confirmar', { codigo: usado }));
  assert.equal(new Set(reservas).size, 10);
  assert.equal((await outra('GET', '/api/eu')).status, 401, 'outras sessões caem');

  const entra = (extra) => sessao()('POST', '/api/auth/entrar', { email: 'dono-a@uso.test', senha: SENHA, ...extra });
  let r = await entra({});
  assert.equal(r.status, 401); assert.equal(r.corpo.precisa_codigo, true);
  r = await sessao()('POST', '/api/auth/entrar', { email: 'dono-a@uso.test', senha: 'errada' });
  assert.equal(r.corpo.precisa_codigo, undefined, 'senha errada não revela as duas etapas');
  assert.equal((await entra({ codigo: usado })).status, 401, 'código já usado');
  const [x, y] = await Promise.all([entra({ codigo: codigoTotp(segredo, passo() + 1) }), entra({ codigo: codigoTotp(segredo, passo() + 1) })]);
  assert.deepEqual([x.status, y.status].sort(), [200, 401], 'dois logins juntos não usam o mesmo código');
  ok(await entra({ codigo: reservas[0].toUpperCase() }));
  assert.equal((await entra({ codigo: reservas[0] })).status, 401, 'reserva vale uma vez');
  assert.equal(ok(await A('GET', '/api/eu/duas-etapas')).reservas, 9);
  assert.ok(!JSON.stringify((await A('GET', '/api/equipe')).corpo).includes('totp'), 'nada do segredo na equipe');
  for (let i = 0; i < 9; i++) r = await entra({ codigo: '111111' });
  assert.equal(r.status, 429, 'tentativas limitadas');
  ctx.reservas = reservas; ctx.segredo = segredo;
});

test('duas etapas: o responsável destrava a equipe; os outros, não; troca de chave regrava o segredo', async () => {
  const { codigoTotp } = await import('../src/duas-etapas.js');
  const { segredo } = ok(await ADV('POST', '/api/eu/duas-etapas/iniciar', { senha: ctx.senhaAdv }));
  ok(await ADV('POST', '/api/eu/duas-etapas/confirmar', { codigo: codigoTotp(segredo, Math.floor(Date.now() / 30000)) }));
  assert.equal(ok(await A('GET', '/api/equipe')).equipe.find((p) => p.id === ctx.adv).duas_etapas, true);
  assert.equal((await SEC('POST', `/api/equipe/${ctx.adv}/duas-etapas/desligar`, {})).status, 403);
  assert.equal((await B('POST', `/api/equipe/${ctx.adv}/duas-etapas/desligar`, {})).status, 404, 'outro escritório');
  const { trocarChaveSegredos } = await import('../src/trocar-chave.js');
  process.env.RITO_CHAVE_SEGREDOS_ANTIGA = process.env.RITO_CHAVE_SEGREDOS;
  process.env.RITO_CHAVE_SEGREDOS = 'outra-chave-de-teste-com-mais-de-16';
  const t = await trocarChaveSegredos({ aplicar: true });
  assert.ok(t.regravados >= 2); assert.equal(t.ilegiveis.length, 0);
  delete process.env.RITO_CHAVE_SEGREDOS_ANTIGA;
  ok(await A('POST', `/api/equipe/${ctx.adv}/duas-etapas/desligar`, {}));
  assert.equal((await ADV('GET', '/api/eu')).status, 401, 'sessão cai');
  ok(await ADV('POST', '/api/auth/entrar', { email: 'adv@uso.test', senha: ctx.senhaAdv }));
});

test('agenda assinada: prazos, compromissos e tarefas da pessoa, sem nome de cliente; trocar invalida', async () => {
  const cli = ok(await A('POST', '/api/clientes', { nome: 'Fulano Sigiloso', tipo_pessoa: 'PF' }), 201).cliente.id;
  ctx.cli = cli;
  ok(await A('POST', '/api/prazos', { descricao: 'Contestação; revisar, anexos', vencimento: dias(3), cliente_id: cli, responsavel_id: ctx.adv }), 201);
  ok(await A('POST', '/api/prazos', { descricao: 'Prazo esquecido', vencimento: dias(-2), responsavel_id: ctx.adv }), 201);
  ok(await A('POST', '/api/compromissos', { tipo: 'audiencia', cliente_id: cli, inicio: `${dias(2)}T14:00:00-03:00`, responsavel_id: ctx.adv, titulo: 'Fulano Sigiloso x Banco' }), 201);
  ok(await A('POST', '/api/crm/oportunidades', { funil: 'pf', nome: 'Fulano Sigiloso', assunto: 'x', proxima_acao: { titulo: 'Ligar de volta', vencimento: dias(1), responsavel_id: ctx.adv } }), 201);
  const { caminho, endereco } = ok(await ADV('POST', '/api/eu/agenda', {}), 201);
  assert.equal(endereco, `https://painel.exemplo.test${caminho}`);
  const res = await fetch(base + caminho);
  assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
  const ics = await res.text();
  assert.match(ics, /SUMMARY:PRAZO: Contestação\\; revisar\\, anexos/);
  assert.match(ics, new RegExp(`DTSTART:${dias(2).replaceAll('-', '')}T170000Z`));
  assert.match(ics, /SUMMARY:Ligar de volta\r\n/);
  assert.ok(!ics.includes('Sigiloso'));
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, (ics.match(/END:VEVENT/g) || []).length);
  const novo = ok(await ADV('POST', '/api/eu/agenda', {}), 201).caminho;
  assert.equal((await fetch(base + caminho)).status, 404, 'o endereço antigo morre');
  // secretaria não recebe prazo pela agenda
  const sec = ok(await SEC('POST', '/api/eu/agenda', {}), 201).caminho;
  assert.ok(!(await (await fetch(base + sec)).text()).includes('PRAZO'));
  ok(await ADV('DELETE', '/api/eu/agenda', {}));
  assert.equal((await fetch(base + novo)).status, 404);
  assert.equal((await fetch(`${base}/api/agenda/${'x'.repeat(43)}.ics`)).status, 404);
});

test('resumo por e-mail: uma vez por dia, na hora escolhida, e tenta de novo se falhar', async () => {
  const { rodadaResumo, _reiniciarTransporte } = await import('../src/resumo-diario.js');
  assert.equal((await ADV('PUT', '/api/eu/resumo', { ligado: true, hora: 7 })).status, 409, 'sem SMTP não liga');
  const cartas = [];
  let recusar = true;
  const smtp = net.createServer((c) => {
    let corpo = null, buf = '';
    c.write('220 teste\r\n');
    c.on('error', () => {});
    c.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (corpo !== null) { if (l === '.') { cartas.push(corpo); corpo = null; c.write('250 ok\r\n'); } else corpo += `${l}\n`; continue; }
        if (/^EHLO|^HELO/.test(l)) c.write('250 teste\r\n');
        else if (/^RCPT/.test(l)) c.write(recusar ? '550 recusado\r\n' : '250 ok\r\n');
        else if (l === 'DATA') { corpo = ''; c.write('354 manda\r\n'); } else if (l === 'QUIT') { c.write('221 tchau\r\n'); c.end(); } else c.write('250 ok\r\n');
      }
    });
  });
  await new Promise((p) => smtp.listen(0, '127.0.0.1', p));
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORTA: String(smtp.address().port), SMTP_REMETENTE: 'Rito <avisos@exemplo.test>' });
  _reiniciarTransporte();
  try {
    ok(await ADV('PUT', '/api/eu/resumo', { ligado: true, hora: 7 }));
    const as = (h) => new Date(`${dias(0)}T${h}:00-03:00`);
    assert.deepEqual(await rodadaResumo(as('06:30')), { enviados: 0, falhas: 0 }, 'ainda não deu a hora');
    assert.deepEqual(await rodadaResumo(as('07:05')), { enviados: 0, falhas: 1 });
    assert.ok(ok(await ADV('GET', '/api/eu/resumo')).erro);
    recusar = false;
    assert.deepEqual(await rodadaResumo(as('07:10')), { enviados: 1, falhas: 0 }, 'tentou de novo');
    assert.deepEqual(await rodadaResumo(as('09:00')), { enviados: 0, falhas: 0 }, 'só um por dia');
    assert.equal(ok(await ADV('GET', '/api/eu/resumo')).erro, null);
    const carta = cartas[0].replace(/=\n/g, '');
    const texto = Buffer.from(carta.replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
    const br = (d) => d.split('-').reverse().join('/');
    assert.ok(texto.includes(`- ${br(dias(3))}: Contestação; revisar, anexos`), 'prazo com a data');
    assert.ok(texto.includes(`- ${br(dias(1))}: Ligar de volta`));
    assert.ok(texto.includes(`- ${br(dias(2))}: Audiência, 14:00`), 'audiência da semana');
    assert.match(texto, /VENCIDO em /);
    assert.ok(!texto.includes('Sigiloso'), 'sem nome de cliente');
    assert.match(texto, /To: adv@uso\.test/);
  } finally {
    await new Promise((p) => smtp.close(p));
    for (const k of ['SMTP_HOST', 'SMTP_PORTA', 'SMTP_REMETENTE']) delete process.env[k];
    _reiniciarTransporte();
  }
});

test('importar clientes: prévia, zero perdido do CPF, repetidos pulados e erro por linha', async () => {
  const csv = ['\uFEFFNome;CPF/CNPJ;Celular;E-mail;Observações;Código', 'Ana Souza;529.982.247-25;(62) 99999-0001;ana@teste.com;"linha 1', 'linha 2; com ponto e vírgula";77',
    'Padaria Pão Bom;11222333000181;;;;', 'Zero Perdido;191;;;;', 'CPF Ruim;123;;;;', ';52998224725;;;;', 'Ana Repetida;52998224725;;;;', 'fulano sigiloso;;;;;', ''].join('\r\n');
  const p = ok(await A('POST', '/api/clientes/importar', { texto: csv, so_previa: true }));
  assert.deepEqual([p.total, p.entram, p.gravado], [7, 4, false]);
  assert.deepEqual(p.erros.map((e) => e.linha), [6, 7]);
  assert.deepEqual(p.pulados.map((e) => e.linha), [8]);
  assert.deepEqual(p.avisos.map((e) => e.linha), [9]);
  assert.deepEqual(p.ignoradas, ['Código']);
  assert.equal(ok(await A('GET', '/api/clientes?limite=500')).clientes.length, 1, 'prévia não grava');
  assert.equal(ok(await A('POST', '/api/clientes/importar', { texto: csv }), 201).entram, 4);
  const cs = ok(await A('GET', '/api/clientes?limite=500')).clientes;
  assert.equal(cs.find((c) => c.nome === 'Padaria Pão Bom').tipo_pessoa, 'PJ');
  assert.equal(cs.find((c) => c.nome === 'Zero Perdido').cpf_cnpj, '00000000191');
  assert.equal(ok(await A('GET', `/api/clientes/${cs.find((c) => c.nome === 'Ana Souza').id}`)).cliente.observacoes, 'linha 1\nlinha 2; com ponto e vírgula');
  assert.equal((await A('POST', '/api/clientes/importar', { texto: 'Nome\nFulano Sigiloso', so_previa: true })).status, 200);
  assert.equal((await A('POST', '/api/clientes/importar', { texto: 'CPF;Fone\n1;2' })).status, 400);
  assert.equal(ok(await B('GET', '/api/clientes')).clientes.length, 0);
});

test('calendários: TRT18 usa a portaria; TRF1 só a lei, com aviso; TJGO avisa que falta', async () => {
  const { calendarioDoTribunal, avisosDoCalendario, _limparCacheCalendarios } = await import('../src/calendarios.js');
  const { calcularVencimento } = await import('../src/datas.js');
  const { comConta } = await import('../src/db.js');
  _limparCacheCalendarios();
  const cal = (t) => comConta(1, () => calendarioDoTribunal(t, [2027]));
  const [trt, trf, tj] = [await cal('trt18'), await cal('trf1'), await cal('tjgo')];
  // 05/02 (sexta) + 1 dia útil: 08 e 09 Carnaval; 10 Cinzas suspensa no TRT18, ponto facultativo no TRF1
  assert.equal(calcularVencimento('2027-02-05', 1, { calendario: trt }), '2027-02-11');
  assert.equal(calcularVencimento('2027-02-05', 1, { calendario: trf }), '2027-02-10');
  // 23/03 (terça): a Semana Santa começa na quarta nos dois; no TJGO, sem calendário, só a sexta
  for (const c of [trt, trf]) assert.equal(calcularVencimento('2027-03-23', 1, { calendario: c }), '2027-03-29');
  assert.equal(calcularVencimento('2027-03-23', 1, { calendario: tj }), '2027-03-24');
  // Corpus Christi (27/05) e a sexta: TRT18 não conta; TRF1 conta até sair a portaria
  assert.equal(calcularVencimento('2027-05-26', 1, { calendario: trt }), '2027-05-31');
  assert.equal(calcularVencimento('2027-05-26', 1, { calendario: trf }), '2027-05-27');
  assert.equal(calcularVencimento('2027-01-12', 5, { calendario: trt }), '2027-01-27', 'suspensão até 20/01');
  assert.match(avisosDoCalendario(trf, 'trf1', '2027-03-01', '2027-03-10').join(' '), /ainda não tinha publicado o calendário de 2027/);
  assert.ok(!/ainda não tinha publicado/.test(avisosDoCalendario(trt, 'trt18', '2027-03-01', '2027-03-10').join(' ')));
  assert.match(avisosDoCalendario(tj, 'tjgo', '2027-03-01', '2027-03-10').join(' '), /TJGO ainda não está cadastrado/);
});

test('duas etapas: desligar pede senha e código', async () => {
  assert.equal((await A('POST', '/api/eu/duas-etapas/desligar', { senha: 'errada', codigo: ctx.reservas[1] })).status, 400);
  const r = await A('POST', '/api/eu/duas-etapas/desligar', { senha: SENHA, codigo: ctx.reservas[1] });
  assert.equal(r.status, 429, 'o limite de tentativas vale aqui também');
});

test('backup parado aparece no e-mail do responsável', async () => {
  const fs = await import('node:fs/promises');
  const os = await import('node:os');
  const { situacaoBackup } = await import('../src/backup.js');
  const { montarEmail } = await import('../src/resumo-diario.js');
  assert.equal(await situacaoBackup({ env: {} }), null);
  const pasta = await fs.mkdtemp(path.join(os.tmpdir(), 'rito-bkp-'));
  const env = { BACKUP_PASTA: pasta };
  assert.deepEqual(await situacaoBackup({ env }), { ultimo: null, atrasado: true, fora_do_servidor: false });
  await fs.writeFile(path.join(pasta, 'rito-2027-01-01-030000.ritobkp'), 'x');
  assert.equal((await situacaoBackup({ env })).atrasado, false);
  assert.equal((await situacaoBackup({ env, agora: Date.now() + 49 * 3600000 })).atrasado, true);
  const m = montarEmail({ nome: 'Ana', radar: { hoje: '2027-01-04', fuso: 'America/Sao_Paulo', itens: [] }, alerta: 'o backup <parou>' });
  assert.match(m.texto, /ATENÇÃO: o backup <parou>/); assert.match(m.html, /o backup &lt;parou&gt;/); assert.match(m.assunto, /nada pendente/);
  await fs.rm(pasta, { recursive: true });
});

// CRM: dois funis (empresas e pessoas), propostas, próxima ação, conversão em cliente, isolamento, cargos e LGPD.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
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
const REC = sessao(); // recepcionista: cargo sem "ver valores"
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
  return r.corpo.usuario.id;
}

test('prepara dois escritórios e a equipe', async () => {
  for (const [s, n] of [[A, 'a'], [B, 'b']]) {
    const r = await s('POST', '/api/auth/cadastro', { escritorio: `Escritório ${n}`, nome: `Dono ${n}`, email: `dono-${n}@crm.test`, senha: 'SenhaForte2026' });
    assert.ok(r.status < 300, JSON.stringify(r.corpo));
  }
  ctx.adv = await entrar(ADV, 'advogado', 'adv@crm.test');
  ctx.sec = await entrar(SEC, 'secretaria', 'sec@crm.test');
});

test('cada funil tem as suas etapas e começa vazio', async () => {
  const pj = await A('GET', '/api/crm?funil=pj');
  assert.equal(pj.status, 200, JSON.stringify(pj.corpo));
  assert.deepEqual(pj.corpo.etapas.map((e) => e.id), ['contato', 'reuniao', 'diagnostico', 'proposta', 'negociacao']);
  const pf = await A('GET', '/api/crm?funil=pf');
  assert.deepEqual(pf.corpo.etapas.map((e) => e.id), ['contato', 'triagem', 'documentos', 'analise', 'contrato']);
  assert.equal(pf.corpo.resumo.conversao, null);
  assert.equal((await A('GET', '/api/crm?funil=xx')).status, 400);
});

test('contato recebido vira negociação, com próxima ação que aparece nas tarefas; o mesmo contato não abre duas', async () => {
  const lead = (await A('POST', '/api/leads', { nome: 'Indústria Teste', telefone: '(62) 90000-1111', email: 'contato@industria.test', origem: 'indicacao' })).corpo.lead;
  assert.ok((await A('GET', '/api/crm?funil=pj')).corpo.contatos.some((c) => c.id === lead.id));
  const r = await A('POST', '/api/crm/oportunidades', { funil: 'pj', lead_id: lead.id, assunto: 'Registro de marca', indicado_por: 'Contador X', valor_centavos: 500000,
    proxima_acao: { titulo: 'Ligar para marcar reunião', vencimento: dias(-1) } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const o = r.corpo.oportunidade;
  ctx.pj = o.id; ctx.lead = lead.id;
  assert.equal(o.nome, 'Indústria Teste');
  assert.equal(o.telefone, '(62) 90000-1111');
  assert.equal(o.origem, 'indicacao');
  assert.equal(o.proxima_acao.titulo, 'Ligar para marcar reunião');
  const t = (await A('GET', '/api/tarefas')).corpo.tarefas.find((x) => x.id === o.proxima_acao.id);
  assert.equal(t.titulo, 'Ligar para marcar reunião · Indústria Teste');
  assert.ok((await A('GET', '/api/radar?de=todos')).corpo.itens.some((i) => i.id === `tarefa:${t.id}`), 'a ação atrasada está no Radar');
  const q = (await A('GET', '/api/crm?funil=pj')).corpo;
  assert.ok(!q.contatos.some((c) => c.id === lead.id), 'saiu da fila de contatos');
  assert.deepEqual([q.resumo.abertas, q.resumo.atrasadas, q.resumo.sem_acao, q.resumo.valor_centavos], [1, 1, 0, 500000]);
  assert.equal(q.contagem.pj, 1);
  assert.equal(q.contagem.pf, 0);
  assert.equal((await A('POST', '/api/crm/oportunidades', { funil: 'pf', lead_id: lead.id, assunto: 'Outra' })).status, 409);
});

test('etapa: só as do próprio funil; concluir a ação sem pôr outra deixa a negociação sem próximo passo', async () => {
  assert.equal((await A('POST', `/api/crm/oportunidades/${ctx.pj}/etapa`, { etapa: 'triagem' })).status, 400);
  const r = await A('POST', `/api/crm/oportunidades/${ctx.pj}/etapa`, { etapa: 'reuniao' });
  assert.equal(r.corpo.oportunidade.etapa, 'reuniao');
  assert.equal(r.corpo.historico[0].texto, 'Primeiro contato → Reunião');
  let a = await A('POST', `/api/crm/oportunidades/${ctx.pj}/proxima-acao`, { titulo: 'Sem data' });
  assert.equal(a.status, 400);
  a = await A('POST', `/api/crm/oportunidades/${ctx.pj}/proxima-acao`, { concluir_atual: true });
  assert.equal(a.corpo.oportunidade.proxima_acao, null);
  assert.equal((await A('GET', '/api/crm?funil=pj')).corpo.resumo.sem_acao, 1);
  a = await A('POST', `/api/crm/oportunidades/${ctx.pj}/proxima-acao`, { titulo: 'Enviar proposta', vencimento: dias(3) });
  const id = a.corpo.oportunidade.proxima_acao.id;
  a = await A('POST', `/api/crm/oportunidades/${ctx.pj}/proxima-acao`, { titulo: 'Enviar proposta revista', vencimento: dias(4) });
  assert.equal(a.corpo.oportunidade.proxima_acao.id, id, 'trocar a ação muda a mesma tarefa');
  // renomear a negociação acompanha na tarefa
  await A('PATCH', `/api/crm/oportunidades/${ctx.pj}`, { nome: 'Indústria Nova' });
  const t = (await A('GET', '/api/tarefas')).corpo.tarefas.find((x) => x.id === id);
  assert.equal(t.titulo, 'Enviar proposta revista · Indústria Nova');
});

test('proposta: rascunho editável, envio avança a etapa e leva o valor; nova versão substitui a anterior', async () => {
  const P = `/api/crm/oportunidades/${ctx.pj}/propostas`;
  assert.equal((await A('POST', P, { descricao: 'X' })).status, 400, 'sem valor não há proposta');
  assert.equal((await A('POST', P, { descricao: 'X', modalidade: 'fixo', valor_centavos: 1, valor_percentual: 30 })).status, 400, 'percentual só no êxito');
  let r = await A('POST', P, { descricao: 'Busca, pedido e acompanhamento', modalidade: 'mensal', valor_centavos: 120000, validade: dias(15) });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  const p1 = r.corpo.propostas[0].id;
  assert.equal((await A('PATCH', `/api/crm/propostas/${p1}`, { situacao: 'aceita' })).status, 409, 'rascunho não se aceita');
  r = await A('PATCH', `/api/crm/propostas/${p1}`, { situacao: 'enviada' });
  assert.equal(r.corpo.oportunidade.etapa, 'proposta');
  assert.equal(r.corpo.oportunidade.valor_centavos, 120000);
  assert.equal(r.corpo.oportunidade.modalidade, 'mensal');
  assert.equal((await A('PATCH', `/api/crm/propostas/${p1}`, { descricao: 'mudou', valor_centavos: 1 })).status, 409);
  const resumo = (await A('GET', '/api/crm?funil=pj')).corpo.resumo;
  assert.deepEqual([resumo.valor_centavos, resumo.valor_mensal_centavos], [0, 120000], 'mensal não se soma com valor fixo');
  // já em negociação: a 2ª versão não puxa a etapa para trás
  await A('POST', `/api/crm/oportunidades/${ctx.pj}/etapa`, { etapa: 'negociacao' });
  r = await A('POST', P, { descricao: 'Com desconto', modalidade: 'mensal', valor_centavos: 100000 });
  r = await A('PATCH', `/api/crm/propostas/${r.corpo.propostas[0].id}`, { situacao: 'enviada' });
  assert.equal(r.corpo.oportunidade.etapa, 'negociacao');
  assert.deepEqual(r.corpo.propostas.map((p) => [p.versao, p.situacao]), [[2, 'enviada'], [1, 'substituida']]);
  r = await A('POST', P, { descricao: 'Vencida', valor_centavos: 1, validade: dias(-3) });
  assert.equal((await A('PATCH', `/api/crm/propostas/${r.corpo.propostas[0].id}`, { situacao: 'enviada' })).status, 400);
});

test('valores e propostas são do advogado: a secretaria não vê, não grava e não apaga sem querer', async () => {
  const q = (await SEC('GET', '/api/crm?funil=pj')).corpo;
  assert.equal(q.ve_valores, false);
  assert.equal(q.resumo.valor_mensal_centavos, null);
  assert.equal(q.oportunidades[0].valor_centavos, null);
  const f = (await SEC('GET', `/api/crm/oportunidades/${ctx.pj}`)).corpo;
  assert.deepEqual(f.propostas, []);
  assert.ok(!JSON.stringify(f).includes('100000'), 'nem no histórico');
  await SEC('PATCH', `/api/crm/oportunidades/${ctx.pj}`, { contato_nome: 'Ana', valor_centavos: null });
  const o = (await A('GET', `/api/crm/oportunidades/${ctx.pj}`)).corpo.oportunidade;
  assert.equal(o.contato_nome, 'Ana');
  assert.equal(o.valor_centavos, 100000);
  assert.equal((await SEC('POST', `/api/crm/oportunidades/${ctx.pj}/propostas`, { descricao: 'x', valor_centavos: 1 })).status, 403);
  assert.equal((await SEC('POST', `/api/crm/oportunidades/${ctx.pj}/ganhar`, {})).status, 403);
  assert.equal((await ADV('GET', `/api/crm/oportunidades/${ctx.pj}`)).corpo.oportunidade.valor_centavos, 100000);
});

test('contratou: avisa de cadastro parecido, cria o cliente PJ e abre o caso uma vez só', async () => {
  const existente = (await A('POST', '/api/clientes', { nome: 'Cadastro antigo', telefone: '62 90000-1111' })).corpo.cliente;
  let r = await A('POST', `/api/crm/oportunidades/${ctx.pj}/ganhar`, { abrir_caso: true });
  assert.equal(r.status, 409);
  assert.equal(r.corpo.clientes_parecidos[0].id, existente.id);
  r = await A('POST', `/api/crm/oportunidades/${ctx.pj}/ganhar`, { abrir_caso: true, cliente_novo: true });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const c = (await A('GET', `/api/clientes/${r.corpo.cliente_id}`)).corpo.cliente;
  assert.deepEqual([c.nome, c.tipo_pessoa], ['Indústria Nova', 'PJ']);
  const k = (await A('GET', `/api/casos?cliente=${c.id}`)).corpo.casos;
  assert.deepEqual(k.map((x) => x.titulo), ['Registro de marca']);
  assert.equal((await A('GET', '/api/leads?situacao=virou_cliente')).corpo.leads[0].cliente_id, c.id);
  assert.equal((await A('POST', `/api/crm/oportunidades/${ctx.pj}/ganhar`, {})).status, 409);
  assert.equal((await A('POST', `/api/crm/oportunidades/${ctx.pj}/etapa`, { etapa: 'contato' })).status, 409);
  ctx.cliente = c.id;
});

test('não contratou: exige o motivo, cancela a ação aberta e entra na conversão; dá para reabrir', async () => {
  const o = (await SEC('POST', '/api/crm/oportunidades', { funil: 'pf', nome: 'Maria Teste', telefone: '(62) 90000-2222', assunto: 'Aposentadoria por idade',
    proxima_acao: { titulo: 'Pedir o CNIS', vencimento: dias(2) } })).corpo.oportunidade;
  const P = `/api/crm/oportunidades/${o.id}`;
  assert.equal((await A('POST', `${P}/perder`, {})).status, 400);
  let r = await A('POST', `${P}/perder`, { motivo: 'sem_direito', detalhe: 'Falta carência' });
  assert.equal(r.corpo.oportunidade.situacao, 'perdida');
  assert.ok(!(await A('GET', '/api/tarefas')).corpo.tarefas.some((t) => t.titulo.includes('Maria Teste')));
  const q = (await A('GET', '/api/crm?funil=pf&situacao=perdida')).corpo;
  assert.deepEqual([q.resumo.perdidas, q.resumo.conversao, q.resumo.motivos[0].nome], [1, 0, 'Sem direito ou inviável']);
  assert.equal((await A('GET', '/api/crm?funil=pj')).corpo.resumo.conversao, 100);
  r = await A('POST', `${P}/reabrir`, {});
  assert.deepEqual([r.corpo.oportunidade.situacao, r.corpo.oportunidade.motivo_perda], ['aberta', null]);
  ctx.pf = o.id;
});

test('entrou no funil errado: muda de funil e recomeça na primeira etapa', async () => {
  await A('POST', `/api/crm/oportunidades/${ctx.pf}/etapa`, { etapa: 'documentos' });
  let r = await A('PATCH', `/api/crm/oportunidades/${ctx.pf}`, { funil: 'pj' });
  assert.deepEqual([r.corpo.oportunidade.funil, r.corpo.oportunidade.etapa], ['pj', 'contato']);
  r = await A('PATCH', `/api/crm/oportunidades/${ctx.pf}`, { funil: 'pf' });
  assert.equal(r.status, 200);
});

test('cliente antigo abre nova negociação sem recadastrar', async () => {
  const o = (await A('POST', '/api/crm/oportunidades', { funil: 'pj', cliente_id: ctx.cliente, assunto: 'Lei do Bem', valor_centavos: 900000 })).corpo.oportunidade;
  assert.deepEqual([o.nome, o.origem, o.cliente_id], ['Indústria Nova', 'cliente', ctx.cliente]);
  const r = await A('POST', `/api/crm/oportunidades/${o.id}/ganhar`, {});
  assert.equal(r.corpo.cliente_id, ctx.cliente);
  assert.equal(r.corpo.caso_id, null);
});

test('outro escritório não vê nem mexe', async () => {
  assert.equal((await B('GET', '/api/crm?funil=pf')).corpo.oportunidades.length, 0);
  assert.equal((await B('GET', `/api/crm/oportunidades/${ctx.pf}`)).status, 404);
  assert.equal((await B('POST', `/api/crm/oportunidades/${ctx.pf}/etapa`, { etapa: 'analise' })).status, 404);
  assert.equal((await B('POST', '/api/crm/oportunidades', { funil: 'pj', cliente_id: ctx.cliente, assunto: 'x' })).status, 400);
  assert.equal((await B('PATCH', '/api/crm/propostas/1', { situacao: 'aceita' })).status, 404);
});

test('cargo: recepcionista entra no CRM sem valores; cargo sem Clientes é recusado', async () => {
  const cargo = async (modulos, nome) => (await A('POST', '/api/cargos', { nome, papel_base: 'advogado', nivel: 6, permissoes: { modulos, especiais: [], alcance: 'meus' } })).corpo.cargo.id;
  const id = await entrar(REC, 'secretaria', 'rec@crm.test');
  const com = await cargo({ clientes: ['ver', 'editar'] }, 'Com CRM');
  assert.equal((await A('POST', '/api/cargos/atribuir', { usuario_id: id, cargo_id: com })).status, 200);
  const q = await REC('GET', '/api/crm?funil=pj&situacao=ganha');
  assert.equal(q.status, 200, JSON.stringify(q.corpo));
  assert.ok(q.corpo.oportunidades.every((o) => o.valor_centavos === null));
  assert.equal((await REC('POST', `/api/crm/oportunidades/${ctx.pf}/etapa`, { etapa: 'analise' })).status, 200, 'mover é editar');
  assert.equal((await REC('POST', '/api/crm/oportunidades', { funil: 'pf', nome: 'X', assunto: 'Y' })).status, 403, 'criar não');
  // advogado com cargo sem "ver valores": o formulário dele manda o valor vazio e não pode apagar o que está gravado
  await A('PATCH', `/api/crm/oportunidades/${ctx.pf}`, { valor_centavos: 700000 });
  const e = await REC('PATCH', `/api/crm/oportunidades/${ctx.pf}`, { area: 'Previdenciário', valor_centavos: null });
  assert.deepEqual([e.status, e.corpo.ve_valores, e.corpo.oportunidade.area], [200, false, 'Previdenciário']);
  assert.equal((await A('GET', `/api/crm/oportunidades/${ctx.pf}`)).corpo.oportunidade.valor_centavos, 700000);
  await A('POST', '/api/cargos/atribuir', { usuario_id: id, cargo_id: await cargo({ agenda: ['ver'] }, 'Sem CRM') });
  assert.equal((await REC('GET', '/api/crm?funil=pj')).status, 403);
});

test('LGPD: a exportação traz a negociação; anonimizar tira nome, notas e proposta; quem não virou cliente pode ser apagado', async () => {
  await A('POST', `/api/crm/oportunidades/${ctx.pj}/nota`, { texto: 'Conversa com a Indústria Nova' });
  const pac = (await A('GET', `/api/clientes/${ctx.cliente}/exportar`)).corpo;
  assert.equal(pac.negociacoes.length, 2);
  assert.ok(pac.negociacoes[0].propostas.length >= 2);
  assert.equal((await A('DELETE', `/api/crm/oportunidades/${ctx.pj}`, {})).status, 409, 'cliente usa a anonimização');
  const an = await A('POST', `/api/clientes/${ctx.cliente}/anonimizar`, { confirmar: true });
  assert.equal(an.corpo.anonimizados.negociacoes, 2);
  const f = JSON.stringify((await A('GET', `/api/crm/oportunidades/${ctx.pj}`)).corpo);
  for (const x of ['Indústria', '90000-1111', 'Contador X', 'industria.test', 'Com desconto']) assert.ok(!f.includes(x), x);
  assert.equal((await comoDono(`SELECT 1 FROM tarefas WHERE titulo LIKE '%Indústria%'`)).length, 0);

  assert.equal((await SEC('DELETE', `/api/crm/oportunidades/${ctx.pf}`, {})).status, 403);
  assert.equal((await A('DELETE', `/api/crm/oportunidades/${ctx.pf}`, {})).status, 200);
  assert.equal((await comoDono(`SELECT 1 FROM tarefas WHERE titulo LIKE '%Maria Teste%'`)).length, 0);
  // a auditoria guarda só ids e estados
  const aud = JSON.stringify(await comoDono(`SELECT antes, depois FROM auditoria WHERE acao LIKE 'crm.%'`));
  assert.ok(aud.length > 50 && !/Maria|Indústria|90000/.test(aud));
});

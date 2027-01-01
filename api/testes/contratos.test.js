// CLM: ciclo do contrato, aprovação presa à versão, avisos, obrigações, aditivo, honorários, isolamento, acessos e LGPD.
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
const EST = sessao();
const ASS = sessao(); // associado com cargo sem "ver valores"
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

const soma = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const br = (iso) => iso.split('-').reverse().join('/');
const tarefas = async (id) => (await comoDono(`SELECT titulo, to_char(vencimento, 'YYYY-MM-DD') AS v, contrato_aviso, situacao FROM tarefas WHERE contrato_id = ${id} ORDER BY id`));
const ok = (r, s = 200) => { assert.equal(r.status, s, JSON.stringify(r.corpo)); return r.corpo; };
const post = async (id, acao, corpo = {}, s = A) => s('POST', `/api/contratos/${id}/${acao}`, corpo);

test('prepara escritórios, equipe e cliente', async () => {
  for (const [s, n] of [[A, 'a'], [B, 'b']]) ok(await s('POST', '/api/auth/cadastro', { escritorio: `Escritório ${n}`, nome: `Dono ${n}`, email: `clm-${n}@teste.com`, senha: 'senha-bem-forte-123', oab: 'GO 1234' }), 201);
  await entrar(ADV, 'advogado', 'clm-adv@teste.com');
  await entrar(SEC, 'secretaria', 'clm-sec@teste.com');
  await entrar(EST, 'estagiario', 'clm-est@teste.com');
  const assId = await entrar(ASS, 'advogado', 'clm-ass@teste.com');
  const cargo = ok(await A('POST', '/api/cargos', { nome: 'Associado sem valores', papel_base: 'advogado', nivel: 4, permissoes: { modulos: { contratos: ['ver', 'criar', 'editar', 'apagar'], pecas: ['ver'] }, especiais: [], alcance: 'meus' } }), 201);
  ok(await A('POST', '/api/cargos/atribuir', { usuario_id: assId, cargo_id: cargo.cargo.id }));
  ctx.cliente = ok(await A('POST', '/api/clientes', { nome: 'Metalúrgica Horizonte', tipo_pessoa: 'PJ', cpf_cnpj: '11222333000181' }), 201).cliente.id;
  ctx.outro = ok(await A('POST', '/api/clientes', { nome: 'Outro Cliente', tipo_pessoa: 'PF' }), 201).cliente.id;
});

test('do CRM ao contrato: proposta aceita vira minuta com os dados preenchidos', async () => {
  const neg = ok(await A('POST', '/api/crm/oportunidades', { funil: 'pj', nome: 'Metalúrgica Horizonte', assunto: 'Registro de marca', cliente_id: ctx.cliente }), 201).oportunidade.id;
  const f = ok(await A('POST', `/api/crm/oportunidades/${neg}/propostas`, { descricao: 'pedido de registro da marca no INPI.', modalidade: 'mensal', valor_centavos: 350000 }), 201);
  ok(await A('PATCH', `/api/crm/propostas/${f.propostas[0].id}`, { situacao: 'enviada' }));
  ok(await A('PATCH', `/api/crm/propostas/${f.propostas[0].id}`, { situacao: 'aceita' }));
  ok(await A('POST', `/api/crm/oportunidades/${neg}/ganhar`, {}));
  const c = ok(await A('POST', '/api/contratos', { oportunidade_id: neg }), 201).contrato;
  assert.deepEqual([c.lado, c.tipo, c.cliente_id, c.modalidade, c.valor_centavos, c.situacao], ['escritorio', 'honorarios', ctx.cliente, 'mensal', 350000, 'minuta']);
  const rep = await A('POST', '/api/contratos', { oportunidade_id: neg });
  assert.equal(rep.status, 409);
  assert.equal(rep.corpo.contrato_id, c.id);
  const m = ok(await post(c.id, 'minuta', { modelo: 'padrao:contrato_honorarios' }), 201);
  const peca = ok(await A('GET', `/api/pecas/${m.contrato.peca_id}`)).peca;
  const txt = JSON.stringify(peca.conteudo);
  assert.match(txt, /R\$ 3\.500,00 por mês/);
  assert.match(txt, /METALÚRGICA HORIZONTE/);
  assert.match(txt, /pedido de registro da marca no INPI/);
  assert.ok(!txt.includes('INPI..'), 'objeto sem ponto repetido');
  ctx.hon = c.id; ctx.peca = peca;
});

test('negociação sem cliente não vira contrato; honorários e contrato de cliente pedem o cliente', async () => {
  const neg = ok(await A('POST', '/api/crm/oportunidades', { funil: 'pf', nome: 'Sem cadastro', assunto: 'X' }), 201).oportunidade.id;
  assert.equal((await A('POST', '/api/contratos', { oportunidade_id: neg })).status, 409);
  assert.equal((await A('POST', '/api/contratos', { lado: 'escritorio', tipo: 'honorarios', titulo: 'X' })).status, 400);
  assert.equal((await A('POST', '/api/contratos', { lado: 'cliente', tipo: 'outro', titulo: 'X' })).status, 400);
  assert.equal((await A('POST', '/api/contratos', { titulo: 'X', cliente_id: ctx.cliente })).status, 400, 'lado é obrigatório');
});

test('aprovação vale só para a versão lida e cai quando os termos mudam', async () => {
  const id = ctx.hon;
  assert.equal((await post(id, 'assinar')).status, 409, 'sem aprovar não assina');
  ok(await post(id, 'revisar'));
  ok(await post(id, 'aprovar', { versao: ctx.peca.versao }));
  const salvar = async (conteudo) => {
    const p = ok(await A('GET', `/api/pecas/${ctx.peca.id}`)).peca;
    return ok(await A('PUT', `/api/pecas/${ctx.peca.id}`, { versao: p.versao, conteudo }));
  };
  const { versao } = await salvar({ versao: 1, blocos: [{ t: 'p', c: [{ x: 'Contrato revisto.' }] }] });
  ok(await post(id, 'signatarios', { nome: 'Cliente', email: 'c@teste.com' }), 201);
  let r = await post(id, 'assinar');
  assert.equal(r.status, 409); assert.match(r.corpo.erro, /mudou depois da aprovação/);
  assert.equal((await post(id, 'aprovar', { versao: versao - 1 })).status, 409, 'aprovar a versão velha não passa');
  ok(await post(id, 'aprovar', { versao }));
  const f = ok(await A('PATCH', `/api/contratos/${id}`, { valor_centavos: 360000 }));
  assert.equal(f.contrato.aprovado_em, null, 'mudou o valor: aprovação caiu');
  ok(await post(id, 'aprovar', { versao }));
  assert.ok(ok(await A('PATCH', `/api/contratos/${id}`, { valor_centavos: 360000, observacoes: 'nota' })).contrato.aprovado_em, 'mesmo valor não derruba');
});

test('risco alto em aberto pede confirmação; roteiro não repete', async () => {
  const c = ok(await A('POST', '/api/contratos', { lado: 'cliente', tipo: 'licenciamento', titulo: 'Licença', cliente_id: ctx.cliente, contraparte_nome: 'Aurora' }), 201).contrato;
  const f = ok(await post(c.id, 'roteiro'), 201);
  assert.ok(f.clausulas.some((x) => /INPI/.test(x.clausula)), 'contrato de PI traz itens de PI');
  assert.equal((await post(c.id, 'roteiro')).status, 409);
  ok(await A('PATCH', `/api/contratos/clausulas/${f.clausulas[0].id}`, { risco: 'alto', analise: 'Tudo fica com a outra parte' }));
  const r = await post(c.id, 'aprovar');
  assert.equal(r.status, 409); assert.equal(r.corpo.riscos_altos, 1);
  ok(await post(c.id, 'aprovar', { ciente: true }));
  ok(await A('PATCH', `/api/contratos/clausulas/${f.clausulas[0].id}`, { resolvida: true }));
  assert.equal(ok(await A('GET', `/api/contratos/${c.id}`)).contrato.riscos_altos, 0);
  ctx.lic = c.id;
});

test('minuta com campo em branco não vai para assinatura', async () => {
  ok(await post(ctx.lic, 'minuta', { modelo: 'padrao:confidencialidade' }), 201);
  ok(await post(ctx.lic, 'aprovar'));
  ok(await post(ctx.lic, 'signatarios', { nome: 'Parte' }), 201);
  const r = await post(ctx.lic, 'assinar');
  assert.equal(r.status, 409); assert.ok(r.corpo.campos_pendentes.includes('contraparte.documento'));
  // trecho entre colchetes do modelo: avisa e só segue com confirmação
  const c = ok(await A('POST', '/api/contratos', { lado: 'cliente', tipo: 'outro', titulo: 'Colchetes', cliente_id: ctx.cliente }), 201).contrato.id;
  const pid = ok(await post(c, 'minuta'), 201).contrato.peca_id;
  const pc = ok(await A('GET', `/api/pecas/${pid}`)).peca;
  ok(await A('PUT', `/api/pecas/${pid}`, { versao: pc.versao, conteudo: { versao: 1, blocos: [{ t: 'lista', ordenada: true, itens: [[{ x: 'multa de [per' }, { x: 'centual]', n: true }]] }] } }));
  ok(await post(c, 'signatarios', { nome: 'Parte' }), 201);
  ok(await post(c, 'aprovar'));
  const k = await post(c, 'assinar');
  assert.equal(k.status, 409); assert.deepEqual(k.corpo.colchetes, ['[percentual]']);
  ok(await post(c, 'assinar', { ciente: true }));
});

test('assinatura: só vale quando todos assinam; depois disso não se apaga', async () => {
  const id = ctx.hon;
  ok(await post(id, 'signatarios', { nome: 'Advogado' }), 201);
  let f = ok(await post(id, 'assinar'));
  assert.equal((await A('PATCH', `/api/contratos/${id}`, { valor_centavos: 1 })).status, 409, 'em assinatura os termos não mudam');
  const [s1, s2] = f.signatarios;
  assert.equal((await A('PATCH', `/api/contratos/signatarios/${s1.id}`, { assinou_em: dias(3) })).status, 400, 'data futura');
  ok(await A('PATCH', `/api/contratos/signatarios/${s1.id}`, { assinou_em: dias(-3) }));
  assert.equal((await post(id, 'vigorar')).status, 409);
  assert.equal((await post(id, 'voltar')).status, 409, 'alguém já assinou');
  ok(await A('PATCH', `/api/contratos/signatarios/${s2.id}`, { assinou_em: dias(-1) }));
  f = ok(await post(id, 'vigorar'));
  assert.deepEqual([f.contrato.situacao, f.contrato.assinado_em, f.contrato.inicio], ['vigente', dias(-1), dias(-1)]);
  assert.equal((await A('DELETE', `/api/contratos/${id}`, {})).status, 409);
  assert.equal((await post(id, 'cancelar', { motivo: 'x' })).status, 409);
});

test('via assinada: documento do mesmo cliente, guardado como assinado', async () => {
  const pdf = Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
  const sobe = async (cliente_id, assinado) => ok(await A('POST', '/api/documentos', { titulo: 'Via', nome_arquivo: 'via.pdf', conteudo_base64: pdf, cliente_id, assinado }), 201).documento.id;
  assert.equal((await post(ctx.hon, 'documento', { documento_id: await sobe(ctx.cliente, false) })).status, 400);
  assert.equal((await post(ctx.hon, 'documento', { documento_id: await sobe(ctx.outro, true) })).status, 400);
  const f = ok(await post(ctx.hon, 'documento', { documento_id: await sobe(ctx.cliente, true) }));
  assert.equal(f.contrato.documento_nome, 'via.pdf');
});

test('honorários: mensal vira parcelas no Financeiro, uma vez só', async () => {
  assert.equal((await post(ctx.hon, 'honorarios', { parcelas: 12 })).status, 400, 'pede o vencimento');
  const f = ok(await post(ctx.hon, 'honorarios', { parcelas: 12, vencimento: dias(10) }), 201);
  const h = ok(await A('GET', `/api/honorarios/${f.contrato.honorario_id}`)).honorario;
  assert.deepEqual([h.valor_total_centavos, h.parcelas, h.modalidade, h.cliente_id], [360000 * 12, 12, 'parcelado', ctx.cliente]);
  assert.equal((await post(ctx.hon, 'honorarios', { parcelas: 12, vencimento: dias(10) })).status, 409);
});

test('vigência: avisa antes do último dia para não renovar, e renovar troca o aviso', async () => {
  const fim = dias(200);
  const f = ok(await A('POST', '/api/contratos', { lado: 'cliente', tipo: 'locacao', titulo: 'Galpão', cliente_id: ctx.cliente, ja_assinado: true, assinado_em: dias(-165), fim,
    renovacao: 'automatica', renovacao_meses: 12, aviso_previo_dias: 60, indice_reajuste: 'IPCA', proximo_reajuste: dias(100), valor_centavos: 100000, modalidade: 'mensal' }), 201);
  const id = f.contrato.id; ctx.galpao = id;
  const limite = soma(fim, -60);
  assert.equal(f.contrato.limite_aviso, limite);
  let t = await tarefas(id);
  const v = t.find((x) => x.contrato_aviso === 'vigencia');
  assert.deepEqual([v.titulo, v.v], [`Decidir até ${br(limite)} se renova · Galpão`, soma(limite, -30)]);
  assert.equal(t.find((x) => x.contrato_aviso === 'reajuste').v, dias(70));
  ok(await A('PATCH', `/api/contratos/${id}`, { titulo: 'Galpão Norte' }));
  assert.ok((await tarefas(id)).every((x) => x.titulo.endsWith('· Galpão Norte')));
  assert.equal((await post(id, 'renovar', { fim: dias(100) })).status, 400, 'não encurta');
  const ren = ok(await post(id, 'renovar'));
  assert.ok(ren.contrato.fim > dias(560));
  t = (await tarefas(id)).filter((x) => x.contrato_aviso === 'vigencia' && x.situacao === 'aberta');
  assert.equal(t.length, 1, 'um aviso só');
  assert.match(t[0].titulo, new RegExp(br(soma(ren.contrato.fim, -60))));
});

test('reajuste antes de 12 meses é recusado', async () => {
  const f = ok(await post(ctx.galpao, 'reajustar', { valor_centavos: 105000, data: dias(-1) }));
  assert.equal(f.contrato.valor_centavos, 105000);
  assert.ok(f.contrato.proximo_reajuste > dias(360));
  const r = await post(ctx.galpao, 'reajustar', { valor_centavos: 110000, data: dias(200) });
  assert.equal(r.status, 400); assert.match(r.corpo.erro, /10\.192/);
});

test('obrigação que se repete: concluir na Agenda abre a próxima, sem perder o dia 31', async () => {
  const { somarMeses, avisoDaVigencia } = await import('../src/rotas-contratos.js');
  assert.equal(somarMeses('2027-01-31', 1), '2027-02-28');
  assert.equal(avisoDaVigencia({ fim: '2027-01-10', renovacao: 'expressa' }, '2027-02-01').quando, '2027-02-01');
  assert.match(avisoDaVigencia({ fim: '2027-03-01', renovacao: 'automatica', aviso_previo_dias: 60 }, '2027-02-01').texto, /Renova sozinho/);
  ok(await post(ctx.galpao, 'obrigacoes', { descricao: 'Enviar relatório', vencimento: '2027-01-31', recorrencia: 'mensal' }), 201);
  const abertas = async () => comoDono(`SELECT id, to_char(vencimento, 'YYYY-MM-DD') AS v FROM tarefas WHERE contrato_id = ${ctx.galpao} AND contrato_aviso = 'obrigacao' AND situacao = 'aberta'`);
  const [um] = await abertas();
  ok(await A('POST', `/api/tarefas/${um.id}/concluir`, {}));
  let [dois, ...resto] = await abertas();
  assert.deepEqual([dois.v, resto.length], ['2027-02-28', 0]);
  ok(await A('POST', `/api/tarefas/${um.id}/concluir`, {})); // de novo: não pula
  assert.equal((await abertas()).length, 1);
  const o = ok(await A('GET', `/api/contratos/${ctx.galpao}`)).obrigacoes[0];
  ok(await A('POST', `/api/contratos/obrigacoes/${o.id}/cumprir`, {}));
  assert.equal((await abertas())[0].v, '2027-03-31');
});

test('aditivo assinado muda a vigência do principal', async () => {
  const novo = dias(900);
  const a = ok(await A('POST', '/api/contratos', { contrato_pai_id: ctx.galpao, fim: novo }), 201).contrato;
  assert.equal(a.titulo, 'Aditivo: Galpão Norte');
  assert.equal((await A('POST', '/api/contratos', { contrato_pai_id: a.id })).status, 400);
  ok(await post(a.id, 'aprovar'));
  const f = ok(await post(a.id, 'signatarios', { nome: 'Parte' }), 201);
  ok(await post(a.id, 'assinar'));
  ok(await A('PATCH', `/api/contratos/signatarios/${f.signatarios[0].id}`, { assinou_em: dias(0) }));
  ok(await post(a.id, 'vigorar'));
  const pai = ok(await A('GET', `/api/contratos/${ctx.galpao}`));
  assert.deepEqual([pai.contrato.fim, pai.contrato.valor_centavos, pai.aditivos.length], [novo, 105000, 1]);
  assert.equal((await tarefas(a.id)).length, 0, 'aditivo não avisa por conta própria');
});

test('lista: resumo, receita mensal e o que pede decisão', async () => {
  ok(await A('POST', '/api/contratos', { lado: 'escritorio', tipo: 'outro', titulo: 'Internet', contraparte_nome: 'Provedor', ja_assinado: true, assinado_em: dias(-300), fim: dias(20) }), 201);
  const r = ok(await A('GET', '/api/contratos?situacao=decidir'));
  assert.deepEqual(r.contratos.map((c) => c.titulo), ['Internet']);
  assert.equal(r.resumo.decidir, 1);
  assert.equal(r.resumo.mensal_centavos, 360000, 'só honorários mensais do escritório');
  assert.equal(ok(await A('GET', '/api/contratos?situacao=vigente&lado=cliente')).resumo.mensal_centavos, 0);
});

test('encerrar cancela avisos e obrigações', async () => {
  assert.equal((await post(ctx.galpao, 'encerrar')).status, 400, 'pede o motivo');
  const f = ok(await post(ctx.galpao, 'encerrar', { motivo: 'Mudança de sede' }));
  assert.equal(f.contrato.situacao, 'encerrado');
  assert.ok((await tarefas(ctx.galpao)).every((t) => t.situacao !== 'aberta'));
  assert.ok(f.obrigacoes.every((o) => o.situacao !== 'aberta'));
});

test('acesso: outro escritório, secretaria, estagiário e cargo sem valores', async () => {
  const id = ctx.lic;
  assert.equal((await B('GET', `/api/contratos/${id}`)).status, 404);
  assert.equal((await post(id, 'nota', { texto: 'x' }, B)).status, 404);
  assert.equal(ok(await B('GET', '/api/contratos?situacao=elaboracao')).contratos.length, 0);
  const cl = ok(await A('GET', `/api/contratos/${id}`)).clausulas[0].id;
  assert.equal((await B('PATCH', `/api/contratos/clausulas/${cl}`, { risco: 'baixo' })).status, 404);
  assert.equal((await B('POST', '/api/contratos', { lado: 'cliente', titulo: 'x', cliente_id: ctx.cliente })).status, 400);
  assert.equal((await SEC('GET', '/api/contratos')).status, 403);
  assert.equal((await post(id, 'aprovar', { ciente: true }, EST)).status, 403);
  const e = ok(await EST('GET', `/api/contratos/${ctx.hon}`));
  assert.deepEqual([e.contrato.valor_centavos, e.ve_valores], [null, false]);
  // estagiário edita o objeto sem apagar o valor, e a minuta que ele cria não revela o valor
  const c = ok(await A('POST', '/api/contratos', { lado: 'escritorio', tipo: 'honorarios', titulo: 'H', cliente_id: ctx.cliente, modalidade: 'fixo', valor_centavos: 777700 }), 201).contrato.id;
  ok(await EST('PATCH', `/api/contratos/${c}`, { objeto: 'Defesa', valor_centavos: null }));
  assert.equal(ok(await A('GET', `/api/contratos/${c}`)).contrato.valor_centavos, 777700);
  const m = ok(await post(c, 'minuta', { modelo: 'padrao:contrato_honorarios' }, EST), 201);
  assert.ok(m.campos_pendentes.includes('contrato.valor'));
  assert.equal(ok(await ASS('GET', `/api/contratos/${c}`)).contrato.valor_centavos, null);
  assert.equal((await post(ctx.hon, 'reajustar', { valor_centavos: 1 }, ASS)).status, 403);
  assert.equal(ok(await ADV('GET', `/api/contratos/${c}`)).contrato.valor_centavos, 777700);
  ok(await A('DELETE', `/api/contratos/${c}`, {}));
});

test('LGPD: exporta os contratos e, na anonimização, guarda só o assinado', async () => {
  const x = ok(await A('GET', `/api/clientes/${ctx.cliente}/exportar`));
  assert.ok(x.contratos.length >= 3);
  assert.ok(!JSON.stringify(x.contratos).includes('Tudo fica com a outra parte'), 'análise interna não sai');
  ok(await A('POST', `/api/clientes/${ctx.cliente}/anonimizar`, { confirmar: true }));
  const r = await comoDono(`SELECT titulo, assinado_em IS NOT NULL AS assinado FROM contratos WHERE cliente_id = ${ctx.cliente}`);
  assert.ok(r.filter((c) => !c.assinado).every((c) => c.titulo === '[anonimizado LGPD]'));
  assert.ok(r.some((c) => c.assinado && c.titulo !== '[anonimizado LGPD]'));
});

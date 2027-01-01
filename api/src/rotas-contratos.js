// CLM: contratos do escritório (honorários, fornecedores) e contratos dos clientes, da minuta ao encerramento.
// Caminho: minuta → revisão (roteiro de risco e aprovação) → assinatura → vigente → encerrado.
// Reaproveita o Rito: a minuta é uma peça (editor com versões e .docx), a via assinada é um documento do cofre e cada
// aviso (fim da vigência, reajuste, obrigação) é uma tarefa comum, que aparece no Radar, na Agenda e no sino.
// A assinatura em si acontece fora (gov.br, certificado digital ou a plataforma que o escritório usar): aqui fica o registro.
// Quem vê: equipe jurídica. Aprovar, assinar, encerrar: advogado. Valores: quem vê valores no CRM.
import { linha, linhas, query, transacao } from './db.js';
import { booleano, data, falha, inteiro, opcao, texto } from './http.js';
import { ehAdvogado, exigirAdvogado, exigirJuridico, exigirMembro } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { diasEntre, hoje, somarDias } from './datas.js';
import { modeloPorId, valoresDosCampos } from './pecas.js';
import { camposPendentes, preencherCampos, validarDoc } from './pecas-doc.js';
import { exigirFaturar } from './rotas-cobranca.js';
import { exigirValores, veValores } from './rotas-crm.js';
import { roteiroDe } from './contratos-roteiro.js';

export const TIPOS = {
  honorarios: 'Honorários', prestacao_servicos: 'Prestação de serviços', confidencialidade: 'Confidencialidade', licenciamento: 'Licença de PI',
  transferencia_tecnologia: 'Transferência de tecnologia', cessao: 'Cessão de direitos', parceria_pdi: 'Parceria de PD&I', societario: 'Societário',
  locacao: 'Locação', compra_venda: 'Compra e venda', trabalho: 'Trabalho', outro: 'Outro',
};
const LADOS = ['escritorio', 'cliente'];
const SITUACOES = ['minuta', 'revisao', 'assinatura', 'vigente', 'encerrado', 'cancelado'];
const EM_ELABORACAO = ['minuta', 'revisao', 'assinatura'];
const MODALIDADES = ['fixo', 'mensal', 'hora', 'exito'];
const RECORRENCIAS = ['unica', 'mensal', 'trimestral', 'semestral', 'anual'];
const MAX_VALOR = 1_000_000_000_00; // R$ 1 bilhão
const MAX_HONORARIO = 1_000_000_000; // limite do lançamento em Honorários (R$ 10 milhões)
const ANTES_DA_DECISAO = 30; // avisa 30 dias antes do último dia para dizer que não renova
const ANTES_DO_FIM = 90;     // sem renovação automática: 90 dias antes de vencer
const ANTES_DO_REAJUSTE = 30;

const dia = (v) => (v ? String(v).slice(0, 10) : null);
const num = (v) => (v == null ? null : Number(v));
const br = (iso) => iso.split('-').reverse().join('/');
const maior = (a, b) => (a > b ? a : b);
/** soma meses sem pular o mês curto: 31/01 + 1 mês = 28/02 */
export function somarMeses(iso, n) {
  const [a, m, d] = iso.split('-').map(Number);
  const alvo = new Date(Date.UTC(a, m - 1 + n, 1));
  const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
  return new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth(), Math.min(d, ultimo))).toISOString().slice(0, 10);
}

/** último dia para avisar que não renova; nulo quando o contrato não renova sozinho */
const limiteDoAviso = (c) => (c.fim && c.renovacao === 'automatica' ? somarDias(dia(c.fim), -(c.aviso_previo_dias || 0)) : null);

/** o que a vigência pede agora: texto e dia em que deve aparecer */
export function avisoDaVigencia(c, hojeIso) {
  const fim = dia(c.fim);
  if (!fim) return null;
  if (fim < hojeIso) return { texto: `Vigência terminou em ${br(fim)}: registrar renovação ou encerramento`, quando: hojeIso };
  const limite = limiteDoAviso(c);
  if (!limite) return { texto: `Vence em ${br(fim)}: renovar ou encerrar`, quando: maior(hojeIso, somarDias(fim, -ANTES_DO_FIM)) };
  if (limite < hojeIso) return { texto: `Renova sozinho em ${br(fim)}: registrar a renovação`, quando: fim };
  return { texto: `Decidir até ${br(limite)} se renova`, quando: maior(hojeIso, somarDias(limite, -ANTES_DA_DECISAO)) };
}

const SELECT = `SELECT k.*, cl.nome AS cliente_nome, r.nome AS responsavel_nome, ap.nome AS aprovado_por_nome, pai.titulo AS pai_titulo,
    pc.titulo AS peca_titulo, pc.versao AS peca_versao, d.nome_arquivo AS documento_nome, cs.titulo AS caso_titulo,
    (SELECT count(*)::int FROM contratos_signatarios s WHERE s.contrato_id = k.id) AS signatarios_total,
    (SELECT count(*)::int FROM contratos_signatarios s WHERE s.contrato_id = k.id AND s.assinou_em IS NOT NULL) AS signatarios_assinaram,
    (SELECT count(*)::int FROM contratos_clausulas q WHERE q.contrato_id = k.id AND q.risco = 'alto' AND NOT q.resolvida) AS riscos_altos,
    (SELECT count(*)::int FROM contratos_obrigacoes o WHERE o.contrato_id = k.id AND o.situacao = 'aberta') AS obrigacoes_abertas,
    (SELECT min(o.vencimento) FROM contratos_obrigacoes o WHERE o.contrato_id = k.id AND o.situacao = 'aberta') AS proxima_obrigacao
  FROM contratos k
  LEFT JOIN clientes cl ON cl.id = k.cliente_id
  LEFT JOIN usuarios r ON r.id = k.responsavel_id
  LEFT JOIN usuarios ap ON ap.id = k.aprovado_por
  LEFT JOIN contratos pai ON pai.id = k.contrato_pai_id
  LEFT JOIN pecas pc ON pc.id = k.peca_id
  LEFT JOIN documentos_arquivos d ON d.id = k.documento_id
  LEFT JOIN casos cs ON cs.id = k.caso_id`;

// aprovação vale para a versão lida: se a minuta mudou depois, precisa aprovar de novo
const aprovacaoValida = (c) => !!c.aprovado_em && (c.peca_id == null || c.aprovado_versao === c.peca_versao);

function formatar(c, u) {
  const v = veValores(u);
  return {
    id: c.id, lado: c.lado, tipo: c.tipo, tipo_nome: TIPOS[c.tipo], titulo: c.titulo, objeto: c.objeto, situacao: c.situacao,
    contrato_pai_id: c.contrato_pai_id, pai_titulo: c.pai_titulo || null, cliente_id: c.cliente_id, cliente_nome: c.cliente_nome || null,
    contraparte_nome: c.contraparte_nome, contraparte_documento: c.contraparte_documento, caso_id: c.caso_id, caso_titulo: c.caso_titulo || null,
    oportunidade_id: c.oportunidade_id, peca_id: c.peca_id, peca_titulo: c.peca_titulo || null, peca_versao: c.peca_versao ?? null,
    documento_id: c.documento_id, documento_nome: c.documento_nome || null,
    modalidade: c.modalidade, valor_centavos: v ? num(c.valor_centavos) : null, valor_percentual: v ? num(c.valor_percentual) : null,
    inicio: dia(c.inicio), fim: dia(c.fim), renovacao: c.renovacao, renovacao_meses: c.renovacao_meses, aviso_previo_dias: c.aviso_previo_dias,
    limite_aviso: limiteDoAviso(c), indice_reajuste: c.indice_reajuste, proximo_reajuste: dia(c.proximo_reajuste), ultimo_reajuste: dia(c.ultimo_reajuste),
    aprovado_em: c.aprovado_em, aprovado_por_nome: c.aprovado_por_nome || null, aprovacao_valida: aprovacaoValida(c),
    assinado_em: dia(c.assinado_em), encerrado_em: dia(c.encerrado_em), motivo_encerramento: c.motivo_encerramento, observacoes: c.observacoes,
    responsavel_id: c.responsavel_id, responsavel_nome: c.responsavel_nome || null, honorario_id: v ? c.honorario_id : null,
    signatarios_total: c.signatarios_total, signatarios_assinaram: c.signatarios_assinaram, riscos_altos: c.riscos_altos,
    obrigacoes_abertas: c.obrigacoes_abertas, proxima_obrigacao: dia(c.proxima_obrigacao),
    aviso: c.situacao === 'vigente' && !c.contrato_pai_id ? avisoDaVigencia(c, hoje()) : null, criado_em: c.criado_em, atualizado_em: c.atualizado_em,
  };
}
// auditoria imutável: ids e estados, sem nome, documento ou texto livre (LGPD)
const resumoAuditoria = (c) => ({ contrato_id: c.id, lado: c.lado, tipo: c.tipo, situacao: c.situacao, cliente_id: c.cliente_id, documento_id: c.documento_id });

const buscar = async (id) => (await linha(`${SELECT} WHERE k.id = $1`, [id])) || falha(404, 'Contrato não encontrado.');
const registrar = (id, txt, u, nota = false) => query('INSERT INTO contratos_historico (contrato_id, texto, nota, usuario_id) VALUES ($1, $2, $3, $4)', [id, txt, nota, u.id]);
async function inserir(tabela, campos) {
  const k = Object.keys(campos);
  return linha(`INSERT INTO ${tabela} (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, k.map((x) => campos[x]));
}
async function atualizar(tabela, id, campos) {
  const k = Object.keys(campos);
  if (!k.length) return;
  const mexeu = tabela === 'contratos' ? ', atualizado_em = now()' : '';
  await query(`UPDATE ${tabela} SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}${mexeu} WHERE id = $1`, [id, ...k.map((x) => campos[x])]);
}
/** trava o contrato e lê de novo: dois cliques ou duas pessoas não passam pela mesma etapa */
async function travar(id, situacoes, mensagem) {
  if (!(await linha('SELECT 1 FROM contratos WHERE id = $1 FOR UPDATE', [id]))) falha(404, 'Contrato não encontrado.');
  const c = await buscar(id);
  if (situacoes && !situacoes.includes(c.situacao)) falha(409, mensagem || 'O contrato não está na etapa certa para isso. Atualize a tela.');
  return c;
}

// ---------- avisos: tarefas comuns ligadas ao contrato ----------
const tituloDaTarefa = (acao, c) => `${acao} · ${c.titulo}`.slice(0, 200);
async function acertarAviso(c, tipo, aviso, u) {
  const aberta = await linha(`SELECT id FROM tarefas WHERE contrato_id = $1 AND contrato_aviso = $2 AND situacao = 'aberta' ORDER BY id LIMIT 1`, [c.id, tipo]);
  if (!aviso) { if (aberta) await query(`UPDATE tarefas SET situacao = 'cancelada' WHERE id = $1`, [aberta.id]); return; }
  const titulo = tituloDaTarefa(aviso.texto, c);
  if (aberta) { await query('UPDATE tarefas SET titulo = $2, vencimento = $3 WHERE id = $1', [aberta.id, titulo, aviso.quando]); return; }
  // já resolveu este mesmo aviso: não volta a aparecer
  if (await linha(`SELECT 1 FROM tarefas WHERE contrato_id = $1 AND contrato_aviso = $2 AND situacao = 'concluida' AND titulo = $3`, [c.id, tipo, titulo])) return;
  await inserir('tarefas', { titulo, vencimento: aviso.quando, responsavel_id: c.responsavel_id ?? u.id, cliente_id: c.cliente_id, criado_por: u.id, contrato_id: c.id, contrato_aviso: tipo });
}
async function abrirTarefaDaObrigacao(c, o, u) {
  await inserir('tarefas', {
    titulo: tituloDaTarefa(o.quem === 'contraparte' ? `Conferir: ${o.descricao}` : o.descricao, c), vencimento: dia(o.vencimento),
    responsavel_id: o.responsavel_id ?? c.responsavel_id ?? u.id, cliente_id: c.cliente_id, criado_por: u.id, contrato_id: c.id, contrato_aviso: 'obrigacao', contrato_obrigacao_id: o.id,
  });
}
/** deixa as tarefas iguais ao contrato (chamada depois de qualquer mudança de vigência, reajuste ou situação) */
async function acertarAvisos(id, u) {
  const c = await buscar(id);
  // aditivo não avisa: quem tem vigência é o contrato principal
  const vale = c.situacao === 'vigente' && !c.contrato_pai_id;
  await acertarAviso(c, 'vigencia', vale ? avisoDaVigencia(c, hoje()) : null, u);
  const reaj = vale && dia(c.proximo_reajuste);
  await acertarAviso(c, 'reajuste', reaj ? { texto: `Reajuste em ${br(reaj)}${c.indice_reajuste ? ` (${c.indice_reajuste})` : ''}`, quando: maior(hoje(), somarDias(reaj, -ANTES_DO_REAJUSTE)) } : null, u);
  if (c.situacao === 'vigente') {
    for (const o of await linhas(`SELECT * FROM contratos_obrigacoes o WHERE contrato_id = $1 AND situacao = 'aberta'
      AND NOT EXISTS (SELECT 1 FROM tarefas t WHERE t.contrato_obrigacao_id = o.id AND t.situacao = 'aberta')`, [id])) await abrirTarefaDaObrigacao(c, o, u);
  }
}
async function encerrarPendencias(id) {
  await query(`UPDATE tarefas SET situacao = 'cancelada' WHERE contrato_id = $1 AND situacao = 'aberta'`, [id]);
  await query(`UPDATE contratos_obrigacoes SET situacao = 'cancelada' WHERE contrato_id = $1 AND situacao = 'aberta'`, [id]);
}

// ---------- dados ----------
function lerValor(v) {
  const n = inteiro(v, { campo: 'o valor', min: 0, max: Number.MAX_SAFE_INTEGER });
  if (n != null && n > MAX_VALOR) falha(400, 'O valor passa do limite.');
  return n;
}
function lerPercentual(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 100) falha(400, 'O percentual precisa ficar entre 0 e 100.');
  return n;
}
async function dados(c, u, parcial) {
  const out = {};
  const tem = (k) => !parcial || c[k] !== undefined;
  const txt = (k, rotulo, max, obrigatorio = false) => { if (tem(k)) out[k] = texto(c[k], { campo: rotulo, max, obrigatorio }); };
  txt('titulo', 'o título', 200, true);
  txt('objeto', 'o objeto', 5000);
  txt('contraparte_nome', 'a outra parte', 200);
  txt('contraparte_documento', 'o CPF ou CNPJ da outra parte', 20);
  txt('indice_reajuste', 'o índice de reajuste', 40);
  txt('observacoes', 'as observações', 5000);
  if (tem('lado')) out.lado = opcao(c.lado, LADOS, { campo: 'de quem é o contrato' }) || falha(400, 'Diga se o contrato é do escritório ou de um cliente.');
  if (tem('tipo')) out.tipo = opcao(c.tipo, Object.keys(TIPOS), { campo: 'tipo', padrao: 'outro' });
  if (tem('cliente_id')) {
    out.cliente_id = inteiro(c.cliente_id, { campo: 'cliente' });
    if (out.cliente_id && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [out.cliente_id]))) falha(400, 'Cliente não encontrado.');
  }
  if (tem('caso_id')) {
    out.caso_id = inteiro(c.caso_id, { campo: 'caso' });
    if (out.caso_id && !(await linha('SELECT 1 FROM casos WHERE id = $1', [out.caso_id]))) falha(400, 'Caso não encontrado.');
  }
  if (tem('responsavel_id')) {
    const id = inteiro(c.responsavel_id, { campo: 'responsável' });
    out.responsavel_id = await exigirMembro(parcial ? id : id ?? u.id, u.conta_id);
  }
  for (const [k, rotulo] of [['inicio', 'o início'], ['fim', 'o fim'], ['proximo_reajuste', 'o próximo reajuste']]) if (tem(k)) out[k] = data(c[k], { campo: rotulo });
  if (tem('renovacao')) out.renovacao = opcao(c.renovacao, ['expressa', 'automatica'], { campo: 'renovação', padrao: 'expressa' });
  if (tem('renovacao_meses')) out.renovacao_meses = inteiro(c.renovacao_meses, { campo: 'por quantos meses renova', max: 240 });
  if (tem('aviso_previo_dias')) out.aviso_previo_dias = inteiro(c.aviso_previo_dias, { campo: 'o aviso prévio', min: 0, max: 730 });
  // valor: quem não vê também não grava (o formulário manda vazio e apagaria o que o advogado pôs)
  if (veValores(u)) {
    if (tem('modalidade')) out.modalidade = opcao(c.modalidade, MODALIDADES, { campo: 'forma de cobrança' });
    if (tem('valor_centavos')) out.valor_centavos = lerValor(c.valor_centavos);
    if (tem('valor_percentual')) out.valor_percentual = lerPercentual(c.valor_percentual);
  }
  return out;
}
function conferirDatas(c) {
  const ini = dia(c.inicio), fim = dia(c.fim);
  if (ini && fim && fim < ini) falha(400, 'O fim da vigência não pode ser antes do início.');
  if (c.renovacao === 'automatica' && fim && c.aviso_previo_dias && ini && c.aviso_previo_dias > diasEntre(ini, fim)) falha(400, 'O aviso prévio é maior que a própria vigência.');
}
// mudar um destes depois de aprovado derruba a aprovação
const TERMOS = ['tipo', 'objeto', 'cliente_id', 'contraparte_nome', 'contraparte_documento', 'modalidade', 'valor_centavos', 'valor_percentual', 'inicio', 'fim', 'renovacao', 'renovacao_meses', 'aviso_previo_dias', 'indice_reajuste'];
const igual = (a, b) => String(a instanceof Date ? a.toISOString().slice(0, 10) : a ?? '') === String(b ?? '') || (a != null && b != null && !Number.isNaN(Number(a)) && Number(a) === Number(b));

const reais = (c) => (Number(c) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
/** campos {{contrato.*}} e {{contraparte.*}} da minuta. Sem acesso a valores, o valor fica para o advogado preencher. */
function camposDoContrato(c, u) {
  const v = {
    'contraparte.nome': c.contraparte_nome, 'contraparte.documento': c.contraparte_documento, 'contrato.objeto': c.objeto?.trim().replace(/\.+$/, ''),
    'contrato.vigencia': c.inicio || c.fim ? `${c.inicio ? `a partir de ${br(dia(c.inicio))}` : 'a partir da assinatura'}${c.fim ? ` até ${br(dia(c.fim))}` : ', por prazo indeterminado'}` : null,
  };
  if (veValores(u)) {
    const partes = [];
    if (c.valor_centavos != null) partes.push(`${reais(c.valor_centavos)}${c.modalidade === 'mensal' ? ' por mês' : c.modalidade === 'hora' ? ' por hora trabalhada' : ''}`);
    if (c.valor_percentual != null) partes.push(`${Number(c.valor_percentual).toLocaleString('pt-BR')}% a título de êxito`);
    v['contrato.valor'] = partes.join(' e ') || null;
  }
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x));
}

/** os modelos deixam entre colchetes o que o advogado decide: não pode ir assim para assinatura */
function trechosEntreColchetes(doc) {
  const txt = (c) => (c || []).map((t) => t.x).join('');
  return doc.blocos.flatMap((b) => [b.c, ...(b.itens || [])].filter(Boolean).flatMap((c) => txt(c).match(/\[[^\]]{2,}\]/g) || []));
}

async function ficha(id, u) {
  const c = await buscar(id);
  const [signatarios, clausulas, obrigacoes, historico, aditivos] = [
    await linhas('SELECT id, nome, email, papel, assinou_em FROM contratos_signatarios WHERE contrato_id = $1 ORDER BY id', [id]),
    await linhas('SELECT id, clausula, orientacao, risco, analise, redacao, resolvida FROM contratos_clausulas WHERE contrato_id = $1 ORDER BY ordem, id', [id]),
    await linhas(`SELECT o.id, o.descricao, o.quem, o.recorrencia, o.vencimento, o.situacao, o.responsavel_id, us.nome AS responsavel_nome
      FROM contratos_obrigacoes o LEFT JOIN usuarios us ON us.id = o.responsavel_id WHERE o.contrato_id = $1 ORDER BY o.situacao <> 'aberta', o.vencimento, o.id`, [id]),
    await linhas(`SELECT h.id, h.texto, h.nota, h.criado_em, us.nome AS usuario_nome FROM contratos_historico h LEFT JOIN usuarios us ON us.id = h.usuario_id
      WHERE h.contrato_id = $1 ORDER BY h.id DESC LIMIT 200`, [id]),
    await linhas('SELECT id, titulo, situacao, assinado_em FROM contratos WHERE contrato_pai_id = $1 ORDER BY id', [id]),
  ];
  const pc = c.peca_id ? await linha('SELECT conteudo FROM pecas WHERE id = $1', [c.peca_id]) : null;
  return {
    contrato: formatar(c, u), ve_valores: veValores(u), pode_decidir: ehAdvogado(u),
    signatarios: signatarios.map((s) => ({ ...s, assinou_em: dia(s.assinou_em) })), clausulas,
    obrigacoes: obrigacoes.map((o) => ({ ...o, vencimento: dia(o.vencimento) })), historico,
    aditivos: aditivos.map((a) => ({ ...a, assinado_em: dia(a.assinado_em) })), campos_pendentes: pc ? camposPendentes(pc.conteudo) : [],
  };
}

async function listar(u, params) {
  const filtro = opcao(params.get('situacao'), ['elaboracao', 'decidir', ...SITUACOES], { campo: 'situação', padrao: 'vigente' });
  const vals = [], where = [];
  const add = (sql, v) => { vals.push(v); where.push(sql.replace('?', `$${vals.length}`)); };
  const lado = opcao(params.get('lado'), LADOS, { campo: 'lado' });
  if (lado) add('k.lado = ?', lado);
  const cliente = inteiro(params.get('cliente'), { campo: 'cliente' });
  if (cliente) add('k.cliente_id = ?', cliente);
  if (filtro === 'elaboracao') add('k.situacao = ANY(?::text[])', EM_ELABORACAO); else add('k.situacao = ?', filtro === 'decidir' ? 'vigente' : filtro);
  let rows = await linhas(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY k.fim NULLS LAST, k.atualizado_em DESC LIMIT 1000`, vals);
  const hojeIso = hoje();
  const pedeDecisao = (c) => { const a = c.contrato_pai_id ? null : avisoDaVigencia(c, hojeIso); return !!a && a.quando <= hojeIso; };
  if (filtro === 'decidir') rows = rows.filter(pedeDecisao);

  // indicadores de todo o lado escolhido, não só do filtro da lista
  const todos = await linhas(`SELECT situacao, fim, renovacao, aviso_previo_dias, contrato_pai_id, modalidade, valor_centavos, tipo, lado, documento_id FROM contratos WHERE $1::text IS NULL OR lado = $1`, [lado]);
  const vigentes = todos.filter((c) => c.situacao === 'vigente');
  const principais = vigentes.filter((c) => !c.contrato_pai_id);
  const conta = (s) => todos.filter((c) => c.situacao === s).length;
  const atrasadas = await linha(`SELECT count(*)::int AS n FROM contratos_obrigacoes o JOIN contratos k ON k.id = o.contrato_id
    WHERE o.situacao = 'aberta' AND k.situacao = 'vigente' AND o.vencimento < $1::date AND ($2::text IS NULL OR k.lado = $2)`, [hojeIso, lado]);
  return {
    contratos: rows.map((c) => formatar(c, u)), tipos: Object.entries(TIPOS).map(([id, nome]) => ({ id, nome })), ve_valores: veValores(u), pode_decidir: ehAdvogado(u),
    resumo: {
      vigentes: principais.length, elaboracao: todos.filter((c) => EM_ELABORACAO.includes(c.situacao)).length, assinatura: conta('assinatura'),
      decidir: principais.filter(pedeDecisao).length, obrigacoes_atrasadas: atrasadas.n, sem_via: vigentes.filter((c) => !c.documento_id).length,
      // receita recorrente do escritório: só honorários mensais vigentes
      mensal_centavos: veValores(u) ? principais.filter((c) => c.lado === 'escritorio' && c.tipo === 'honorarios' && c.modalidade === 'mensal').reduce((s, c) => s + Number(c.valor_centavos || 0), 0) : null,
    },
  };
}

async function criar(req, corpo, u) {
  const oportunidadeId = inteiro(corpo.oportunidade_id, { campo: 'negociação' });
  const paiId = inteiro(corpo.contrato_pai_id, { campo: 'contrato principal' });
  let base = {};
  if (oportunidadeId) {
    const o = await linha('SELECT * FROM oportunidades WHERE id = $1', [oportunidadeId]);
    if (!o) falha(400, 'Negociação não encontrada.');
    if (!o.cliente_id) falha(409, 'Marque a negociação como contratada antes: o contrato precisa do cliente cadastrado.');
    const ja = await linha(`SELECT id FROM contratos WHERE oportunidade_id = $1 AND situacao <> 'cancelado' LIMIT 1`, [o.id]);
    if (ja) falha(409, 'Esta negociação já tem contrato.', { contrato_id: ja.id });
    const p = await linha(`SELECT * FROM propostas WHERE oportunidade_id = $1 AND situacao IN ('aceita', 'enviada') ORDER BY situacao = 'aceita' DESC, versao DESC LIMIT 1`, [o.id]);
    base = { lado: 'escritorio', tipo: 'honorarios', titulo: `Honorários: ${o.assunto}`.slice(0, 200), objeto: p?.descricao ?? o.assunto, cliente_id: o.cliente_id, caso_id: o.caso_id,
      modalidade: p?.modalidade ?? o.modalidade, valor_centavos: num(p ? p.valor_centavos : o.valor_centavos), valor_percentual: num(p?.valor_percentual), responsavel_id: o.responsavel_id };
  }
  if (paiId) {
    const pai = await buscar(paiId);
    if (pai.contrato_pai_id) falha(400, 'Aditivo se faz sobre o contrato principal, não sobre outro aditivo.');
    if (pai.situacao !== 'vigente') falha(409, 'Só contrato vigente recebe aditivo.');
    base = { lado: pai.lado, tipo: pai.tipo, titulo: `Aditivo: ${pai.titulo}`.slice(0, 200), cliente_id: pai.cliente_id, caso_id: pai.caso_id, contraparte_nome: pai.contraparte_nome,
      contraparte_documento: pai.contraparte_documento, responsavel_id: pai.responsavel_id, modalidade: pai.modalidade };
  }
  const campos = await dados({ ...base, ...Object.fromEntries(Object.entries(corpo).filter(([, v]) => v !== undefined)) }, u, false);
  // contrato que já existe no papel: entra direto como vigente
  const assinado = booleano(corpo.ja_assinado, false);
  if (assinado) {
    exigirAdvogado(u);
    campos.assinado_em = data(corpo.assinado_em, { campo: 'a data da assinatura', obrigatorio: true });
    if (campos.assinado_em > hoje()) falha(400, 'A data da assinatura não pode ser futura.');
    campos.situacao = 'vigente';
    campos.inicio = campos.inicio ?? campos.assinado_em;
  }
  if (campos.lado === 'escritorio' && campos.tipo === 'honorarios' && !campos.cliente_id) falha(400, 'Contrato de honorários precisa do cliente.');
  if (campos.lado === 'cliente' && !campos.cliente_id) falha(400, 'Escolha o cliente dono do contrato.');
  conferirDatas(campos);
  const id = await transacao(async () => {
    const c = await inserir('contratos', { ...campos, contrato_pai_id: paiId, oportunidade_id: oportunidadeId, criado_por: u.id });
    await registrar(c.id, assinado ? 'Contrato já assinado, cadastrado para acompanhar' : paiId ? 'Aditivo iniciado' : oportunidadeId ? 'Contrato iniciado a partir do CRM' : 'Contrato iniciado', u);
    if (assinado && paiId) await aplicarAditivo(c.id, u);
    if (assinado) await acertarAvisos(c.id, u);
    return c.id;
  });
  await registrarAuditoria({ usuario: u, acao: 'contrato.criar', entidade: 'contrato', entidadeId: id, depois: resumoAuditoria(await buscar(id)), req });
  return [201, await ficha(id, u)];
}

/** aditivo assinado: o que ele traz (fim, valor, reajuste) passa a valer no contrato principal */
async function aplicarAditivo(id, u) {
  const a = await buscar(id);
  const pai = await travar(a.contrato_pai_id, ['vigente'], 'O contrato principal não está mais vigente.');
  const muda = {};
  if (a.fim) muda.fim = dia(a.fim);
  for (const k of ['valor_centavos', 'valor_percentual', 'indice_reajuste', 'proximo_reajuste']) if (a[k] != null) muda[k] = k === 'proximo_reajuste' ? dia(a[k]) : a[k];
  conferirDatas({ ...pai, ...muda });
  await atualizar('contratos', pai.id, muda);
  await registrar(pai.id, `Aditivo assinado${muda.fim ? `: vigência até ${br(muda.fim)}` : ''}`, u);
  await acertarAvisos(pai.id, u);
}

const ACOES = 'minuta|roteiro|clausulas|signatarios|obrigacoes|nota|revisar|aprovar|assinar|vigorar|documento|renovar|reajustar|encerrar|cancelar|voltar|honorarios';

export async function rotasContratos(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/contratos')) return null;
  exigirJuridico(u);
  const m = req.method;
  let r;

  if (caminho === '/api/contratos' && m === 'GET') return [200, await listar(u, params)];
  if (caminho === '/api/contratos' && m === 'POST') return criar(req, corpo, u);

  if ((r = caminho.match(/^\/api\/contratos\/(\d+)$/))) {
    const id = Number(r[1]);
    if (m === 'GET') return [200, await ficha(id, u)];
    if (m === 'PATCH') {
      const campos = await dados(corpo, u, true);
      if (!Object.keys(campos).length) falha(400, 'Nada para alterar.');
      await transacao(async () => {
        const c = await travar(id);
        const termos = TERMOS.filter((k) => k in campos && !igual(c[k], campos[k]));
        if (['encerrado', 'cancelado'].includes(c.situacao)) falha(409, 'Contrato encerrado não se altera.');
        if (c.situacao === 'assinatura' && termos.length) falha(409, 'O contrato está em assinatura. Volte para revisão antes de mudar os termos.');
        if (c.situacao === 'vigente' && termos.length) exigirAdvogado(u);
        const novo = { ...c, ...campos };
        if (novo.lado === 'escritorio' && novo.tipo === 'honorarios' && !novo.cliente_id) falha(400, 'Contrato de honorários precisa do cliente.');
        if (novo.lado === 'cliente' && !novo.cliente_id) falha(400, 'Escolha o cliente dono do contrato.');
        conferirDatas(novo);
        if (termos.length && c.aprovado_em && c.situacao !== 'vigente') {
          Object.assign(campos, { aprovado_em: null, aprovado_por: null, aprovado_versao: null });
          await registrar(id, 'Termos alterados: a aprovação caiu', u);
        } else if (termos.length && c.situacao === 'vigente') await registrar(id, 'Dados do contrato corrigidos', u);
        await atualizar('contratos', id, campos);
        // o nome do contrato vai no título das tarefas abertas
        if (campos.titulo && campos.titulo !== c.titulo) {
          for (const t of await linhas(`SELECT id, titulo FROM tarefas WHERE contrato_id = $1 AND situacao = 'aberta'`, [id])) {
            const acao = t.titulo.endsWith(` · ${c.titulo}`) ? t.titulo.slice(0, -(c.titulo.length + 3)) : t.titulo;
            await query('UPDATE tarefas SET titulo = $2 WHERE id = $1', [t.id, tituloDaTarefa(acao, campos)]);
          }
        }
        await acertarAvisos(id, u);
      });
      return [200, await ficha(id, u)];
    }
    // só some o que nunca foi assinado (engano de cadastro); assinado se encerra e fica guardado
    if (m === 'DELETE') {
      exigirAdvogado(u);
      await transacao(async () => {
        const c = await travar(id);
        if (c.assinado_em) falha(409, 'Contrato assinado não se apaga: encerre para ele sair da lista.');
        await query('DELETE FROM contratos WHERE id = $1', [id]);
        await registrarAuditoria({ usuario: u, acao: 'contrato.apagar', entidade: 'contrato', entidadeId: id, antes: resumoAuditoria(c), req, obrigatoria: true });
      });
      return [200, { id, apagado: true }];
    }
  }

  if ((r = caminho.match(new RegExp(`^/api/contratos/(\\d+)/(${ACOES})$`))) && m === 'POST') {
    const id = Number(r[1]);
    const acao = r[2];
    const pronto = async (status = 200) => [status, await ficha(id, u)];
    const auditar = async () => registrarAuditoria({ usuario: u, acao: `contrato.${acao}`, entidade: 'contrato', entidadeId: id, depois: resumoAuditoria(await buscar(id)), req });

    if (acao === 'nota') {
      await buscar(id);
      await registrar(id, texto(corpo.texto, { campo: 'a anotação', max: 2000, obrigatorio: true }), u, true);
      return pronto(201);
    }

    // minuta: cria uma peça a partir de um modelo ou liga uma que já existe
    if (acao === 'minuta') {
      await transacao(async () => {
        const c = await travar(id, ['minuta', 'revisao'], 'Só dá para trocar a minuta antes de mandar para assinatura.');
        let pecaId = inteiro(corpo.peca_id, { campo: 'peça' });
        if (pecaId) {
          if (!(await linha('SELECT 1 FROM pecas WHERE id = $1', [pecaId]))) falha(400, 'Peça não encontrada.');
        } else {
          const mod = corpo.modelo ? await modeloPorId(corpo.modelo) : { conteudo: { versao: 1, blocos: [{ t: 'p', c: [] }] }, modelo_id: null };
          const conteudo = preencherCampos(validarDoc(mod.conteudo), { ...(await valoresDosCampos(u, { clienteId: c.cliente_id })), ...camposDoContrato(c, u) });
          pecaId = (await inserir('pecas', { titulo: c.titulo, tipo: 'contrato', cliente_id: c.cliente_id, modelo_id: mod.modelo_id, conteudo: JSON.stringify(conteudo), criado_por: u.id, atualizado_por: u.id })).id;
        }
        await atualizar('contratos', id, { peca_id: pecaId, aprovado_em: null, aprovado_por: null, aprovado_versao: null });
        await registrar(id, c.peca_id ? 'Minuta trocada' : 'Minuta criada', u);
      });
      return pronto(201);
    }

    if (acao === 'roteiro') {
      await transacao(async () => {
        const c = await travar(id);
        const ja = new Set((await linhas('SELECT clausula FROM contratos_clausulas WHERE contrato_id = $1', [id])).map((x) => x.clausula));
        const novas = roteiroDe(c.tipo).filter((x) => !ja.has(x.clausula));
        if (!novas.length) falha(409, 'O roteiro deste tipo de contrato já está na lista.');
        for (const [i, x] of novas.entries()) await inserir('contratos_clausulas', { contrato_id: id, ...x, ordem: ja.size + i });
      });
      return pronto(201);
    }
    if (acao === 'clausulas') {
      await buscar(id);
      await inserir('contratos_clausulas', { contrato_id: id, ordem: 999, ...dadosClausula(corpo, false) });
      return pronto(201);
    }
    if (acao === 'signatarios') {
      await transacao(async () => {
        await travar(id, EM_ELABORACAO, 'O contrato já foi assinado.');
        await inserir('contratos_signatarios', { contrato_id: id, nome: texto(corpo.nome, { campo: 'o nome', max: 200, obrigatorio: true }), email: texto(corpo.email, { campo: 'o e-mail', max: 200 }),
          papel: opcao(corpo.papel, ['parte', 'testemunha', 'interveniente'], { campo: 'papel', padrao: 'parte' }) });
      });
      return pronto(201);
    }
    if (acao === 'obrigacoes') {
      await transacao(async () => {
        const c = await travar(id, [...EM_ELABORACAO, 'vigente'], 'O contrato já foi encerrado.');
        const venc = data(corpo.vencimento, { campo: 'o vencimento', obrigatorio: true });
        const resp = inteiro(corpo.responsavel_id, { campo: 'responsável' });
        const o = await inserir('contratos_obrigacoes', { contrato_id: id, descricao: texto(corpo.descricao, { campo: 'a obrigação', max: 160, obrigatorio: true }),
          quem: opcao(corpo.quem, ['nos', 'contraparte'], { campo: 'de quem é', padrao: 'nos' }), recorrencia: opcao(corpo.recorrencia, RECORRENCIAS, { campo: 'repetição', padrao: 'unica' }),
          primeira: venc, vencimento: venc, responsavel_id: resp ? await exigirMembro(resp, u.conta_id) : null });
        if (c.situacao === 'vigente') await abrirTarefaDaObrigacao(c, o, u);
      });
      return pronto(201);
    }

    if (acao === 'revisar') {
      await transacao(async () => {
        await travar(id, ['minuta'], 'O contrato já passou desta etapa.');
        await atualizar('contratos', id, { situacao: 'revisao' });
        await registrar(id, 'Enviado para revisão', u);
      });
      return pronto();
    }
    if (acao === 'voltar') {
      await transacao(async () => {
        const c = await travar(id, ['revisao', 'assinatura'], 'Só dá para voltar antes de o contrato valer.');
        if (c.situacao === 'assinatura') exigirAdvogado(u);
        if (c.signatarios_assinaram) falha(409, 'Alguém já assinou. Para mudar os termos, cancele e faça outro, ou siga e use um aditivo.');
        await atualizar('contratos', id, { situacao: c.situacao === 'assinatura' ? 'revisao' : 'minuta', aprovado_em: null, aprovado_por: null, aprovado_versao: null });
        await registrar(id, c.situacao === 'assinatura' ? 'Voltou para revisão' : 'Voltou para minuta', u);
      });
      return pronto();
    }

    // daqui para baixo, decisão de advogado
    exigirAdvogado(u);

    if (acao === 'aprovar') {
      await transacao(async () => {
        const c = await travar(id, ['minuta', 'revisao'], 'O contrato já passou desta etapa.');
        if (c.riscos_altos && !booleano(corpo.ciente, false)) falha(409, `Há ${c.riscos_altos} ponto(s) de risco alto em aberto. Resolva ou confirme que aprova mesmo assim.`, { riscos_altos: c.riscos_altos });
        const versao = inteiro(corpo.versao, { campo: 'versão' });
        if (versao != null && versao !== c.peca_versao) falha(409, 'A minuta mudou enquanto você lia. Confira a versão atual antes de aprovar.');
        await query(`UPDATE contratos SET situacao = 'revisao', aprovado_em = now(), aprovado_por = $2, aprovado_versao = $3, atualizado_em = now() WHERE id = $1`, [id, u.id, c.peca_versao ?? null]);
        await registrar(id, `Aprovado${c.peca_versao ? ` (versão ${c.peca_versao} da minuta)` : ''}${c.riscos_altos ? `, com ${c.riscos_altos} ponto(s) de risco alto em aberto` : ''}`, u);
      });
      await auditar();
      return pronto();
    }
    if (acao === 'assinar') { // mandar para assinatura
      await transacao(async () => {
        const c = await travar(id, ['revisao'], 'Aprove o contrato antes de mandar para assinatura.');
        if (!c.aprovado_em) falha(409, 'Aprove o contrato antes de mandar para assinatura.');
        if (!aprovacaoValida(c)) falha(409, 'A minuta mudou depois da aprovação. Aprove a versão atual.');
        if (!(await linha(`SELECT 1 FROM contratos_signatarios WHERE contrato_id = $1 AND papel = 'parte'`, [id]))) falha(400, 'Diga quem assina: falta pelo menos uma parte.');
        if (c.peca_id) {
          const peca = await linha('SELECT conteudo FROM pecas WHERE id = $1', [c.peca_id]);
          const pend = camposPendentes(peca.conteudo);
          const colchetes = trechosEntreColchetes(peca.conteudo);
          if (pend.length) falha(409, `A minuta ainda tem ${pend.length} campo(s) sem preencher.`, { campos_pendentes: pend });
          if (colchetes.length && !booleano(corpo.ciente, false)) {
            falha(409, `A minuta ainda tem ${colchetes.length} trecho(s) entre colchetes para completar ou apagar. Ex.: ${colchetes[0]}`, { colchetes });
          }
        }
        await atualizar('contratos', id, { situacao: 'assinatura' });
        await registrar(id, 'Enviado para assinatura', u);
      });
      await auditar();
      return pronto();
    }
    if (acao === 'vigorar') {
      await transacao(async () => {
        const c = await travar(id, ['assinatura'], 'O contrato não está em assinatura.');
        const s = await linha('SELECT count(*) FILTER (WHERE assinou_em IS NULL)::int AS faltam, max(assinou_em) AS ultima FROM contratos_signatarios WHERE contrato_id = $1', [id]);
        if (s.faltam || !s.ultima) falha(409, `Falta(m) ${s.faltam} assinatura(s).`);
        const em = dia(s.ultima);
        const campos = { situacao: 'vigente', assinado_em: em, inicio: dia(c.inicio) ?? em };
        conferirDatas({ ...c, ...campos });
        await atualizar('contratos', id, campos);
        await registrar(id, `Assinado por todos em ${br(em)}: contrato vigente`, u);
        if (c.contrato_pai_id) await aplicarAditivo(id, u);
        await acertarAvisos(id, u);
      });
      await auditar();
      return pronto();
    }
    // via assinada: um documento que já está no cofre (enviado por /api/documentos)
    if (acao === 'documento') {
      const docId = inteiro(corpo.documento_id, { campo: 'documento', obrigatorio: true });
      await transacao(async () => {
        const c = await travar(id, ['assinatura', 'vigente', 'encerrado'], 'A via assinada entra depois da assinatura.');
        const d = await linha('SELECT id, cliente_id, assinado FROM documentos_arquivos WHERE id = $1', [docId]);
        if (!d) falha(400, 'Documento não encontrado.');
        if (c.cliente_id && d.cliente_id !== c.cliente_id) falha(400, 'Este documento é de outro cliente.');
        if (!d.assinado) falha(400, 'Guarde a via como documento assinado: assim ela não pode ser trocada nem apagada.');
        await atualizar('contratos', id, { documento_id: docId });
        await registrar(id, c.documento_id ? 'Via assinada trocada' : 'Via assinada guardada', u);
      });
      await auditar();
      return pronto();
    }
    if (acao === 'renovar') {
      await transacao(async () => {
        const c = await travar(id, ['vigente'], 'Só contrato vigente se renova.');
        if (c.contrato_pai_id) falha(400, 'Renove o contrato principal.');
        if (!c.fim) falha(409, 'Contrato por prazo indeterminado não precisa de renovação.');
        const fim = data(corpo.fim, { campo: 'o novo fim' }) ?? (c.renovacao_meses ? somarMeses(dia(c.fim), c.renovacao_meses) : falha(400, 'Diga até quando o contrato foi renovado.'));
        if (fim <= dia(c.fim)) falha(400, 'O novo fim precisa ser depois do atual.');
        await atualizar('contratos', id, { fim });
        await registrar(id, `Renovado: vigência de ${br(dia(c.fim))} para ${br(fim)}`, u);
        await acertarAvisos(id, u);
      });
      await auditar();
      return pronto();
    }
    if (acao === 'reajustar') {
      exigirValores(u);
      await transacao(async () => {
        const c = await travar(id, ['vigente'], 'Só contrato vigente se reajusta.');
        const em = data(corpo.data, { campo: 'a data do reajuste' }) ?? dia(c.proximo_reajuste) ?? hoje();
        // Lei 10.192/2001, art. 2º, § 1º: periodicidade inferior a um ano é nula
        const base = dia(c.ultimo_reajuste);
        if (base && em < somarMeses(base, 12)) falha(400, `O último reajuste foi em ${br(base)}: o próximo só pode valer a partir de ${br(somarMeses(base, 12))} (Lei 10.192/2001, art. 2º, § 1º).`);
        const valor = lerValor(corpo.valor_centavos) ?? falha(400, 'Informe o valor novo.');
        await atualizar('contratos', id, { valor_centavos: valor, ultimo_reajuste: em, proximo_reajuste: somarMeses(em, 12) });
        await registrar(id, `Reajuste aplicado em ${br(em)}${c.indice_reajuste ? ` (${c.indice_reajuste})` : ''}`, u);
        await acertarAvisos(id, u);
      });
      await auditar();
      return pronto();
    }
    if (acao === 'encerrar' || acao === 'cancelar') {
      const motivo = texto(corpo.motivo, { campo: 'o motivo', max: 1000, obrigatorio: true });
      await transacao(async () => {
        const fim = acao === 'encerrar';
        await travar(id, fim ? ['vigente'] : EM_ELABORACAO, fim ? 'Só contrato vigente se encerra.' : 'Contrato vigente se encerra, não se cancela.');
        const em = (fim && data(corpo.data, { campo: 'a data do encerramento' })) || hoje();
        if (em > hoje()) falha(400, 'A data do encerramento não pode ser futura.');
        await atualizar('contratos', id, { situacao: fim ? 'encerrado' : 'cancelado', encerrado_em: em, motivo_encerramento: motivo });
        await encerrarPendencias(id);
        await registrar(id, fim ? `Encerrado em ${br(em)}` : 'Cancelado', u);
      });
      await auditar();
      return pronto();
    }
    // leva o combinado para Honorários: cobrança e recebimento seguem por lá
    if (acao === 'honorarios') {
      await exigirFaturar(u);
      exigirValores(u);
      await transacao(async () => {
        const c = await travar(id, ['vigente'], 'Lance os honorários depois que o contrato estiver vigente.');
        if (c.lado !== 'escritorio' || c.tipo !== 'honorarios' || !c.cliente_id) falha(400, 'Só contrato de honorários com cliente vai para o Financeiro.');
        if (c.honorario_id) falha(409, 'Os honorários deste contrato já foram lançados.');
        if (c.modalidade === 'hora') falha(400, 'Contrato por hora é cobrado pelas horas lançadas em Horas.');
        if (!c.modalidade) falha(400, 'Preencha a forma de cobrança do contrato.');
        const parcelas = inteiro(corpo.parcelas, { campo: 'parcelas', max: 120 }) ?? 1;
        if (c.modalidade !== 'exito' && !Number(c.valor_centavos)) falha(400, 'Preencha o valor do contrato.');
        const total = Number(c.valor_centavos || 0) * (c.modalidade === 'mensal' ? parcelas : 1);
        if (total > MAX_HONORARIO) falha(400, 'O total passa do limite do lançamento em Honorários (R$ 10 milhões).');
        const h = await inserir('honorarios', { cliente_id: c.cliente_id, descricao: c.titulo, modalidade: c.modalidade === 'exito' ? 'exito' : parcelas > 1 ? 'parcelado' : 'fixo',
          valor_total_centavos: total, parcelas: c.modalidade === 'exito' ? 1 : parcelas, percentual_exito: c.valor_percentual,
          vencimento: data(corpo.vencimento, { campo: 'o primeiro vencimento', obrigatorio: c.modalidade !== 'exito' }), criado_por: u.id });
        await atualizar('contratos', id, { honorario_id: h.id });
        await registrar(id, 'Honorários lançados no Financeiro', u);
      });
      await auditar();
      return pronto(201);
    }
  }

  // itens do contrato
  if ((r = caminho.match(/^\/api\/contratos\/(clausulas|signatarios|obrigacoes)\/(\d+)(\/cumprir)?$/))) {
    const tabela = `contratos_${r[1]}`;
    const itemId = Number(r[2]);
    const item = await linha(`SELECT * FROM ${tabela} WHERE id = $1`, [itemId]);
    if (!item) falha(404, 'Item não encontrado.');
    const id = item.contrato_id;

    if (r[1] === 'obrigacoes' && r[3] && m === 'POST') {
      await transacao(async () => {
        await travar(id, ['vigente'], 'As obrigações contam a partir da vigência.');
        // concluir a tarefa aciona a regra do banco: cumpre ou abre a próxima
        const t = await linha(`SELECT id FROM tarefas WHERE contrato_obrigacao_id = $1 AND situacao = 'aberta' ORDER BY id LIMIT 1`, [itemId]);
        if (!t) falha(409, 'Esta obrigação não está em aberto.');
        await query(`UPDATE tarefas SET situacao = 'concluida', concluida_em = now() WHERE id = $1`, [t.id]);
        await registrar(id, `Cumprida: ${item.descricao} (${br(dia(item.vencimento))})`, u);
      });
      return [200, await ficha(id, u)];
    }
    if (r[3]) return null;

    if (r[1] === 'signatarios') {
      await transacao(async () => {
        const c = await travar(id, EM_ELABORACAO, 'O contrato já foi assinado.');
        if (m === 'DELETE') {
          if (item.assinou_em) falha(409, 'Quem já assinou não sai da lista.');
          if (c.situacao === 'assinatura') falha(409, 'Volte para revisão antes de mudar quem assina.');
          await query('DELETE FROM contratos_signatarios WHERE id = $1', [itemId]);
        } else if (m === 'PATCH') { // registrar (ou desfazer) a assinatura
          exigirAdvogado(u);
          if (c.situacao !== 'assinatura') falha(409, 'Mande o contrato para assinatura antes de registrar quem assinou.');
          const em = data(corpo.assinou_em, { campo: 'a data da assinatura' });
          if (em && em > hoje()) falha(400, 'A data da assinatura não pode ser futura.');
          await atualizar(tabela, itemId, { assinou_em: em });
          await registrar(id, em ? `${item.nome} assinou em ${br(em)}` : `Assinatura de ${item.nome} desfeita`, u);
        } else falha(405, 'Método não aceito.');
      });
      return [200, await ficha(id, u)];
    }
    if (r[1] === 'clausulas') {
      if (m === 'DELETE') await query('DELETE FROM contratos_clausulas WHERE id = $1', [itemId]);
      else if (m === 'PATCH') await atualizar(tabela, itemId, dadosClausula(corpo, true));
      else return null;
      return [200, await ficha(id, u)];
    }
    if (r[1] === 'obrigacoes' && m === 'DELETE') {
      await transacao(async () => {
        await travar(id);
        if (item.situacao !== 'aberta') falha(409, 'Esta obrigação já foi encerrada.');
        await query(`UPDATE tarefas SET situacao = 'cancelada' WHERE contrato_obrigacao_id = $1 AND situacao = 'aberta'`, [itemId]);
        await query(`UPDATE contratos_obrigacoes SET situacao = 'cancelada' WHERE id = $1`, [itemId]);
        await registrar(id, `Obrigação cancelada: ${item.descricao}`, u);
      });
      return [200, await ficha(id, u)];
    }
  }
  return null;
}

function dadosClausula(c, parcial) {
  const out = {};
  const tem = (k) => !parcial || c[k] !== undefined;
  if (tem('clausula')) out.clausula = texto(c.clausula, { campo: 'a cláusula', max: 200, obrigatorio: true });
  if (tem('risco')) out.risco = opcao(c.risco, ['alto', 'medio', 'baixo'], { campo: 'risco' });
  if (tem('analise')) out.analise = texto(c.analise, { campo: 'a análise', max: 5000 });
  if (tem('redacao')) out.redacao = texto(c.redacao, { campo: 'a redação proposta', max: 10000 });
  if (tem('resolvida')) out.resolvida = booleano(c.resolvida, false);
  if (!Object.keys(out).length) falha(400, 'Nada para alterar.');
  return out;
}

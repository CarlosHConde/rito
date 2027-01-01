// CRM: dois funis (empresas e pessoas), propostas, próxima ação e histórico.
// Entrada: os contatos que já chegam em "leads" (site, WhatsApp, indicação). Saída: cliente e, se quiser, o caso aberto.
// Quem vê: a equipe toda que vê Clientes (módulo "clientes" nos cargos). Valores e propostas: advogado (e o dono).
// Próxima ação: uma tarefa comum (tarefas.oportunidade_id), então o Radar, a Agenda e o sino avisam sem rotina nova.
// Sem captação nem disparo: o CRM só organiza quem procurou o escritório ou foi indicado (Provimento 205/2021 da OAB).
import { linha, linhas, query, transacao } from './db.js';
import { booleano, data, falha, inteiro, opcao, texto } from './http.js';
import { ehAdvogado, exigirAdvogado, exigirDono, exigirMembro } from './auth.js';
import { comCargo, temEspecial } from './cargos.js';
import { registrarAuditoria } from './auditoria.js';
import { hoje } from './datas.js';

export const ETAPAS = {
  pj: [
    { id: 'contato', nome: 'Primeiro contato' }, { id: 'reuniao', nome: 'Reunião' }, { id: 'diagnostico', nome: 'Diagnóstico' },
    { id: 'proposta', nome: 'Proposta enviada' }, { id: 'negociacao', nome: 'Negociação' },
  ],
  pf: [
    { id: 'contato', nome: 'Primeiro contato' }, { id: 'triagem', nome: 'Triagem' }, { id: 'documentos', nome: 'Documentos' },
    { id: 'analise', nome: 'Análise do direito' }, { id: 'contrato', nome: 'Contrato de honorários' },
  ],
};
// ao enviar a proposta, a negociação avança (nunca volta) para esta etapa
const ETAPA_DA_PROPOSTA = { pj: 'proposta', pf: 'contrato' };
export const MOTIVOS = {
  preco: 'Achou caro', concorrente: 'Fechou com outro escritório', sem_retorno: 'Parou de responder', desistiu: 'Desistiu do assunto',
  sem_direito: 'Sem direito ou inviável', conflito: 'Conflito de interesses', fora_da_area: 'Fora da nossa atuação', outro: 'Outro motivo',
};
const FUNIS = Object.keys(ETAPAS);
const MODALIDADES = ['fixo', 'mensal', 'hora', 'exito'];
const ORIGENS = ['site', 'whatsapp', 'indicacao', 'outro', 'meta_ads', 'instagram', 'cliente'];
const MAX_VALOR = 1_000_000_000_00; // R$ 1 bilhão
const DIAS_RESULTADO = 90;
const nomeEtapa = (funil, id) => ETAPAS[funil].find((e) => e.id === id)?.nome || id;
const ordemEtapa = (funil, id) => ETAPAS[funil].findIndex((e) => e.id === id);

// a próxima ação aparece na lista geral de tarefas: lá ela precisa dizer de quem é
const tituloDaTarefa = (acao, nome) => `${acao} · ${nome}`.slice(0, 200);
const acaoDoTitulo = (titulo, nome) => (titulo.endsWith(` · ${nome}`) ? titulo.slice(0, -(nome.length + 3)) : titulo);

const SELECT = `SELECT o.*, r.nome AS responsavel_nome, c.nome AS cliente_nome, k.titulo AS caso_titulo,
    t.id AS tarefa_id, t.titulo AS tarefa_titulo, t.vencimento AS tarefa_vencimento, t.responsavel_id AS tarefa_responsavel_id,
    p.versao AS proposta_versao, p.situacao AS proposta_situacao, p.validade AS proposta_validade
  FROM oportunidades o
  LEFT JOIN usuarios r ON r.id = o.responsavel_id
  LEFT JOIN clientes c ON c.id = o.cliente_id
  LEFT JOIN casos k ON k.id = o.caso_id
  LEFT JOIN LATERAL (SELECT id, titulo, vencimento, responsavel_id FROM tarefas
    WHERE oportunidade_id = o.id AND situacao = 'aberta' ORDER BY vencimento NULLS LAST, id LIMIT 1) t ON true
  LEFT JOIN LATERAL (SELECT versao, situacao, validade FROM propostas
    WHERE oportunidade_id = o.id ORDER BY versao DESC LIMIT 1) p ON true`;

// advogado vê valores, a não ser que o cargo dele tire isso; quem não vê também não grava nem mexe em proposta
export const veValores = (u) => ehAdvogado(u) && (!comCargo(u) || temEspecial(u.cargo.permissoes, 'ver_valores'));
export function exigirValores(u) {
  exigirAdvogado(u);
  if (!veValores(u)) falha(403, `Seu cargo (${u.cargo.nome}) não permite ver valores nem propostas.`);
}

const dia = (v) => (v ? String(v).slice(0, 10) : null);
const num = (v) => (v == null ? null : Number(v));

function formatar(o, u) {
  const valores = veValores(u);
  return {
    id: o.id, funil: o.funil, etapa: o.etapa, situacao: o.situacao, nome: o.nome, contato_nome: o.contato_nome, telefone: o.telefone,
    email: o.email, assunto: o.assunto, area: o.area, origem: o.origem, indicado_por: o.indicado_por, modalidade: o.modalidade,
    valor_centavos: valores ? num(o.valor_centavos) : null, observacoes: o.observacoes,
    motivo_perda: o.motivo_perda, motivo_perda_nome: o.motivo_perda ? MOTIVOS[o.motivo_perda] : null, detalhe_perda: o.detalhe_perda,
    responsavel_id: o.responsavel_id, responsavel_nome: o.responsavel_nome || null,
    lead_id: o.lead_id, cliente_id: o.cliente_id, cliente_nome: o.cliente_nome || null, caso_id: o.caso_id, caso_titulo: o.caso_titulo || null,
    etapa_desde: o.etapa_desde, encerrada_em: o.encerrada_em, criado_em: o.criado_em, atualizado_em: o.atualizado_em,
    proxima_acao: o.tarefa_id ? {
      id: o.tarefa_id, titulo: acaoDoTitulo(o.tarefa_titulo, o.nome), vencimento: dia(o.tarefa_vencimento), responsavel_id: o.tarefa_responsavel_id,
    } : null,
    proposta: o.proposta_versao ? { versao: o.proposta_versao, situacao: o.proposta_situacao, validade: dia(o.proposta_validade) } : null,
  };
}
const formatarProposta = (p) => ({
  id: p.id, versao: p.versao, descricao: p.descricao, modalidade: p.modalidade, valor_centavos: num(p.valor_centavos),
  valor_percentual: num(p.valor_percentual), validade: dia(p.validade), situacao: p.situacao, enviada_em: p.enviada_em,
  respondida_em: p.respondida_em, criado_em: p.criado_em,
});
// auditoria imutável: só ids e estados, sem nome, telefone ou texto livre (LGPD)
const resumoAuditoria = (o) => ({ oportunidade_id: o.id, funil: o.funil, etapa: o.etapa, situacao: o.situacao, cliente_id: o.cliente_id, caso_id: o.caso_id, responsavel_id: o.responsavel_id });

const buscar = async (id) => (await linha(`${SELECT} WHERE o.id = $1`, [id])) || falha(404, 'Negociação não encontrada.');
const registrar = (id, tipo, txt, u) => query(
  'INSERT INTO oportunidades_historico (oportunidade_id, tipo, texto, usuario_id) VALUES ($1, $2, $3, $4)', [id, tipo, txt, u.id]);
function exigirAberta(o) {
  if (o.situacao !== 'aberta') falha(409, 'Esta negociação já foi encerrada. Reabra para mudar.');
}
/** trava a linha e confere de novo: dois cliques ou duas pessoas ao mesmo tempo não encerram duas vezes */
async function travarAberta(id) {
  const o = await linha('SELECT * FROM oportunidades WHERE id = $1 FOR UPDATE', [id]);
  if (!o) falha(404, 'Negociação não encontrada.');
  exigirAberta(o);
  return o;
}

const valor = (v) => inteiro(v, { campo: 'o valor', min: 0, max: Number.MAX_SAFE_INTEGER });
function valorLimitado(v) {
  const n = valor(v);
  if (n != null && n > MAX_VALOR) falha(400, 'O valor passa do limite.');
  return n;
}

async function dados(c, u, parcial) {
  const out = {};
  const campo = (k, rotulo, max, obrigatorio = false) => {
    if (!parcial || c[k] !== undefined) out[k] = texto(c[k], { campo: rotulo, max, obrigatorio });
  };
  campo('nome', 'o nome', 200, true);
  campo('assunto', 'o assunto', 200, true);
  campo('contato_nome', 'a pessoa de contato', 200);
  campo('telefone', 'o telefone', 30);
  campo('email', 'o e-mail', 200);
  campo('area', 'a área', 80);
  campo('indicado_por', 'quem indicou', 200);
  campo('observacoes', 'as observações', 5000);
  if (!parcial || c.origem !== undefined) out.origem = opcao(c.origem, ORIGENS, { campo: 'origem', padrao: 'outro' });
  if (!parcial || c.responsavel_id !== undefined) {
    const id = inteiro(c.responsavel_id, { campo: 'responsável' });
    out.responsavel_id = await exigirMembro(parcial ? id : id ?? u.id, u.conta_id);
  }
  // valor: quem não vê também não grava (o formulário dela manda o campo vazio e apagaria o que o advogado pôs)
  if (veValores(u)) {
    if (!parcial || c.modalidade !== undefined) out.modalidade = opcao(c.modalidade, MODALIDADES, { campo: 'modalidade', padrao: 'fixo' });
    if (!parcial || c.valor_centavos !== undefined) out.valor_centavos = valorLimitado(c.valor_centavos);
  }
  return out;
}

async function inserir(tabela, campos) {
  const k = Object.keys(campos);
  return linha(`INSERT INTO ${tabela} (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, k.map((x) => campos[x]));
}

// define, troca ou conclui a próxima ação (dentro de uma transação)
async function proximaAcao(o, c, u) {
  const atual = await linha(`SELECT id FROM tarefas WHERE oportunidade_id = $1 AND situacao = 'aberta' ORDER BY vencimento NULLS LAST, id LIMIT 1`, [o.id]);
  const acao = texto(c.titulo, { campo: 'a próxima ação', max: 120 });
  const venc = data(c.vencimento, { campo: 'a data da próxima ação', obrigatorio: !!acao });
  const concluir = booleano(c.concluir_atual, false);
  if (!acao && !concluir) falha(400, 'Diga qual é a próxima ação e a data.');
  if (concluir) {
    if (!atual) falha(409, 'Não há próxima ação aberta para concluir.');
    const t = await linha(`UPDATE tarefas SET situacao = 'concluida', concluida_em = now() WHERE id = $1 RETURNING titulo`, [atual.id]);
    await registrar(o.id, 'acao', `Feito: ${acaoDoTitulo(t.titulo, o.nome)}`, u);
  }
  if (!acao) return;
  const resp = await exigirMembro(inteiro(c.responsavel_id, { campo: 'responsável' }) ?? o.responsavel_id ?? u.id, u.conta_id);
  const titulo = tituloDaTarefa(acao, o.nome);
  if (atual && !concluir) {
    await query('UPDATE tarefas SET titulo = $2, vencimento = $3, responsavel_id = $4 WHERE id = $1', [atual.id, titulo, venc, resp]);
  } else {
    await inserir('tarefas', { titulo, vencimento: venc, responsavel_id: resp, cliente_id: o.cliente_id, criado_por: u.id, oportunidade_id: o.id });
  }
}

const soDigitos = (t) => String(t || '').replace(/\D/g, '');
/** clientes com o mesmo telefone (últimos 8 dígitos) ou e-mail: evita cadastrar a mesma pessoa duas vezes */
async function clientesParecidos(o) {
  const fone = soDigitos(o.telefone).slice(-8);
  const email = (o.email || '').trim().toLowerCase();
  if (fone.length < 8 && !email) return [];
  return linhas(`SELECT id, nome, tipo_pessoa, ativo FROM clientes
    WHERE ($1 <> '' AND right(regexp_replace(coalesce(telefone, ''), '\\D', '', 'g'), 8) = $1) OR ($2 <> '' AND lower(email) = $2)
    ORDER BY ativo DESC, id LIMIT 5`, [fone.length === 8 ? fone : '', email]);
}

async function quadro(u, params) {
  const funil = opcao(params.get('funil'), FUNIS, { campo: 'funil', padrao: 'pj' });
  const situacao = opcao(params.get('situacao'), ['aberta', 'ganha', 'perdida'], { campo: 'situação', padrao: 'aberta' });
  const vals = [funil, situacao];
  const where = ['o.funil = $1', 'o.situacao = $2'];
  if (params.get('responsavel') === 'eu') { vals.push(u.id); where.push(`o.responsavel_id = $${vals.length}`); }
  const ordem = situacao === 'aberta' ? 't.vencimento NULLS FIRST, o.etapa_desde' : 'o.encerrada_em DESC';
  const oportunidades = (await linhas(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${ordem} LIMIT 500`, vals)).map((o) => formatar(o, u));

  const hojeIso = hoje();
  const contagem = Object.fromEntries(FUNIS.map((f) => [f, 0]));
  for (const x of await linhas(`SELECT funil, count(*)::int AS n FROM oportunidades WHERE situacao = 'aberta' GROUP BY funil`)) contagem[x.funil] = x.n;
  const r = await linha(`SELECT
      count(*) FILTER (WHERE o.situacao = 'aberta')::int AS abertas,
      count(*) FILTER (WHERE o.situacao = 'aberta' AND t.id IS NULL)::int AS sem_acao,
      count(*) FILTER (WHERE o.situacao = 'aberta' AND t.vencimento < $2::date)::int AS atrasadas,
      coalesce(sum(o.valor_centavos) FILTER (WHERE o.situacao = 'aberta' AND o.modalidade IN ('fixo', 'exito')), 0) AS valor_centavos,
      coalesce(sum(o.valor_centavos) FILTER (WHERE o.situacao = 'aberta' AND o.modalidade = 'mensal'), 0) AS valor_mensal_centavos,
      count(*) FILTER (WHERE o.situacao = 'ganha' AND o.encerrada_em > now() - $3 * interval '1 day')::int AS ganhas,
      count(*) FILTER (WHERE o.situacao = 'perdida' AND o.encerrada_em > now() - $3 * interval '1 day')::int AS perdidas
    FROM oportunidades o
    LEFT JOIN LATERAL (SELECT id, vencimento FROM tarefas WHERE oportunidade_id = o.id AND situacao = 'aberta' ORDER BY vencimento NULLS LAST, id LIMIT 1) t ON true
    WHERE o.funil = $1`, [funil, hojeIso, DIAS_RESULTADO]);
  const motivos = await linhas(`SELECT motivo_perda AS id, count(*)::int AS total FROM oportunidades
    WHERE funil = $1 AND situacao = 'perdida' AND encerrada_em > now() - $2 * interval '1 day' GROUP BY 1 ORDER BY 2 DESC`, [funil, DIAS_RESULTADO]);
  const valores = veValores(u);
  const encerradas = r.ganhas + r.perdidas;

  // quem chegou e ainda não está em negociação aberta (nos dois funis: é a equipe que diz se é empresa ou pessoa)
  const contatos = await linhas(`SELECT l.id, l.nome, l.telefone, l.email, l.mensagem, l.origem, l.area, l.resumo, l.urgente, l.ultima_entrada_em
    FROM leads l WHERE l.situacao IN ('novo', 'em_atendimento')
      AND NOT EXISTS (SELECT 1 FROM oportunidades o WHERE o.lead_id = l.id AND o.situacao = 'aberta')
    ORDER BY l.urgente DESC, l.ultima_entrada_em DESC LIMIT 50`);

  return {
    funil, etapas: ETAPAS[funil], motivos: Object.entries(MOTIVOS).map(([id, nome]) => ({ id, nome })), contagem, oportunidades, ve_valores: valores,
    resumo: {
      abertas: r.abertas, sem_acao: r.sem_acao, atrasadas: r.atrasadas,
      valor_centavos: valores ? Number(r.valor_centavos) : null, valor_mensal_centavos: valores ? Number(r.valor_mensal_centavos) : null,
      dias: DIAS_RESULTADO, ganhas: r.ganhas, perdidas: r.perdidas, conversao: encerradas ? Math.round((r.ganhas / encerradas) * 100) : null,
      motivos: motivos.map((m) => ({ ...m, nome: MOTIVOS[m.id] })),
    },
    contatos,
  };
}

async function ficha(id, u) {
  const o = formatar(await buscar(id), u);
  const historico = await linhas(`SELECT h.id, h.tipo, h.texto, h.criado_em, us.nome AS usuario_nome
    FROM oportunidades_historico h LEFT JOIN usuarios us ON us.id = h.usuario_id WHERE h.oportunidade_id = $1 ORDER BY h.id DESC LIMIT 200`, [id]);
  const propostas = veValores(u)
    ? (await linhas('SELECT * FROM propostas WHERE oportunidade_id = $1 ORDER BY versao DESC', [id])).map(formatarProposta) : [];
  return { oportunidade: o, propostas, historico, etapas: ETAPAS[o.funil], ve_valores: veValores(u) };
}

export async function rotasCrm(req, caminho, corpo, u, params) {
  if (!caminho.startsWith('/api/crm')) return null;
  const m = req.method;
  let r;

  if (caminho === '/api/crm' && m === 'GET') return [200, await quadro(u, params)];

  if (caminho === '/api/crm/oportunidades' && m === 'POST') {
    const funil = opcao(corpo.funil, FUNIS, { campo: 'funil' }) || falha(400, 'Diga o funil: empresas (pj) ou pessoas (pf).');
    const leadId = inteiro(corpo.lead_id, { campo: 'contato' });
    const clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' });
    const lead = leadId ? await linha('SELECT * FROM leads WHERE id = $1', [leadId]) : null;
    if (leadId && !lead) falha(400, 'Contato não encontrado.');
    const cliente = clienteId ? await linha('SELECT * FROM clientes WHERE id = $1', [clienteId]) : null;
    if (clienteId && !cliente) falha(400, 'Cliente não encontrado.');
    // o que não veio do formulário sai do contato ou do cadastro do cliente
    const base = cliente || lead || {};
    const campos = await dados({
      ...corpo, nome: corpo.nome ?? base.nome ?? undefined, telefone: corpo.telefone ?? base.telefone, email: corpo.email ?? base.email,
      origem: corpo.origem ?? lead?.origem ?? (cliente ? 'cliente' : undefined),
    }, u, false);
    let id;
    try {
      id = await transacao(async () => {
        const o = await inserir('oportunidades', { ...campos, funil, lead_id: lead?.id ?? null, cliente_id: cliente?.id ?? lead?.cliente_id ?? null, criado_por: u.id });
        await registrar(o.id, 'criada', lead ? 'Negociação aberta a partir de um contato recebido' : 'Negociação aberta', u);
        if (lead) {
          await query(`UPDATE leads SET situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END,
            responsavel_id = COALESCE(responsavel_id, $2) WHERE id = $1`, [lead.id, o.responsavel_id]);
        }
        if (corpo.proxima_acao && typeof corpo.proxima_acao === 'object') await proximaAcao(o, corpo.proxima_acao, u);
        return o.id;
      });
    } catch (e) {
      if (e.code === '23505') falha(409, 'Este contato já tem uma negociação aberta.');
      throw e;
    }
    const o = await buscar(id);
    await registrarAuditoria({ usuario: u, acao: 'crm.criar', entidade: 'oportunidade', entidadeId: id, depois: resumoAuditoria(o), req });
    return [201, { oportunidade: formatar(o, u) }];
  }

  if ((r = caminho.match(/^\/api\/crm\/oportunidades\/(\d+)$/))) {
    const id = Number(r[1]);
    if (m === 'GET') return [200, await ficha(id, u)];
    if (m === 'PATCH') {
      const campos = await dados(corpo, u, true);
      const funil = opcao(corpo.funil, FUNIS, { campo: 'funil' });
      if (!Object.keys(campos).length && !funil) falha(400, 'Nada para alterar.');
      await transacao(async () => {
        const antes = await travarAberta(id);
        // entrou no funil errado (empresa como pessoa): recomeça na primeira etapa do outro
        if (funil && funil !== antes.funil) {
          Object.assign(campos, { funil, etapa: 'contato', etapa_desde: new Date().toISOString() });
          await registrar(id, 'etapa', `Passou para o funil de ${funil === 'pj' ? 'empresas' : 'pessoas'}`, u);
        }
        const k = Object.keys(campos);
        if (!k.length) return;
        await query(`UPDATE oportunidades SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, atualizado_em = now() WHERE id = $1`, [id, ...k.map((x) => campos[x])]);
        // mudou o nome: a tarefa da próxima ação acompanha
        if (campos.nome && campos.nome !== antes.nome) {
          for (const t of await linhas(`SELECT id, titulo FROM tarefas WHERE oportunidade_id = $1 AND situacao = 'aberta'`, [id])) {
            await query('UPDATE tarefas SET titulo = $2 WHERE id = $1', [t.id, tituloDaTarefa(acaoDoTitulo(t.titulo, antes.nome), campos.nome)]);
          }
        }
      });
      return [200, await ficha(id, u)];
    }
    // apagar de vez: pedido do titular que nunca virou cliente (LGPD). Quem virou cliente usa a anonimização da ficha dele.
    if (m === 'DELETE') {
      exigirDono(u);
      const o = await buscar(id);
      if (o.cliente_id) falha(409, 'Esta negociação é de um cliente. Use a anonimização (LGPD) na ficha do cliente.');
      await transacao(async () => {
        await query('DELETE FROM oportunidades WHERE id = $1', [id]);
        if (o.lead_id) {
          await query(`UPDATE leads SET nome = 'Contato apagado', telefone = NULL, email = NULL, mensagem = '[apagado a pedido]', respostas = NULL, resumo = NULL,
            situacao = 'arquivado', funil = 'perdido' WHERE id = $1 AND cliente_id IS NULL`, [o.lead_id]);
        }
        await registrarAuditoria({ usuario: u, acao: 'crm.apagar', entidade: 'oportunidade', entidadeId: id, antes: resumoAuditoria(o), req, obrigatoria: true });
      });
      return [200, { id, apagada: true }];
    }
  }

  if ((r = caminho.match(/^\/api\/crm\/oportunidades\/(\d+)\/(etapa|proxima-acao|nota|propostas|ganhar|perder|reabrir)$/)) && m === 'POST') {
    const id = Number(r[1]);

    if (r[2] === 'etapa') {
      await transacao(async () => {
        const o = await travarAberta(id);
        const etapa = opcao(corpo.etapa, ETAPAS[o.funil].map((e) => e.id), { campo: 'etapa' }) || falha(400, 'Diga a etapa.');
        if (etapa === o.etapa) return;
        await query('UPDATE oportunidades SET etapa = $2, etapa_desde = now(), atualizado_em = now() WHERE id = $1', [id, etapa]);
        await registrar(id, 'etapa', `${nomeEtapa(o.funil, o.etapa)} → ${nomeEtapa(o.funil, etapa)}`, u);
      });
      return [200, await ficha(id, u)];
    }

    if (r[2] === 'proxima-acao') {
      await transacao(async () => proximaAcao(await travarAberta(id), corpo, u));
      return [200, await ficha(id, u)];
    }

    if (r[2] === 'nota') {
      await buscar(id);
      await registrar(id, 'nota', texto(corpo.texto, { campo: 'a anotação', max: 2000, obrigatorio: true }), u);
      return [201, await ficha(id, u)];
    }

    if (r[2] === 'propostas') {
      exigirValores(u);
      const p = dadosProposta(corpo);
      await transacao(async () => {
        await travarAberta(id);
        const { v } = await linha('SELECT coalesce(max(versao), 0) + 1 AS v FROM propostas WHERE oportunidade_id = $1', [id]);
        await inserir('propostas', { ...p, oportunidade_id: id, versao: v, criado_por: u.id });
        await registrar(id, 'proposta', `Proposta ${v} em rascunho`, u);
      });
      return [201, await ficha(id, u)];
    }

    if (r[2] === 'ganhar') {
      exigirAdvogado(u);
      const abrirCaso = booleano(corpo.abrir_caso, false);
      const res = await transacao(async () => {
        const o = await travarAberta(id);
        const lead = o.lead_id ? await linha('SELECT id, cliente_id FROM leads WHERE id = $1', [o.lead_id]) : null;
        let clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' }) ?? o.cliente_id ?? lead?.cliente_id ?? null;
        if (clienteId) {
          if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
        } else {
          const parecidos = booleano(corpo.cliente_novo, false) ? [] : await clientesParecidos(o);
          if (parecidos.length) falha(409, 'Já existe cliente com este telefone ou e-mail. Escolha o cadastro ou confirme que é outra pessoa.', { clientes_parecidos: parecidos });
          const c = await inserir('clientes', { nome: o.nome, tipo_pessoa: o.funil === 'pj' ? 'PJ' : 'PF', telefone: o.telefone, email: o.email,
            observacoes: o.contato_nome ? `Contato: ${o.contato_nome}` : null, responsavel_id: o.responsavel_id ?? u.id });
          clienteId = c.id;
        }
        let casoId = o.caso_id;
        if (abrirCaso && !casoId) {
          casoId = (await inserir('casos', { cliente_id: clienteId, titulo: o.assunto, area: o.area, responsavel_id: o.responsavel_id ?? u.id, aberto_em: hoje(), criado_por: u.id })).id;
        }
        await query(`UPDATE oportunidades SET situacao = 'ganha', encerrada_em = now(), cliente_id = $2, caso_id = $3, atualizado_em = now() WHERE id = $1`, [id, clienteId, casoId]);
        await query('UPDATE tarefas SET cliente_id = $2 WHERE oportunidade_id = $1 AND cliente_id IS NULL', [id, clienteId]);
        if (lead) {
          await query(`UPDATE leads SET situacao = 'virou_cliente', funil = 'cliente', cliente_id = $2, ultima_resposta_em = COALESCE(ultima_resposta_em, now()) WHERE id = $1`, [lead.id, clienteId]);
        }
        await registrar(id, 'ganha', abrirCaso ? 'Contratou: cliente cadastrado e caso aberto' : 'Contratou: cliente cadastrado', u);
        return { cliente_id: clienteId, caso_id: casoId };
      });
      await registrarAuditoria({ usuario: u, acao: 'crm.ganhar', entidade: 'oportunidade', entidadeId: id, depois: resumoAuditoria(await buscar(id)), req });
      return [200, { ...(await ficha(id, u)), ...res }];
    }

    if (r[2] === 'perder') {
      const motivo = opcao(corpo.motivo, Object.keys(MOTIVOS), { campo: 'motivo' }) || falha(400, 'Diga o motivo: é ele que mostra onde o escritório perde.');
      const detalhe = texto(corpo.detalhe, { campo: 'o detalhe', max: 1000 });
      await transacao(async () => {
        const o = await travarAberta(id);
        await query(`UPDATE oportunidades SET situacao = 'perdida', motivo_perda = $2, detalhe_perda = $3, encerrada_em = now(), atualizado_em = now() WHERE id = $1`, [id, motivo, detalhe]);
        await query(`UPDATE tarefas SET situacao = 'cancelada' WHERE oportunidade_id = $1 AND situacao = 'aberta'`, [id]);
        if (o.lead_id) await query(`UPDATE leads SET situacao = 'arquivado', funil = 'perdido' WHERE id = $1 AND cliente_id IS NULL`, [o.lead_id]);
        await registrar(id, 'perdida', `Não contratou: ${MOTIVOS[motivo]}`, u);
      });
      await registrarAuditoria({ usuario: u, acao: 'crm.perder', entidade: 'oportunidade', entidadeId: id, depois: { ...resumoAuditoria(await buscar(id)), motivo }, req });
      return [200, await ficha(id, u)];
    }

    if (r[2] === 'reabrir') {
      try {
        await transacao(async () => {
          const o = await linha('SELECT * FROM oportunidades WHERE id = $1 FOR UPDATE', [id]);
          if (!o) falha(404, 'Negociação não encontrada.');
          if (o.situacao === 'aberta') falha(409, 'Esta negociação já está aberta.');
          await query(`UPDATE oportunidades SET situacao = 'aberta', encerrada_em = NULL, motivo_perda = NULL, detalhe_perda = NULL, etapa_desde = now(), atualizado_em = now() WHERE id = $1`, [id]);
          if (o.lead_id) await query(`UPDATE leads SET situacao = 'em_atendimento', funil = 'equipe' WHERE id = $1 AND situacao = 'arquivado'`, [o.lead_id]);
          await registrar(id, 'reaberta', 'Negociação reaberta', u);
        });
      } catch (e) {
        if (e.code === '23505') falha(409, 'Este contato já tem outra negociação aberta.');
        throw e;
      }
      return [200, await ficha(id, u)];
    }
  }

  // proposta: editar o rascunho, enviar, aceitar ou recusar
  if ((r = caminho.match(/^\/api\/crm\/propostas\/(\d+)$/)) && m === 'PATCH') {
    exigirValores(u);
    const id = Number(r[1]);
    const ref = await linha('SELECT oportunidade_id FROM propostas WHERE id = $1', [id]);
    if (!ref) falha(404, 'Proposta não encontrada.');
    const nova = opcao(corpo.situacao, ['enviada', 'aceita', 'recusada'], { campo: 'situação' });
    await transacao(async () => {
      const o = await travarAberta(ref.oportunidade_id);
      const p = await linha('SELECT * FROM propostas WHERE id = $1 FOR UPDATE', [id]);
      if (!nova) {
        if (p.situacao !== 'rascunho') falha(409, 'Proposta enviada não se altera: crie uma nova versão.');
        const d = dadosProposta(corpo);
        const k = Object.keys(d);
        await query(`UPDATE propostas SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')} WHERE id = $1`, [id, ...k.map((x) => d[x])]);
        return;
      }
      if (nova === 'enviada') {
        if (p.situacao !== 'rascunho') falha(409, 'Esta proposta já foi enviada.');
        if (p.validade && dia(p.validade) < hoje()) falha(400, 'A validade da proposta já passou. Ajuste a data antes de enviar.');
        await query(`UPDATE propostas SET situacao = 'substituida' WHERE oportunidade_id = $1 AND situacao = 'enviada'`, [o.id]);
        await query(`UPDATE propostas SET situacao = 'enviada', enviada_em = now() WHERE id = $1`, [id]);
        const alvo = ETAPA_DA_PROPOSTA[o.funil];
        const avanca = ordemEtapa(o.funil, o.etapa) < ordemEtapa(o.funil, alvo);
        await query(`UPDATE oportunidades SET modalidade = $2, valor_centavos = COALESCE($3, valor_centavos), etapa = $4,
          etapa_desde = CASE WHEN $5 THEN now() ELSE etapa_desde END, atualizado_em = now() WHERE id = $1`, [o.id, p.modalidade, p.valor_centavos, avanca ? alvo : o.etapa, avanca]);
        await registrar(o.id, 'proposta', `Proposta ${p.versao} enviada`, u);
        if (avanca) await registrar(o.id, 'etapa', `${nomeEtapa(o.funil, o.etapa)} → ${nomeEtapa(o.funil, alvo)}`, u);
        return;
      }
      if (p.situacao !== 'enviada') falha(409, 'Só dá para aceitar ou recusar uma proposta enviada.');
      await query('UPDATE propostas SET situacao = $2, respondida_em = now() WHERE id = $1', [id, nova]);
      await registrar(o.id, 'proposta', `Proposta ${p.versao} ${nova}`, u);
    });
    return [200, await ficha(ref.oportunidade_id, u)];
  }
  return null;
}

function dadosProposta(c) {
  const modalidade = opcao(c.modalidade, MODALIDADES, { campo: 'modalidade', padrao: 'fixo' });
  const valorCentavos = valorLimitado(c.valor_centavos);
  let pct = null;
  if (c.valor_percentual !== undefined && c.valor_percentual !== null && c.valor_percentual !== '') {
    pct = Number(c.valor_percentual);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) falha(400, 'O percentual precisa ficar entre 0 e 100.');
    if (modalidade !== 'exito') falha(400, 'Percentual só vale para honorários de êxito.');
  }
  if (valorCentavos == null && pct == null) falha(400, 'Informe o valor da proposta (ou o percentual, no êxito).');
  return {
    descricao: texto(c.descricao, { campo: 'o que está incluído', max: 5000, obrigatorio: true }),
    modalidade, valor_centavos: valorCentavos, valor_percentual: pct, validade: data(c.validade, { campo: 'a validade' }),
  };
}

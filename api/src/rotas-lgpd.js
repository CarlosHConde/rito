// LGPD (Issue #30): exportar dados completos de um cliente e anonimizar/excluir a pedido, com auditoria.
// Em escritórios de advocacia há dever legal de guarda de autos e registros fiscais, então a exclusão
// anonimiza os dados pessoais de identificação/contato e desativa o cadastro, preservando a integridade processual.
import { linha, linhas, query, transacao } from './db.js';
import { booleano, falha } from './http.js';
import { exigirDono } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { caminhoArquivo } from './wa-midia.js';
import fs from 'node:fs/promises';

export async function rotasLgpd(req, caminho, corpo, u) {
  let r;

  if ((r = caminho.match(/^\/api\/clientes\/(\d+)\/exportar$/)) && req.method === 'GET') {
    exigirDono(u);
    const id = Number(r[1]);
    const cliente = await linha('SELECT * FROM clientes WHERE id = $1', [id]);
    if (!cliente) falha(404, 'Cliente não encontrado.');
    const processos = await linhas(
      `SELECT p.id, p.numero_cnj, p.tribunal, p.classe, pc.polo, p.arquivado_em
       FROM processo_clientes pc JOIN processos p ON p.id = pc.processo_id WHERE pc.cliente_id = $1`,
      [id],
    );
    const prazos = await linhas(
      `SELECT id, descricao, vencimento, situacao, cumprido_em FROM prazos WHERE cliente_id = $1 ORDER BY vencimento`,
      [id],
    );
    const documentos_pendentes = await linhas(
      `SELECT id, descricao, ate, situacao, pedido_em, recebido_em FROM documentos_pendentes WHERE cliente_id = $1`,
      [id],
    );
    const documentos_arquivos = await linhas(
      `SELECT id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, assinado, documento_pai_id, criado_em
       FROM documentos_arquivos WHERE cliente_id = $1 ORDER BY criado_em`,
      [id],
    );
    const honorarios = u.papel === 'dono'
      ? await linhas(`SELECT id, descricao, modalidade, valor_total_centavos, situacao, vencimento, criado_em FROM honorarios WHERE cliente_id = $1`, [id])
      : [];
    const conversas_whatsapp = await linhas(
      `SELECT id, numero, nome, ultima_entrada_em, ultima_saida_em, criado_em
       FROM wa_conversas
       WHERE cliente_id = $1 OR lead_id IN (SELECT id FROM leads WHERE cliente_id = $1)
       ORDER BY criado_em`,
      [id],
    );
    const leads = await linhas(
      `SELECT id, nome, telefone, email, mensagem, origem, campanha_nome, anuncio_nome, respostas, consentiu_em, politica_versao, criado_em
       FROM leads WHERE cliente_id = $1 OR wa_contato_id IN (SELECT id FROM wa_conversas WHERE cliente_id = $1) ORDER BY criado_em`,
      [id],
    );
    const termos_monitorados = await linhas(
      `SELECT id, termo, ativo, ultima_data, criado_em FROM termos_monitorados WHERE cliente_id = $1 ORDER BY criado_em`,
      [id],
    );

    // contratos do titular. Estratégia do escritório (análise de risco, redação proposta) é trabalho interno e não sai daqui.
    const contratos = await linhas(
      `SELECT k.id, k.lado, k.tipo, k.titulo, k.objeto, k.situacao, k.contraparte_nome, k.contraparte_documento, k.modalidade, k.valor_centavos, k.valor_percentual,
         k.inicio, k.fim, k.renovacao, k.aviso_previo_dias, k.indice_reajuste, k.proximo_reajuste, k.assinado_em, k.encerrado_em, k.criado_em,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('nome', s.nome, 'email', s.email, 'papel', s.papel, 'assinou_em', s.assinou_em) ORDER BY s.id), '[]'::jsonb)
          FROM contratos_signatarios s WHERE s.contrato_id = k.id) AS signatarios,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('descricao', o.descricao, 'vencimento', o.vencimento, 'recorrencia', o.recorrencia, 'situacao', o.situacao) ORDER BY o.id), '[]'::jsonb)
          FROM contratos_obrigacoes o WHERE o.contrato_id = k.id) AS obrigacoes
       FROM contratos k WHERE k.cliente_id = $1 ORDER BY k.criado_em`,
      [id],
    );

    // negociações do CRM (o valor e a proposta são do titular também; histórico interno, só as datas e os fatos)
    const negociacoes = await linhas(
      `SELECT o.id, o.funil, o.etapa, o.situacao, o.nome, o.contato_nome, o.telefone, o.email, o.assunto, o.area, o.origem, o.indicado_por, o.modalidade,
         o.valor_centavos, o.observacoes, o.motivo_perda, o.detalhe_perda, o.criado_em, o.encerrada_em,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('versao', p.versao, 'descricao', p.descricao, 'modalidade', p.modalidade, 'valor_centavos', p.valor_centavos,
            'valor_percentual', p.valor_percentual, 'validade', p.validade, 'situacao', p.situacao, 'enviada_em', p.enviada_em) ORDER BY p.versao), '[]'::jsonb)
          FROM propostas p WHERE p.oportunidade_id = o.id) AS propostas,
         (SELECT coalesce(jsonb_agg(jsonb_build_object('tipo', h.tipo, 'texto', h.texto, 'em', h.criado_em) ORDER BY h.id), '[]'::jsonb)
          FROM oportunidades_historico h WHERE h.oportunidade_id = o.id) AS historico
       FROM oportunidades o WHERE o.cliente_id = $1 OR o.lead_id IN (SELECT id FROM leads WHERE cliente_id = $1) ORDER BY o.criado_em`,
      [id],
    );

    const pacote = {
      exportado_em: new Date().toISOString(),
      base_legal: 'LGPD art. 18 — portabilidade e acesso aos dados do titular',
      cliente,
      processos,
      prazos,
      documentos_pendentes,
      documentos_arquivos,
      honorarios,
      conversas_whatsapp,
      leads,
      negociacoes,
      contratos,
      termos_monitorados,
    };
    await registrarAuditoria({
      usuario: u,
      acao: 'lgpd.exportar_cliente',
      entidade: 'cliente',
      entidadeId: id,
      depois: { processos: processos.length, documentos: documentos_arquivos.length, conversas: conversas_whatsapp.length },
      req,
      obrigatoria: true,
    });
    return [200, pacote];
  }

  if ((r = caminho.match(/^\/api\/clientes\/(\d+)\/anonimizar$/)) && req.method === 'POST') {
    exigirDono(u);
    if (!booleano(corpo.confirmar, false)) falha(400, 'Confirme a anonimização enviando { "confirmar": true }.');
    const id = Number(r[1]);
    const antes = await linha('SELECT id, nome, tipo_pessoa, cpf_cnpj, telefone, email, endereco, ativo FROM clientes WHERE id = $1', [id]);
    if (!antes) falha(404, 'Cliente não encontrado.');
    const novoNome = `Titular anonimizado #${id}`;
    const { depois, resumo, midias } = await transacao(async () => {
      const cli = await linha(
        `UPDATE clientes
         SET nome = $2, cpf_cnpj = NULL, telefone = NULL, email = NULL, endereco = NULL,
             observacoes = 'Dados pessoais anonimizados a pedido do titular (LGPD art. 18). Registros processuais mantidos por dever legal de guarda.',
             whatsapp_autorizado = false, whatsapp_autorizado_em = NULL, ativo = false, atualizado_em = now()
         WHERE id = $1
         RETURNING id, nome, tipo_pessoa, ativo`,
        [id, novoNome],
      );
      const convs = await linhas(
        `SELECT id FROM wa_conversas
         WHERE cliente_id = $1 OR lead_id IN (SELECT id FROM leads WHERE cliente_id = $1)`,
        [id],
      );
      const convIds = convs.map((c) => c.id);
      // leads do cliente e os que vieram pelas conversas dele (WhatsApp, Instagram, anúncio: ligados só pela conversa)
      const leadsUpd = await query(
        `UPDATE leads SET nome = $2, telefone = NULL, email = NULL, mensagem = '[anonimizado LGPD]', respostas = NULL
         WHERE cliente_id = $1 OR wa_contato_id = ANY($3::int[]) OR id IN (SELECT lead_id FROM wa_conversas WHERE id = ANY($3::int[]))`,
        [id, novoNome, convIds],
      );
      // CRM: some quem é e o que foi anotado; ficam o funil, a etapa e o resultado (números do escritório)
      const negIds = (await linhas(
        `UPDATE oportunidades SET nome = $2, contato_nome = NULL, telefone = NULL, email = NULL, indicado_por = NULL, observacoes = NULL, detalhe_perda = NULL, atualizado_em = now()
         WHERE cliente_id = $1 OR lead_id IN (SELECT id FROM leads WHERE cliente_id = $1 OR wa_contato_id = ANY($3::int[])) RETURNING id`,
        [id, novoNome, convIds],
      )).map((x) => x.id);
      if (negIds.length) {
        await query(`UPDATE oportunidades_historico SET texto = '[anonimizado LGPD]' WHERE tipo IN ('nota', 'acao') AND oportunidade_id = ANY($1::int[])`, [negIds]);
        await query(`UPDATE propostas SET descricao = '[anonimizado LGPD]' WHERE oportunidade_id = ANY($1::int[])`, [negIds]);
        await query(`UPDATE tarefas SET titulo = '[anonimizado LGPD]', descricao = NULL WHERE oportunidade_id = ANY($1::int[])`, [negIds]);
      }
      // contrato assinado fica guardado (prova e dever legal); o que nunca foi assinado perde o conteúdo
      const contratosAnon = (await linhas(
        `UPDATE contratos SET titulo = '[anonimizado LGPD]', objeto = NULL, contraparte_nome = NULL, contraparte_documento = NULL, observacoes = NULL,
           motivo_encerramento = CASE WHEN motivo_encerramento IS NULL THEN NULL ELSE '[anonimizado LGPD]' END, atualizado_em = now()
         WHERE cliente_id = $1 AND assinado_em IS NULL RETURNING id`, [id])).map((x) => x.id);
      if (contratosAnon.length) {
        await query('DELETE FROM contratos_signatarios WHERE contrato_id = ANY($1::int[])', [contratosAnon]);
        await query(`UPDATE contratos_clausulas SET analise = NULL, redacao = NULL WHERE contrato_id = ANY($1::int[])`, [contratosAnon]);
        await query(`UPDATE contratos_obrigacoes SET descricao = '[anonimizado LGPD]' WHERE contrato_id = ANY($1::int[])`, [contratosAnon]);
        await query(`UPDATE contratos_historico SET texto = '[anonimizado LGPD]' WHERE contrato_id = ANY($1::int[])`, [contratosAnon]);
      }
      let msgsAnon = 0;
      let midiasApagadas = [];
      if (convIds.length) {
        await query(
          `UPDATE wa_conversas
           SET jid = 'anon-' || id || '@lgpd.invalid', numero = NULL, nome = $2, ia_pausada = true, aguardando_equipe_desde = NULL
           WHERE id = ANY($1::int[])`,
          [convIds, novoNome],
        );
        const mUpd = await query(
          `UPDATE wa_mensagens SET texto = '[anonimizado LGPD]' WHERE conversa_id = ANY($1::int[])`,
          [convIds],
        );
        msgsAnon = mUpd.rowCount || 0;
        await query(`UPDATE wa_notas_internas SET texto = '[anonimizado LGPD]' WHERE conversa_id = ANY($1::int[])`, [convIds]);
        // fotos, áudios e documentos trocados na conversa: as linhas saem aqui; os arquivos, depois do commit
        midiasApagadas = (await linhas('DELETE FROM wa_midias WHERE conversa_id = ANY($1::int[]) RETURNING caminho', [convIds])).map((x) => x.caminho);
      }
      const termosUpd = await query(
        `UPDATE termos_monitorados SET termo = '[anonimizado LGPD #' || id || ']', ativo = false WHERE cliente_id = $1`,
        [id],
      );
      const consultasUpd = antes.nome
        ? await query(
          `UPDATE consultas_registro SET termo = '[anonimizado LGPD]' WHERE tipo = 'parte' AND lower(termo) = lower($1)`,
          [antes.nome],
        )
        : { rowCount: 0 };
      await registrarAuditoria({
        usuario: u,
        acao: 'lgpd.anonimizar_cliente',
        entidade: 'cliente',
        entidadeId: id,
        antes: { cliente_id: antes.id, tipo_pessoa: antes.tipo_pessoa, ativo: antes.ativo },
        depois: {
          cliente_id: cli.id,
          ativo: cli.ativo,
          leads: leadsUpd.rowCount || 0,
          negociacoes: negIds.length,
          contratos_nao_assinados: contratosAnon.length,
          conversas_whatsapp: convIds.length,
          mensagens_whatsapp: msgsAnon,
          termos_monitorados: termosUpd.rowCount || 0,
          consultas_registro: consultasUpd.rowCount || 0,
        },
        req,
        obrigatoria: true,
      });
      return {
        depois: cli,
        midias: midiasApagadas,
        resumo: {
          leads: leadsUpd.rowCount || 0,
          negociacoes: negIds.length,
          contratos_nao_assinados: contratosAnon.length,
          conversas_whatsapp: convIds.length,
          mensagens_whatsapp: msgsAnon,
          midias_whatsapp: midiasApagadas.length,
          termos_monitorados: termosUpd.rowCount || 0,
          consultas_registro: consultasUpd.rowCount || 0,
        },
      };
    });
    // arquivo da mídia é por conteúdo (sha256): só apaga do disco se nenhuma outra conversa do escritório usa o mesmo
    for (const c of new Set(midias)) {
      if (await linha('SELECT 1 FROM wa_midias WHERE caminho = $1 LIMIT 1', [c])) continue;
      try { await fs.unlink(caminhoArquivo(c)); } catch (e) { if (e.code !== 'ENOENT') console.error('[lgpd] mídia não apagada:', e.message); }
    }
    return [200, {
      cliente: depois,
      anonimizados: resumo,
      mensagem: 'Dados cadastrais, leads, negociações do CRM, contratos não assinados, conversas/mensagens de WhatsApp, termos monitorados e consultas do titular anonimizados (LGPD).',
      retidos_por_dever_legal: 'Autos/processos, contratos assinados, arquivos assinados no cofre e lançamentos fiscais permanecem retidos por dever legal de guarda e sigilo da advocacia.',
    }];
  }

  return null;
}

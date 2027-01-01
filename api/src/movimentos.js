// Movimentações vindas do DataJud: impressão digital (para nunca gravar duas vezes), relevância e prazo sugerido.
// A relevância olha o NOME da movimentação (Tabela Processual Unificada do CNJ) e, na audiência, o complemento.
// O prazo sugerido é só uma sugestão editável: quem decide o prazo é o advogado.
import crypto from 'node:crypto';

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// impressão digital estável de uma movimentação
export function impressao(m) {
  const comp = (m.complementos || []).map((c) => `${c.codigo}:${c.valor}:${c.nome}`).sort();
  return crypto.createHash('sha256').update(JSON.stringify([m.grau || '', m.data_hora, m.codigo ?? null, m.nome, comp])).digest('hex');
}

// grupos de interesse (pela ordem: o primeiro que bater define o tipo)
const GRUPOS = [
  { tipo: 'transito', re: /transito em julgado/ },
  { tipo: 'sentenca', re: /^(sentenca|julgamento|procedencia|improcedencia|extincao|homologacao)/ },
  { tipo: 'acordao', re: /acordao/ },
  { tipo: 'decisao', re: /^(decisao|concessao|nao concessao|deferimento|indeferimento|antecipacao de tutela|liminar)/ },
  { tipo: 'citacao', re: /citacao/ },
  { tipo: 'intimacao', re: /intimacao|notificacao|publicacao|disponibilizacao no diario/ },
  { tipo: 'despacho', re: /^despacho/ },
  { tipo: 'audiencia', re: /^audiencia/ },
  { tipo: 'decurso', re: /decurso de prazo/ },
  { tipo: 'baixa', re: /^(baixa definitiva|arquivamento definitivo)/ },
];

export function classificar(m) {
  const nome = semAcento(m.nome);
  for (const g of GRUPOS) {
    if (!g.re.test(nome)) continue;
    if (g.tipo === 'audiencia') {
      // só interessa audiência marcada ou remarcada (realizada/cancelada não exige ação)
      const comp = (m.complementos || []).map((c) => semAcento(c.nome)).join(' ');
      if (!/designada|redesignada/.test(comp)) return { relevante: false, tipo: null };
    }
    return { relevante: true, tipo: g.tipo };
  }
  return { relevante: false, tipo: null };
}

// Prazo geral: sem prazo na lei nem fixado pelo juiz, a parte tem 5 dias (CPC, art. 218, § 3º), contados em dias úteis
// (art. 219, que trata da contagem, não da quantidade). É o padrão de todo ato sem regra própria aqui: se o ato ou a lei
// der mais tempo (ex.: 15 dias para contrarrazões), o advogado aumenta; sugerir a mais poderia custar o prazo.
export function prazoGeral(descricao, { segmento, extra = '' } = {}) {
  const sub = segmento === 5 ? ' (CLT, art. 769: CPC aplicado de forma subsidiária)' : '';
  return { dias: 5, dias_uteis: true, descricao,
    base: `CPC, art. 218, § 3º: 5 dias quando não há prazo fixado${sub}${extra}. Confira o ato: a lei ou o juiz pode ter fixado outro prazo, ou pode ser só aviso de audiência ou de data.` };
}

// Prazo sugerido para a movimentação. segmento = J do número CNJ; grau = 'JE' nos juizados especiais.
export function sugerirPrazo(m, { segmento, grau } = {}) {
  const { tipo } = classificar(m);
  if (!['intimacao', 'citacao', 'sentenca', 'acordao', 'decisao', 'despacho'].includes(tipo)) return null;
  const juizado = grau === 'JE'; // DataJud: JE = juizado especial (1º grau)
  const cincoDias = (descricao, extra = '') => prazoGeral(descricao, { segmento, extra });
  if (segmento === 5) {
    // Justiça do Trabalho: 8 dias só para recorrer; notificação/intimação costuma ser aviso de audiência ou ato simples
    if (['sentenca', 'acordao', 'decisao'].includes(tipo)) {
      return { dias: 8, dias_uteis: true, descricao: `Recurso (${m.nome})`, base: 'CLT, art. 775 e art. 895/897: 8 dias para recorrer' };
    }
    return cincoDias(`Manifestação (${m.nome})`);
  }
  if (tipo === 'despacho') return cincoDias('Manifestação sobre o despacho');
  if (juizado && tipo === 'sentenca') {
    return { dias: 10, dias_uteis: true, descricao: 'Recurso inominado', base: 'Lei 9.099/1995, art. 42: 10 dias' };
  }
  if (juizado && tipo === 'decisao') {
    return cincoDias('Manifestação sobre a decisão', ' (no juizado especial, decisão interlocutória em regra não tem agravo)');
  }
  if (tipo === 'citacao') {
    return { dias: 15, dias_uteis: true, descricao: 'Contestação', base: 'CPC, art. 335: 15 dias (conferir se há audiência de conciliação)' };
  }
  if (tipo === 'sentenca') return { dias: 15, dias_uteis: true, descricao: 'Apelação', base: 'CPC, art. 1.003, § 5º: 15 dias' };
  if (tipo === 'decisao') return { dias: 15, dias_uteis: true, descricao: 'Agravo de instrumento (se cabível)', base: 'CPC, art. 1.003, § 5º: 15 dias' };
  if (tipo === 'acordao') {
    return { dias: 15, dias_uteis: true, descricao: `Recurso (${m.nome})`, base: 'CPC, art. 1.003, § 5º: 15 dias para recorrer; embargos de declaração, 5 dias (art. 1.023)' };
  }
  return cincoDias(`Manifestação (${m.nome})`); // intimação sem prazo próprio
}

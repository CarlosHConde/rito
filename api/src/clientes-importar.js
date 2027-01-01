// Importar clientes de uma planilha (CSV: no Excel ou no Google Planilhas, "Salvar como CSV").
//   POST /api/clientes/importar { texto, so_previa }   com so_previa, só mostra o que aconteceria
// Uma linha com erro não impede as outras: a resposta diz a linha e o motivo. CPF/CNPJ já cadastrado é pulado, nunca
// sobrescrito. Mesmo nome sem documento entra, com aviso. Autorização de WhatsApp não vem de planilha: é por cliente.
import { linhas, query, transacao } from './db.js';
import { ErroHttp, booleano, falha } from './http.js';
import { registrarAuditoria } from './auditoria.js';

const MAX_LINHAS = 2000;
const MAX_TEXTO = 900_000;
const limpar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const COLUNAS = {
  nome: ['nome', 'cliente', 'nomecompleto', 'razaosocial', 'nomerazaosocial', 'nomedocliente', 'empresa'],
  cpf_cnpj: ['cpf', 'cnpj', 'cpfcnpj', 'cnpjcpf', 'documento', 'cpfoucnpj'],
  telefone: ['telefone', 'celular', 'whatsapp', 'fone', 'telefonecelular', 'contato', 'tel'],
  email: ['email', 'correio', 'correioeletronico'],
  endereco: ['endereco', 'enderecocompleto', 'logradouro'],
  observacoes: ['observacoes', 'observacao', 'obs', 'anotacoes', 'notas'],
  tipo_pessoa: ['tipo', 'tipopessoa', 'tipodepessoa', 'pfpj', 'pessoa'],
};

/** CSV com aspas, quebra de linha dentro da célula e separador ; , ou tabulação (descoberto pelo cabeçalho) */
export function lerCsv(texto) {
  const t = texto.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cab = t.slice(0, t.indexOf('\n') === -1 ? t.length : t.indexOf('\n'));
  const sep = [';', '\t', ','].map((s) => [s, cab.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const out = [];
  let linha = [], cel = '', aspas = false, numero = 1, comeco = 1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '\n') numero++;
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') { cel += '"'; i++; } else if (c === '"') aspas = false; else cel += c;
    } else if (c === '"' && !cel.trim()) { aspas = true; cel = ''; }
    else if (c === sep) { linha.push(cel.trim()); cel = ''; }
    else if (c === '\n') { linha.push(cel.trim()); out.push({ linha: comeco, celulas: linha }); linha = []; cel = ''; comeco = numero; }
    else cel += c;
  }
  if (aspas) falha(400, 'A planilha tem aspas abertas e não fechadas. Salve de novo como CSV.');
  if (cel.trim() || linha.length) { linha.push(cel.trim()); out.push({ linha: comeco, celulas: linha }); }
  return out.filter((l) => l.celulas.some(Boolean));
}

export async function importarClientes(req, corpo, u, { lerCliente }) {
  if (typeof corpo.texto !== 'string' || !corpo.texto.trim()) falha(400, 'Envie o conteúdo da planilha em CSV.');
  if (corpo.texto.length > MAX_TEXTO) falha(413, 'Planilha grande demais. Divida em partes de até 2.000 clientes.');
  const [cab, ...dados] = lerCsv(corpo.texto);
  const mapa = {};
  const ignoradas = [];
  (cab?.celulas || []).forEach((titulo, i) => {
    const campo = Object.keys(COLUNAS).find((k) => COLUNAS[k].includes(limpar(titulo)));
    if (campo && mapa[campo] === undefined) mapa[campo] = i; else if (titulo) ignoradas.push(titulo.slice(0, 60));
  });
  if (mapa.nome === undefined) falha(400, 'Não achei a coluna "Nome". A primeira linha da planilha precisa ter os títulos das colunas.');
  if (!dados.length) falha(400, 'A planilha só tem o cabeçalho.');
  if (dados.length > MAX_LINHAS) falha(400, `A planilha tem ${dados.length} linhas. O limite é ${MAX_LINHAS} por vez.`);

  const existentes = await linhas('SELECT cpf_cnpj, lower(nome) AS nome FROM clientes');
  const docs = new Set(existentes.map((c) => c.cpf_cnpj).filter(Boolean));
  const nomes = new Set(existentes.map((c) => c.nome));
  const entrar = [], pulados = [], erros = [], avisos = [];
  for (const { linha: n, celulas } of dados) {
    const v = Object.fromEntries(Object.entries(mapa).map(([k, i]) => [k, celulas[i] || undefined]));
    const doc = String(v.cpf_cnpj || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const tipoDito = limpar(v.tipo_pessoa);
    const tipo = /^(pj|juridica|pessoajuridica|empresa)$/.test(tipoDito) || (!/^(pf|fisica|pessoafisica)$/.test(tipoDito) && doc.length > 11) ? 'PJ' : 'PF';
    try {
      // o Excel come o zero da esquerda do CPF e do CNPJ: completa só quando o resultado é um número válido (lerCliente confere)
      const completo = doc && /^\d+$/.test(doc) ? doc.padStart(tipo === 'PJ' ? 14 : 11, '0') : doc;
      const c = await lerCliente({ nome: v.nome, tipo_pessoa: tipo, cpf_cnpj: completo || undefined, telefone: v.telefone, email: v.email, endereco: v.endereco, observacoes: v.observacoes, responsavel_id: u.id });
      if (c.cpf_cnpj && docs.has(c.cpf_cnpj)) { pulados.push({ linha: n, nome: c.nome, motivo: 'CPF/CNPJ já cadastrado' }); continue; }
      if (nomes.has(c.nome.toLowerCase())) avisos.push({ linha: n, nome: c.nome, motivo: 'já existe cliente com este nome' });
      if (c.cpf_cnpj) docs.add(c.cpf_cnpj);
      nomes.add(c.nome.toLowerCase());
      entrar.push(c);
    } catch (e) {
      if (!(e instanceof ErroHttp)) throw e;
      erros.push({ linha: n, nome: String(v.nome || '').slice(0, 200) || null, motivo: e.message });
    }
  }
  const previa = { total: dados.length, entram: entrar.length, pulados, erros, avisos, colunas: Object.keys(mapa), ignoradas, amostra: entrar.slice(0, 5).map(({ nome, tipo_pessoa, telefone, email }) => ({ nome, tipo_pessoa, telefone, email })) };
  if (booleano(corpo.so_previa, false)) return [200, { ...previa, gravado: false }];
  if (!entrar.length) falha(400, 'Nenhum cliente novo para importar.', previa);
  await transacao(async () => {
    for (const c of entrar) {
      const k = Object.keys(c);
      await query(`INSERT INTO clientes (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')})`, k.map((x) => c[x]));
    }
    await registrarAuditoria({ usuario: u, acao: 'cliente.importar', entidade: 'cliente', depois: { total: dados.length, importados: entrar.length, pulados: pulados.length, erros: erros.length }, req });
  });
  return [201, { ...previa, gravado: true }];
}

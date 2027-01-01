// Importar clientes de uma planilha CSV: escolhe o arquivo, confere a prévia e só então grava.
import { useState } from 'react';
import { AlertTriangle, Check, FileUp } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { usoApi, type LinhaPlanilha, type PreviaImportacao } from '../lib/api-uso';
import { Botao, Modal, baixarCsv } from '../ui/kit';

const COLUNA: Record<string, string> = { nome: 'Nome', cpf_cnpj: 'CPF/CNPJ', telefone: 'Telefone', email: 'E-mail', endereco: 'Endereço', observacoes: 'Observações', tipo_pessoa: 'Tipo' };

/** o Excel brasileiro salva CSV em Windows-1252; o Google Planilhas, em UTF-8 */
async function lerArquivo(a: File): Promise<string> {
  const b = await a.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
function Lista({ titulo, itens }: { titulo: string; itens: LinhaPlanilha[] }) {
  if (!itens.length) return null;
  return <details><summary className="cursor-pointer text-[13.5px]">{titulo} ({itens.length})</summary>
    <ul className="mt-1.5 text-[13px] k-suave max-h-40 overflow-y-auto">{itens.map((i) => <li key={i.linha}>Linha {i.linha}{i.nome ? `, ${i.nome}` : ''}: {i.motivo}</li>)}</ul></details>;
}

export function ImportarClientes({ onFechar, onImportado }: { onFechar: () => void; onImportado: (n: number) => void }) {
  const [texto, setTexto] = useState('');
  const [nome, setNome] = useState('');
  const [p, setP] = useState<PreviaImportacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function escolher(a: File) {
    setErro(null); setP(null); setOcupado(true); setNome(a.name);
    try {
      if (/\.xlsx?$/i.test(a.name)) throw new ErroApi('Este é um arquivo do Excel. Abra, use "Salvar como" e escolha CSV.', 400);
      const t = await lerArquivo(a);
      setTexto(t); setP(await usoApi.importarClientes(t, true));
    } catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível ler o arquivo.'); } finally { setOcupado(false); }
  }
  async function gravar() {
    setOcupado(true); setErro(null);
    try { onImportado((await usoApi.importarClientes(texto, false)).entram); } catch (e) { setErro(e instanceof ErroApi ? e.message : 'Não foi possível importar.'); setOcupado(false); }
  }
  return (
    <Modal titulo="Importar clientes" sub="Planilha em CSV, com os títulos das colunas na primeira linha. Só o nome é obrigatório." onFechar={onFechar} largura={620}>
      <div className="k-form">
        <div className="flex gap-2 flex-wrap">
          <label className="sl-btn-escuro cursor-pointer"><FileUp className="w-4 h-4" /> {p || nome ? 'Trocar arquivo' : 'Escolher arquivo'}<input type="file" accept=".csv,.txt,text/csv" className="sr-only" disabled={ocupado} onChange={(e) => { const a = e.target.files?.[0]; if (a) void escolher(a); e.target.value = ''; }} /></label>
          <Botao onClick={() => baixarCsv('modelo-clientes.csv', ['Nome', 'CPF/CNPJ', 'Telefone', 'E-mail', 'Endereço', 'Observações'], [['Cliente de exemplo', '', '(62) 90000-0000', 'cliente@exemplo.com', '', '']])}>Baixar modelo</Botao>
        </div>
        {nome && <p className="text-[13px] k-suave">{nome}</p>}
        {erro && <p className="k-modal-erro" role="alert">{erro}</p>}
        {p && <div className="space-y-2.5">
          <div className="k-aviso" data-tom={p.entram ? 'ok' : 'urgente'}>{p.entram ? <Check className="w-4 h-4 mt-0.5 shrink-0" /> : <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />}<span>{p.entram} de {p.total} {p.total === 1 ? 'linha entra' : 'linhas entram'} como cliente novo.</span></div>
          <p className="text-[13.5px]">Colunas lidas: {p.colunas.map((c) => COLUNA[c] || c).join(', ')}.{p.ignoradas.length > 0 && <span className="k-suave"> Ficaram de fora: {p.ignoradas.join(', ')}.</span>}</p>
          {p.amostra.length > 0 && <ul className="text-[13.5px]">{p.amostra.map((a, i) => <li key={i}>{a.nome} <span className="k-suave">{[a.tipo_pessoa === 'PJ' ? 'empresa' : 'pessoa', a.telefone, a.email].filter(Boolean).join(' · ')}</span></li>)}{p.entram > p.amostra.length && <li className="k-suave">e mais {p.entram - p.amostra.length}</li>}</ul>}
          <Lista titulo="Com erro, não entram" itens={p.erros} /><Lista titulo="Já cadastrados, não mudam" itens={p.pulados} /><Lista titulo="Nome repetido, entram mesmo assim" itens={p.avisos} />
        </div>}
        <div className="k-modal-rodape"><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro disabled={ocupado || !p?.entram} onClick={() => void gravar()}>{ocupado ? 'Aguarde…' : p?.entram ? `Importar ${p.entram}` : 'Importar'}</Botao></div>
      </div>
    </Modal>
  );
}

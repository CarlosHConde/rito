// Roteiro de conferência de contratos: o que olhar em cada cláusula antes de aprovar.
// Lista adaptada de "contratos-playbook", de Nei Maciel (MIT, ver CREDITOS.md), com itens próprios para propriedade
// intelectual e para o contrato de honorários. É apoio: quem classifica o risco é o advogado.

const GERAL = [
  ['Objeto e entregas', 'O que será feito, prazo e critério objetivo de aceitação. Escopo aberto vira discussão.'],
  ['Limite de responsabilidade', 'Há teto? Vale para os dois lados? Dolo, sigilo e dados pessoais ficam fora do teto?'],
  ['Multa por descumprimento e por saída', 'Vale para os dois lados? É proporcional ao que falta cumprir?'],
  ['Renovação e aviso prévio', 'Renova sozinho? Com quanta antecedência é preciso avisar? Preencha os campos de vigência para o aviso funcionar.'],
  ['Reajuste', 'Índice definido e data-base. Periodicidade menor que um ano é nula (Lei 10.192/2001, art. 2º, § 1º).'],
  ['Rescisão sem motivo', 'Os dois lados podem sair? Com que aviso e o que acontece com o que está em andamento?'],
  ['Exclusividade e não concorrência', 'Tem prazo, território e contrapartida? Sem limite, pede negociação.'],
  ['Confidencialidade', 'É recíproca? Quanto dura depois do fim? Traz as exceções usuais (informação pública, ordem judicial)?'],
  ['Dados pessoais (LGPD)', 'Quem decide e quem só trata os dados? Como avisar um incidente?'],
  ['Cessão e subcontratação', 'A outra parte pode passar o contrato adiante sem concordância?'],
  ['Foro ou arbitragem', 'O custo é compatível com o valor do contrato e com o domicílio das partes?'],
];
const PROPRIEDADE = [
  ['Titularidade dos resultados', 'De quem é o que for criado? O que já existia antes fica separado e só licenciado?'],
  ['Partilha de ganhos', 'Percentual, base de cálculo, prestação de contas e direito de auditar.'],
  ['Averbação ou registro no INPI', 'O contrato precisa valer contra terceiros? Conferir a LPI (Lei 9.279/1996), arts. 62, 140 e 211.'],
];
const HONORARIOS = [
  ['Serviço contratado e limites', 'Quais atos e instâncias estão incluídos e o que é cobrado à parte.'],
  ['Forma de pagamento', 'Valor, vencimento e reajuste. Sem previsão, aplica-se a divisão em terços (Lei 8.906/1994, art. 22, § 3º).'],
  ['Êxito', 'Base de cálculo, momento do pagamento e limite. Somado à sucumbência, não pode passar da vantagem do cliente (Código de Ética da OAB, art. 50).'],
  ['Sucumbência', 'Deixar claro que pertence ao advogado e se há compensação com o contratado.'],
  ['Custas e despesas', 'Quem adianta, como presta contas e qual valor pede autorização.'],
  ['Fim do contrato', 'O que é devido na revogação do mandato, na renúncia e no acordo direto do cliente.'],
  ['Dados pessoais e sigilo', 'Finalidade do tratamento, guarda dos documentos e canal de contato.'],
];

const DE_PROPRIEDADE = ['licenciamento', 'transferencia_tecnologia', 'cessao', 'parceria_pdi'];
export function roteiroDe(tipo) {
  const lista = tipo === 'honorarios' ? HONORARIOS : DE_PROPRIEDADE.includes(tipo) ? [...PROPRIEDADE, ...GERAL] : GERAL;
  return lista.map(([clausula, orientacao]) => ({ clausula, orientacao }));
}

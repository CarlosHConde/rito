-- CRM: dois funis (empresas = pj, pessoas = pf), propostas, próxima ação e histórico.
-- O contato que chega (site, WhatsApp, indicação) continua em "leads", a porta de entrada. Quando vira uma negociação
-- de verdade, nasce uma oportunidade. É outra tabela porque o mesmo cliente pode ter várias (registro de marca hoje,
-- contrato mensal depois) e porque nem toda negociação começa por um contato novo.
-- Próxima ação = uma tarefa comum ligada à oportunidade: aparece no Radar, na Agenda e nas notificações sem outra rotina.

CREATE TABLE oportunidades (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  funil           text NOT NULL CHECK (funil IN ('pj', 'pf')),
  etapa           text NOT NULL DEFAULT 'contato',
  situacao        text NOT NULL DEFAULT 'aberta' CHECK (situacao IN ('aberta', 'ganha', 'perdida')),
  nome            text NOT NULL CHECK (length(nome) BETWEEN 1 AND 200),       -- a empresa (pj) ou a pessoa (pf)
  contato_nome    text,                                                       -- com quem se fala na empresa
  telefone        text,
  email           text,
  assunto         text NOT NULL CHECK (length(assunto) BETWEEN 1 AND 200),    -- o serviço: "Registro de marca"
  area            text,
  origem          text NOT NULL DEFAULT 'outro' CHECK (origem IN ('site', 'whatsapp', 'indicacao', 'outro', 'meta_ads', 'instagram', 'cliente')),
  indicado_por    text,
  modalidade      text NOT NULL DEFAULT 'fixo' CHECK (modalidade IN ('fixo', 'mensal', 'hora', 'exito')),
  valor_centavos  bigint CHECK (valor_centavos IS NULL OR valor_centavos >= 0), -- estimado; em "mensal", o valor de um mês
  observacoes     text,
  motivo_perda    text CHECK (motivo_perda IS NULL OR motivo_perda IN ('preco', 'concorrente', 'sem_retorno', 'desistiu', 'sem_direito', 'conflito', 'fora_da_area', 'outro')),
  detalhe_perda   text,
  responsavel_id  integer,
  lead_id         integer,
  cliente_id      integer,
  caso_id         integer,
  etapa_desde     timestamptz NOT NULL DEFAULT now(),
  encerrada_em    timestamptz,
  criado_por      integer,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  atualizado_em   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  -- cada funil tem as suas etapas
  CHECK ((funil = 'pj' AND etapa IN ('contato', 'reuniao', 'diagnostico', 'proposta', 'negociacao'))
      OR (funil = 'pf' AND etapa IN ('contato', 'triagem', 'documentos', 'analise', 'contrato'))),
  CHECK ((situacao = 'perdida') = (motivo_perda IS NOT NULL)),
  CHECK ((situacao = 'aberta') = (encerrada_em IS NULL)),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, lead_id) REFERENCES leads (conta_id, id) ON DELETE SET NULL (lead_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE SET NULL (caso_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX oportunidades_quadro ON oportunidades (conta_id, funil, situacao, etapa);
CREATE INDEX oportunidades_cliente ON oportunidades (conta_id, cliente_id) WHERE cliente_id IS NOT NULL;
-- um contato só pode ter uma negociação aberta por vez (dois cliques não criam duas)
CREATE UNIQUE INDEX oportunidades_lead_aberta ON oportunidades (conta_id, lead_id) WHERE lead_id IS NOT NULL AND situacao = 'aberta';

CREATE TABLE propostas (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  oportunidade_id   integer NOT NULL,
  versao            integer NOT NULL CHECK (versao > 0),
  descricao         text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 5000),
  modalidade        text NOT NULL CHECK (modalidade IN ('fixo', 'mensal', 'hora', 'exito')),
  valor_centavos    bigint CHECK (valor_centavos IS NULL OR valor_centavos >= 0),
  valor_percentual  numeric(5,2) CHECK (valor_percentual IS NULL OR (valor_percentual > 0 AND valor_percentual <= 100)), -- êxito
  validade          date,
  situacao          text NOT NULL DEFAULT 'rascunho' CHECK (situacao IN ('rascunho', 'enviada', 'aceita', 'recusada', 'substituida')),
  enviada_em        timestamptz,
  respondida_em     timestamptz,
  criado_por        integer,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  UNIQUE (conta_id, oportunidade_id, versao),
  CHECK (valor_centavos IS NOT NULL OR valor_percentual IS NOT NULL),
  FOREIGN KEY (conta_id, oportunidade_id) REFERENCES oportunidades (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);

-- o que aconteceu na negociação, para quem assumir depois. Sem valores no texto (quem não vê valores lê o histórico).
CREATE TABLE oportunidades_historico (
  id                serial PRIMARY KEY,
  conta_id          integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  oportunidade_id   integer NOT NULL,
  tipo              text NOT NULL CHECK (tipo IN ('criada', 'etapa', 'acao', 'proposta', 'ganha', 'perdida', 'reaberta', 'nota')),
  texto             text NOT NULL,
  usuario_id        integer,
  criado_em         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, oportunidade_id) REFERENCES oportunidades (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX oportunidades_historico_linha ON oportunidades_historico (conta_id, oportunidade_id, id DESC);

ALTER TABLE tarefas ADD COLUMN oportunidade_id integer;
ALTER TABLE tarefas ADD CONSTRAINT tarefas_oportunidade_fk
  FOREIGN KEY (conta_id, oportunidade_id) REFERENCES oportunidades (conta_id, id) ON DELETE CASCADE;
CREATE INDEX tarefas_por_oportunidade ON tarefas (conta_id, oportunidade_id) WHERE oportunidade_id IS NOT NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['oportunidades', 'propostas', 'oportunidades_historico'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

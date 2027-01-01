-- CLM: o ciclo de vida do contrato, da minuta ao encerramento. Serve ao contrato do próprio escritório (honorários,
-- fornecedores) e ao contrato do cliente que o escritório cuida (licença, sigilo, prestação de serviços...).
-- Reaproveita o que já existe: a minuta é uma peça (editor com versões), a via assinada é um documento do cofre
-- (imutável) e todo aviso é uma tarefa comum (Radar, Agenda e sino), sem rotina nova.

CREATE TABLE contratos (
  id                   serial PRIMARY KEY,
  conta_id             integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  lado                 text NOT NULL CHECK (lado IN ('escritorio', 'cliente')), -- quem é a parte: o escritório ou o cliente dele
  tipo                 text NOT NULL CHECK (tipo IN ('honorarios', 'prestacao_servicos', 'confidencialidade', 'licenciamento', 'transferencia_tecnologia',
                         'cessao', 'parceria_pdi', 'societario', 'locacao', 'compra_venda', 'trabalho', 'outro')),
  titulo               text NOT NULL CHECK (length(titulo) BETWEEN 1 AND 200),
  objeto               text,
  contrato_pai_id      integer,            -- preenchido = é aditivo deste contrato
  cliente_id           integer,
  contraparte_nome     text,
  contraparte_documento text,
  caso_id              integer,
  oportunidade_id      integer,            -- a negociação do CRM que virou este contrato
  peca_id              integer,            -- a minuta
  documento_id         integer,            -- a via assinada
  situacao             text NOT NULL DEFAULT 'minuta' CHECK (situacao IN ('minuta', 'revisao', 'assinatura', 'vigente', 'encerrado', 'cancelado')),
  modalidade           text CHECK (modalidade IN ('fixo', 'mensal', 'hora', 'exito')),
  valor_centavos       bigint CHECK (valor_centavos IS NULL OR valor_centavos >= 0),
  valor_percentual     numeric(5,2) CHECK (valor_percentual IS NULL OR (valor_percentual > 0 AND valor_percentual <= 100)),
  -- vigência
  inicio               date,
  fim                  date,               -- vazio = prazo indeterminado
  renovacao            text NOT NULL DEFAULT 'expressa' CHECK (renovacao IN ('expressa', 'automatica')),
  renovacao_meses      integer CHECK (renovacao_meses BETWEEN 1 AND 240),
  aviso_previo_dias    integer CHECK (aviso_previo_dias BETWEEN 0 AND 730), -- antecedência para dizer que não renova
  indice_reajuste      text,
  proximo_reajuste     date,
  ultimo_reajuste      date,
  -- aprovação interna: vale para a versão da minuta que foi lida
  aprovado_em          timestamptz,
  aprovado_por         integer,
  aprovado_versao      integer,
  assinado_em          date,
  encerrado_em         date,
  motivo_encerramento  text,
  observacoes          text,
  responsavel_id       integer,
  honorario_id         integer,            -- o lançamento feito no Financeiro a partir deste contrato
  criado_por           integer,
  criado_em            timestamptz NOT NULL DEFAULT now(),
  atualizado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conta_id, id),
  CHECK (fim IS NULL OR inicio IS NULL OR fim >= inicio),
  CHECK (contrato_pai_id IS NULL OR contrato_pai_id <> id),
  CHECK (situacao NOT IN ('vigente', 'encerrado') OR assinado_em IS NOT NULL),
  FOREIGN KEY (conta_id, contrato_pai_id) REFERENCES contratos (conta_id, id) ON DELETE SET NULL (contrato_pai_id),
  FOREIGN KEY (conta_id, cliente_id) REFERENCES clientes (conta_id, id) ON DELETE SET NULL (cliente_id),
  FOREIGN KEY (conta_id, caso_id) REFERENCES casos (conta_id, id) ON DELETE SET NULL (caso_id),
  FOREIGN KEY (conta_id, oportunidade_id) REFERENCES oportunidades (conta_id, id) ON DELETE SET NULL (oportunidade_id),
  FOREIGN KEY (conta_id, peca_id) REFERENCES pecas (conta_id, id) ON DELETE SET NULL (peca_id),
  FOREIGN KEY (conta_id, documento_id) REFERENCES documentos_arquivos (conta_id, id) ON DELETE SET NULL (documento_id),
  FOREIGN KEY (conta_id, honorario_id) REFERENCES honorarios (conta_id, id) ON DELETE SET NULL (honorario_id),
  FOREIGN KEY (conta_id, aprovado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (aprovado_por),
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id),
  FOREIGN KEY (conta_id, criado_por) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (criado_por)
);
CREATE INDEX contratos_lista ON contratos (conta_id, situacao, fim);
CREATE INDEX contratos_cliente ON contratos (conta_id, cliente_id) WHERE cliente_id IS NOT NULL;
CREATE INDEX contratos_pai ON contratos (conta_id, contrato_pai_id) WHERE contrato_pai_id IS NOT NULL;

-- quem assina (o Rito registra; a assinatura acontece no gov.br, no certificado ou na plataforma que o escritório usar)
CREATE TABLE contratos_signatarios (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  contrato_id   integer NOT NULL,
  nome          text NOT NULL CHECK (length(nome) BETWEEN 1 AND 200),
  email         text,
  papel         text NOT NULL DEFAULT 'parte' CHECK (papel IN ('parte', 'testemunha', 'interveniente')),
  assinou_em    date,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, contrato_id) REFERENCES contratos (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX contratos_signatarios_contrato ON contratos_signatarios (conta_id, contrato_id);

-- matriz de risco: cláusula por cláusula, o que preocupa e a redação que o escritório propõe
CREATE TABLE contratos_clausulas (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  contrato_id   integer NOT NULL,
  clausula      text NOT NULL CHECK (length(clausula) BETWEEN 1 AND 200),
  orientacao    text,                       -- o que conferir (vem do roteiro)
  risco         text CHECK (risco IN ('alto', 'medio', 'baixo')), -- vazio = ainda não conferida
  analise       text,
  redacao       text,
  resolvida     boolean NOT NULL DEFAULT false,
  ordem         integer NOT NULL DEFAULT 0,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, contrato_id) REFERENCES contratos (conta_id, id) ON DELETE CASCADE
);
CREATE INDEX contratos_clausulas_contrato ON contratos_clausulas (conta_id, contrato_id, ordem, id);

-- o que cada parte tem de cumprir depois de assinado
CREATE TABLE contratos_obrigacoes (
  id              serial PRIMARY KEY,
  conta_id        integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  contrato_id     integer NOT NULL,
  descricao       text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 160),
  quem            text NOT NULL DEFAULT 'nos' CHECK (quem IN ('nos', 'contraparte')), -- nós = o escritório ou o cliente dele
  recorrencia     text NOT NULL DEFAULT 'unica' CHECK (recorrencia IN ('unica', 'mensal', 'trimestral', 'semestral', 'anual')),
  primeira        date NOT NULL,            -- as próximas datas contam daqui (31/01 vira 28/02 e volta a 31/03)
  vencimento      date NOT NULL,            -- a da vez
  ciclo           integer NOT NULL DEFAULT 0,
  situacao        text NOT NULL DEFAULT 'aberta' CHECK (situacao IN ('aberta', 'cumprida', 'cancelada')),
  responsavel_id  integer,
  UNIQUE (conta_id, id),
  FOREIGN KEY (conta_id, contrato_id) REFERENCES contratos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, responsavel_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (responsavel_id)
);
CREATE INDEX contratos_obrigacoes_contrato ON contratos_obrigacoes (conta_id, contrato_id, vencimento);

-- sem valores no texto: quem não vê valores lê o histórico
CREATE TABLE contratos_historico (
  id            serial PRIMARY KEY,
  conta_id      integer NOT NULL DEFAULT conta_atual() REFERENCES contas(id) ON DELETE CASCADE,
  contrato_id   integer NOT NULL,
  texto         text NOT NULL,
  nota          boolean NOT NULL DEFAULT false,
  usuario_id    integer,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (conta_id, contrato_id) REFERENCES contratos (conta_id, id) ON DELETE CASCADE,
  FOREIGN KEY (conta_id, usuario_id) REFERENCES usuarios (conta_id, id) ON DELETE SET NULL (usuario_id)
);
CREATE INDEX contratos_historico_linha ON contratos_historico (conta_id, contrato_id, id DESC);

-- avisos do contrato (fim da vigência, reajuste) e obrigações são tarefas comuns
ALTER TABLE tarefas ADD COLUMN contrato_id integer;
ALTER TABLE tarefas ADD COLUMN contrato_aviso text CHECK (contrato_aviso IN ('vigencia', 'reajuste', 'obrigacao'));
ALTER TABLE tarefas ADD COLUMN contrato_obrigacao_id integer;
ALTER TABLE tarefas ADD CONSTRAINT tarefas_contrato_fk
  FOREIGN KEY (conta_id, contrato_id) REFERENCES contratos (conta_id, id) ON DELETE CASCADE;
ALTER TABLE tarefas ADD CONSTRAINT tarefas_contrato_obrigacao_fk
  FOREIGN KEY (conta_id, contrato_obrigacao_id) REFERENCES contratos_obrigacoes (conta_id, id) ON DELETE CASCADE;
CREATE INDEX tarefas_por_contrato ON tarefas (conta_id, contrato_id) WHERE contrato_id IS NOT NULL;

-- concluir a tarefa (na Agenda, no Radar ou no contrato) cumpre a obrigação; a recorrente já abre a próxima
CREATE OR REPLACE FUNCTION contrato_obrigacao_avanca() RETURNS trigger AS $$
DECLARE
  o contratos_obrigacoes%ROWTYPE;
  ate date;
  proxima date;
BEGIN
  SELECT * INTO o FROM contratos_obrigacoes WHERE id = NEW.contrato_obrigacao_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF NEW.situacao = 'aberta' THEN -- reabriu a tarefa: a obrigação única volta a ficar em aberto
    IF o.situacao = 'cumprida' THEN UPDATE contratos_obrigacoes SET situacao = 'aberta' WHERE id = o.id; END IF;
    RETURN NULL;
  END IF;
  -- só a tarefa da vez avança (concluir de novo uma antiga não pula um ciclo)
  IF NEW.situacao <> 'concluida' OR o.situacao <> 'aberta' OR EXISTS (
    SELECT 1 FROM tarefas WHERE contrato_obrigacao_id = o.id AND situacao = 'aberta' AND id <> NEW.id) THEN RETURN NULL; END IF;
  SELECT fim INTO ate FROM contratos WHERE id = o.contrato_id AND situacao = 'vigente';
  proxima := CASE o.recorrencia
    WHEN 'mensal' THEN o.primeira + make_interval(months => o.ciclo + 1)
    WHEN 'trimestral' THEN o.primeira + make_interval(months => 3 * (o.ciclo + 1))
    WHEN 'semestral' THEN o.primeira + make_interval(months => 6 * (o.ciclo + 1))
    WHEN 'anual' THEN o.primeira + make_interval(years => o.ciclo + 1)
  END;
  IF proxima IS NULL OR (ate IS NOT NULL AND proxima > ate) THEN
    UPDATE contratos_obrigacoes SET situacao = 'cumprida' WHERE id = o.id;
  ELSE
    UPDATE contratos_obrigacoes SET vencimento = proxima, ciclo = o.ciclo + 1 WHERE id = o.id;
    INSERT INTO tarefas (titulo, vencimento, responsavel_id, cliente_id, criado_por, contrato_id, contrato_aviso, contrato_obrigacao_id)
      VALUES (NEW.titulo, proxima, NEW.responsavel_id, NEW.cliente_id, NEW.criado_por, NEW.contrato_id, 'obrigacao', o.id);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_contrato_obrigacao_avanca AFTER UPDATE OF situacao ON tarefas
  FOR EACH ROW WHEN (NEW.contrato_obrigacao_id IS NOT NULL AND NEW.situacao IS DISTINCT FROM OLD.situacao)
  EXECUTE FUNCTION contrato_obrigacao_avanca();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['contratos', 'contratos_signatarios', 'contratos_clausulas', 'contratos_obrigacoes', 'contratos_historico'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY isolamento ON %I USING (conta_id = conta_atual()) WITH CHECK (conta_id = conta_atual())', t);
  END LOOP;
END $$;

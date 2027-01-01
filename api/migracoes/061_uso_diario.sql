-- Uso diário: verificação em duas etapas no login, resumo por e-mail e agenda assinada no celular. Tudo por pessoa.
-- usuarios não tem RLS (o login procura por e-mail antes de saber o escritório): estas colunas só são lidas por consultas
-- que pedem cada uma pelo nome.
ALTER TABLE usuarios
  ADD COLUMN totp_segredo     text,                    -- cifrado com RITO_CHAVE_SEGREDOS (src/segredos.js)
  ADD COLUMN totp_ativo_em    timestamptz,             -- vazio = ainda não confirmou o primeiro código
  ADD COLUMN totp_passo       bigint,                  -- último intervalo de 30 s aceito: o mesmo código não entra duas vezes
  ADD COLUMN totp_reservas    text[] NOT NULL DEFAULT '{}', -- hash dos códigos de reserva que ainda valem
  ADD COLUMN resumo_email     boolean NOT NULL DEFAULT false,
  ADD COLUMN resumo_hora      smallint NOT NULL DEFAULT 7 CHECK (resumo_hora BETWEEN 0 AND 23),
  ADD COLUMN resumo_em        date,                    -- último dia em que o resumo saiu
  ADD COLUMN resumo_erro      text,
  ADD COLUMN agenda_hash      text UNIQUE;             -- hash do endereço secreto da agenda (.ics)

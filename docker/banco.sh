#!/bin/sh
# Roda uma vez, quando o banco é criado: usuário do Rito e o papel sem privilégios da aplicação (ver INSTALAR.md, passo 2).
set -eu
psql -v ON_ERROR_STOP=1 -v senha="$RITO_BANCO_SENHA" --username "$POSTGRES_USER" --dbname postgres <<'SQL'
CREATE USER rito WITH PASSWORD :'senha' BYPASSRLS;
CREATE DATABASE rito OWNER rito;
CREATE ROLE rito_app NOLOGIN;
GRANT rito_app TO rito;
SQL

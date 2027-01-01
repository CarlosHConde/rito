#!/bin/sh
# Cria o .env da raiz com senhas e chaves geradas na hora. Não sobrescreve um .env que já existe.
#   ./docker/preparar.sh painel.seuescritorio.com.br
set -eu
cd "$(dirname "$0")/.."
DOMINIO="${1:-}"
case "$DOMINIO" in
  ''|*[!a-z0-9.-]*|.*|-*) echo "Use: ./docker/preparar.sh painel.seuescritorio.com.br (só o endereço, sem https://)" >&2; exit 1 ;;
  *.*) ;;
  *) echo "Este não parece um domínio completo: $DOMINIO" >&2; exit 1 ;;
esac
[ -e .env ] && { echo "Já existe um .env aqui. Não mexi nele." >&2; exit 1; }
hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
umask 077
BANCO_SENHA=$(hex 24)
CHAVE_BACKUP=$(hex 32)
CHAVE_SEGREDOS=$(hex 32)
CODIGO=$(hex 8)
cat > .env <<FIM
# Gerado por docker/preparar.sh. Nunca envie este arquivo a ninguém nem ao Git.
RITO_DOMINIO=$DOMINIO
RITO_URL_PUBLICA=https://$DOMINIO
BANCO_ADMIN_SENHA=$(hex 24)
BANCO_SENHA=$BANCO_SENHA
DATABASE_URL=postgres://rito:$BANCO_SENHA@banco:5432/rito
DB_PAPEL=rito_app
COOKIE_SECURE=1
TRUST_PROXY=1
APP_TIMEZONE=America/Sao_Paulo
TZ=America/Sao_Paulo
# Chaves: perder a de segredos desliga as senhas guardadas; perder a de backup inutiliza os backups
RITO_CHAVE_SEGREDOS=$CHAVE_SEGREDOS
RITO_CHAVE_BACKUP=$CHAVE_BACKUP
# Pedido na criação do escritório, para ninguém chegar antes de você
RITO_SETUP_TOKEN=$CODIGO
# Chave pública do DataJud: https://datajud-wiki.cnj.jus.br/api-publica/acesso
DATAJUD_API_KEY=
WHATSAPP_PROVEDOR=simulador
IA_PROVEDOR=nenhum
# E-mail de saída (resumo do dia)
SMTP_HOST=
SMTP_PORTA=587
SMTP_USUARIO=
SMTP_SENHA=
SMTP_REMETENTE=
# Backup: hora, dias guardados e destino fora do servidor (rclone)
BACKUP_HORA=3
BACKUP_DIAS=14
BACKUP_REMOTO=
FIM
echo "Pronto: .env criado para https://$DOMINIO"
echo
echo "1. Guarde as duas chaves num cofre de senhas, FORA deste servidor:"
echo "   do backup:    $CHAVE_BACKUP"
echo "   dos segredos: $CHAVE_SEGREDOS"
echo "2. Código para criar o escritório no primeiro acesso:"
echo "   $CODIGO"

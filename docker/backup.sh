#!/bin/sh
# Backup cifrado todo dia, na hora BACKUP_HORA (0 a 23). Guarda os últimos BACKUP_DIAS dias em /backups e, se BACKUP_REMOTO
# estiver preenchido (um destino do rclone, ex.: drive:Rito), manda uma cópia para fora do servidor.
#   rito-backup         fica rodando e faz um por dia
#   rito-backup agora   faz um agora e sai
set -u
umask 077
PASTA="${BACKUP_PASTA:-/backups}"
DIAS="${BACKUP_DIAS:-14}"
HORA="${BACKUP_HORA:-3}"

fazer() {
  arquivo="$PASTA/rito-$(date +%Y-%m-%d-%H%M%S).ritobkp"
  if ! node scripts/backup.js "$arquivo"; then
    # com documento faltando o arquivo existe e vale, mas o aviso precisa aparecer
    echo "BACKUP COM PROBLEMA: veja as linhas acima." >&2
    [ -s "$arquivo" ] || return 1
  fi
  if [ -n "${BACKUP_REMOTO:-}" ]; then
    rclone --config /backups/rclone.conf copy "$arquivo" "$BACKUP_REMOTO" \
      && echo "Cópia enviada para $BACKUP_REMOTO." \
      || { echo "A CÓPIA FORA DO SERVIDOR FALHOU. O backup local está em $arquivo." >&2; rm -f "$PASTA/.remoto-ok"; return 1; }
    touch "$PASTA/.remoto-ok"
  fi
  # só apaga os antigos depois de um novo dar certo
  find "$PASTA" -maxdepth 1 -name 'rito-*.ritobkp' -mtime "+$DIAS" -delete
}

if [ "${1:-}" = agora ]; then fazer; exit $?; fi
ultimo=""
while :; do
  hoje=$(date +%Y-%m-%d)
  agora=$(date +%H)
  if [ "$ultimo" != "$hoje" ] && [ "${agora#0}" -ge "$HORA" ]; then
    # já tem o de hoje (o contêiner reiniciou): não repete
    if ls "$PASTA"/rito-"$hoje"-*.ritobkp >/dev/null 2>&1 || fazer; then ultimo="$hoje"; else echo "Nova tentativa em 1 hora." >&2; sleep 3600; fi
  fi
  sleep 300
done

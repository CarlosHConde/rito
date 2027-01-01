# API do Rito e rotina de backup (a mesma imagem serve aos dois).
FROM node:24-alpine
# cliente do PostgreSQL da mesma versão do banco: o pg_dump recusa servidor mais novo que ele
RUN apk add --no-cache postgresql17-client tar tzdata rclone
WORKDIR /app/api
COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY api/ ./
COPY docker/backup.sh /usr/local/bin/rito-backup
RUN chmod 755 /usr/local/bin/rito-backup \
 && mkdir -p /dados/documentos /dados/midias /dados/whatsapp /backups \
 && chown -R node:node /dados /backups
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 \
    DOCS_PASTA=/dados/documentos WA_MIDIA_PASTA=/dados/midias WA_PASTA=/dados/whatsapp BACKUP_PASTA=/backups
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD wget -qO- http://127.0.0.1:3000/api/saude >/dev/null || exit 1
CMD ["node", "server.js"]

# Painel compilado, servido pelo Caddy, que também tira o certificado HTTPS.
FROM node:24-alpine AS painel
WORKDIR /app/painel
COPY painel/package.json painel/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY painel/ ./
RUN npm run build

FROM caddy:2-alpine
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=painel /app/painel/dist /srv/painel
COPY landing/ /srv/landing/

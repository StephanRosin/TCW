# Build-Kontext ist die Wurzel des Monorepos (npm-Workspaces brauchen alle package.json).
FROM node:22-bookworm-slim
WORKDIR /app
COPY . .
RUN npm ci --no-audit --no-fund && npm -w @tcw/helfer-web run build
# Läuft als truenas_admin, dem das eingehängte Datenverzeichnis gehört.
USER 950:950
ENV HELFER_DB_PATH=/data/helfer.sqlite
EXPOSE 3108 3109
CMD ["npx", "tsx", "apps/helfer-server/src/index.ts"]

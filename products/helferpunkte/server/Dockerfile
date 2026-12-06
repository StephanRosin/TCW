# Build-Kontext ist die Wurzel des Monorepos (npm-Workspaces brauchen alle package.json).
FROM node:22-bookworm-slim
WORKDIR /app
# Was nicht ins Image gehört (Datenbanken, .git, node_modules), schliesst /.dockerignore aus.
COPY . .
# Install-Skripte bleiben an: better-sqlite3 lädt bzw. baut damit sein natives Modul.
RUN npm ci --no-audit --no-fund && npm -w @tcw/helfer-web run build
# Läuft als truenas_admin, dem das eingehängte Datenverzeichnis gehört.
USER 950:950
ENV HELFER_DB_PATH=/data/helfer.sqlite
EXPOSE 3108 3109
# tsx direkt aus node_modules, nicht über npx: kein Nachladen von Paketen beim Start.
CMD ["node_modules/.bin/tsx", "products/helferpunkte/server/src/index.ts"]

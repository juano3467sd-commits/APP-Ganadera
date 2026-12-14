# Imagen de la API. Construir desde la raíz del repositorio: docker build -f apps/api/Dockerfile .
FROM node:22-bookworm-slim
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc tsconfig.base.json ./
COPY packages/domain packages/domain
COPY apps/api apps/api
RUN pnpm install --frozen-lockfile --filter @ganadera/api... && rm -f apps/api/.env
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
USER node
WORKDIR /repo/apps/api
# Los respaldos (pg_dump) se ejecutan en un trabajo separado con postgresql-client.
# Las migraciones se ejecutan como paso previo al despliegue (preDeployCommand), no al arrancar.
CMD ["npx", "tsx", "src/server.ts"]

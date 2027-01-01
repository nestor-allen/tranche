# The public demo: app, frontend and a throwaway Postgres in one container.
# Everything is lost on restart, on purpose. Do not use it for real data.
FROM node:22-alpine3.25 AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM base AS web
RUN npm ci
COPY packages packages
COPY apps apps
RUN VITE_PUBLIC_DEMO=true npm run build

FROM base
ENV NODE_ENV=production PGDATA=/home/node/pgdata DEMO_SERVER_URL=postgres://tranche@127.0.0.1:5432/postgres
RUN apk add --no-cache postgresql17 && mkdir -p /run/postgresql && chown node /run/postgresql
RUN npm ci --omit=dev -w @tranche/api -w @tranche/db -w @tranche/engine
COPY packages packages
COPY apps/api apps/api
COPY --from=web /app/apps/web/dist apps/web/dist
COPY demo/postgres.conf demo/start.sh demo/
USER node
# Reachable only from inside the container, so no password.
RUN initdb -U tranche -A trust --locale=C.UTF-8 -E UTF8 >/dev/null && cat demo/postgres.conf >> "$PGDATA/postgresql.conf"
EXPOSE 10000
CMD ["sh", "demo/start.sh"]

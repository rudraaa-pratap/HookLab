FROM node:22-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable && corepack prepare pnpm@10.6.3 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/delivery/package.json packages/delivery/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY packages/config packages/config
COPY packages/shared packages/shared
COPY packages/delivery packages/delivery
COPY packages/database packages/database
COPY apps/api apps/api
RUN pnpm --filter @hooklab/shared build \
  && pnpm --filter @hooklab/delivery build \
  && pnpm --filter @hooklab/database build \
  && pnpm --filter @hooklab/api build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/packages/shared ./packages/shared
COPY --from=build /app/packages/delivery ./packages/delivery
COPY --from=build /app/packages/database ./packages/database
COPY --from=build /app/apps/api ./apps/api

EXPOSE 4000

CMD ["sh", "-c", "node packages/database/dist/migrate.js && node apps/api/dist/server.js"]

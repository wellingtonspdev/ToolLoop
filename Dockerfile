FROM node:22-alpine AS base
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.27.0 --activate

FROM base AS builder
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json

RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps ./apps

RUN pnpm build

FROM base AS api
ENV NODE_ENV=development
COPY --from=builder /app ./
ENV HOST=0.0.0.0
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]

FROM base AS worker
ENV NODE_ENV=development
COPY --from=builder /app ./
CMD ["node", "apps/worker/dist/main.js"]

# syntax=docker.io/docker/dockerfile:1

# Official pnpm base image (Debian slim + standalone pnpm, no Node bundled).
# It sets PNPM_HOME=/pnpm (on PATH) with the store at /pnpm/store.
# `pnpm runtime set` installs Node *into* /pnpm/store (the global `node` is a
# symlink there), so the BuildKit install cache must NOT mount over
# /pnpm/store or it hides Node and every lifecycle script fails with exit 127.
# The installs below use a separate store at /pnpm/cache-store instead.
FROM ghcr.io/pnpm/pnpm:12 AS base
RUN pnpm runtime set node 24 -g
WORKDIR /repo

# Full workspace install + backend build. Also the compose dev target:
# it holds the source and devDependencies, so `prisma` and `pnpm dev` work here.
FROM base AS build
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/cache-store pnpm install --frozen-lockfile --store-dir /pnpm/cache-store
RUN pnpm --filter gitbee_backend exec prisma generate --config ./api/prisma.config.ts
RUN pnpm --filter gitbee_backend build

# Production-only dependencies for the final image.
# `prisma` is a devDependency and its client is generated + compiled in `build`,
# so `--ignore-scripts` skips the `postinstall` -> `prisma generate` hook here.
FROM base AS prod-deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/cache-store \
    pnpm install --filter gitbee_backend... --prod --frozen-lockfile --ignore-scripts --store-dir /pnpm/cache-store

# Minimal production runtime: prod node_modules + compiled output + Prisma
# schema and migration history. No source, no devDependencies.
FROM base AS runner
WORKDIR /repo
COPY --from=prod-deps /repo/package.json /repo/pnpm-lock.yaml /repo/pnpm-workspace.yaml ./
COPY --from=prod-deps /repo/apps/backend/package.json ./apps/backend/package.json
COPY --from=prod-deps /repo/apps/frontend/package.json ./apps/frontend/package.json
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=prod-deps /repo/apps/backend/node_modules ./apps/backend/node_modules
COPY --from=build /repo/apps/backend/dist ./apps/backend/dist
COPY --from=build /repo/apps/backend/api/prisma ./apps/backend/api/prisma

EXPOSE 5000
ENV NODE_ENV=production
# Not `pnpm start`: when the base image's pnpm differs from the version pinned in
# package.json, pnpm downloads the pinned one on every container start.
CMD ["node", "apps/backend/dist/index.js"]

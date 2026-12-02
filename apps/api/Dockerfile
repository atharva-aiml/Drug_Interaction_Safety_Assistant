# API image for Cloud Run. Build from the REPO ROOT (the API depends on the
# workspace package @disa/shared-types):
#   docker build -f apps/api/Dockerfile -t disa-api .
#
# Runs TypeScript directly via tsx: @disa/shared-types ships raw .ts and the
# API imports runtime values from it (e.g. SEVERITIES), so a plain `tsc` emit
# run with `node` can't resolve it. tsx handles both.
#
# Debian slim (glibc), not alpine: bcrypt and pdfjs-dist's optional
# @napi-rs/canvas ship prebuilt glibc binaries.
#
# Node 26 = the current Active LTS (Node 20 reached end of life in April 2026).
# Node 25+ no longer bundles corepack, so pnpm is installed with npm, pinned to
# the version in package.json's "packageManager".

FROM node:26-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@9.15.9 --no-fund --no-audit

# Manifests first so the dependency layer is cached across source changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared-types/package.json packages/shared-types/
RUN pnpm install --frozen-lockfile --prod --filter api...

FROM node:26-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app /app
COPY packages/shared-types/src packages/shared-types/src
COPY apps/api/src apps/api/src
COPY apps/api/tsconfig.json apps/api/

WORKDIR /app/apps/api
USER node
# Cloud Run sets PORT (default 8080); config.ts reads it.
ENV PORT=8080
EXPOSE 8080
CMD ["node", "--import", "tsx", "src/server.ts"]

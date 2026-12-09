# syntax=docker/dockerfile:1
# Staff console. Build with the repo root as context:
#   docker build -f apps/admin/Dockerfile -t twofold-admin:local .
# Distroless Node, non-root. API_BASE_URL is read at runtime.

FROM node:22-alpine AS build
RUN apk add --no-cache libc6-compat
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/admin/package.json apps/admin/package.json
RUN pnpm install --frozen-lockfile --filter @twofold/admin...

COPY apps/admin apps/admin
ARG NEXT_PUBLIC_DEMO_MODE=false
ENV NEXT_PUBLIC_DEMO_MODE=$NEXT_PUBLIC_DEMO_MODE \
    NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @twofold/admin build \
    && mkdir -p apps/admin/public

FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
COPY --from=build --chown=65532:65532 /app/apps/admin/.next/standalone ./
COPY --from=build --chown=65532:65532 /app/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=build --chown=65532:65532 /app/apps/admin/public ./apps/admin/public
USER 65532:65532
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000
CMD ["apps/admin/server.js"]

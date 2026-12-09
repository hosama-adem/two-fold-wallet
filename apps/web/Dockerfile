# syntax=docker/dockerfile:1
# Customer app. Build with the repo root as context:
#   docker build -f apps/web/Dockerfile -t twofold-web:local .
# The runtime is distroless Node, non-root, no shell.
# NEXT_PUBLIC_* values are baked at build time. API_BASE_URL is read at runtime.

FROM node:22-alpine AS build
RUN apk add --no-cache libc6-compat
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/admin/package.json apps/admin/package.json
RUN pnpm install --frozen-lockfile --filter @twofold/web...

COPY apps/web apps/web
ARG NEXT_PUBLIC_DEMO_MODE=false
ARG NEXT_PUBLIC_DEMO_OTP=
ENV NEXT_PUBLIC_DEMO_MODE=$NEXT_PUBLIC_DEMO_MODE \
    NEXT_PUBLIC_DEMO_OTP=$NEXT_PUBLIC_DEMO_OTP \
    NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @twofold/web build \
    && mkdir -p apps/web/public

FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
COPY --from=build --chown=65532:65532 /app/apps/web/.next/standalone ./
COPY --from=build --chown=65532:65532 /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=65532:65532 /app/apps/web/public ./apps/web/public
USER 65532:65532
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
EXPOSE 3000
CMD ["apps/web/server.js"]

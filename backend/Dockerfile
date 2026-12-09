# syntax=docker/dockerfile:1
# Production images for the API, the worker, and the provider simulator.
#
# The build is multi-stage. The runtime is distroless static, uid 65532, with
# no shell and no package manager. Migrations are a separate binary in the API
# image so a host can run them once, as a release command, before traffic moves.
# The API process itself does not migrate on boot: a rolling restart would race.

FROM golang:1.26.11-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./cmd/api \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/worker ./cmd/worker \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/migrate ./cmd/migrate \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/simulator ./cmd/simulator

FROM gcr.io/distroless/static-debian12:nonroot AS api
COPY --from=build --chown=65532:65532 /out/api /api
COPY --from=build --chown=65532:65532 /out/migrate /migrate
COPY --from=build --chown=65532:65532 /src/migrations /migrations
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/api"]

FROM gcr.io/distroless/static-debian12:nonroot AS worker
COPY --from=build --chown=65532:65532 /out/worker /worker
USER 65532:65532
EXPOSE 9092
ENTRYPOINT ["/worker"]

FROM gcr.io/distroless/static-debian12:nonroot AS simulator
COPY --from=build --chown=65532:65532 /out/simulator /simulator
USER 65532:65532
EXPOSE 8091
ENTRYPOINT ["/simulator"]

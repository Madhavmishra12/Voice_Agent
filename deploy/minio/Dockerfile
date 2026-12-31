# MinIO server built from the official upstream source (github.com/minio/minio).
# Upstream no longer publishes container images, so we build our own instead of
# depending on a third-party image. Bump MINIO_RELEASE to an upstream tag to update.
ARG GO_VERSION=1.24
FROM golang:${GO_VERSION}-alpine AS build

ARG MINIO_RELEASE=RELEASE.2025-10-15T17-29-55Z
ARG MINIO_COMMIT=9e49d5e7a648f00e26f2246f4dc28e6b07f8c84a

RUN apk add --no-cache git
RUN git clone --depth 1 --branch "${MINIO_RELEASE}" https://github.com/minio/minio /src \
    && cd /src && test "$(git rev-parse HEAD)" = "${MINIO_COMMIT}"

WORKDIR /src
ENV CGO_ENABLED=0
RUN go build -trimpath \
    -ldflags "-s -w -X github.com/minio/minio/cmd.Version=$(echo ${MINIO_RELEASE#RELEASE.} | sed -E 's/T([0-9]+)-([0-9]+)-([0-9]+)Z/T\1:\2:\3Z/') -X github.com/minio/minio/cmd.ReleaseTag=${MINIO_RELEASE} -X github.com/minio/minio/cmd.CommitID=${MINIO_COMMIT}" \
    -o /out/minio .

FROM alpine:3.20
# Runs as root like the former upstream image, so existing data volumes keep working.
RUN apk add --no-cache ca-certificates curl && mkdir -p /data
COPY --from=build /out/minio /usr/bin/minio
EXPOSE 9000 9001
VOLUME ["/data"]
ENTRYPOINT ["/usr/bin/minio"]

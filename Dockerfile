# The build runs on the builder's own processor and cross-compiles.
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS TARGETARCH TARGETVARIANT
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY web ./web
ARG VERSION=dev
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH GOARM=${TARGETVARIANT#v} go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /lan-speed-test .

FROM scratch
COPY --from=build /lan-speed-test /lan-speed-test
USER 65534:65534
EXPOSE 8090
ENTRYPOINT ["/lan-speed-test"]

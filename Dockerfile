# VaultSpec Pass for the web (web/): a static build served by Caddy with strict security headers.
# Railway builds from the repo root; web/Dockerfile is the same build for running inside web/.
FROM node:22-alpine AS build
WORKDIR /build
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ .
ARG VITE_PASS_API=https://pass-api.vaultspec.in
ARG VITE_CLOUD_API=/cloud
ENV VITE_PASS_API=$VITE_PASS_API VITE_CLOUD_API=$VITE_CLOUD_API
RUN npm run build

FROM caddy:2.10-alpine
COPY web/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /build/dist /srv
EXPOSE 8080

FROM node:25-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY firmware/sources.json ./firmware/sources.json
COPY scripts/sync_firmware.mjs ./scripts/sync_firmware.mjs
COPY public/static/firmware/images ./public/static/firmware/images
ARG SKIP_FIRMWARE_SYNC=0
RUN SKIP_FIRMWARE_SYNC=${SKIP_FIRMWARE_SYNC} node scripts/sync_firmware.mjs

COPY index.html vite.config.js ./
COPY src ./src
RUN npm run build:web

FROM nginx:1.29-alpine

COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1

# Development image shared by the api and web services.
# Dependencies are installed inside the image; Compose bind-mounts only the
# source folders, so host (macOS) and container (Linux) binaries never mix.
FROM node:24-slim AS dev
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN npm ci

COPY . .

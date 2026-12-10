# syntax=docker/dockerfile:1
# SuperPay worker — build from the repo root:
#   docker build -f apps/worker/Dockerfile -t superpay-worker .

# ---- Install all workspace dependencies (cached on manifests) ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/worker/package.json ./apps/worker/
COPY apps/web/package.json ./apps/web/
RUN npm ci

# ---- Build shared + worker, then drop dev dependencies ----
FROM deps AS build
COPY . .
ENV NODE_ENV=production
RUN npm run build --workspace=@superpay/shared \
 && npm run build --workspace=@superpay/worker \
 && npm prune --omit=dev

# ---- Runtime ----
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/worker/package.json ./apps/worker/package.json
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
USER node
CMD ["node", "apps/worker/dist/index.js"]

# syntax=docker/dockerfile:1
# SuperPay API — build from the repo root:
#   docker build -f apps/api/Dockerfile -t superpay-api .

# ---- Install all workspace dependencies (cached on manifests) ----
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/api/package.json ./apps/api/
COPY apps/worker/package.json ./apps/worker/
COPY apps/web/package.json ./apps/web/
RUN npm ci

# ---- Build shared + api, then drop dev dependencies ----
FROM deps AS build
COPY . .
ENV NODE_ENV=production
RUN npm run build --workspace=@superpay/shared \
 && npm run build --workspace=@superpay/api \
 && npm prune --omit=dev

# ---- Runtime ----
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
USER node
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]

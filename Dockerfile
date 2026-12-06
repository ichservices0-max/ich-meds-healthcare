# syntax=docker/dockerfile:1
FROM node:22-slim AS builder
WORKDIR /app/backend

RUN apt-get update -y && apt-get install -y openssl

COPY backend/package*.json ./
COPY backend/prisma ./prisma/
RUN npm ci
COPY backend/ ./
RUN npm run build

FROM node:22-slim
WORKDIR /app/backend

RUN apt-get update -y && apt-get install -y openssl && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=5000
# Runtime secrets (DATABASE_URL, JWT_SECRET, JWT_REFRESH_SECRET, FRONTEND_URL) must be provided via environment variables.

COPY --from=builder /app/backend ./
EXPOSE 5000
CMD ["npm", "start"]

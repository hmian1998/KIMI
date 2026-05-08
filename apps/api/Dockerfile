FROM node:20-alpine AS builder
WORKDIR /app

COPY package*.json ./
COPY apps/api/package*.json apps/api/
RUN npm install

COPY . .
RUN npm run build --workspace @bmp/api && DATABASE_URL="postgresql://postgres:postgres@db:5432/bmp_db?schema=public" npm run db:generate --workspace @bmp/api

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package*.json ./
COPY --from=builder /app/apps/api/package*.json apps/api/
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/dist apps/api/dist
COPY --from=builder /app/apps/api/prisma apps/api/prisma

WORKDIR /app/apps/api
EXPOSE 4000
CMD ["sh", "-c", "npm run db:migrate && npm run start"]

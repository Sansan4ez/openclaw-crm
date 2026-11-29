FROM node:22-alpine AS deps
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/mcp/package.json ./apps/mcp/
RUN pnpm --filter @openclaw-crm/mcp install --prod --frozen-lockfile

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production MCP_HOST=0.0.0.0 MCP_PORT=8081
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/apps/mcp ./apps/mcp
COPY apps/mcp/src ./apps/mcp/src
USER node
EXPOSE 8081
CMD ["node", "apps/mcp/src/index.ts"]

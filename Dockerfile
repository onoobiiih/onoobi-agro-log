# ONOOBI AGRO LOG — imagem do servidor + app web (usada pelo Render, Docker Compose ou qualquer VPS)
# Observação: o `docker build` em si não pôde ser executado no ambiente onde foi gerado (sem Docker).
# A mesma estrutura de pastas e os mesmos comandos foram testados com Bun 1.4.4 por scripts/smoke-render.sh.
# No primeiro início o servidor aplica as migrations e cria o administrador (ADMIN_EMAIL/ADMIN_PASSWORD)
# e o mundo base dos agentes automatizados — veja server/src/bootstrap.ts.
FROM oven/bun:1 AS web
WORKDIR /app
COPY shared/ ./shared/
COPY web/package.json ./web/
RUN cd web && bun install
COPY web/ ./web/
RUN cd web && bun run build

FROM oven/bun:1
# ffmpeg (duração, capa, corte de áudio, narração e otimização de vídeo) e poppler (páginas de PDF) para a Central de Publicidade
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg poppler-utils && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY database/ ./database/
COPY shared/ ./shared/
COPY server/ ./server/
COPY --from=web /app/web/dist ./web/dist
ENV NODE_ENV=production PORT=8080 WEB_DIST=/app/web/dist MIGRATIONS_DIR=/app/database/migrations
WORKDIR /app/server
EXPOSE 8080
HEALTHCHECK CMD bun -e "fetch('http://localhost:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["bun", "src/index.ts"]

# C13 (make image), CD (spec §8): один образ для staging і prod. GIT_SHA — SHA коміту для GET /version.
FROM oven/bun:1.3.14-alpine
WORKDIR /app
COPY package.json bun.lock ./
# Workspace-бібліотеки (spec §9): TypeScript без збірки, Bun виконує src/ напряму.
COPY packages ./packages
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY server ./server
COPY scripts/seed.js ./scripts/seed.js
RUN mkdir -p /data && chown bun:bun /data
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.source="https://github.com/inesssik/deadlinemanager" \
      org.opencontainers.image.revision="${GIT_SHA}"
ENV NODE_ENV=production GIT_SHA=${GIT_SHA} DB_PATH=/data/deadlinehub.db HOST=0.0.0.0 PORT=3000
USER bun
VOLUME /data
EXPOSE 3000
CMD ["bun", "server/main.js"]

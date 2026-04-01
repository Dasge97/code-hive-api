FROM node:22-bookworm-slim

ARG CODEHIVE_UID=1000
ARG CODEHIVE_GID=1000

ENV NODE_ENV=production \
    HOME=/home/codehive \
    CODEHIVE_ROOT=/home/codehive/codehive \
    WORKSPACES_DIR=/home/codehive/codehive/workspaces/projects \
    LOGS_DIR=/home/codehive/codehive/logs \
    OPENCODE_BIN=opencode \
    PORT=3000

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git tini gosu curl \
  && rm -rf /var/lib/apt/lists/*

RUN EXISTING_GROUP="$(getent group "${CODEHIVE_GID}" | cut -d: -f1 || true)" \
  && if [ -n "$EXISTING_GROUP" ] && [ "$EXISTING_GROUP" != "codehive" ]; then groupmod -n codehive "$EXISTING_GROUP"; fi \
  && if [ -z "$EXISTING_GROUP" ]; then groupadd --gid "${CODEHIVE_GID}" codehive; fi \
  && EXISTING_USER="$(getent passwd "${CODEHIVE_UID}" | cut -d: -f1 || true)" \
  && if [ -n "$EXISTING_USER" ] && [ "$EXISTING_USER" != "codehive" ]; then usermod -l codehive -d /home/codehive -m "$EXISTING_USER"; fi \
  && if [ -z "$EXISTING_USER" ]; then useradd --uid "${CODEHIVE_UID}" --gid "${CODEHIVE_GID}" --create-home --home-dir /home/codehive --shell /bin/bash codehive; fi \
  && usermod --uid "${CODEHIVE_UID}" --gid "${CODEHIVE_GID}" --home /home/codehive --shell /bin/bash codehive

RUN npm install -g opencode-ai@1.2.26

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY src ./src
COPY spec.md ./spec.md
COPY docker/entrypoint.sh /usr/local/bin/codehive-entrypoint.sh

RUN chmod +x /usr/local/bin/codehive-entrypoint.sh \
  && mkdir -p /home/codehive/codehive /home/codehive/.config/opencode /home/codehive/.local/share/opencode \
  && chown -R codehive:codehive /app /home/codehive /usr/local/bin/codehive-entrypoint.sh

EXPOSE 3000

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/codehive-entrypoint.sh"]
CMD ["node", "server.js"]

FROM node:24-alpine
WORKDIR /app
COPY --chown=node:node package*.json ./
RUN --mount=type=secret,id=build_ca,target=/tmp/build-ca.pem \
    if [ -f /tmp/build-ca.pem ]; then export NODE_EXTRA_CA_CERTS=/tmp/build-ca.pem; fi; \
    npm ci --omit=dev
COPY --chown=node:node worker ./worker
USER node
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node worker/healthcheck.mjs
CMD ["node", "worker/index.mjs"]

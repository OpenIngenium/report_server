FROM artifactory.jpl.nasa.gov:17001/node:24.18.1-bookworm-slim

# Chromium + fonts required by Puppeteer for server-side PDF rendering.
RUN apt-get update && apt-get install -y --no-install-recommends \
      chromium \
      fonts-liberation \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Skip Puppeteer's Chrome download and point it at the system Chromium.
ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium

WORKDIR /app
COPY --chown=node:node ./server/ /app/
RUN chown -R node:node /app
USER node
RUN npm ci --omit=dev
ENTRYPOINT ["node", "index.js"]

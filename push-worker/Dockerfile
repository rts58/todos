# Tasks push worker: a small Node service that sends the daily web push.
#
# Uses the official Node LTS image. `web-push` is the only runtime dependency.
# The image is built from the push-worker/ directory (see compose.yaml).

FROM node:22-alpine

WORKDIR /app

# Install dependencies first (better layer caching).
COPY package.json package-lock.json* ./
RUN npm install --omit=dev

# Copy the worker source.
COPY index.js ./

# The worker listens on this port (overridable via the PORT env var).
EXPOSE 8091

# Default: run the worker (schedules the daily push + serves /push-now).
# Override with `node index.js --push-now` for a one-shot run.
CMD ["node", "index.js"]

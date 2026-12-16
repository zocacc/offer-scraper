FROM mcr.microsoft.com/playwright:v1.66.0-noble
USER root
RUN apt-get update && apt-get install -y --no-install-recommends xvfb x11vnc novnc websockify util-linux && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY test ./test
USER pwuser
ENV NODE_ENV=production DISPLAY=:99 ML_DATA_DIR=/data
EXPOSE 4330 6080
CMD ["flock", "-n", "/data/.worker.lock", "node", "src/server.mjs"]

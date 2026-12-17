FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3-venv ca-certificates libgomp1 && rm -rf /var/lib/apt/lists/*
COPY requirements.txt .
RUN python3 -m venv .venv && .venv/bin/python -m pip install --no-cache-dir -r requirements.txt
COPY . .
ENV DATA_DIR=/data PORT=3001 SECURE_COOKIES=true
VOLUME /data
EXPOSE 3001
CMD ["node", "server.js"]


FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY package.json package-lock.json tsconfig.json vite.config.ts ./
RUN npm ci --no-audit --no-fund
COPY frontend ./frontend
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home twin && mkdir -p /data && chown twin:twin /data
COPY --chown=twin:twin systemtwin ./systemtwin
COPY --from=frontend --chown=twin:twin /build/systemtwin/static/experience ./systemtwin/static/experience
ENV SYSTEMTWIN_DB=/data/systemtwin.db PYTHONUNBUFFERED=1 PORT=8000
USER twin
EXPOSE 8000
CMD ["sh","-c","exec uvicorn systemtwin.server:app --host 0.0.0.0 --port ${PORT:-8000}"]

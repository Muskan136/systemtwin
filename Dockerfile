FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --create-home twin && mkdir -p /data && chown twin:twin /data
COPY --chown=twin:twin systemtwin ./systemtwin
ENV SYSTEMTWIN_DB=/data/systemtwin.db PYTHONUNBUFFERED=1 PORT=8000
USER twin
EXPOSE 8000
CMD ["sh","-c","uvicorn systemtwin.server:app --host 0.0.0.0 --port ${PORT:-8000}"]

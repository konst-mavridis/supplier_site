FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app

# System libraries needed by curl_cffi / Pillow wheels and clean CA certs
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libjpeg62-turbo libwebp7 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd -r worker \
    && useradd -r -g worker -d /app worker

COPY requirements.txt ./
RUN pip install --upgrade pip && pip install -r requirements.txt

COPY src ./src

USER worker

EXPOSE 10000

CMD ["python", "-m", "src.main"]

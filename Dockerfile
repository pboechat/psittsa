# syntax=docker/dockerfile:1.6
# psittsa Docker image (development + lightweight runtime)
ARG VARIANT="3.11-slim"
FROM python:${VARIANT} as base

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ffmpeg espeak-ng curl git build-essential libasound2-dev \
    && rm -rf /var/lib/apt/lists/*

ARG USERNAME=vscode
ARG USER_UID=1000
ARG USER_GID=$USER_UID
RUN groupadd --gid $USER_GID $USERNAME \
    && useradd --uid $USER_UID --gid $USER_GID -m $USERNAME \
    && mkdir -p /home/$USERNAME/.local/bin \
    && chown -R $USERNAME:$USERNAME /home/$USERNAME

WORKDIR /app

COPY pyproject.toml README.md ./
RUN pip install --no-cache-dir --upgrade pip setuptools wheel \
    && pip install --no-cache-dir -e .

COPY psittsa ./psittsa
RUN pip install -e .

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PSITTS_DATA_DIR=/app/psittsa/data

EXPOSE 8000
USER $USERNAME
CMD ["psittsa-webapp"]

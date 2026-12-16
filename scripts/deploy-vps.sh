#!/usr/bin/env bash
set -euo pipefail

# Atualiza o checkout versionado em /opt/pega-oferta na VPS e reconstrói os containers sem tocar em ./dados/
VPS_HOST="${VPS_HOST:?Informe VPS_HOST (ex.: VPS_HOST=ubuntu@enzocapellari.is-a.dev)}"
VPS_DIR="${VPS_DIR:-/opt/pega-oferta}"
BRANCH="${BRANCH:-main}"

echo "[deploy-vps] Atualizando código versionado em ${VPS_HOST}:${VPS_DIR} (branch ${BRANCH})..."
ssh "${VPS_HOST}" "cd '${VPS_DIR}' && git fetch origin '${BRANCH}' && git checkout '${BRANCH}' && git pull --ff-only origin '${BRANCH}' && PEGA_UID=\$(id -u) PEGA_GID=\$(id -g) docker compose -f compose.vps.yml up -d --build"
echo "[deploy-vps] Concluído."

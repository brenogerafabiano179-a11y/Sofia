#!/bin/bash
# Instala o WhatsApp do Veliora neste Ubuntu. Uso: sudo bash i CODIGO
set -euo pipefail
SERVIDOR="__SERVIDOR__"
PASTA=/opt/veliora
erro() { echo; echo "ERRO: $1"; exit 1; }
[ "$(id -u)" = 0 ] || erro "rode com sudo na frente: sudo bash i CODIGO"
CODIGO=$(echo "${1:-}" | tr -cd 0-9)
[ ${#CODIGO} = 8 ] || [ -f $PASTA/.env ] || erro "faltou o codigo de 8 numeros do painel: sudo bash i 12345678"

echo "[1/4] Instalando o Docker (alguns minutos)"
export DEBIAN_FRONTEND=noninteractive
timedatectl set-timezone America/Sao_Paulo || true
apt-get -o DPkg::Lock::Timeout=600 update -qq || erro "sem internet ou o Ubuntu esta se atualizando; tente de novo em alguns minutos"
apt-get -o DPkg::Lock::Timeout=600 install -y -qq docker.io docker-compose-v2 curl openssl >/dev/null || erro "nao consegui instalar o Docker"
systemctl enable --now docker >/dev/null 2>&1

echo "[2/4] Baixando a configuracao"
mkdir -p $PASTA; cd $PASTA
curl -fsS "$SERVIDOR/i/compose.yml" -o compose.yml.novo && mv compose.yml.novo compose.yml
curl -fsS "$SERVIDOR/i/ponte.mjs" -o ponte.mjs.novo && mv ponte.mjs.novo ponte.mjs
umask 077
if [ ! -f .env ]; then
  printf 'EVOLUTION_API_KEY=%s\nPOSTGRES_SENHA=%s\nSERVIDOR=%s\n' "$(openssl rand -hex 24)" "$(openssl rand -hex 24)" "$SERVIDOR" > .env
fi
if [ -n "$CODIGO" ]; then
  TOKEN=$(curl -fsS -X POST "$SERVIDOR/ponte/parear" -H 'Content-Type: application/json' -d "{\"codigo\":\"$CODIGO\"}") || erro "codigo errado ou vencido; gere outro no painel"
  [[ "$TOKEN" =~ ^[0-9a-f]{64}$ ]] || erro "resposta inesperada do servidor"
  sed -i '/^PONTE_TOKEN=/d' .env; echo "PONTE_TOKEN=$TOKEN" >> .env
fi
grep -q '^PONTE_TOKEN=' .env || erro "falta o codigo do painel: sudo bash i 12345678"

echo "[3/4] Baixando os programas (pode demorar)"
docker compose -f compose.yml pull -q || erro "o download falhou; rode o mesmo comando de novo"
echo "[4/4] Ligando"
docker compose -f compose.yml up -d --quiet-pull >/dev/null 2>&1 || { docker compose -f compose.yml ps; erro "nao consegui ligar"; }
for _ in $(seq 1 60); do
  REGISTRO=$(docker compose -f compose.yml logs --since 3m ponte 2>/dev/null || true)
  if [[ "$REGISTRO" == *"ligado ao servidor"* ]]; then
    echo; echo "PRONTO! Este computador esta ligado a Sofia e a Clara."; echo "Agora volte ao painel."; exit 0
  fi
  sleep 2
done
docker compose -f compose.yml logs --tail 8 ponte
erro "instalou, mas ainda nao ligou no servidor. Mande uma foto desta tela."

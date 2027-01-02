#!/usr/bin/env bash
set -euo pipefail

# Installation 1-clic du pont VELUX 4G + Watchdog 24h/24 sur Raspberry Pi Zero 2 W
SERVICE_NAME="velux-bridge.service"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN_USER="${SUDO_USER:-$(whoami)}"
RUN_GROUP="$(id -gn "${RUN_USER}")"

echo "=== Installation ${SERVICE_NAME} dans ${SCRIPT_DIR} (utilisateur: ${RUN_USER}) ==="

# 1. Installer Node.js 20 LTS si absent ou < v20
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [ "${NODE_MAJOR}" -ge 20 ]; then
    echo "[OK] Node.js $(node -v) déjà installé."
    NEED_NODE=0
  fi
fi

if [ "${NEED_NODE}" -eq 1 ]; then
  echo "[1/4] Installation de Node.js 20 LTS..."
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
  echo "[OK] Node.js $(node -v) installé."
fi

NODE_BIN="$(command -v node)"

# 2. Installer les dépendances npm (hap-controller)
echo "[2/4] Installation des dépendances npm..."
cd "${SCRIPT_DIR}"
if [ "${RUN_USER}" != "$(whoami)" ]; then
  sudo -u "${RUN_USER}" npm install --omit=dev
else
  npm install --omit=dev
fi

# 3. Créer le service systemd auto-restart 24h/24
echo "[3/4] Création de /etc/systemd/system/${SERVICE_NAME}..."
sudo tee "/etc/systemd/system/${SERVICE_NAME}" >/dev/null <<EOF
[Unit]
Description=Volet Profalux - Pont VELUX HomeKit 4G & Watchdog ESP32-C6
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
Group=${RUN_GROUP}
WorkingDirectory=${SCRIPT_DIR}
ExecStart=${NODE_BIN} ${SCRIPT_DIR}/pi-velux-4g-service.mjs
Restart=always
RestartSec=5
Environment=NODE_ENV=production
Environment=PORT=8765
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

# 4. Activer et démarrer le service
echo "[4/4] Activation et démarrage de ${SERVICE_NAME}..."
sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE_NAME}"
sudo systemctl restart "${SERVICE_NAME}"

echo ""
echo "=== Installation terminée ! ==="
sudo systemctl --no-pager --full status "${SERVICE_NAME}" || true
echo ""
echo "Logs en direct : journalctl -u ${SERVICE_NAME} -f"
echo "Test santé     : curl -s http://localhost:8765/health"
echo ""
echo "=== PROTECTION ANTI-COUPURES DE COURANT (CARTE SD EN LECTURE SEULE) ==="
echo "Une fois la passerelle VELUX appairée et testée (pairing.json créé),"
echo "lance cette commande pour protéger la carte SD contre les coupures brutales :"
echo "  sudo raspi-config nonint enable_overlayfs && sudo reboot"
echo "(Pour modifier la config plus tard : sudo raspi-config nonint disable_overlayfs && sudo reboot)"

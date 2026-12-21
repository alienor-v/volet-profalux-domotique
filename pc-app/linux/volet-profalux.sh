#!/usr/bin/env bash
# Lanceur d'application PC Linux pour Volet Profalux (ESP32-C6)
# - Demarre server.mjs sur un port libre (8780 par defaut)
# - Attend que /health reponde
# - Ouvre une fenetre applicative dediee (Chromium/Chrome/Brave/Edge --app= ou Firefox/xdg-open)
# - Arrete proprement le serveur a la fermeture de la fenetre

set -euo pipefail

# Resout le repertoire reel du script (meme via lien symbolique)
SOURCE="${BASH_SOURCE[0]}"
while [ -L "$SOURCE" ]; do
  DIR="$(cd -P "$(dirname "$SOURCE")" >/dev/null 2>&1 && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  [[ "$SOURCE" != /* ]] && SOURCE="$DIR/$SOURCE"
done
SCRIPT_DIR="$(cd -P "$(dirname "$SOURCE")" >/dev/null 2>&1 && pwd)"

notify_error() {
  local msg="$1"
  echo "[VoletProfalux] ERREUR : $msg" >&2
  if command -v zenity >/dev/null 2>&1; then
    zenity --error --title="Volet Profalux" --text="$msg" 2>/dev/null || true
  elif command -v notify-send >/dev/null 2>&1; then
    notify-send -u critical "Volet Profalux" "$msg" 2>/dev/null || true
  fi
}

if ! command -v node >/dev/null 2>&1; then
  notify_error "Node.js est requis pour lancer Volet Profalux sous Linux.\nInstallez-le par exemple avec : sudo apt install nodejs"
  exit 1
fi

PORT_REQUESTED="${VOLET_PORT:-8780}"
PORT_FILE="$(mktemp "${TMPDIR:-/tmp}/volet-profalux-port.XXXXXX")"
SERVER_LOG="$(mktemp "${TMPDIR:-/tmp}/volet-profalux-log.XXXXXX")"
SERVER_PID=""

cleanup() {
  if [ -n "${SERVER_PID:-}" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    for _ in 1 2 3 4 5; do
      kill -0 "$SERVER_PID" 2>/dev/null || break
      sleep 0.2
    done
    kill -9 "$SERVER_PID" 2>/dev/null || true
  fi
  rm -f "$PORT_FILE" "$SERVER_LOG"
}

trap cleanup EXIT INT TERM

# Demarrage du serveur local Node.js
node "$SCRIPT_DIR/server.mjs" \
  --port "$PORT_REQUESTED" \
  --host 127.0.0.1 \
  --print-port-file "$PORT_FILE" \
  >"$SERVER_LOG" 2>&1 &
SERVER_PID=$!

# Attente que le serveur ecrive son port et reponde sur /health (max 10s)
ACTUAL_PORT=""
READY=0
for _ in $(seq 1 50); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    notify_error "Le serveur local Volet Profalux s'est arrete prematurement.\n$(cat "$SERVER_LOG" 2>/dev/null || true)"
    exit 1
  fi

  if [ -s "$PORT_FILE" ]; then
    ACTUAL_PORT="$(tr -d '[:space:]' < "$PORT_FILE")"
  fi

  if [ -n "$ACTUAL_PORT" ]; then
    if command -v curl >/dev/null 2>&1; then
      if curl -fsS "http://127.0.0.1:${ACTUAL_PORT}/health" >/dev/null 2>&1; then
        READY=1
        break
      fi
    else
      if node -e "fetch('http://127.0.0.1:${ACTUAL_PORT}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
        READY=1
        break
      fi
    fi
  fi
  sleep 0.2
done

if [ "$READY" -ne 1 ]; then
  notify_error "Le serveur local Volet Profalux n'a pas repondu a temps."
  exit 1
fi

APP_URL="http://127.0.0.1:${ACTUAL_PORT}"
PROFILE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/volet-profalux/browser-profile"
mkdir -p "$PROFILE_DIR"

echo "[VoletProfalux] Ouverture de $APP_URL"

# Recherche d'un navigateur Chromium pour une vraie fenetre applicative sans barre d'URL
CHROMIUM_BIN=""
for candidate in chromium chromium-browser google-chrome google-chrome-stable brave-browser brave microsoft-edge microsoft-edge-stable; do
  if command -v "$candidate" >/dev/null 2>&1; then
    CHROMIUM_BIN="$candidate"
    break
  fi
done

if [ -n "$CHROMIUM_BIN" ]; then
  # Un profil dedie permet d'attendre la fermeture de la fenetre et d'arreter le serveur proprement
  "$CHROMIUM_BIN" \
    --app="$APP_URL" \
    --window-size=1120,760 \
    --class=VoletProfalux \
    --user-data-dir="$PROFILE_DIR" \
    --no-first-run \
    --no-default-browser-check
elif command -v firefox >/dev/null 2>&1; then
  firefox --new-window "$APP_URL"
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$APP_URL" >/dev/null 2>&1 &
  echo "[VoletProfalux] Serveur actif sur $APP_URL — appuyez sur Ctrl+C pour fermer."
  wait "$SERVER_PID"
else
  echo "[VoletProfalux] Aucun navigateur detecte. Ouvrez manuellement : $APP_URL"
  wait "$SERVER_PID"
fi

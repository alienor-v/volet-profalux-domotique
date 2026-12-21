#!/usr/bin/env bash
# Installe (ou desinstalle avec --uninstall) le raccourci applicatif Linux
# dans ~/.local/share/applications/volet-profalux.desktop

set -euo pipefail

SOURCE="${BASH_SOURCE[0]}"
while [ -L "$SOURCE" ]; do
  DIR="$(cd -P "$(dirname "$SOURCE")" >/dev/null 2>&1 && pwd)"
  SOURCE="$(readlink "$SOURCE")"
  [[ "$SOURCE" != /* ]] && SOURCE="$DIR/$SOURCE"
done
SCRIPT_DIR="$(cd -P "$(dirname "$SOURCE")" >/dev/null 2>&1 && pwd)"

APPS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
DESKTOP_TARGET="$APPS_DIR/volet-profalux.desktop"
ICON_TARGET_SVG="$ICONS_DIR/volet-profalux.svg"
ICON_TARGET_PNG="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/512x512/apps/volet-profalux.png"

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$DESKTOP_TARGET" "$ICON_TARGET_SVG" "$ICON_TARGET_PNG"
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$APPS_DIR" 2>/dev/null || true
  fi
  echo "Raccourci Volet Profalux supprime."
  exit 0
fi

echo "=== Installation de Volet Profalux (Linux) ==="

# 1. Permissions d'execution
chmod +x "$SCRIPT_DIR/volet-profalux.sh" "$SCRIPT_DIR/server.mjs" "$SCRIPT_DIR/install-linux.sh"

# 2. Creation des repertoires XDG utilisateur
mkdir -p "$APPS_DIR" "$ICONS_DIR"

# 3. Installation de l'icone applicative
MOBILE_ICONS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)/mobile-app/icons"
ICON_PATH="$ICON_TARGET_SVG"

if [ -f "$MOBILE_ICONS_DIR/icon.svg" ]; then
  cp "$MOBILE_ICONS_DIR/icon.svg" "$ICON_TARGET_SVG"
  ICON_PATH="$ICON_TARGET_SVG"
elif [ -f "$MOBILE_ICONS_DIR/icon-512.png" ]; then
  mkdir -p "$(dirname "$ICON_TARGET_PNG")"
  cp "$MOBILE_ICONS_DIR/icon-512.png" "$ICON_TARGET_PNG"
  ICON_PATH="$ICON_TARGET_PNG"
else
  # Generation d'une icone SVG vectorielle autonome propre
  cat > "$ICON_TARGET_SVG" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1e3a8a"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
  </defs>
  <rect x="6" y="6" width="116" height="116" rx="26" fill="url(#bg)" stroke="#60a5fa" stroke-width="4"/>
  <rect x="24" y="24" width="80" height="80" rx="8" fill="none" stroke="#e2e8f0" stroke-width="5"/>
  <rect x="32" y="32" width="64" height="10" rx="3" fill="#f8fafc"/>
  <rect x="32" y="47" width="64" height="10" rx="3" fill="#f8fafc"/>
  <rect x="32" y="62" width="64" height="10" rx="3" fill="#f8fafc"/>
  <circle cx="64" cy="90" r="10" fill="#facc15"/>
</svg>
EOF
  ICON_PATH="$ICON_TARGET_SVG"
fi

# 4. Generation du fichier .desktop depuis le modele
TEMPLATE="$SCRIPT_DIR/volet-profalux.desktop"
EXEC_PATH="$SCRIPT_DIR/volet-profalux.sh"

if [ ! -f "$TEMPLATE" ]; then
  echo "ERREUR : Modele introuvable : $TEMPLATE" >&2
  exit 1
fi

# Echappement minimal pour sed
ESCAPED_EXEC="$(printf '%s\n' "$EXEC_PATH" | sed 's/[&/\\]/\\&/g')"
ESCAPED_ICON="$(printf '%s\n' "$ICON_PATH" | sed 's/[&/\\]/\\&/g')"

sed \
  -e "s/__EXEC_PATH__/$ESCAPED_EXEC/g" \
  -e "s/__ICON_PATH__/$ESCAPED_ICON/g" \
  "$TEMPLATE" > "$DESKTOP_TARGET"

chmod +x "$DESKTOP_TARGET"

# 5. Rafraichissement du cache de lanceurs de bureau si disponible
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "$APPS_DIR" 2>/dev/null || true
fi

if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor" 2>/dev/null || true
fi

echo "Installation terminee :"
echo "  - Lanceur : $DESKTOP_TARGET"
echo "  - Script  : $EXEC_PATH"
echo "  - Icone   : $ICON_PATH"
echo ""
echo "Vous pouvez maintenant lancer 'Volet Profalux' depuis votre menu d'applications"
echo "ou directement via : $EXEC_PATH"

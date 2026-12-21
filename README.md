# Volet Profalux & VELUX — Contrôleur Domotique

Suite complète de contrôle local et à distance (Wi-Fi + 4G) pour volets roulants **Profalux Zigbee 3.0** (ESP32-C6), volets **Profalux 868 MHz** (OpenProfalux ESP32 + CC1101) et fenêtres/stores **VELUX ACTIVE** (pont local HomeKit HAP-IP).

## Architecture du projet

- `firmware/volet_profalux_c6/` — Firmware Arduino/PlatformIO pour **ESP32-C6** (coordinateur Zigbee 3.0, API REST HTTP, planificateur solaire NOAA + NTP, coexistence Wi-Fi/802.15.4, relais 4G optionnel).
- `mobile-app/` — Interface web responsive & PWA installable (Android / iOS Safari / navigateur) : vue multi-pièces, contrôle fin, programmation horaire & lever/coucher du soleil.
- `android-app/` — Projet Android (Gradle / WebView) pour compiler `VoletProfalux.apk`.
- `pc-app/windows/` — Application bureau Windows native C# (.NET) avec icône dans la barre des tâches et proxy local.
- `pc-app/linux/` — Lanceur et serveur local Linux.
- `velux-bridge/` — Pont local Wi-Fi HomeKit (HAP-IP) pour passerelle VELUX ACTIVE.
- `docs/` — Notices d'installation illustrées (ESP32-C6, OpenProfalux 868 MHz, mobile et PC).

## Configuration avant utilisation

1. **ESP32-C6** : éditez `firmware/volet_profalux_c6/config.h` et remplacez :
   - `YOUR_WIFI_SSID` et `YOUR_WIFI_PASSWORD` par vos identifiants Wi-Fi 2,4 GHz.
   - `YOUR_CLOUD_RELAY_TOPIC` et `YOUR_CLOUD_RELAY_SECRET` par un identifiant et un secret aléatoires si vous activez le contrôle à distance 4G (pensez à mettre les mêmes valeurs dans `mobile-app/js/home.js`).
2. **VELUX ACTIVE** : exécutez `npm install --ignore-scripts --omit=optional` dans `velux-bridge/`, puis appairez votre passerelle avec son code HomeKit à 8 chiffres (les clés sont enregistrées localement dans `velux-bridge/pairing.json`, ignoré par Git).
3. **Application Windows** : lancez `powershell -ExecutionPolicy Bypass -File pc-app/windows/build-exe.ps1`.

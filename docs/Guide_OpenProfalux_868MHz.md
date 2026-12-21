# Guide d'installation OpenProfalux 868 MHz (3 anciens volets)

Ce guide explique comment mettre en place tes **3 anciens volets roulants Profalux 868 MHz** (*Volet Cuisine*, *Ancien bureau*, *Pièce du fond*) avec ton **ESP32 + module CC1101 868 MHz** et le firmware open-source **[Isno-Open/OpenProfalux](https://github.com/Isno-Open/OpenProfalux)**, puis les connecter à ton appli **Volet Profalux** (PC & Android).

---

## 1. Câblage ESP32 ↔ CC1101 868 MHz

![Schéma de câblage ESP32 DevKit vers CC1101 868 MHz](images/cablage-esp32-cc1101.svg)

> **⚠️ ATTENTION CRITIQUE :**
> 1. Branche **VCC uniquement sur `3V3` (3,3 V)** — **JAMAIS sur `5V` / `VIN`**, sinon le module CC1101 grille instantanément !
> 2. **Ne mets JAMAIS sous tension sans antenne** (antenne SMA 868 MHz vissée, ou fil rigide de **8,6 cm** soudé sur la pastille `ANT`).
> 3. Repère-toi toujours aux **noms écrits sur le circuit** (`VCC`, `GND`, `MOSI/SI`, `MISO/SO`, `SCK/SCLK`, `CSN/CS`, `GDO0`), jamais à l'ordre des broches qui varie selon les vendeurs.
> 4. **Pas de broches (2,0 mm)** : certains petits modules CC1101 verts ont un espacement de 2,0 mm (plus fin que les câbles Dupont 2,54 mm). Vérifie que les fils tiennent bien sans court-circuit, ou soude les broches.

| Broche CC1101 | Broche ESP32 DevKit (`external`) | Rôle |
| :--- | :--- | :--- |
| **VCC** | **3V3** | Alimentation 3,3 V uniquement |
| **GND** | **GND** | Masse commune |
| **MOSI** (ou `SI`) | **GPIO 23** | SPI Data Out |
| **MISO** (ou `SO`) | **GPIO 19** | SPI Data In |
| **SCLK** (ou `SCK`) | **GPIO 18** | Horloge SPI |
| **CSN** (ou `CS`) | **GPIO 5** | Sélection puce SPI |
| **GDO0** | **GPIO 4** | Signal radio / interruption |
| **GDO2** | *(non connecté)* | — |

---

## 2. Flasher OpenProfalux & le connecter au Wi-Fi

1. Télécharge et flashe le firmware depuis **[github.com/Isno-Open/OpenProfalux](https://github.com/Isno-Open/OpenProfalux)** sur ton ESP32 — **choisis bien le binaire `external` (ESP32 DevKit classique)** qui utilise `GDO0 = GPIO 4` (la variante D1-mini utilise `GPIO 26`).
2. Au premier démarrage, connecte ton téléphone ou PC au Wi-Fi temporaire **`OpenProfalux_XXXX`** et ouvre **`http://192.168.4.1`**.
3. Renseigne le Wi-Fi de ta maison → l'ESP32 redémarre et devient joignable sur **`http://openprofalux-xxxx.local`** (avec le suffixe à 4 caractères affiché dans le portail) ou directement via **son adresse IP locale** (conseil : fixe son IP dans la box Internet, ex. `192.168.1.18`, c'est encore plus fiable que `.local`).
4. Dans l'onglet **System / Radio** d'OpenProfalux, vérifie que le module **CC1101** est bien détecté (`OK`).

---

## 3. Ajouter tes 3 volets (Cuisine, Ancien bureau, Pièce du fond)

Dans l'interface web d'OpenProfalux (`http://openprofalux-xxxx.local` ou son IP), pour chacun de tes 3 volets :
- **Méthode 1 — Rejeu (le plus rapide)** : clique sur Capture, appuie sur Monter / Stop / Descendre sur ta télécommande Profalux 868 MHz d'origine, enregistre le volet sous un nom simple sans accent :
  - `Cuisine`
  - `AncienBureau`
  - `PieceDuFond`
- **Méthode 2 — Enrôlement (recommandé si le moteur refuse le rejeu)** : OpenProfalux crée une télécommande virtuelle et l'enrôle comme télécommande supplémentaire du moteur (attends ~10 s après l'envoi de l'ordre d'enrôlement).

---

## 4. Relier à notre appli (PC `.exe` + Android `.apk`)

1. Ouvre **Volet Profalux** → onglet **Réglages** → carte **OpenProfalux 868 MHz (CC1101)**.
2. Bascule sur **Boîtier CC1101 Réel**.
3. Indique l'adresse (`http://openprofalux-xxxx.local` ou l'IP fixe affichée par OpenProfalux) et clique sur **Enregistrer & tester**.
4. Tes 3 anciens volets (*Volet Cuisine*, *Ancien bureau*, *Pièce du fond*) sont déjà configurés avec les IDs `Cuisine`, `AncienBureau` et `PieceDuFond` (modifiables via le petit crayon dans **Ma Maison**).

Dès que c'est connecté, les boutons **Tout ouvrir / Tout fermer**, le **contrôle en 4G** et tes **horaires lever/coucher du soleil** pilotent ensemble :
- Tes **6 VELUX** (passerelle locale)
- Ton **1 Profalux Zigbee 3.0** (*Volet Salon* via ESP32-C6)
- Tes **3 Profalux 868 MHz** (*Volet Cuisine*, *Ancien bureau*, *Pièce du fond* via OpenProfalux CC1101) !

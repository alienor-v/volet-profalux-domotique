# Guide d'installation Profalux 868 MHz (CC1101 intégré sur ESP32-C6)

Ce guide explique comment brancher ton module **CC1101 868 MHz** directement sur **la même carte ESP32-C6 SuperMini** que ton *Volet Salon*, pour piloter **tout sur un seul boîtier** :
- **Volet Salon** (Zigbee 3.0)
- **Volet Cuisine**, **Ancien bureau**, **Pièce du fond** (868,425 MHz KeeLoq via CC1101)
- **Contrôle en 4G** + **horaires solaires autonomes** !

---

## 1. Câblage ESP32-C6 SuperMini ↔ CC1101 868 MHz

![Schéma de câblage ESP32 DevKit vers CC1101 868 MHz](images/cablage-esp32-cc1101.svg)

> **⚠️ ATTENTION CRITIQUE :**
> 1. Branche **VCC uniquement sur `3V3` (3,3 V)** — **JAMAIS sur `5V`**, sinon le module CC1101 grille instantanément !
> 2. **Ne mets JAMAIS sous tension sans antenne** (antenne SMA 868 MHz vissée, ou fil rigide de **8,6 cm** soudé sur la pastille `ANT`).
> 3. Repère-toi toujours aux **noms écrits sur le circuit** (`VCC`, `GND`, `MOSI/SI`, `MISO/SO`, `SCK/SCLK`, `CSN/CS`, `GDO0`), jamais à l'ordre des broches qui varie selon les vendeurs.
> 4. **Pas de broches (2,0 mm)** : certains petits modules CC1101 verts ont un espacement de 2,0 mm (plus fin que les câbles Dupont 2,54 mm). Vérifie qu'aucun fil ne touche son voisin.

| Broche CC1101 V2.0 (2×4) | Broche ESP32-C6 SuperMini (18 broches) | Rôle |
| :--- | :--- | :--- |
| **Pin 2 — VCC** | **3V3** (à droite, au-dessus de GND) | Alimentation 3,3 V uniquement |
| **Pin 1 (carré) — GND** | **GND** (à droite, au-dessus de 5V) | Masse commune |
| **Pin 6 — MOSI** (ou `SI`) | **22** (tout en haut à gauche) | SPI Data Out |
| **Pin 7 — MISO** (ou `SO`) | **19** (à gauche) | SPI Data In |
| **Pin 5 — SCK** (ou `SCLK`) | **18** (à gauche) | Horloge SPI |
| **Pin 4 — CSN** (ou `CS`) | **5** (tout en haut à droite) | Sélection puce SPI |
| **Pin 3 — GDO0** | **4** (à droite) | Signal radio OOK |
| **Pin 8 — GDO2** | *(non connecté)* | — |

---

## 2. Mise à jour du firmware ESP32-C6 (conserve l'appairage du Salon !)

1. Rebranche ton ESP32-C6 SuperMini en USB-C sur le PC et flashe la mise à jour du firmware `volet_profalux_c6` (qui intègre désormais `cc1101_profalux.h`).
2. **Ton appairage Zigbee du Salon est 100 % conservé** (les partitions NVS/Zigbee ne sont pas effacées).
3. Au redémarrage, ouvre ton appli **Volet Profalux** → onglet **Appairage** : le badge affiche **`CC1101 : détecté ✓`**.

---

## 3. Enrôler tes 3 anciens volets (Cuisine, Ancien bureau, Pièce du fond)

Pour chacun des 3 volets (tes télécommandes murales d'origine continuent de marcher en parallèle !) :
1. Mets le volet en mode apprentissage avec sa télécommande Profalux 868 MHz d'origine.
2. Dans l'appli **Volet Profalux** → onglet **Appairage** → carte **Appairage 868 MHz — CC1101 intégré**, clique sur **Enrôler Cuisine** (ou **Ancien bureau** / **Pièce du fond**).
3. L'ESP32-C6 émet la trame d'enrôlement pendant ~5 s → le volet fait un petit va-et-vient de confirmation.

---

## 4. Activer le mode réel dans l'appli

1. Ouvre **Volet Profalux** → onglet **Réglages** → carte **Profalux 868 MHz (CC1101)**.
2. Bascule sur **Boîtier CC1101 Réel**.
3. Vérifie que l'adresse pointe sur ton ESP32-C6 (`http://volet.local` ou son IP locale) et clique sur **Enregistrer & tester**.

Tout fonctionne désormais sur **un seul boîtier** : **6 VELUX** + **Volet Salon (Zigbee)** + **3 anciens Profalux (868 MHz)** en Wi-Fi, en 4G et sur horaires solaires !

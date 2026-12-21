# 🪟 Notice d'installation — Volet Roulant Profalux Connecté (ESP32-C6)

> **Guide illustré pas à pas pour Profalux CalypsHOME Z300 / ZBL300**  
> ⏱️ **Temps total estimé :** ~20 minutes (à faire une seule fois) · 📱 **Compatible :** iOS, Android, Windows, Linux · ☀️ **Horaires solaires automatiques** (Lausanne par défaut)  
> *Tu préfères une version imprimable en PDF avec cases interactives ? Ouvre `Notice_Installation_Volet_Profalux.html` dans ton navigateur et clique sur « Imprimer / Enregistrer en PDF ».*

---

> 👋 **Bienvenue Utilisateur !**  
> Tu n'as pas besoin d'aimer la programmation ni de comprendre comment tout fonctionne à l'intérieur : tout a déjà été préparé pour toi. Suis simplement les étapes numérotées dans l'ordre et coche les petites cases au fur et à mesure. Ta télécommande **CalypsOne** continuera de fonctionner exactement comme avant !

---

## 📑 Sommaire rapide

1. [Ce que tu vas installer (Vue d'ensemble)](#1-ce-que-tu-vas-installer-vue-densemble) *(⏱️ 2 min)*
2. [Avant de toucher au volet : 2 minutes de sécurité](#2-avant-de-toucher-au-volet--2-minutes-de-sécurité) *(⏱️ 2 min)*
3. [Mettre en place l'ESP32-C6 (une seule fois)](#3-mettre-en-place-lesp32-c6-une-seule-fois) *(⏱️ ~10 min)*
4. [Que faire au niveau du volet Profalux & télécommande CalypsOne](#4-que-faire-au-niveau-du-volet-profalux--télécommande-calypsone) *(⏱️ 5 min)*
   - [🆘 Que faire si la télécommande CalypsOne ne répond plus ?](#-que-faire-si-la-télécommande-calypsone-ne-répond-plus-)
5. [Installer l'application sur tous tes appareils](#5-installer-lapplication-sur-tous-tes-appareils) *(⏱️ 3 min)*
6. [Programmer ton volet (Lever/Coucher du soleil & Jours)](#6-programmer-ton-volet-levercoucher-du-soleil--jours) *(⏱️ 3 min)*
7. [Dépannage rapide (FAQ)](#7-dépannage-rapide-faq) *(🛠️ Référence)*

---

## 1. Ce que tu vas installer (Vue d'ensemble)

Ton volet roulant **Profalux CalypsHOME (Z300 / ZBL300)** communique grâce à une petite radio sans fil appelée **Zigbee**. Les téléphones et les ordinateurs parlent **Wi-Fi**, pas Zigbee.

La carte **ESP32-C6** sert simplement de **petit traducteur autonome** : elle reçoit les commandes de ton téléphone ou de ton PC en Wi-Fi (`http://volet.local`) et les envoie aussitôt au moteur Profalux en Zigbee. Elle stocke aussi tes horaires en mémoire interne pour ouvrir et fermer ton volet toute seule, même quand ton téléphone est éteint !

![Schéma d'architecture complète du système reliant téléphone, PC, Wi-Fi, ESP32-C6 et volet Profalux](images/architecture-systeme.svg)  
*Schéma 1 — Vue d'ensemble du système : ton téléphone et ton PC parlent à l'ESP32-C6 en Wi-Fi, qui pilote le volet en Zigbee. Ta télécommande CalypsOne continue de fonctionner normalement en parallèle.*

### 🧰 Liste du matériel nécessaire

- **Une carte ESP32-C6** : au choix **ESP32-C6 DevKitC-1** ou **Seeed Studio XIAO ESP32-C6** (les deux sont 100% compatibles).
- **Un câble USB-C *data*** : capable de transférer des données (pas seulement un câble de charge basique). Il sert 10 minutes pour relier la carte au PC.
- **Un chargeur USB-C 5V** : un simple chargeur de téléphone pour laisser le boîtier branché dans la pièce du volet.
- **Un trombone** (ou outil d'éjection de carte SIM) : pour appuyer dans le petit trou **R** au dos de la télécommande CalypsOne.
- **Un ordinateur** (Windows, Mac ou Linux) : utilisé **une seule fois** à l'étape 3.

> 💡 **Astuce — Comment reconnaître un câble USB-C « data » ?**  
> Branche ton téléphone sur ton ordinateur avec ce câble : si ton PC voit le téléphone (et pas uniquement l'icône de charge), c'est un bon câble *data* !

### ✅ Checklist — Étape 1
- [ ] J'ai ma carte ESP32-C6 (DevKitC-1 ou XIAO ESP32-C6).
- [ ] J'ai un câble USB-C *data*, un chargeur USB-C 5V et un trombone.
- [ ] J'ai le nom exact (SSID) et le mot de passe de mon Wi-Fi maison.

---

## 2. Avant de toucher au volet : 2 minutes de sécurité

> ℹ️ **Info — Zéro bricolage électrique !**  
> Tout se passe par radio sans fil. Tu n'as **pas besoin d'ouvrir le coffre du volet**, ni de démonter un interrupteur, ni de toucher à un fil électrique.

Prends simplement 2 minutes pour faire ces 3 vérifications rassurantes :

1. **Repérer le disjoncteur du volet au tableau électrique :** trouve le levier qui alimente le volet (ou la pièce). En cas de doute, baisse-le 3 secondes et essaie la télécommande CalypsOne : si le volet ne bouge plus, c'est le bon ! Remets-le tout de suite sur **ON**.
2. **Noter sa position :** colle une petite étiquette dessus ou note son numéro dans le mémo en fin de notice.
3. **Garder cette notice sous la main** pendant les étapes 3 et 4 pour vérifier sereinement chaque réglage.

> ⚠️ **Attention — Pourquoi faire ce repérage maintenant ?**  
> Dans 95% des cas tu n'en auras pas besoin. Mais si la télécommande CalypsOne ou le volet se fige pendant un appairage, couper le disjoncteur 10 secondes permet de tout remettre d'aplomb calmement, sans appeler de dépanneur.

### ✅ Checklist — Étape 2
- [ ] J'ai repéré le disjoncteur du volet et noté son numéro.
- [ ] Le disjoncteur est sur **ON** et ma télécommande CalypsOne fonctionne.

---

## 3. Mettre en place l'ESP32-C6 (une seule fois)

Cette étape dure environ **10 minutes** et ne se fait qu'**une seule fois**. Ensuite, tu n'auras plus jamais besoin d'ouvrir Arduino IDE !

![Schéma des deux cartes ESP32-C6 compatibles : DevKitC-1 et Seeed XIAO ESP32-C6](images/esp32-c6-cartes.svg)  
*Schéma 2 — Repérage du port USB-C, du bouton **BOOT**, du bouton **RESET** et de la **LED d'état** sur les deux modèles de cartes ESP32-C6 supportés.*

### Étapes à suivre

1. **Télécharger Arduino IDE :** va sur `https://www.arduino.cc/en/software`, télécharge **Arduino IDE 2.x** (gratuit) et installe-le.
2. **Ajouter les cartes ESP32 d'Espressif (version 3.x obligatoire) :**
   - Ouvre Arduino IDE → menu **Fichier** → **Préférences**.
   - Dans *URL de gestionnaire de cartes supplémentaires*, colle exactement :
     ```text
     https://espressif.github.io/arduino-esp32/package_esp32_index.json
     ```
   - Clique sur **OK**.
   - Va dans **Outils** → **Type de carte** → **Gestionnaire de cartes…**, cherche **`esp32`** par *Espressif Systems* et installe une **version 3.x** (la plus récente).
3. **Ouvrir le programme du volet :** ouvre le fichier `firmware/volet_profalux_c6/volet_profalux_c6.ino` dans Arduino IDE.
4. **Renseigner ton Wi-Fi et ta carte dans l'onglet `config.h` :**  
   Clique sur l'onglet **`config.h`** — ce sont les **SEULES 3 lignes** à modifier :
   ```cpp
   // 1. Nom exact et mot de passe de ton Wi-Fi (2,4 GHz) :
   #define WIFI_SSID "NomDeTonWiFi"
   #define WIFI_PASS "MotDePasseDeTonWiFi"

   // 2. Décommente UNIQUEMENT ta carte (enlève // devant la tienne) :
   #define BOARD_ESP32_C6_DEVKITC_1
   // #define BOARD_XIAO_ESP32_C6
   ```
   > 💡 **Astuce :** « décommenter » signifie simplement **enlever les deux barres `//`** au début de la ligne de ta carte (et les laisser devant l'autre carte). Garde bien les guillemets `"..."` autour du nom et du mot de passe Wi-Fi !
5. **Brancher la carte ESP32-C6 au PC** avec le câble USB-C *data* (voir le Schéma 2 pour la bonne prise USB-C si tu as une DevKitC-1).
6. **⚠️ Vérifier les réglages CRITIQUES dans le menu `Outils` :**

   | Réglage dans « Outils » | Valeur exacte à choisir | Importance |
   | :--- | :--- | :--- |
   | **Type de carte** | `ESP32C6 Dev Module` *(ou `XIAO_ESP32C6`)* | Sélectionne ta puce |
   | **⚠️ Zigbee mode** | **`Zigbee ZCZR (coordinator/router)`** | **CRITIQUE** — Active le contrôle Zigbee |
   | **⚠️ Partition Scheme** | **`Zigbee ZCZR 4MB with spiffs`** | **CRITIQUE** — Mémoire Zigbee & horaires |
   | **USB CDC On Boot** | `Enabled` | Affiche l'IP dans le Moniteur Série |
   | **Port** | Ex. `COM4` (Windows) ou `/dev/ttyACM0` (Linux) | Le port USB de ta carte |

   > ⚠️ **Attention :** Si tu ne vois pas l'option `Zigbee mode` dans **Outils**, vérifie que tu as bien choisi `ESP32C6 Dev Module` (ou `XIAO_ESP32C6`) et installé la version **3.x** d'`esp32` à l'étape 2.

7. **Téléverser :** clique sur le bouton flèche **`→` (Téléverser)** en haut à gauche. Patiente 1 à 2 minutes (la première fois c'est un peu long, c'est normal !).
8. **Vérifier dans le Moniteur Série :** clique sur l'icône loupe **`🔍`** en haut à droite (règle la vitesse en bas sur **`115200 baud`**) et appuie une fois sur **RESET** si rien ne s'affiche. Tu dois voir :
   ```text
   WiFi connecté !
   Adresse locale : http://volet.local
   Adresse IP     : http://192.168.1.42   <-- Note TON adresse IP !
   Zigbee Coordinator prêt
   ```
9. **Débrancher du PC et installer dans la pièce :** branche maintenant l'ESP32-C6 sur un **simple chargeur USB-C 5V** dans la pièce du volet. Il consomme environ **1 Watt** (moins d'1 CHF par an) et est totalement silencieux.

### ✅ Checklist — Étape 3
- [ ] J'ai bien choisi `Zigbee ZCZR (coordinator/router)` et `Zigbee ZCZR 4MB with spiffs`.
- [ ] J'ai vu `http://volet.local` et l'adresse IP s'afficher dans le Moniteur Série.
- [ ] L'ESP32-C6 est maintenant branché sur un chargeur USB-C dans la pièce du volet.

---

## 4. Que faire au niveau du volet Profalux & télécommande CalypsOne

Il suffit maintenant de présenter ton volet Profalux CalypsHOME au boîtier ESP32-C6 (une seule fois).

![Schéma d'appairage Profalux CalypsOne : trou R au dos, 4 appuis courts + 1 appui long de 15 secondes](images/telecommande-calypsone-appairage.svg)  
*Schéma 3 — Appairage avec la télécommande CalypsOne : ouvrir le réseau Zigbee (120s), puis 4 appuis courts + 1 appui long de 15 secondes dans le trou **R**.*

### Étapes d'appairage

1. **Ouvrir le réseau Zigbee pendant 120 secondes :**
   - **Dans l'appli** (ou sur `http://volet.local`) → onglet **Réglages / Zigbee** → clique sur **`📡 Ouvrir le réseau Zigbee (120s)`**.
   - **Ou directement sur l'ESP32-C6** : maintiens appuyé le bouton **`BOOT`** pendant **5 secondes** (la LED clignote).
2. **Prendre un trombone** et repérer le petit trou **`R`** au dos de ta télécommande **CalypsOne**.
3. **Faire la séquence officielle Profalux** (pendant les 120 secondes) :
   - **4 appuis courts** dans le trou **`R`** (*clic — clic — clic — clic*).
   - Suivis immédiatement d'**1 appui long maintenu pendant 15 secondes complètes** (compte calmement jusqu'à 15 avant de relâcher !).
4. **Observer la confirmation :** le volet fait un **petit mouvement de va-et-vient**. Dans l'application, le statut passe à **`Zigbee : Appairé ✓`**.
5. **Tester les boutons :** appuie sur **`▲ Monter`**, **`■ Stop`** et **`▼ Descendre`** dans l'appli, et vérifie que ta CalypsOne continue de fonctionner.

> ⚠️ **Attention — Le volet est détecté (« Appairé ✓ ») mais ne bouge pas ?**  
> Certains moteurs Profalux CalypsHOME utilisent un profil radio différent (« variateur 0–100% »).  
> Va dans **Réglages** de l'appli, bascule **`Mode Profalux`** de **`Window Covering`** vers **`Dimmer`**, clique sur **Enregistrer** et retente `▲` / `▼`.  
> *(Si monter et descendre sont inversés, active simplement l'option **Inverser le sens** au même endroit.)*

---

### 🆘 Que faire si la télécommande CalypsOne ne répond plus ?

> ❤️ **Pas de panique !** Tu n'as rien cassé et tu n'as **pas besoin de faire venir un dépanneur**. Si un appairage a été interrompu en cours de route, le moteur ou la télécommande peut se mettre temporairement en attente.

![Schéma de réinitialisation propre au disjoncteur pour moteur Profalux et télécommande CalypsOne](images/reset-disjoncteur-profalux.svg)  
*Schéma 4 — Procédure sécurisée au disjoncteur pour redémarrer le moteur Profalux et réassocier la télécommande CalypsOne sans perdre les butées du volet.*

1. **Vérification rapide :** contrôle la pile de la télécommande CalypsOne et vérifie que le disjoncteur est bien sur **ON**.
2. **Redémarrage propre au disjoncteur :** coupe le disjoncteur du volet (repéré à l'étape 2) pendant **10 secondes complètes**, puis remets-le sur **ON**. Attends 5 secondes et essaie la CalypsOne : dans la plupart des cas tout refonctionne aussitôt !
3. **Si la CalypsOne ne répond toujours pas :** suis calmement les temps indiqués sur le **Schéma 4** pour réassocier la télécommande au moteur. Si tu veux repartir de zéro côté ESP32-C6, clique sur **Réinitialiser Zigbee** dans l'appli *(ne touche pas au Wi-Fi !)* puis refais tranquillement l'étape 4.

> ⚠️ **Attention :** Ne coupe/remets jamais le disjoncteur de multiples fois rapidement au hasard (cela risquerait de dérégler les butées haute/basse du moteur). Suis toujours une coupure calme de 10 secondes comme indiqué sur le Schéma 4.

### ✅ Checklist — Étape 4
- [ ] Le volet a confirmé l'appairage par un petit va-et-vient (« Zigbee : Appairé »).
- [ ] Les boutons `▲`, `■`, `▼` fonctionnent dans le bon sens.
- [ ] Ma télécommande CalypsOne répond toujours normalement.

---

## 5. Installer l'application sur tous tes appareils

Assure-toi simplement que ton appareil est sur le **même Wi-Fi** que l'ESP32-C6.

![Schéma d'installation de l'application sur Windows, Linux, Android et iOS](images/installation-mobile-pc.svg)  
*Schéma 5 — Installation en 1 minute sur Windows (`.exe`), Linux, Android (Chrome) et iPhone/iPad (Safari).*

### 🪟 Windows (`.exe` — aucune installation)
1. Ouvre le dossier `pc-app\windows\` et double-clique sur **`VoletProfalux.exe`**.
2. L'application se lance immédiatement et place une **icône dans la barre des tâches** (près de l'horloge).
3. **Clic droit sur cette icône** = menu express pour monter, stopper ou descendre le volet en 1 clic !

> 💡 **Astuce — Lancement automatique avec Windows :**  
> Appuie sur `Win + R`, tape `shell:startup`, appuie sur `Entrée`, puis place un raccourci de `VoletProfalux.exe` dans ce dossier.

### 🐧 Linux
- Lance le script d'installation depuis le dossier du projet :
  ```bash
  ./pc-app/linux/install-linux.sh
  ```
- Ouvre ensuite **« Volet Profalux »** depuis ton menu d'applications (ou lance directement `./pc-app/linux/volet-profalux.sh` sans installation).

### 🤖 Android (Téléphone / Tablette)
1. Ouvre **Chrome** et va sur `http://volet.local` *(ou sur l'IP locale notée à l'étape 3, ex. `http://192.168.1.42`)*.
2. Touche le menu **`⋮`** en haut à droite → **`Ajouter à l'écran d'accueil`** (ou *Installer l'application*) → Confirmer.

> ℹ️ **Info (Android) :** Tu peux aussi lancer l'interface mobile depuis un PC sur le même Wi-Fi avec `node mobile-app/serve-mobile.mjs`. Un build `.apk` natif via Capacitor est également disponible en option dans `mobile-app/`, mais la méthode Chrome ci-dessus offre déjà 100% des fonctionnalités !

### 🍎 iOS (iPhone / iPad)
1. Ouvre impérativement **Safari** *(pas Chrome)* et va sur `http://volet.local` (ou ton IP locale).
2. Touche l'icône **Partager** (carré avec flèche vers le haut `⬆️` en bas de l'écran).
3. Choisis **`Sur l'écran d'accueil`** → **`Ajouter`**.
4. L'icône s'installe sur ton écran et s'ouvre en **plein écran**, comme une vraie application !

### ✅ Checklist — Étape 5
- [ ] L'icône de l'appli est installée sur mon téléphone (Android ou iOS).
- [ ] J'ai testé l'appli sur mon PC (Windows ou Linux) si souhaité.

---

## 6. Programmer ton volet (Lever/Coucher du soleil & Jours)

Ton ESP32-C6 se synchronise automatiquement sur l'heure exacte via Internet (NTP), gère tout seul le changement d'heure été/hiver (fuseau suisse `CET-1CEST`), et calcule chaque jour le lever et le coucher du soleil pour ta ville.

### 📍 1. Régler ta ville
Dans **Réglages**, vérifie la ville : **Lausanne / EPFL** (`46.5197° N, 6.5660° E`) est pré-réglée par défaut. Tu peux changer de ville à tout moment et enregistrer ; l'appli affiche immédiatement les heures solaires du jour (ex. `☀️ Lever 08:11 · 🌙 Coucher 16:48`).

### 🗓️ 2. Exemples concrets de routines à recopier

| Routine | Jours | Déclencheur | Garde-fou (optionnel) | Action |
| :--- | :--- | :--- | :--- | :--- |
| **🌅 Semaine** | Lun → Ven | **Heure fixe : 07:30** | — | Ouvrir (100%) |
| **🥐 Week-end** | Sam, Dim | **Lever du soleil `+30 min`** | **Jamais avant `09:00`** | Ouvrir (100%) |
| **🌙 Soir (toute l'année)** | Tous les jours | **Coucher du soleil `+15 min`** | — | Fermer (0%) |
| **☀️ Pause fraîcheur (été)** | Tous les jours | Heure fixe : 13:00 | — | Position `50%` |

### ✈️ 3. Le Mode Vacances
Un seul interrupteur **`Mode Vacances`** en haut de l'onglet **Horaires** permet de mettre en pause toutes tes programmations d'un coup, puis de les réactiver à ton retour sans rien avoir à reconfigurer.

> 💡 **Astuce :** Tes horaires sont sauvegardés dans la mémoire interne (NVS) de l'ESP32-C6. Même si ton téléphone est éteint ou après une coupure de courant, tes programmations continuent de fonctionner toutes seules !

### ✅ Checklist — Étape 6
- [ ] Ma ville est bien réglée et les heures solaires s'affichent.
- [ ] J'ai programmé mes horaires préférés (semaine, week-end, coucher du soleil).

---

## 7. Dépannage rapide (FAQ)

| Symptôme | Cause probable | Solution immédiate |
| :--- | :--- | :--- |
| **L'ESP32-C6 n'apparaît pas dans `Outils → Port`** | Câble USB-C « charge uniquement » ou mauvaise prise USB-C sur la DevKitC-1. | Utilise un vrai câble *data* (celui de ton téléphone) et vérifie le Schéma 2. |
| **Pas d'option `Zigbee mode` dans Arduino IDE** | Mauvaise carte choisie ou paquet `esp32` en version 2.x au lieu de 3.x. | Installe `esp32` **3.x** dans le Gestionnaire de cartes et choisis `ESP32C6 Dev Module` (ou `XIAO_ESP32C6`). |
| **`http://volet.local` ne s'ouvre pas (Android / Windows)** | Certains routeurs ou téléphones Android ne gèrent pas le `.local` (mDNS). | Vérifie que tu es sur le même Wi-Fi, puis ouvre directement l'adresse IP locale (ex. `http://192.168.1.42`). |
| **Le Wi-Fi ne se connecte pas** | Faute de frappe dans `config.h` ou Wi-Fi uniquement en 5 GHz. | L'ESP32-C6 utilise le **Wi-Fi 2,4 GHz**. Vérifie `WIFI_SSID` et `WIFI_PASS` dans `config.h` et téléverse. |
| **Le volet ne fait pas de va-et-vient à l'appairage** | Fenêtre de 120s expirée ou appui long dans `R` inférieur à 15 secondes. | Relance « Ouvrir le réseau Zigbee (120s) », approche le boîtier et compte bien jusqu'à 15 secondes. |
| **« Zigbee : Appairé ✓ » mais le volet ne bouge pas** | Moteur Profalux au profil Zigbee `Dimmer`. | Dans **Réglages**, passe `Mode Profalux` de `Window Covering` à **`Dimmer`**, enregistre et retente `▲` / `▼`. |
| **Les boutons `▲` et `▼` sont inversés** | Sens d'enroulement inversé. | Active **Inverser le sens** dans **Réglages**. |
| **La télécommande CalypsOne ne répond plus** | Pile faible ou moteur en attente. | Vérifie la pile, puis coupe le disjoncteur **10 secondes** et remets sur ON (voir Section 4 et Schéma 4). |
| **Les horaires ne se déclenchent pas à la bonne heure** | Mode Vacances actif ou heure NTP non synchronisée. | Désactive le **Mode Vacances** et vérifie que l'heure affichée dans l'appli est exacte. |
| **Changement de box Wi-Fi ou de mot de passe** | Anciens identifiants Wi-Fi en mémoire. | Mets à jour `WIFI_SSID`/`WIFI_PASS` dans `config.h` et téléverse (horaires et Zigbee sont conservés). |

---

### 📝 Mon petit mémo personnel

- **Adresse IP de secours de mon ESP32-C6 :** `___________________________`
- **Numéro / Nom du disjoncteur du volet :** `___________________________`
- **Mode Profalux qui fonctionne :** `[ ] Window Covering   [ ] Dimmer`
- **Date d'installation :** `___________________________`

---
*Bravo 🎉 Ton volet Profalux CalypsHOME est maintenant connecté et autonome !*

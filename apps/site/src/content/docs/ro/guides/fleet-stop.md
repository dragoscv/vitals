---
title: Oprirea flotei
description: Ce este controlul de oprire a flotei, cum se numără un chat care lucrează și cum se citește starea lui prin API-ul din rețea.
---

Vitals are o pagină **Agenți AI** care coordonează agenții de programare ce lucrează pe această
mașină. Unul dintre controale este **oprirea flotei**: un singur comutator care spune fiecărui chat
să-și termine treaba și să se oprească. Există pentru momentul în care vrei mașina înapoi — o
repornire, o actualizare, o buclă scăpată de sub control — și trebuie să funcționeze chiar dacă un
chat e la mijlocul unui tur și nu ascultă.

## Ce este

Oprirea este un **zăvor** (latch), nu un mesaj. Este scrisă într-un fișier mic
(`%USERPROFILE%\.codai\coord\fleet-stop.json`), iar hook-urile editorului și ale CLI-ului citesc acel
fișier de fiecare dată când un chat termină un tur. Un mesaj singur nu ar fi de ajuns: poate fi
ratat, curățat sau nedistribuit — zăvorul este cel care ține oprirea. Este armat **înainte** de a se
trimite difuzarea, așa că un chat care nu primește niciodată mesajul tot se oprește la următoarea
rulare a hook-ului.

**Doar proprietarul îl curăță.** Un chat nu poate să anuleze oprirea flotei și nici un dispozitiv
împerecheat: curățarea zăvorului este o acțiune de control pe desktop, în mod deliberat neexpusă
prin API-ul din rețea.

## Cum se numără un chat care lucrează

Controlul arată câte chat-uri lucrează, iar numărul este o măsurătoare, nu o presupunere. Un chat
contează ca **lucrează** doar când fișierul lui de transcript a **crescut** într-o fereastră de
câteva secunde. Un fișier căruia i s-a schimbat doar marcajul de timp — o golire a bufferului, o
atingere, o copie de rezervă — apare ca **inactiv**, pentru că doar mtime ar declara o mașină
liniștită drept ocupată.

Acest număr este cel față de care se apasă oprirea: este citit chiar înainte de armarea zăvorului,
așa că înregistrarea păstrează numărul real de la momentul apăsării.

**O fereastră cu o singură eșantionare încă nu are un răspuns**, iar controlul spune asta în loc să
arate un zero: cine deschide pagina și apasă imediat ar vedea "0 din 0", ceea ce se citește ca _nu
lucra nimeni_ când adevărul este _nu s-a comparat încă nimic_. Până când fereastra poate răspunde,
numărul lipsește (`null` pe LAN, iar în toast și în istoric un număr fără total), iar o linie
scrisă înainte de această distincție se citește la fel.

## Ce înregistrează istoricul

Fiecare apăsare adaugă o linie în `fleet-stop-history.jsonl` (cea mai nouă la sfârșit). Fiecare
linie reține:

- **când** a fost cerută oprirea,
- **domeniul** — toți (`all`), un depozit (`repo`) sau un singur chat (`chat`) — și ținta lui,
- **de ce** a fost cerută,
- câți agenți activi au fost **atingși** de difuzare și
- câte chat-uri **lucrau** la momentul apăsării (absent când fereastra nu a putut spune).

Ultimele două sunt „câți din câți": `reached` din `activeBefore`. O apăsare este o cerere, nu un
rezultat — un chat prins la mijlocul unui tur îl va termina înainte să se oprească — așa că istoricul
spune ce s-a cerut, nu promite ce s-a întâmplat.

## Citirea prin rețea

`GET /api/v1/agents/fleet`, domeniu de citire. Întoarce zăvorul și ultimele 20 de opriri înregistrate:

```json
{
  "available": true,
  "status": {
    "armed": true,
    "armedAt": "2026-12-01T08:12:00Z",
    "reason": "repornire mașină",
    "lanesHeld": 2,
    "activeChats": 4
  },
  "history": [
    {
      "at": "2026-12-01T08:12:00Z",
      "scope": "all",
      "target": null,
      "reason": "repornire mașină",
      "reached": 8,
      "activeBefore": 22
    }
  ]
}
```

**Testează `available`, nu `armed`.** Pe o mașină fără stare agentq, ruta răspunde cu
`available: false` și `status: null` — starea pur și simplu nu poate fi citită aici, ceea ce este un
fapt diferit de un indicator `armed` care este `false`. Să citești un zăvor lipsă ca „flota rulează"
este singura greșeală pe care acest câmp există ca să o prevină.

Ruta cere un token împerecheat (domeniul de citire este suficient) și este accesibilă doar cât timp
[accesul la distanță](/ro/guides/remote-access/) este pornit. Face parte și din contractul complet
din
[`docs/api/openapi.yaml`](https://github.com/dragoscv/vitals/blob/main/docs/api/openapi.yaml).

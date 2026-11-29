# Listare Microsoft Store — română (ro-ro)

Se lipește fiecare bloc în Partner Center > Store listings > Romanian (Romania).
Limitele sunt cele din Partner Center, verificate în octombrie 2026 (surse și
numărul de caractere în `docs/store-research-2026-10.md`). Textul descrie doar
ce există în versiunea din Store: actualizarea automată proprie, înlocuirea
Task Manager, serviciul de senzori și CLI-ul nu sunt în pachetul MSIX.

## Nume produs

Vitals: System Monitor

(Store ID 9P95RK5VMGPJ — https://apps.microsoft.com/detail/9P95RK5VMGPJ. Numele „Vitals” singur este deja luat în Store.)

## Descriere scurtă (≤ 1000 caractere; în unele vederi apar doar primele 270)

Vezi ce face de fapt calculatorul tău și de ce merge greu. Procese cu nume și pictograme reale, temperaturi, starea unităților SSD, curățarea spațiului și un watchdog pentru blocaje. Gratuit, open source și privat.

## Descriere (≤ 10 000 caractere)

Îți merge greu PC-ul? Vitals îți spune de ce, pe înțelesul tuturor.

Apeși un buton și Vitals se uită la ce îți folosește acum procesorul, memoria, discul și rețeaua, și numește programul vinovat — „Chrome folosește cea mai mare parte a memoriei”, nu un zid de cifre.

PROCESE, MAI CLAR
• Numele reale ale aplicațiilor și pictograma fiecărui program, grupate și sortate după ce contează
• Totaluri deasupra fiecărei coloane, ca să vezi dintr-o privire cât de ocupat e tot calculatorul
• Consumul de energie și tendința lui, estimate din activitate — Windows nu raportează energia pe program, iar Vitals spune asta
• Cu clic dreapta închizi un program, îi schimbi prioritatea, îi aduci fereastra în față sau îi deschizi folderul
• Când închizi sau suspenzi un program, Vitals îți spune întâi ce urmează să se întâmple, iar ce e necesar pentru Windows cere confirmare înainte

PERFORMANȚĂ ȘI COMPONENTE
• Grafice în timp real pentru procesor, memorie, placa video, fiecare unitate de stocare și fiecare adaptor de rețea, fiecare tip în culoarea lui
• Frecvența procesorului și temperaturile fiecărei unități de stocare, ale plăcilor video NVIDIA și ale procesorului, acolo unde Windows le raportează
• Starea unităților SSD: cât a mai rămas din durata de viață estimată, orele de funcționare și datele scrise, acolo unde unitatea le raportează
• Opțional, încărcarea procesorului pe butonul din bara de activități cât fereastra e deschisă
• Inventarul componentelor, o vedere de tip Manager dispozitive, bateria și alimentarea

STOCARE
• Scanezi o unitate și o explorezi pe o hartă; găsești cele mai mari foldere și fișiere
• Pui deoparte ce nu-ți mai trebuie, verifici lista și trimiți totul în Coșul de reciclare dintr-un pas, de unde se poate recupera
• Eliberezi spațiul Windows cu instrumentele Windows (Curățare disc, DISM) și vezi cât s-a eliberat de fapt
• Curățare pentru programatori: rezultatele compilărilor, worktree-uri git nefolosite, cache-uri de pachete și resturi Docker, șterse doar după ce confirmi
• Când un fișier nu se poate șterge, Vitals îți spune ce program îl ține ocupat

ȘI ÎNCĂ
• Aplicații de pornire și servicii pe care le poți opri, porni sau dezactiva, cu intrările Microsoft ascunse până le ceri
• Un watchdog care observă când Windows nu mai răspunde, numește programul vinovat și îți propune să-l închizi, să-i scazi prioritatea sau să repornești un Explorer blocat. Nu închide nimic de unul singur
• Alerte, un panou configurabil, teme luminoasă și întunecată și zece culori de accent
• O vedere opțională a PC-ului de pe telefon sau televizor, în rețeaua de acasă, plus puncte de acces pentru Prometheus și Home Assistant — toate oprite implicit

Cifre oneste: când ceva nu se poate măsura, Vitals arată o liniuță, niciodată un zero inventat.

Privat din principiu: fără reclame, fără telemetrie, fără analiză și fără cont obligatoriu. Nimic nu pleacă de pe calculatorul tău decât dacă pornești singur accesul la distanță; singurele două conexiuni în plus — pagina Agenți AI, care se conectează la contul tău Codwen, și pagina Sănătate, care citește de pe un server vmui pe care îl rulezi tu — sunt oprite până le pornești.

Gratuit și open source (MIT). Disponibil în română și engleză.

## Ce e nou în această versiune (≤ 1500 caractere)

Ce e nou în 1.6.0

• Widgeturile pot ieşi din fereastra principală: fixează unul ca fereastră mică, deasupra a ceea ce lucrezi, ca inel sau card, şi ţine minte unde l-ai lăsat
• Un widget poate arăta o citire de pe alt calculator din reţea, iar fereastra lui nu primeşte acces la nimic altceva
• Widgetul de temperatură arată ventilatorul cel mai rapid şi puterea consumată de pachetul de procesor, atunci când calculatorul le raportează; un calculator care nu măsoară niciuna arată o liniuţă, niciodată un zero
• Widgeturile preiau culoarea aleasă, iar fiecare cuvânt afişat există în engleză şi în română
• Panoul widgetului era prea transparent ca să fie citit peste un desktop luminos, iar un inel fără procent de umplut nu desena nimic; ambele sunt reparate
• Fiecare unealtă Vitals arată acum marca Vitals şi versiunea, aşa că Windows nu îţi mai propune un program fără nume şi fără pictogramă

De asemenea, din 1.4: când citirile nu mai vin — un calculator care a adormit, un PC care nu mai răspunde — fereastra îți spune de cât timp nu a primit nimic și cere valorile actuale, în loc să aștepte o schimbare care poate să nu vină; un refuz se citește ca o propoziție în limba ta; o citire pe care calculatorul nu a făcut-o apare ca o liniuță, nu ca un zero; un ecran care nu se încarcă îți dă o propoziție simplă și o cale de a reîncerca; iar pagina Agenți AI se conectează la contul tău Codwen, cu o cheie din versiunea anterioară mutată singură.

## Funcții (până la 20, ≤ 200 caractere fiecare)

- Un răspuns simplu, din citiri în timp real, la „de ce îmi merge greu PC-ul?”
- Procese cu numele reale ale aplicațiilor, pictogramele programelor și acțiuni la clic dreapta
- Totaluri pentru tot calculatorul deasupra fiecărei coloane de procese
- Consumul de energie și tendința lui pentru fiecare program, estimate din activitate
- Aduci în față fereastra oricărei aplicații direct din lista de procese
- Grafice în timp real pentru procesor, memorie, placa video, unități de stocare și rețea
- Temperaturile procesorului, ale plăcilor video NVIDIA și ale fiecărei unități de stocare
- Starea unităților SSD: durata de viață rămasă, orele de funcționare și datele scrise
- Frecvența procesorului și, opțional, încărcarea lui pe butonul din bara de activități
- Harta spațiului de stocare, cu cele mai mari foldere și fișiere
- Curățare pe care o verifici întâi, cu ștergere în Coșul de reciclare, de unde se poate recupera
- Curățare pentru programatori: compilări, cache-uri, worktree-uri și resturi Docker
- Aplicații de pornire și servicii pe care le poți opri sau porni
- Watchdog care numește programul blocat și poate reporni Explorer
- Inventarul componentelor și o vedere de tip Manager dispozitive
- Alerte și un panou configurabil, cu teme luminoasă și întunecată
- Vedere opțională a PC-ului de pe telefon sau televizor, în rețeaua de acasă
- Puncte de acces pentru Prometheus și Home Assistant, oprite implicit
- Fără reclame, fără telemetrie, fără cont obligatoriu
- Gratuit și open source (MIT), în română și engleză

## Cuvinte cheie (până la 7, ≤ 40 caractere fiecare, ≤ 21 de cuvinte în total)

task manager, monitor sistem, pc lent, temperatura procesor, curățare disc, sănătate ssd, aplicații pornire

## Capturi de ecran (PNG 1920 × 1080, legendă ≤ 200 caractere fiecare)

Aceleași fișiere și aceeași ordine ca în listarea în engleză (`screenshots/`);
aplicația din capturi este în engleză, legendele sunt în română.

| Fișier                      | Legendă                                                                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `01-dashboard-dark.png`     | Panoul principal: un rând îți spune dacă ceva are nevoie de atenție, deasupra graficelor pentru procesor, memorie, disc și rețea. |
| `02-diagnosis-dark.png`     | „De ce merge greu calculatorul?” se uită la tot deodată și răspunde pe înțeles.                                                   |
| `03-processes-dark.png`     | Fiecare program cu pictograma lui și totalurile pentru tot calculatorul deasupra fiecărei coloane.                                |
| `04-performance-dark.png`   | Grafice în timp real pentru procesor, memorie, placa video, fiecare unitate și placă de rețea.                                    |
| `05-storage-dark.png`       | Vezi ca hartă ce ocupă o unitate, apoi curăță în siguranță prin Coșul de reciclare.                                               |
| `06-remote-access-dark.png` | Opțional: asociezi telefonul cu un cod QR și urmărești calculatorul din rețeaua de acasă.                                         |
| `01-dashboard-light.png`    | Același panou, în tema deschisă.                                                                                                  |
| `02-diagnosis-light.png`    | Un verdict pe înțeles, în tema deschisă.                                                                                          |
| `03-processes-light.png`    | Procese cu pictograme și totaluri, în tema deschisă.                                                                              |
| `04-performance-light.png`  | Graficele de performanță, în tema deschisă.                                                                                       |

`07-widgets-dark.png` și `07-widgets-light.png` sunt ecranul despre care este
vorba versiunea 1.6.0: widgeturile, care nu apăreau deloc în cele zece imagini
încărcate la prima trimitere (S26-68). Parcurgerea le produce la final, ca să
poată fi adăugate fără să schimbe numerotarea de mai sus.

Partner Center acceptă zece capturi pentru desktop, iar parcurgerea produce acum
paisprezece fișiere: șase întunecate, șase deschise și perechea de widgeturi.
Zece se încarcă. Capturile cu spațiul de stocare și cu accesul de la distanță în
tema deschisă stau în folder pentru site, dar nu se încarcă, ceea ce lasă
`04-performance-light.png` ca fișierul care iese, ca să intre widgeturile
întunecate: varianta întunecată de performanță arată deja aceleași grafice, în
timp ce ecranul cu widgeturi nu apare nicăieri altundeva.

## Politica de confidențialitate

https://vitals.dragoscatalin.ro/ro/privacy/

## Contact pentru asistență

dragoscv12@gmail.com

# KM-PRONA – Prototyp aplikace pro odbavení zákazníků (TO-BE)

Seminární projekt **OMO1 – Úkol č. 6** (navazující na analýzu AS-IS a návrh TO-BE modelu z Ú1–Ú5).  
**Autoři:** Lukáš Smolík, Jiří Beneš

## Popis prototypu
Webový funkční prototyp simuluje cílový proces (TO-BE) prodeje pohonných hmot a doplňkového zboží na čerpací stanici **KM-PRONA**. Aplikace nevyžaduje backend a ukládá stav do `localStorage` prohlížeče (vhodné pro přímé nasazení na **GitHub Pages**).

### Pokryté části procesu a funkční požadavky (Ú5)
1. **Venkovní platební terminál u stojanu (OPT – `UC-01`, `FR-01` až `FR-03`, `ST-01`, `ST-02`):**
   - Pre-autorizace platební karty (blokace 3 000 Kč) a automatické odemčení stojanu.
   - Simulace odběru paliva a automatické zaúčtování skutečné částky po zavěšení pistole s uvolněním zbytku blokace.
   - Vystavení daňového dokladu (tisk nebo QR kód).
2. **Pokladna obsluhy (POS – `UC-02`, `FR-04` až `FR-06`, `ST-03`, `ST-04`):**
   - Automatické spárování stojanu s ANPR kamerou (SPZ a vizuální náhled).
   - Kombinace tankování s doplňkovým zbožím ze shopu (káva, bageta, kapalina do ostřikovačů).
   - Odbavení platby kartou nebo v hotovosti.
3. **Standardizovaný zápis o nezaplacení (`UC-03`, `FR-07`, `NFR-02`):**
   - Při zamítnuté platbě na pokladně umožní obsluze otevřít předvyplněný formulář incidentu (stojan, částka, SPZ z kamery), validovat povinné údaje, zašifrovat číslo dokladu dle GDPR a uvolnit stojan.
4. **Zákaznický displej (Live Sync – `FR-04`, `FR-05`):**
   - Živý náhled stojanu, SPZ a položek nákupu směrem k zákazníkovi pro eliminaci záměny stojanů.
5. **Databáze & Auditní log (`NFR-04`):**
   - Přehled uložených entit (`Transakce`, `Uctenka`, `Zapis_Nezaplaceni`) a časová osa všech systémových událostí.

## Návod k otestování scénářů (Akceptační kritéria)
* **Happy Path 1 (`AC-01`, `AC-02`):** V záložce *1. Venkovní terminál (OPT)* ponechte platnou kartu, klikněte na *Autorizovat kartu*, zvolte *Preset: 1 260 Kč* a klikněte na *Zavěsit pistoli*. Ověřte stržení 1 260 Kč a uvolnění 1 740 Kč.
* **Výjimka 1 (`AC-06`):** Na OPT zvolte *Karta s nedostatečným zůstatkem (DECLINED)* – stojan zůstane uzamčen a v DB nejsou uložena citlivá karetní data.
* **Happy Path 2 (`AC-03`, `AC-04`):** V záložce *2. Pokladna obsluhy (POS)* klikněte na *+ Tankování Stojan 4 (AC-03: 1 000 Kč)*, klikněte na dlaždici Stojanu 4, přidejte *Kávu (65 Kč)*, zkontrolujte *3. Zákaznický displej* a proveďte platbu kartou (1 065 Kč).
* **Výjimka 2 (`AC-05`):** Přidejte tankování na Stojanu 3, přepněte simulátor terminálu na *DECLINED*, klikněte na *Zaplatit kartou (POS)* a následně otevřete *Zápis o nezaplacení (UC-03)*. Vyplňte údaje a uložte.

# TCW Spielbetrieb 2026

Digitale Plattform für den Spielbetrieb des **TC Waidberg**: öffentliche
Vereins- und Interclub-Seite, ein internes Verwaltungswerkzeug und eine
eigenständige Turnier-Website für den **Waidcup** – inklusive begehbarem
3D-Rundgang der Anlage.

Das Projekt ist ein **npm-Monorepo** (TypeScript). Aus ihm werden mehrere
eigenständige Web-Apps gebaut, die sich Datenbank und Kernlogik teilen. Alle
Daten stammen aus offiziellen Quellen – **SwissTennis** (Spieltermine,
Resultate, Turniere), **MyTennis** (Spielerprofile) und **GotCourts**
(Platzbelegung) – und werden regelmässig automatisch importiert.

---

## Die Apps

### 1. Öffentliche Vereins-Website

> Frontend `products/spielbetrieb/web` · Server `products/spielbetrieb/server` · Port **8092** (live),
> **8090** (Default im Code)

Die öffentliche Seite des Vereins mit dem gesamten Interclub- und
Vereinsbetrieb. Was Besucher:innen hier finden:

- **Teams** – alle Interclub-Teams (Damen/Herren) mit Aufstellung, Klassierung,
  Captain und direkten Links zu den MyTennis-Profilen.
- **Trainingsplan** – Trainingszeiten je Wochentag auf einem Platzraster.
- **Interclub-Matches** – Spieltermine mit Resultaten, laufend aktualisiert.
- **Resultate & Team-Challenge** – Ergebnisse der Begegnungen.
- **Spielermatches** – die komplette Match­historie eines Spielers übers Jahr,
  über alle Wettbewerbe hinweg (Interclub, Team-Challenge, Turniere).
- **Klassierungen** – Klassierungsänderungen der Vereinsmitglieder.
- **Turniere** – Turnierübersicht inkl. Tableau/Turnierbaum.
- **Agenda** – Termine des Vereins.
- **Plätze** – Live-Platzbelegung (aus GotCourts) neben einem laufend
  aktualisierten Webcam-Standbild der Anlage.
- **Ticker** – ein clubweiter Ergebnis-Ticker der zuletzt gespielten Matches,
  mit „Mehr anzeigen" zum Nachladen.

Mehrsprachig (DE/EN/FR/IT) und mit mehreren Farb-Themes.

### 2. Adminbereich (intern)

> Frontend `products/admin/web` · Server `products/admin/server` · Port **8093** (live),
> **8091** (Default im Code)

Das interne Verwaltungswerkzeug (nur im LAN erreichbar). Damit pflegt der
Verein alle Inhalte der öffentlichen Seite:

- **Teams, Spieler, Klassierungen, Trainingsslots** (komfortables Bulk-Grid),
  **Turniere** und **Einstellungen** – jeweils mit voller CRUD-Bearbeitung.
- **Aktionen** – Importe und Abgleiche manuell anstossen.

Der Admin-Prozess führt zusätzlich die **Hintergrund-Jobs** aus: stündlicher
Import der SwissTennis-Spieltermine und -Resultate (ClubResult), Turnier-Polling
sowie der Abgleich von Klassierungen und Spielermatches – jeweils schonend mit
Zwischenspeicher und Jitter.

### 3. Waidcup-Turnier-Website

> Frontend `products/waidcup/web` · Server `products/waidcup/server` · Port **8096**

Eine komplett eigenständige Website für das Vereinsturnier **Waidcup**, mit
eigenem Prozess und eigener URL (liest dieselbe Datenbank read-only):

- **Standort & Infos** – Anreise, Karte, Turnier-Infos und Hinweise.
- **Turnierbaum** – die Tableaus mit Sieger-Hervorhebung.
- **Matches & Order of Play** – Tagesspielplan als Courts×Zeiten-Raster.
- **Live** – ein Live-Board der laufenden und nächsten Partien.
- **Webcam** & **Kiosk** – Kiosk-Ansicht für Grossbildschirme vor Ort, die
  vollständig mit der Fenstergrösse skaliert.
- **3D-Tour** – ein **begehbarer 3D-Rundgang** der Anlage (Three.js): frei
  bewegen, Live-Screens (Standort/Infos/Order of Play/Live) an den Wänden,
  Zählapparate an den Plätzen – und man kann sogar mit der Maus einen Tennisball
  werfen.

### Geteilte Bausteine (Packages)

Keine eigenständigen Apps, sondern die gemeinsame Grundlage aller drei Websites:

- **`@tcw/shared`** – isomorphe Typen, Konstanten, Übersetzungen und reine
  Domänenlogik (Sortierung, Namensabgleich).
- **`@tcw/core`** – Datenbankzugriff (PostgreSQL über Kysely), Konfiguration, die Integrationen zu
  SwissTennis/MyTennis/GotCourts sowie alle Backend-Dienste und Import-Jobs.
- **`@tcw/tournament-ui`** – geteilte React-Bausteine (Turnierbaum, Matchliste,
  Sprach-/Theme-Umschalter, i18n).

---

## Architektur

- **Backend:** Node.js + Fastify + Kysely/pg (TypeScript). Getrennte
  Prozesse pro App zur strikten Sicherheitstrennung; jeder Server liefert seine
  API **und** das gebaute Frontend aus.
- **Frontend:** React 19 + Vite 6 + TypeScript, drei getrennte SPAs.
- **Datenbank:** PostgreSQL 18 auf dem TrueNAS, eine Datenbank `tcw` mit einem Schema je Bereich;
  Migrationen in `packages/db/migrations`.
- **Monorepo:** npm-Workspaces mit den obigen `@tcw/*`-Paketen.

```
packages/shared        Typen, Konstanten, i18n, reine Domänenlogik
packages/core          DB, Konfiguration, SwissTennis-/MyTennis-/GotCourts-Integration, Dienste
packages/tournament-ui Geteilte React-Komponenten (Turnierbaum, Matchliste, …)
products/spielbetrieb/server     Öffentliche API + Auslieferung des Vereins-Frontends (live 8092)
products/admin/server      Interne Admin-API + Admin-Frontend + Hintergrund-Jobs (live 8093)
products/waidcup/server    Waidcup-API + Auslieferung der Waidcup-Seite (Port 8096)
products/spielbetrieb/web        React-SPA der öffentlichen Vereins-Seite (Dev-Port 5173)
products/admin/web         React-SPA des Adminbereichs (Dev-Port 5174)
products/waidcup/web    React-SPA der Waidcup-Seite inkl. 3D-Tour (Dev-Port 5176)
data/                  i18n-Ressourcen
packages/db            PostgreSQL-Migrationen und Rollen
scripts/               Migrationen anwenden, Importe, Backfills, 3D-Snapshot-Sync
docs/                  Status, Deployment und Design-/Implementierungsdokumente
```

---

## Installation & lokal starten

Voraussetzung: **Node.js 22+** und ein lokaler Wegwerf-PostgreSQL 18, z. B. mit podman (nur an
127.0.0.1, ohne Passwort):

```bash
npm install
podman run -d --name tcw-pg -p 127.0.0.1:55434:5432 -e POSTGRES_HOST_AUTH_METHOD=trust docker.io/library/postgres:18
podman exec -i tcw-pg psql -U postgres < packages/db/sql/roles.sql
podman exec tcw-pg psql -U postgres -c "CREATE DATABASE tcw OWNER tcw_migrator TEMPLATE template0 ENCODING 'UTF8' LOCALE 'C'"
DATABASE_URL=postgres://tcw_migrator@127.0.0.1:55434/tcw npm run pg:migrate
podman exec tcw-pg psql -U postgres -d tcw -c "INSERT INTO core.cutover (source) VALUES ('ic'), ('helfer')"
export DATABASE_URL=postgres://postgres@127.0.0.1:55434/tcw
```

Die Datenbank ist danach leer. Für echte Daten einen Dump der Live-Datenbank mit `pg_restore` in
`tcw` einspielen — nur lokal, er enthält Namen und gehört nie ins Repo.

Alle Apps zusammen im Entwicklungsmodus (Vereins-Seite + Admin + APIs):

```bash
npm run dev          # Public-API, Admin-API und beide Vite-Server gemeinsam
```

- Öffentliche Vereins-Seite: <http://localhost:5173>
- Adminbereich: <http://localhost:5174>

Die Waidcup-Seite separat starten (API + Frontend):

```bash
npm run dev:waidcup         # Waidcup-API + Vite-Server
```

- Waidcup-Seite: <http://localhost:5176>

Die Vite-Server leiten `/api`-Anfragen automatisch an die jeweilige Backend-API
weiter (8090 / 8091 / 8096).

### Nützliche Befehle

```bash
npm run typecheck    # TypeScript-Prüfung über alle Pakete
npm run lint         # ESLint (Flat Config, inkl. React-Hooks-Regeln)
npm run build        # Produktions-Build aller Frontends
TCW_TEST_PG_URL=postgres://postgres@127.0.0.1:55434/postgres npm test   # alle Tests (gegen PostgreSQL)
npm run sync:tcw3d   # 3D-Rundgang-Snapshot aus dem separaten 3DTCW-Repo holen
```

Weitere Skripte: `refresh:tournaments` (Turniere von SwissTennis aktualisieren),
`backfill:player-matches`, `backfill:player-registry`, `import:agenda`.

### Konfiguration (Umgebungsvariablen)

| Variable | Default | Zweck |
| --- | --- | --- |
| `DATABASE_URL` | – (Pflicht) | PostgreSQL-Verbindung; ohne sie startet kein Server |
| `IC_PUBLIC_PORT` | `8090` | Port der öffentlichen Vereins-API (live auf **8092** gesetzt) |
| `IC_ADMIN_PORT` | `8091` | Port der Admin-API (live auf **8093** gesetzt) |
| `IC_WAIDCUP_PORT` | `8096` | Port der Waidcup-API |
| `IC_PUBLIC_HOST` | `0.0.0.0` | Bind-Adresse Public |
| `IC_ADMIN_HOST` | `127.0.0.1` | Bind-Adresse Admin (LAN-intern) |
| `ADMIN_ORIGIN` | `http://localhost:5174` | Adresse des Admins im Browser (Passkeys, CSRF), live `https://tcwadmin.sterostxc.ch` |
| `TRUSTED_PROXY` | – | Adresse des Reverse-Proxys, dessen `X-Real-IP` gilt |
| `IC_SWISSTENNIS_CACHE_TTL` | `7200` | Cache-Dauer für Turnier-Abrufe (Sek.) |
| `IC_RESULTS_CACHE_TTL` | `86400` | Cache-Dauer der IC-Ergebnisse (Sek.) |

> **Ports 8090/8091 nicht mit dem Livesystem verwechseln.** Das sind die Defaults im Code — und
> zugleich die Ports des noch laufenden **Altsystems**. Der Neubau läuft live auf **8092/8093**;
> die Start-Wrapper auf dem Server überschreiben `IC_PUBLIC_PORT` und `IC_ADMIN_PORT`
> entsprechend.

### Deployment & Dokumentation

Beides steht im gemeinsamen Obsidian-Vault, nicht mehr in diesem Repository:

- **Spielbetrieb:** `~/Vault/10-Projekte/TCW/Spielbetrieb/Spielbetrieb.md`
- **Waidcup:** `~/Vault/10-Projekte/TCW/Waidcup/Waidcup.md`

Dort finden sich Architektur, Datenmodell, der komplette Deploy-Ablauf, bekannte Fallen und die
Begründungen hinter den Entscheidungen. Einstieg: `~/Vault/00-Start.md`.

Konkrete Hosts, Serverpfade und Zugangsdaten stehen bewusst nur dort.

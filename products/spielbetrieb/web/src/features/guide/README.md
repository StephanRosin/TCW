# Schläger- & Saitenguide

Im TCW-Spielbetrieb unter Spieler → Schläger- & Saitenguide. Die React-Ansicht lädt erst bei Aufruf von `#guide` und bietet die Unterseiten `#guide/rackets`, `#guide/strings`, `#guide/pros` und `#guide/physics`. Sprache und Theme kommen vom Spielbetrieb.

## Lokal prüfen

Im Monorepo mit den installierten Workspace-Abhängigkeiten arbeiten.

```sh
npm -w @tcw/web-public run test
npm -w @tcw/web-public run build
npm -w @tcw/web-public run preview
```

Für die Vereinsdaten nutzt der Vite-Proxy `IC_PUBLIC_API_URL` (Voreinstellung localhost, Port 8090). Die Materialdaten brauchen keine API. Bei der Entwicklung mit `npm run dev:public-web` gibt es nur die interaktive Ansicht. Der Produktionsbuild erzeugt zusätzlich 20 HTML-Lesefassungen ohne Skripte, etwa `/de/guide/rackets.html`. Diese enthalten Texte, Grafiken und aufklappbare Datenblätter. Die Links ohne JavaScript stehen im noscript-Element der Startseite. Der Spielbetrieb liefert alles über seinen eigenen Webserver aus.

## Daten pflegen

- Pro Modellgeneration und Variante einen Eintrag in `data/rackets.json` anlegen. Kopf in in², Länge und Balance in mm ab Griffende, Masse in g. `unstrung` und `bareBalance` gelten ohne Saiten. `weight`, `balance`, `sw` und `tw` stammen aus dem bespannten Vergleichsdatensatz unter `lab`. SW und TW in kg·cm². `altWeight` nur mit `altSource`. Preise sind einzelne Katalogangaben mit Währung.
- In `data/strings.json` stehen Nenndurchmesser in mm. Profil 0 ist rund, positive Werte zählen Kanten. Für ein separat belegtes Profil `shapeSource` angeben. `test` beschreibt die konkrete Probe mit gemessenem Durchmesser, Steifigkeit in lb/in und Spannungsverlust in lb nach USRSA. Der Messdurchmesser kann vom Nenndurchmesser abweichen.
- `data/pro-setups.json` trennt beworbenen und berichteten Rahmen. Die Spannungen in kgf sind längs und quer geordnet. Ein einzelner Gesamtwert belegt nur das erste Feld. Abweichende Berichte mit eigener URL unter `alternate` speichern. `verifiedAt` ist der Tag der Quellenprüfung und sagt nichts über das Alter des Setups aus.
- Belege für Erklärtexte in `data/sources.json` ergänzen. Unbekannte Werte bleiben null. Der Build prüft Quellen, Datum, Herkunftskategorie und Felder in `validate.ts`. Keine Netzabfragen beim Build.
- Texte für alle vier Sprachen liegen in den JSON-Dateien neben `Pages.tsx`. In den Listen für Bedienfelder trennt das Komma die Einträge, bei `sceneInfo` und `types` der Schrägstrich. Die Reihenfolge entspricht der Zuordnung in `model.ts` und `Lab.tsx`.

## Grenzen und Prüfung

Die Zusatzmasse wird als Punktmasse um die 10-cm-Achse gerechnet. Das sind keine Messungen am eigenen Rahmen. Drei und neun Uhr teilen sich die angegebene Masse. Die Trägheit beim Schwungvergleich umfasst nur den Schläger. Der Flugvergleich integriert mit 10 ms Zeitschritt, 57 g Ballmasse, 33 mm Radius, Luftdichte 1,2 kg/m³, konstantem Widerstandsbeiwert 0,55 und illustrativem Auftrieb proportional zur Drehzahl. Der Finder und das Hybridprofil verwenden redaktionelle Richtwerte. Die Animationen illustrieren Zusammenhänge und sind keine Vorhersage einer bestimmten Bespannung.

Geprüft in Chromium bei 320, 390 und 1280 CSS-Pixeln, inklusive Sprachwechsel, Kameras, reduzierter Bewegung, Regler, Suche und Lesefassung ohne JavaScript. Für eine Messung auf einem echten Mittelklasse-Handy je Szene beim Drehen, Zoomen und Verstellen der Parameter die Bildrate und Eingabeverzögerung protokollieren. Ein solcher Gerätetest steht noch aus.

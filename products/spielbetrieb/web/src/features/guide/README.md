# Schläger- & Saitenguide

Im TCW-Spielbetrieb unter Spieler → Schläger- & Saitenguide. Die React-Ansicht lädt erst bei Aufruf von `#guide` und bietet die Unterseiten `#guide/rackets`, `#guide/strings`, `#guide/pros` und `#guide/tips`. Sprache und Theme kommen vom Spielbetrieb.

## Lokal prüfen

Im Monorepo mit den installierten Workspace-Abhängigkeiten arbeiten.

```sh
npm -w @tcw/web-public run test
npm -w @tcw/web-public run build
npm -w @tcw/web-public run preview
```

Für die Vereinsdaten nutzt der Vite-Proxy `IC_PUBLIC_API_URL` (Voreinstellung localhost, Port 8090). Die Materialdaten brauchen keine API. Bei der Entwicklung mit `npm run dev:public-web` gibt es nur die interaktive Ansicht. Der Produktionsbuild erzeugt zusätzlich 20 HTML-Lesefassungen ohne Skripte, etwa `/de/guide/rackets.html`. Diese enthalten Texte, Grafiken und aufklappbare Datenblätter. Die Links ohne JavaScript stehen im noscript-Element der Startseite. Der Spielbetrieb liefert alles über seinen eigenen Webserver aus.

## Auswahl und Modellbilder

Der Schlägerfinder fragt in acht Schritten nach Spielstärke, Punktaufbau, Vorhanddrall, bisherigem unbespanntem Gewicht, Kraftreserven nach einer Stunde, Ziel, Häufigkeit und Armempfindlichkeit. Der Saitenfinder nutzt fünf Fragen und schlägt eine durchgehende Bespannung, eine Hybridvariante und einen ersten Test der Spannung vor. Beide Finder unterscheiden zwischen flacher Vorhand, etwas oder viel Topspin, variabler Spielweise und unbekanntem Drall. Der Drall beeinflusst die Modellreihenfolge, der Gewichtsbereich bleibt davon unabhängig.

In `play.ts` stehen die Auswahlregeln und die sieben Saitenkombinationen. Die drei kg-Werte pro Kombination gelten für die einheitliche Bespannung, die Hybrid-Längssaite und die Hybrid-Quersaite. Die prominent angezeigten Empfehlungen enthalten die Längenkorrektur bereits. Optional ersetzt die bisherige Spannung den Startwert für dieselbe Saite im selben Schläger. Die Hybridwerte bleiben davon unabhängig. Die Startwerte sind redaktionelle Testvorschläge. Ein automatischer Abgleich mit den Spannungsgrenzen einzelner Rahmen ist nicht enthalten. Die Fragen und die Ergebnisdarstellung stehen in `Finder.tsx`.

Unter `#guide/tips` zeigt `Practice.tsx` sechs Materialvergleiche für den Platz. Die Abschnitte zu Returns und Torsionsstabilität lesen die Messwerte aus `data/rackets.json`. Die Texte unter `practice` und die Tests der Beispielpaare müssen bei einem Modellwechsel mitgepflegt werden. Frühere Vorschau-Links mit `#guide/physics` öffnen dieselben Tipps. Die statische Lesefassung liegt unter `/<sprache>/guide/tips.html`.

Die 41 Illustrationen in `public/guide/frames` zeigen angenäherte Geometrien und Farben. Varianten derselben Reihe mit gleicher Kopfgrösse, Längenklasse und gleichem Saitenbild teilen sich ein Bild. Zum Nachzeichnen im Verzeichnis dieser README Blender 5.3 und `cwebp` verwenden. Das folgende Beispiel erneuert eine Datei. Ohne Modellnamen werden alle Bilder erzeugt. Der Web-Build verwendet die eingecheckten WebP-Dateien.

```sh
blender -b --python-exit-code 1 -P frame-art.py -- ezone-100-16x19
```

## Daten pflegen

- Pro Modellgeneration und Variante einen Eintrag in `data/rackets.json` anlegen. Kopf in in², Länge und Balance in mm ab Griffende, Masse in g. `unstrung` und `bareBalance` gelten ohne Saiten. `weight`, `balance`, `sw` und `tw` stammen aus dem bespannten Vergleichsdatensatz unter `lab`. SW und TW in kg·cm². `altWeight` nur mit `altSource`. Preise sind einzelne Katalogangaben mit Währung.
- In `data/strings.json` stehen Nenndurchmesser in mm. Profil 0 ist rund, positive Werte zählen Kanten. Für ein separat belegtes Profil `shapeSource` angeben. `test` beschreibt die konkrete Probe mit gemessenem Durchmesser, Steifigkeit in lb/in und Spannungsverlust in lb nach USRSA. Der Messdurchmesser kann vom Nenndurchmesser abweichen.
- `data/pro-setups.json` enthält unter `ranking` den Stichtag und die Quellen der beiden Einzelranglisten. Den Stand bei einer Aktualisierung manuell mit den Top 20 beider Touren abgleichen. Unter `players` sind ATP und WTA nach Rang verschränkt. Jede Tour muss die Ränge 1 bis 20 genau einmal in aufsteigender Folge enthalten. Weitere Beispiele haben `rank: null`. Der Filter gilt auch für diese Beispiele. Die Lesefassung zeigt alle Einträge.
- Pro Spieler sind beworbener und berichteter Rahmen getrennt. Bei fehlenden Saiten bleiben `mains` und `crosses` leer. Für ein belegtes Paar ohne bekannte Reihenfolge enthält nur `combination` die beiden Saiten. Die Spannungen in kgf sind längs und quer geordnet. Ein einzelner Gesamtwert belegt nur das erste Feld. Die Karte zeigt eine Quelle, kennzeichnet rein beworbene Modelle und lässt fehlende Spannungen weg. Gleiche Saiten oder Spannungen erscheinen nur einmal. Ist eine Spannung nur für eine andere Bespannung belegt, steht diese separat in `tensionReport` mit eigenen Saiten, kg-Werten und Quellenangaben. Die Karte zeigt die Spannung ausschliesslich bei dieser zweiten Bespannung und verlinkt deren Quelle. Wenn nur die Längssaite bekannt ist, bleiben Quersaite und Querspannung leer. Weitere Berichte unter `alternate` bleiben intern. `verifiedAt` ist der Tag der Quellenprüfung und sagt nichts über das Alter des Setups aus.
- Belege für Erklärtexte in `data/sources.json` ergänzen. Unbekannte Werte bleiben null. Der Build prüft Quellen, Datum, Herkunftskategorie und Felder in `validate.ts`. Keine Netzabfragen beim Build.
- Texte für alle vier Sprachen liegen in den JSON-Dateien neben `Pages.tsx`. Bei Auswahlfeldern trennt das Komma die Einträge, bei `types` der Schrägstrich. Antworten und Beispiele im Finder sind durch Semikola getrennt. Die Reihenfolge von Antworten und zugehörigen Beispielen muss in allen Sprachen übereinstimmen.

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

## Auswahl und Modellbilder

Der Schlägerfinder fragt in acht Schritten nach Spielstärke, Punktaufbau, Vorhanddrall, bisherigem unbespanntem Gewicht, Kraftreserven nach einer Stunde, Ziel, Häufigkeit und Armempfindlichkeit. Der Saitenfinder nutzt fünf Fragen und schlägt eine durchgehende Bespannung, eine Hybridvariante und einen ersten Test der Spannung vor. Beide Finder unterscheiden zwischen flacher Vorhand, etwas oder viel Topspin, variabler Spielweise und unbekanntem Drall. Der Drall beeinflusst die Modellreihenfolge, der Gewichtsbereich bleibt davon unabhängig.

In `play.ts` stehen die Auswahlregeln und die sieben Saitenkombinationen. Die drei kg-Werte pro Kombination gelten für die einheitliche Bespannung, die Hybrid-Längssaite und die Hybrid-Quersaite. Die prominent angezeigten Empfehlungen enthalten die Längenkorrektur bereits. Optional ersetzt die bisherige Spannung den Startwert für dieselbe Saite im selben Schläger. Die Hybridwerte bleiben davon unabhängig. Die Startwerte sind redaktionelle Testvorschläge. Ein automatischer Abgleich mit den Spannungsgrenzen einzelner Rahmen ist nicht enthalten. Die Fragen und die Ergebnisdarstellung stehen in `Finder.tsx`. Die Route `#guide/physics` heisst in der Navigation «Praxistipps». `Practice.tsx` ordnet sechs Spielsituationen je einen ersten Hinweis, einen Platztest, eine Erklärung und den passenden Link zu. Die Inhalte liegen unter `practice` in den vier Sprachdateien. Die sieben 3D-Ansichten stehen in einem separaten aufklappbaren Abschnitt. Der Viewer lädt erst, wenn dieser geöffnet und der Modellbereich sichtbar ist. Die statischen Seiten bieten die gleichen Tipps und aufklappbare Grafiken ohne JavaScript.

Die 41 Illustrationen in `public/guide/frames` zeigen angenäherte Geometrien und Farben. Varianten derselben Reihe mit gleicher Kopfgrösse, Längenklasse und gleichem Saitenbild teilen sich ein Bild. Zum Nachzeichnen im Verzeichnis dieser README Blender 5.3 und `cwebp` verwenden. Das folgende Beispiel erneuert eine Datei. Ohne Modellnamen werden alle Bilder erzeugt. Der Web-Build verwendet die eingecheckten WebP-Dateien.

```sh
blender -b --python-exit-code 1 -P frame-art.py -- ezone-100-16x19
```

## Daten pflegen

- Pro Modellgeneration und Variante einen Eintrag in `data/rackets.json` anlegen. Kopf in in², Länge und Balance in mm ab Griffende, Masse in g. `unstrung` und `bareBalance` gelten ohne Saiten. `weight`, `balance`, `sw` und `tw` stammen aus dem bespannten Vergleichsdatensatz unter `lab`. SW und TW in kg·cm². `altWeight` nur mit `altSource`. Preise sind einzelne Katalogangaben mit Währung.
- In `data/strings.json` stehen Nenndurchmesser in mm. Profil 0 ist rund, positive Werte zählen Kanten. Für ein separat belegtes Profil `shapeSource` angeben. `test` beschreibt die konkrete Probe mit gemessenem Durchmesser, Steifigkeit in lb/in und Spannungsverlust in lb nach USRSA. Der Messdurchmesser kann vom Nenndurchmesser abweichen.
- `data/pro-setups.json` trennt beworbenen und berichteten Rahmen. Die Spannungen in kgf sind längs und quer geordnet. Ein einzelner Gesamtwert belegt nur das erste Feld. Die Karte zeigt eine Quelle, kennzeichnet rein beworbene Modelle und lässt fehlende Spannungen weg. Gleiche Saiten oder Spannungen erscheinen nur einmal. Abweichende Berichte bleiben mit eigener URL unter `alternate` für die Redaktion erhalten. `verifiedAt` ist der Tag der Quellenprüfung und sagt nichts über das Alter des Setups aus.
- Belege für Erklärtexte in `data/sources.json` ergänzen. Unbekannte Werte bleiben null. Der Build prüft Quellen, Datum, Herkunftskategorie und Felder in `validate.ts`. Keine Netzabfragen beim Build.
- Texte für alle vier Sprachen liegen in den JSON-Dateien neben `Pages.tsx`. In den Listen für Bedienfelder trennt das Komma die Einträge, bei `sceneInfo` und `types` der Schrägstrich. Antworten und Beispiele im Finder sind durch Semikola getrennt. Die Reihenfolge von Antworten und zugehörigen Beispielen muss in allen Sprachen übereinstimmen.

## Grenzen und Prüfung

Die Zusatzmasse wird als Punktmasse um die 10-cm-Achse gerechnet. Das sind keine Messungen am eigenen Rahmen. Drei und neun Uhr teilen sich die angegebene Masse. Die Trägheit beim Schwungvergleich umfasst nur den Schläger. Der Flugvergleich integriert mit 10 ms Zeitschritt, 57 g Ballmasse, 33 mm Radius, Luftdichte 1,2 kg/m³, konstantem Widerstandsbeiwert 0,55 und illustrativem Auftrieb proportional zur Drehzahl. Der Finder und das Hybridprofil verwenden redaktionelle Richtwerte. Die Animationen illustrieren Zusammenhänge und sind keine Vorhersage einer bestimmten Bespannung.

Geprüft in Chromium bei 320, 390 und 1280 CSS-Pixeln, inklusive Sprachwechsel, Kameras, reduzierter Bewegung, Regler, Suche und Lesefassung ohne JavaScript. Für eine Messung auf einem echten Mittelklasse-Handy je Szene beim Drehen, Zoomen und Verstellen der Parameter die Bildrate und Eingabeverzögerung protokollieren. Ein solcher Gerätetest steht noch aus.

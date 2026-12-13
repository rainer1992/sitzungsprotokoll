# Sitzungsprotokoll – Tablet-App (iPad und Android)

Web-App, die man wie eine App auf den Startbildschirm legt. Sie kann alles wie das Windows-Programm,
**außer Sprachaufnahme und Claude-Auswertung**: Protokoll erfassen, Teilnehmer, Aufgaben, Kontakte,
Archiv, PDF im gleichen Layout, Versand über die Mail-App des Geräts.

Die Daten liegen **nur auf dem Gerät**. Ausgetauscht wird mit Windows über Backup-Dateien auf OneDrive.

## 1. Einmalig: im Internet bereitstellen (GitHub Pages, kostenlos)
Der Programmcode muss über `https://` erreichbar sein. Er enthält keine Vereinsdaten, Kontakte oder Protokolle
(die kommen erst über das Backup aufs Gerät).

1. Auf github.com anmelden → **New repository**, Name z. B. `sitzungsprotokoll`, **Public**, anlegen.
2. Im neuen Repository **Add file → Upload files** und den **Inhalt** dieses Ordners `Tablet-App`
   hineinziehen (alle Dateien und die Ordner `fonts`, `icons`, `vendor`; nicht `LIESMICH.md` nötig) → **Commit changes**.
3. **Settings → Pages**: Source „Deploy from a branch“, Branch `main`, Ordner `/ (root)` → **Save**.
4. Nach ein bis zwei Minuten ist die App erreichbar unter `https://<benutzername>.github.io/sitzungsprotokoll/`.

**Neue Programmversion:** In `sw.js` die Zeile `VERSION` ändern (z. B. Datum) und die geänderten Dateien
wieder hochladen. Die Geräte holen sich die neue Fassung beim nächsten Öffnen (eventuell zweimal öffnen).

## 2. Auf dem Gerät installieren
* **iPad / iPhone:** Adresse in **Safari** öffnen → Teilen-Symbol → **Zum Home-Bildschirm**.
* **Android:** Adresse in **Chrome** öffnen → Menü ⋮ → **App installieren** (bzw. „Zum Startbildschirm hinzufügen“).

Danach immer über das Symbol starten. Die App funktioniert dann auch ohne Internet.
Die **OneDrive-App** sollte auf dem Gerät installiert und angemeldet sein.

## 3. Erster Start: Daten vom PC holen
1. **PC:** Einstellungen → Datensicherung → **Backup erstellen**. Die Datei landet im OneDrive-Ordner
   `Sitzungsprotokoll-Abgleich` (einmalig prüfen, ob dort als Ordner eingetragen).
2. **Tablet:** Einstellungen → **Backup vom PC einlesen** → OneDrive → `Sitzungsprotokoll-Abgleich` →
   neueste Datei wählen → Übersicht prüfen → **Einlesen**.
   Damit sind Kontakte, Vorlagen, Fußzeile, Kopfzeilenbild, Protokolle und Aufgaben da.

## 4. Abgleich im Alltag
**Tablet → PC**
1. Tablet: Einstellungen → **Backup erstellen** → **Auf OneDrive speichern**
   * iPad: „In Dateien sichern“ → OneDrive → `Sitzungsprotokoll-Abgleich` → Sichern
   * Android: „OneDrive“ wählen → Ordner `Sitzungsprotokoll-Abgleich` → Hochladen
2. PC: Einstellungen → Datensicherung → **Backup-Datei wählen** → im OneDrive-Ordner die Tablet-Datei
   (`Protokoll-Backup_Tablet_…zip`) wählen → Übersicht prüfen → Einlesen.

**PC → Tablet:** genauso, nur umgekehrt (PC „Backup erstellen“, Tablet „Backup vom PC einlesen“).

Regeln (auf beiden Seiten gleich):
* Es wird **nichts gelöscht**. Was fehlt, kommt dazu.
* Wurde dasselbe auf beiden Seiten geändert, gilt der **zuletzt geänderte** Stand (Uhrzeit der Geräte muss stimmen).
* Wer etwas löscht, muss es auf beiden Seiten löschen – sonst kommt es beim nächsten Abgleich zurück.
* Vorlagen/E-Mail-Texte werden nur übernommen, wenn sie fehlen oder das Häkchen gesetzt ist.
* Vor jedem Einlesen wird automatisch eine Sicherung angelegt (am PC in `data/sicherungen`, am Tablet im Gerät).

## 5. Protokoll versenden am Tablet
Versand-Schritt → **Adressen kopieren** → **Per Mail teilen** → Mail-App wählen (PDF, Anhänge und Text sind
schon eingefügt) → ins Feld „An“ tippen, **Einsetzen**, Betreff prüfen, senden → in der App
„Als gesendet markieren“. Die Word-Datei und die Ablage im Speicherordner macht weiterhin der PC
(nach dem Einlesen „Dateien ablegen“).

## Wichtig
* Die Daten liegen im Speicher der App. Wer die App löscht oder in Safari/Chrome „Websitedaten löschen“ wählt,
  löscht auch die Protokolle → **regelmäßig ein Backup auf OneDrive legen** (die App erinnert daran).
* Backups sind nicht verschlüsselt – nur im eigenen OneDrive ablegen.

## Technik
* Reines HTML/JavaScript, kein Server. Speicher: IndexedDB. Offline über `sw.js`.
* PDF: Nachbau von `protokoll/pdf.py` (gleiche Maße und gleicher Zeilenumbruch; geprüft: gleicher Text,
  gleiche Zeilen- und Seitenumbrüche wie das Windows-PDF).
* Backup-Format und Abgleichregeln: wie `protokoll/backup.py` (`oeamtc-protokoll-backup`, Version 1).
* Zum lokalen Testen: im Projektordner `python -m http.server 8790 --directory Tablet-App`, dann `http://localhost:8790`.
* Fremdbestandteile: pdf-lib (MIT), @pdf-lib/fontkit (MIT), JSZip (MIT), Schrift „ProtokollSchrift“ =
  verkleinerte, umbenannte Fassung von Carlito (SIL Open Font License 1.1, siehe `fonts/OFL.txt`).

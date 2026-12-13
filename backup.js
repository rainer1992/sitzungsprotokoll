"use strict";
// Backup und Abgleich – gleiches Dateiformat und gleiche Regeln wie protokoll/backup.py der Windows-App:
// Es wird nichts gelöscht. Fehlende Einträge kommen hinzu, bei Unterschieden gilt der zuletzt geänderte Stand.
const Backup = (() => {
  const FORMAT = "oeamtc-protokoll-backup";
  const CONTENT_FIELDS = ["kuerzel", "name", "email", "rolle", "standard_status", "erhaelt_mail"];
  const TASK_CONTENT = ["verantwortlich", "text", "faellig", "erledigt"];
  const KEEP_SAFETY = 3;
  const pending = new Map();

  const stamp = () => now().replace("T", "_").replace(/:/g, "").replace(/(\d{4}-\d{2}-\d{2})_(\d{6})/, "$1_$2");
  const deviceName = (s) => (s.geraet || "Tablet").replace(/[^\w-]/g, "") || "Tablet";

  async function build(label) {
    const s = await settings();
    const [kontakte, protokolle, aufgaben, anhaenge] = await Promise.all([contacts(), getAll("protokolle"), getAll("aufgaben"), getAll("anhaenge")]);
    const uidOf = new Map(protokolle.map((p) => [p.id, p.uid]));
    const zip = new JSZip();
    const data = {
      format: FORMAT, version: 1, erstellt: now(), pc: s.geraet || "Tablet",
      kontakte: kontakte.map((c) => ({ id: c.id, uid: c.uid, ...Object.fromEntries(CONTACT_FIELDS.map((k) => [k, c[k]])), geaendert: c.geaendert || "" })),
      protokolle: protokolle.sort((a, b) => a.id - b.id).map((p) => ({ id: p.id, uid: p.uid, datum: p.datum, daten: p.daten, geaendert: p.geaendert, gesendet: p.gesendet || null, ablage: [] })),
      aufgaben: aufgaben.sort((a, b) => a.id - b.id).map((t) => ({ ...t, protokoll_uid: uidOf.get(t.protokoll_id) || null })),
      einstellungen: Object.fromEntries([...SHARED_SETTINGS, "absender_name"].filter((k) => k in s).map((k) => [k, s[k]])),
    };
    zip.file("backup.json", JSON.stringify(data, null, 1));
    for (const a of anhaenge) {
      const uid = uidOf.get(a.protokoll_id);
      if (uid) zip.file(`anhaenge/${uid}/${a.name}`, a.daten);
    }
    const blob = await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    return { name: `${label}_${deviceName(s)}_${stamp()}.zip`, daten: blob };
  }

  async function create() {
    const { name, daten } = await build("Protokoll-Backup");
    await writeBatch([{ store: "einstellungen", put: now(), key: "letztes_backup" }]);
    return new File([daten], name, { type: "application/zip" });
  }

  async function open(file) {
    let zip, data;
    try {
      zip = await JSZip.loadAsync(file);
      const entry = zip.file("backup.json");
      if (!entry) throw new Error("backup.json fehlt");
      data = JSON.parse(await entry.async("string"));
      if (data.format !== FORMAT || data.version !== 1) throw new Error("unbekanntes Format");
    } catch (error) {
      throw new ApiError(`Das ist keine gültige Backup-Datei dieses Programms (${error.message}).`);
    }
    return { zip, data };
  }

  const newer = (theirs, ours) => (theirs || "") >= (ours || "");
  const equalBytes = (a, b) => a.byteLength === b.byteLength && a.every((v, i) => v === b[i]);

  async function merge(zip, data, apply, takeSettings) {
    const areas = Object.fromEntries(["Kontakte", "Protokolle", "Aufgaben", "Einstellungen", "Dateien"].map((k) => [k, { neu: [], aktualisiert: [], behalten: [] }]));
    const note = (area, kind, label) => areas[area][kind].push(label);
    const [kontakte, protokolle, aufgaben, stored] = await Promise.all([getAll("kontakte"), getAll("protokolle"), getAll("aufgaben"), settingsStored()]);
    const ops = [];
    const nextId = {
      kontakte: kontakte.reduce((m, r) => Math.max(m, r.id), 0) + 1,
      protokolle: protokolle.reduce((m, r) => Math.max(m, r.id), 0) + 1,
      aufgaben: aufgaben.reduce((m, r) => Math.max(m, r.id), 0) + 1,
    };
    const rows = { kontakte: new Map(kontakte.map((r) => [r.id, r])), protokolle: new Map(protokolle.map((r) => [r.id, r])), aufgaben: new Map(aufgaben.map((r) => [r.id, r])) };
    function write(table, values, rowId = null) {
      if (!apply) return rowId;
      let row;
      if (rowId === null) { rowId = nextId[table]++; row = { ...values, id: rowId }; }
      else row = { ...rows[table].get(rowId), ...values };
      rows[table].set(rowId, row);
      ops.push({ store: table, put: row });
      return rowId;
    }

    // ---- Kontakte: zuerst eindeutige Kennungen, dann Namen ----
    const contactIds = new Map(), used = new Set(), matches = new Map();
    for (const key of [(r) => r.uid, (r) => String(r.name).trim().toLocaleLowerCase("de")]) {
      data.kontakte.forEach((theirs, index) => {
        if (matches.has(index)) return;
        const found = kontakte.find((o) => !used.has(o.id) && key(o) === key(theirs));
        if (found) { matches.set(index, found); used.add(found.id); }
      });
    }
    data.kontakte.forEach((theirs, index) => {
      const ours = matches.get(index);
      const values = Object.fromEntries([...CONTACT_FIELDS, "reihenfolge", "geaendert", "uid"].map((k) => [k, theirs[k]]));
      let id;
      if (!ours) { note("Kontakte", "neu", theirs.name); id = write("kontakte", values); }
      else {
        id = ours.id;
        if (CONTENT_FIELDS.some((k) => ours[k] !== theirs[k])) {
          if (newer(theirs.geaendert, ours.geaendert)) { note("Kontakte", "aktualisiert", theirs.name); write("kontakte", values, id); }
          else note("Kontakte", "behalten", ours.name);
        } else if (ours.uid !== theirs.uid) write("kontakte", { uid: theirs.uid }, id);
      }
      contactIds.set(theirs.id, id);
    });

    // ---- Protokolle ----
    const local = new Map(protokolle.map((r) => [r.uid, r]));
    const protocolIds = new Map();
    const strip = (d) => ({ ...d, teilnehmer: (d.teilnehmer || []).map(({ kontakt_id, ...rest }) => rest) });
    for (const theirs of data.protokolle) {
      const content = clone(theirs.daten);
      for (const person of content.teilnehmer || []) person.kontakt_id = contactIds.get(person.kontakt_id) ?? null;
      const [y, m, d] = theirs.datum.split("-");
      const label = `Sitzung vom ${d}.${m}.${y}`;
      const values = { datum: theirs.datum, daten: content, geaendert: theirs.geaendert, uid: theirs.uid };
      const ours = local.get(theirs.uid);
      if (!ours) {
        note("Protokolle", "neu", label);
        protocolIds.set(theirs.uid, [write("protokolle", { ...values, gesendet: theirs.gesendet || null }), true]);
        continue;
      }
      const changed = !same(strip(ours.daten), strip(content));
      const sent = !!theirs.gesendet && !ours.gesendet;
      if (changed && newer(theirs.geaendert, ours.geaendert)) { write("protokolle", values, ours.id); note("Protokolle", "aktualisiert", label); }
      else if (changed) note("Protokolle", "behalten", label);
      if (sent) {
        write("protokolle", { gesendet: theirs.gesendet }, ours.id);
        if (!changed) note("Protokolle", "aktualisiert", `${label} (als gesendet markiert)`);
      }
      protocolIds.set(theirs.uid, [ours.id, false]);
    }

    // ---- Aufgaben ----
    const usedTasks = new Set();
    for (const theirs of data.aufgaben) {
      const protocolId = (protocolIds.get(theirs.protokoll_uid) || [null])[0];
      const ours = aufgaben.find((o) => !usedTasks.has(o.id) && o.uid === theirs.uid) ||
        aufgaben.find((o) => !usedTasks.has(o.id) && o.protokoll_id === protocolId && o.text === theirs.text && o.verantwortlich === theirs.verantwortlich);
      const label = `${theirs.verantwortlich}: ${theirs.text}`.replace(/^[: ]+|[: ]+$/g, "");
      const values = { ...Object.fromEntries([...TASK_CONTENT, "geaendert", "uid"].map((k) => [k, theirs[k]])), protokoll_id: protocolId };
      if (!ours) { note("Aufgaben", "neu", label); write("aufgaben", values); continue; }
      usedTasks.add(ours.id);
      if (TASK_CONTENT.some((k) => ours[k] !== theirs[k])) {
        if (newer(theirs.geaendert, ours.geaendert)) { note("Aufgaben", "aktualisiert", label); write("aufgaben", values, ours.id); }
        else note("Aufgaben", "behalten", label);
      }
    }

    // ---- Einstellungen: fehlende immer, sonst nur auf Wunsch ----
    for (const [key, value] of Object.entries(data.einstellungen || {})) {
      if (!TABLET_SETTINGS.includes(key) || same(key in stored ? stored[key] : DEFAULT_SETTINGS[key], value)) continue;
      const missing = !(key in stored) || blank(stored[key]);
      if (missing || takeSettings) {
        note("Einstellungen", missing ? "neu" : "aktualisiert", key);
        if (apply) ops.push({ store: "einstellungen", put: clone(value), key });
      } else note("Einstellungen", "behalten", key);
    }

    // ---- Dateien: Anhänge und Kopfzeilenbild; abgelegte PDF/Word-Dateien bleiben in Windows ----
    const byUid = new Set(data.protokolle.map((p) => p.uid));
    for (const name of Object.keys(zip.files)) {
      const entry = zip.files[name];
      const parts = name.split("/");
      if (entry.dir || parts.length < 2) continue;
      if (name === "vorlage/kopfzeile.jpeg") {
        const content = await entry.async("uint8array");
        const current = await getOne("dateien", "kopfzeile");
        if (current && equalBytes(new Uint8Array(current), content)) continue;
        note("Dateien", current ? "aktualisiert" : "neu", "Kopfzeilenbild");
        if (apply) ops.push({ store: "dateien", put: content, key: "kopfzeile" });
        continue;
      }
      if (parts[0] !== "anhaenge" || parts.length !== 3 || !byUid.has(parts[1])) continue;
      const fileName = safeName(parts[2]);
      const [rowId, isNew] = protocolIds.get(parts[1]);
      if (rowId === null) { note("Dateien", "neu", fileName); continue; }
      const content = await entry.async("uint8array");
      const current = isNew ? null : await getOne("anhaenge", [rowId, fileName]);
      if (current) {
        if (!equalBytes(new Uint8Array(current.daten), content)) note("Dateien", "behalten", fileName);
        continue;
      }
      note("Dateien", "neu", fileName);
      if (apply) ops.push({ store: "anhaenge", put: { protokoll_id: rowId, name: fileName, typ: "", daten: content } });
    }

    if (apply) await writeBatch(ops);
    return { pc: data.pc || "", erstellt: data.erstellt || "", bereiche: areas };
  }

  async function check(file) {
    const { zip, data } = await open(file);
    const id = newUid();
    pending.clear();
    pending.set(id, { zip, data });
    return { id, ohne: await merge(zip, data, false, false), mit: await merge(zip, data, false, true) };
  }

  async function restore(id, takeSettings) {
    const entry = pending.get(id);
    if (!entry) fail("Bitte die Backup-Datei erneut wählen.");
    // Sicherung des bisherigen Stands im Gerät (die letzten drei bleiben erhalten)
    const safety = await build("vor-dem-Einlesen");
    const old = (await getAll("sicherungen")).sort((a, b) => (a.zeit < b.zeit ? 1 : -1)).slice(KEEP_SAFETY - 1);
    await writeBatch([{ store: "sicherungen", put: { zeit: now(), ...safety } }, ...old.map((s) => ({ store: "sicherungen", del: s.zeit }))]);
    const result = await merge(entry.zip, entry.data, true, takeSettings);
    await writeBatch([{ store: "einstellungen", put: now(), key: "letzter_abgleich" }]);
    pending.delete(id);
    return { ...result, sicherung: safety.name };
  }

  async function lastSafety() {
    const list = (await getAll("sicherungen")).sort((a, b) => (a.zeit < b.zeit ? 1 : -1));
    return list.length ? new File([list[0].daten], list[0].name, { type: "application/zip" }) : null;
  }

  return { create, check, restore, lastSafety };
})();

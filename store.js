"use strict";
// Lokaler Datenspeicher (IndexedDB) und Fachlogik der Tablet-App.
// Die Funktion api() bildet die Schnittstelle der Windows-App nach, damit die Oberfläche gleich bleibt.

const DEFAULT_SETTINGS = {
  ort: "",
  clubabend_zusatz: "19:00 Uhr",
  tagesordnung: [
    { titel: "Begrüßung", ueberschrift: "", text: "" },
    { titel: "Feststellung der Beschlussfähigkeit", ueberschrift: "", text: "" },
    { titel: "Genehmigung Protokoll der letzten Sitzung", ueberschrift: "", text: "" },
    { titel: "Berichte", ueberschrift: "", text: "" },
    { titel: "Allfälliges", ueberschrift: "", text: "" },
  ],
  fusszeile: "",
  dateiname: "Sitzungsprotokoll {datum_jmt}",
  mail_betreff: "Sitzungsprotokoll vom {datum}",
  mail_text: "Hallo Kollegen,\n\nim Anhang befindet sich das Sitzungsprotokoll vom {datum}.\n\nBeste Grüße\n{absender_name}",
  absender_name: "",
  // nur auf diesem Gerät
  geraet: "Tablet",
  letztes_backup: "",
  letzter_abgleich: "",
};
// Werte, die zwischen Windows und Tablet ausgetauscht werden (wie SHARED_SETTINGS in backup.py)
const SHARED_SETTINGS = ["ort", "clubabend_zusatz", "tagesordnung", "fusszeile", "dateiname", "mail_betreff",
  "mail_text", "smtp_server", "smtp_port", "smtp_benutzer", "imap_server"];
// Diese Werte liest das Tablet aus einem Backup; Mailserver-Daten braucht es selbst nicht.
const TABLET_SETTINGS = ["ort", "clubabend_zusatz", "tagesordnung", "fusszeile", "dateiname", "mail_betreff",
  "mail_text", "absender_name"];
const CONTACT_FIELDS = ["kuerzel", "name", "email", "rolle", "standard_status", "erhaelt_mail", "reihenfolge"];
const TASK_FIELDS = ["protokoll_id", "verantwortlich", "text", "faellig", "erledigt"];

class ApiError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (message, status) => { throw new ApiError(message, status); };

// ---------------- Hilfen ----------------
const pad = (n) => String(n).padStart(2, "0");
function now() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
const today = () => now().slice(0, 10);
const newUid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`).replace(/[^0-9a-f]/gi, "").toLowerCase().slice(0, 32).padEnd(32, "0");
const clone = (o) => JSON.parse(JSON.stringify(o));
// Vergleich unabhängig von der Reihenfolge der Schlüssel (wie == bei Python-Dicts)
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
  return v;
}
const same = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
// "leer" im Sinne von Python (None, "", 0, False, [], {})
const blank = (v) => v === null || v === undefined || v === "" || v === 0 || v === false ||
  (Array.isArray(v) && !v.length) || (typeof v === "object" && v && !Array.isArray(v) && !Object.keys(v).length);

function parseIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}
const deDay = (d) => `${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}`;

function safeName(name) {
  name = String(name).split(/[\\/]/).pop().replace(/[<>:"|?*\x00-\x1f]/g, "_").replace(/^[ .]+|[ .]+$/g, "");
  const dot = name.lastIndexOf(".");
  let stem = dot > 0 ? name.slice(0, dot) : name, suffix = dot > 0 ? name.slice(dot) : "";
  stem = stem.slice(0, 100); suffix = suffix.slice(0, 16);
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = "_" + stem;
  return (stem + suffix) || "Anhang";
}

// ---------------- Fachlogik (wie logic.py) ----------------
function thirdTuesday(year, month) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const weekday = (first.getUTCDay() + 6) % 7;   // Montag = 0 wie in Python
  return new Date(Date.UTC(year, month - 1, 1 + ((1 - weekday + 7) % 7) + 14));
}
function nextMeetings(iso, suffix, count = 2) {
  const d = parseIso(iso), result = [];
  for (let offset = 1; offset <= count; offset++) {
    const month = d.getUTCMonth() + offset;
    const day = thirdTuesday(d.getUTCFullYear() + Math.floor(month / 12), (month % 12) + 1);
    result.push(`${deDay(day)}, ${suffix}`.replace(/[, ]+$/, ""));
  }
  return result;
}
function fill(template, iso, settings) {
  const d = parseIso(iso);
  const values = { datum: deDay(d), datum_jmt: iso.replace(/-/g, ""), absender_name: settings.absender_name || "" };
  return String(template).replace(/\{(\w+)\}/g, (m, key) => (key in values ? values[key] : m));
}
function fileName(iso, settings) {
  return fill(settings.dateiname, iso, settings).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/^[ .]+|[ .]+$/g, "") + ".pdf";
}
function newProtocol(settings, contacts, iso) {
  return {
    datum: iso,
    ort: settings.ort,
    teilnehmer: contacts.map((c) => ({ kontakt_id: c.id, kuerzel: c.kuerzel, name: c.name, email: c.email,
      status: c.standard_status, mail: !!c.erhaelt_mail })),
    punkte: settings.tagesordnung.map((p) => ({ ...p })),
    clubabende: nextMeetings(iso, settings.clubabend_zusatz),
    mail_betreff: fill(settings.mail_betreff, iso, settings),
    mail_text: fill(settings.mail_text, iso, settings),
  };
}

// ---------------- IndexedDB ----------------
const STORES = ["kontakte", "protokolle", "aufgaben", "einstellungen", "anhaenge", "dateien", "sicherungen"];
let dbPromise = null;
function idb() {
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open("sitzungsprotokoll", 1);
    request.onupgradeneeded = () => {
      const d = request.result;
      for (const name of ["kontakte", "protokolle", "aufgaben"]) d.createObjectStore(name, { keyPath: "id", autoIncrement: true });
      d.createObjectStore("einstellungen");                                    // Schlüssel -> Wert
      d.createObjectStore("anhaenge", { keyPath: ["protokoll_id", "name"] });  // {protokoll_id, name, typ, daten}
      d.createObjectStore("dateien");                                          // z. B. "kopfzeile" -> Uint8Array
      d.createObjectStore("sicherungen", { keyPath: "zeit" });                 // {zeit, name, daten}
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Die App ist in einem anderen Fenster noch offen."));
  });
  return dbPromise;
}
const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
async function read(store, fn) {
  const d = await idb();
  return done(fn(d.transaction(store).objectStore(store)));
}
const getAll = (store) => read(store, (s) => s.getAll());
const getOne = (store, key) => read(store, (s) => s.get(key));
async function settingsStored() {
  const d = await idb(), result = {};
  const s = d.transaction("einstellungen").objectStore("einstellungen");
  const [keys, values] = await Promise.all([done(s.getAllKeys()), done(s.getAll())]);
  keys.forEach((k, i) => { result[k] = values[i]; });
  return result;
}
// Mehrere Änderungen in einer Transaktion: [{store, put: wert, key?} | {store, del: key}]
async function writeBatch(ops) {
  const d = await idb();
  const stores = [...new Set(ops.map((o) => o.store))];
  if (!stores.length) return [];
  const tx = d.transaction(stores, "readwrite");
  const results = ops.map((o) => {
    const s = tx.objectStore(o.store);
    return done("del" in o ? s.delete(o.del) : (o.key !== undefined ? s.put(o.put, o.key) : s.put(o.put)));
  });
  await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error("Speichern abgebrochen.")); });
  return Promise.all(results);
}

// ---------------- Lesen ----------------
async function settings() {
  return { ...clone(DEFAULT_SETTINGS), ...(await settingsStored()) };
}
async function settingsView() {
  const banner = await getOne("dateien", "kopfzeile");
  return { ...(await settings()), kopfzeile_vorhanden: !!banner };
}
async function contacts() {
  const rows = await getAll("kontakte");
  return rows.sort((a, b) => (a.reihenfolge - b.reihenfolge) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
const protocolView = (row) => ({ ...clone(row.daten), id: row.id, geaendert: row.geaendert, gesendet: row.gesendet || null, pdf_pfad: null });
async function protocols(search = "") {
  let result = (await getAll("protokolle")).sort((a, b) => (a.datum < b.datum ? 1 : a.datum > b.datum ? -1 : b.id - a.id)).map(protocolView);
  if (search) {
    const needle = search.toLocaleLowerCase("de");
    result = result.filter((p) => JSON.stringify(p).toLocaleLowerCase("de").includes(needle));
  }
  return result;
}
async function protocol(id) {
  const row = await getOne("protokolle", Number(id));
  return row ? protocolView(row) : fail("Protokoll nicht gefunden.", 404);
}
async function tasks() {
  const [rows, protocolRows] = await Promise.all([getAll("aufgaben"), getAll("protokolle")]);
  const dates = new Map(protocolRows.map((p) => [p.id, p.datum]));
  return rows.map((t) => ({ ...t, sitzung: dates.get(t.protokoll_id) || null }))
    .sort((a, b) => (a.erledigt - b.erledigt) || (b.id - a.id));
}
async function attachmentRows(id) {
  const d = await idb();
  const range = IDBKeyRange.bound([Number(id), ""], [Number(id), "￿"]);
  const rows = await done(d.transaction("anhaenge").objectStore("anhaenge").getAll(range));
  return rows.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}
async function attachmentList(id) {
  return (await attachmentRows(id)).map((a) => ({ name: a.name, groesse: a.daten.byteLength }));
}
async function attachmentFiles(id) {
  return (await attachmentRows(id)).map((a) => new File([a.daten], a.name, { type: a.typ || "application/octet-stream" }));
}

// ---------------- Schreiben ----------------
function checkDate(data) {
  if (!data || !parseIso(data.datum)) fail("Bitte ein gültiges Sitzungsdatum angeben.");
  return data;
}
async function nextOrder() {
  return (await getAll("kontakte")).reduce((m, c) => Math.max(m, c.reihenfolge || 0), 0) + 1;
}
async function saveContact(data, id) {
  if ("name" in data && !String(data.name).trim()) fail("Bitte einen Namen eingeben.");
  const email = String(data.email || "").trim();
  if (email && !/^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(email)) fail(`Ungültige E-Mail-Adresse: ${email}`);
  const base = id ? await getOne("kontakte", Number(id)) : { uid: newUid(), kuerzel: "", email: "", rolle: "", standard_status: "anwesend", erhaelt_mail: 1, reihenfolge: 0 };
  if (!base) fail("Kontakt nicht gefunden.", 404);
  const row = { ...base };
  for (const k of CONTACT_FIELDS) if (k in data) row[k] = data[k];
  row.email = email || (id && !("email" in data) ? base.email : "");
  row.name = String(row.name).trim();
  row.erhaelt_mail = row.erhaelt_mail ? 1 : 0;
  row.reihenfolge = Number(row.reihenfolge) || 0;
  if (!id && !row.reihenfolge) row.reihenfolge = await nextOrder();
  row.geaendert = now();
  await writeBatch([{ store: "kontakte", put: row }]);
}
async function saveTask(data, id) {
  const base = id ? await getOne("aufgaben", Number(id)) : { uid: newUid(), protokoll_id: null, verantwortlich: "", faellig: "", erledigt: 0 };
  if (!base) fail("Aufgabe nicht gefunden.", 404);
  const row = { ...base };
  for (const k of TASK_FIELDS) if (k in data) row[k] = data[k];
  row.erledigt = row.erledigt ? 1 : 0;
  row.protokoll_id = row.protokoll_id == null ? null : Number(row.protokoll_id);
  row.geaendert = now();
  await writeBatch([{ store: "aufgaben", put: row }]);
}
async function saveProtocol(data, id) {
  const clean = Object.fromEntries(Object.entries(data).filter(([k]) => !["id", "uid", "geaendert", "gesendet", "pdf_pfad"].includes(k)));
  const base = id ? await getOne("protokolle", Number(id)) : { uid: newUid(), gesendet: null };
  if (!base) fail("Protokoll nicht gefunden.", 404);
  const row = { ...base, datum: clean.datum, daten: clean, geaendert: now() };
  const [newId] = await writeBatch([{ store: "protokolle", put: row }]);
  return newId;
}
async function storeAttachments(id, files) {
  const existing = new Set((await attachmentRows(id)).map((a) => a.name));
  const ops = [];
  for (const file of files) {
    const name = safeName(file.name || "Anhang");
    const dot = name.lastIndexOf(".");
    let target = name, number = 2;
    while (existing.has(target)) target = dot > 0 ? `${name.slice(0, dot)} (${number++})${name.slice(dot)}` : `${name} (${number++})`;
    existing.add(target);
    ops.push({ store: "anhaenge", put: { protokoll_id: Number(id), name: target, typ: file.type || "", daten: new Uint8Array(await file.arrayBuffer()) } });
  }
  await writeBatch(ops);
}

// ---------------- Schnittstelle wie bei der Windows-App ----------------
const routes = [
  ["GET", /^\/api\/start$/, async () => ({ kontakte: await contacts(), einstellungen: await settingsView(), protokolle: await protocols(), aufgaben: await tasks() })],
  ["PUT", /^\/api\/einstellungen$/, async ({ body }) => {
    if ("dateiname" in body && !String(body.dateiname).trim()) fail("Der Dateiname darf nicht leer sein.");
    await writeBatch(Object.entries(body).filter(([k]) => k in DEFAULT_SETTINGS).map(([k, v]) => ({ store: "einstellungen", put: clone(v), key: k })));
    return settingsView();
  }],
  ["POST", /^\/api\/kontakte$/, async ({ body }) => { if (!String(body.name || "").trim()) fail("Bitte einen Namen eingeben."); await saveContact(body); return contacts(); }],
  ["PUT", /^\/api\/kontakte\/(\d+)$/, async ({ params, body }) => { await saveContact(body, params[0]); return contacts(); }],
  ["DELETE", /^\/api\/kontakte\/(\d+)$/, async ({ params }) => { await writeBatch([{ store: "kontakte", del: Number(params[0]) }]); return contacts(); }],
  ["POST", /^\/api\/aufgaben$/, async ({ body }) => { for (const t of body) if (String(t.text || "").trim()) await saveTask(t); return tasks(); }],
  ["PUT", /^\/api\/aufgaben\/(\d+)$/, async ({ params, body }) => { await saveTask(body, params[0]); return tasks(); }],
  ["DELETE", /^\/api\/aufgaben\/(\d+)$/, async ({ params }) => { await writeBatch([{ store: "aufgaben", del: Number(params[0]) }]); return tasks(); }],
  ["POST", /^\/api\/protokolle$/, async ({ body }) => {
    const iso = (body && body.datum) || today();
    checkDate({ datum: iso });
    return protocol(await saveProtocol(newProtocol(await settings(), await contacts(), iso)));
  }],
  ["GET", /^\/api\/protokolle$/, async ({ query }) => protocols(query.get("suche") || "")],
  ["GET", /^\/api\/protokolle\/(\d+)$/, async ({ params }) => protocol(params[0])],
  ["PUT", /^\/api\/protokolle\/(\d+)$/, async ({ params, body }) => { await protocol(params[0]); await saveProtocol(checkDate(body), params[0]); return protocol(params[0]); }],
  ["DELETE", /^\/api\/protokolle\/(\d+)$/, async ({ params }) => {
    const id = Number(params[0]);
    const files = await attachmentRows(id);
    await writeBatch([{ store: "protokolle", del: id }, ...files.map((a) => ({ store: "anhaenge", del: [id, a.name] }))]);
    return protocols();
  }],
  ["POST", /^\/api\/protokolle\/(\d+)\/gesendet$/, async ({ params, body }) => {
    const row = await getOne("protokolle", Number(params[0])) || fail("Protokoll nicht gefunden.", 404);
    // Wie in Windows: "gesendet" ändert den Zeitstempel der Inhalte nicht.
    await writeBatch([{ store: "protokolle", put: { ...row, gesendet: body && body.zuruecksetzen ? null : now() } }]);
    return protocol(params[0]);
  }],
  ["POST", /^\/api\/datum$/, async ({ body }) => {
    checkDate(body);
    const s = await settings();
    return { clubabende: nextMeetings(body.datum, s.clubabend_zusatz), mail_betreff: fill(s.mail_betreff, body.datum, s), mail_text: fill(s.mail_text, body.datum, s) };
  }],
  ["POST", /^\/api\/vorschau$/, async ({ body }) => ({ seiten: await PDF.images(checkDate(body), await settings()) })],
  ["GET", /^\/api\/protokolle\/(\d+)\/anhaenge$/, async ({ params }) => { await protocol(params[0]); return attachmentList(params[0]); }],
  ["POST", /^\/api\/protokolle\/(\d+)\/anhaenge$/, async ({ params, body }) => { await protocol(params[0]); await storeAttachments(params[0], body); return attachmentList(params[0]); }],
  ["DELETE", /^\/api\/protokolle\/(\d+)\/anhaenge$/, async ({ params, query }) => {
    await writeBatch([{ store: "anhaenge", del: [Number(params[0]), query.get("name") || ""] }]);
    return attachmentList(params[0]);
  }],
  ["POST", /^\/api\/kopfzeile$/, async ({ body }) => {
    if (!body || !/jpe?g$/i.test(body.type.split("/").pop() || body.name)) fail("Bitte ein JPG-Bild wählen.");
    await writeBatch([{ store: "dateien", put: new Uint8Array(await body.arrayBuffer()), key: "kopfzeile" }]);
    return settingsView();
  }],
  ["POST", /^\/api\/backup$/, async () => Backup.create()],
  ["POST", /^\/api\/backup\/pruefen$/, async ({ body }) => Backup.check(body)],
  ["POST", /^\/api\/backup\/einlesen$/, async ({ body }) => Backup.restore(body.id, !!body.einstellungen)],
];

async function api(method, url, body) {
  const [path, query] = url.split("?");
  for (const [m, pattern, handler] of routes) {
    const match = m === method && path.match(pattern);
    if (match) {
      try { return await handler({ params: match.slice(1), query: new URLSearchParams(query || ""), body }); }
      catch (error) {
        if (error instanceof ApiError) throw error;
        console.error(error);
        throw new ApiError(error.name === "QuotaExceededError" ? "Der Speicher des Geräts ist voll." : `Interner Fehler: ${error.message || error}`, 500);
      }
    }
  }
  throw new ApiError(`Unbekannte Anfrage: ${method} ${path}`, 404);
}

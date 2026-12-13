"use strict";
// Oberfläche der Tablet-App. Aufbau wie static/app.js der Windows-App, ohne Audio und Claude.
const S = { kontakte: [], einstellungen: {}, protokolle: [], aufgaben: [], p: null, view: "protokoll", tab: 0,
  anhaenge: [], busy: "", suche: "", pdf: null, pdfFiles: null };
const $ = (sel) => document.querySelector(sel);

// ---------- Hilfsfunktionen ----------
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (["value", "checked", "disabled", "hidden"].includes(k)) continue;
    else if (v !== null && v !== undefined) el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  for (const k of ["value", "checked", "disabled", "hidden"]) if (attrs && k in attrs) el[k] = attrs[k];
  return el;
}
const btn = (label, onclick, cls = "", extra = {}) => h("button", { type: "button", class: cls, onclick: guard(onclick), ...extra }, label);
const field = (label, control) => h("label", { class: "field" }, h("span", {}, label), control);
const deDate = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") : "");
const copy = (o) => JSON.parse(JSON.stringify(o));

function toast(message, error = false) {
  const el = h("div", { class: "toast" + (error ? " error" : "") }, message);
  $("#toasts").append(el);
  setTimeout(() => el.remove(), error ? 9000 : 4000);
}
function guard(fn) {
  return async (event) => {
    try { await fn(event); } catch (e) { toast(e.message, true); }
  };
}
function ask(title, text, okLabel = "OK", extra = null, cancel = "Abbrechen") {
  return new Promise((resolve) => {
    const d = $("#dialog");
    const close = (value) => { d.close(); resolve(value); };
    d.replaceChildren(h("h2", {}, title), text ? h("p", {}, text) : "", extra || "", h("div", { class: "row" },
      h("button", { type: "button", class: "primary", onclick: () => close(true) }, okLabel),
      cancel ? h("button", { type: "button", onclick: () => close(false) }, cancel) : null));
    d.oncancel = () => resolve(false);
    d.showModal();
  });
}

// Teilen bzw. Speichern (z. B. „In Dateien sichern“ → OneDrive). Muss direkt aus einem Tippen heraus starten.
function canShareFiles(files) {
  try { return !!(navigator.canShare && navigator.canShare({ files })); } catch { return false; }
}
async function shareFiles(files, extra = {}) {
  if (canShareFiles(files)) {
    try { await navigator.share({ files, ...extra }); return true; }
    catch (e) { if (e.name === "AbortError") return false; throw new Error("Teilen nicht möglich: " + e.message); }
  }
  for (const file of files) {   // Ersatz ohne Teilen-Funktion: herunterladen
    const url = URL.createObjectURL(file);
    const a = h("a", { href: url, download: file.name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  return true;
}
// Zeigt einen Dialog mit einer Schaltfläche, die die fertige Datei teilt (neues Tippen = erlaubt).
function offerFiles(title, text, files, label, extra = {}) {
  return new Promise((resolve) => {
    const d = $("#dialog");
    let result = false;
    const close = () => { d.close(); resolve(result); };
    d.replaceChildren(h("h2", {}, title), h("p", {}, text), h("div", { class: "row" },
      btn(label, async () => { result = await shareFiles(files, extra); if (result) close(); }, "primary"),
      h("button", { type: "button", onclick: close }, "Schließen")));
    d.oncancel = () => resolve(result);
    d.showModal();
  });
}

// ---------- Automatisches Speichern und Vorschau ----------
let saveTimer = null, previewTimer = null, saving = Promise.resolve(), dirty = false, previewRun = 0;
function changed() {
  dirty = true;
  S.pdf = null;
  setState("Wird gespeichert …");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(guard(flush), 600);
  schedulePreview();
}
function setState(text) { const el = $("#savestate"); if (el) el.textContent = text; }
function flush() {
  clearTimeout(saveTimer);
  saving = saving.catch(() => {}).then(async () => {
    if (!dirty || !S.p) return;
    const snapshot = copy(S.p);
    dirty = false;
    try {
      const saved = await api("PUT", `/api/protokolle/${snapshot.id}`, snapshot);
      const i = S.protokolle.findIndex((x) => x.id === saved.id);
      if (i >= 0) S.protokolle[i] = saved;
      setState("Gespeichert ✓");
    } catch (e) { dirty = true; setState("Nicht gespeichert!"); throw e; }
  });
  return saving;
}
const previewVisible = () => getComputedStyle($("#preview")).display !== "none";
function schedulePreview(delay = 700) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(guard(async () => {
    if (!S.p || S.view !== "protokoll") return;
    const run = ++previewRun;
    if (previewVisible()) {
      const result = await api("POST", "/api/vorschau", S.p);
      if (run !== previewRun) return;
      $("#sheets").replaceChildren(...result.seiten.map((src, i) => h("img", { src, alt: `Seite ${i + 1} des Protokolls` })));
      $("#pages").textContent = result.seiten.length === 1 ? "1 Seite" : `${result.seiten.length} Seiten`;
    }
    if (S.tab === 2) await preparePdf();
  }), delay);
}
// Das PDF wird vorab erzeugt, damit „Teilen“ beim Tippen sofort starten kann.
async function preparePdf() {
  if (!S.p) return null;
  const key = JSON.stringify([S.p, S.einstellungen, S.anhaenge]);
  if (S.pdf && S.pdf.key === key) return S.pdf;
  const id = S.p.id;
  const [file, extra] = await Promise.all([PDF.file(copy(S.p), S.einstellungen), attachmentFiles(id)]);
  if (!S.p || S.p.id !== id) return null;
  S.pdf = { key, file, extra };
  return S.pdf;
}
async function openProtocol(id) {
  await flush();
  const [protocol, files] = await Promise.all([api("GET", `/api/protokolle/${id}`), api("GET", `/api/protokolle/${id}/anhaenge`)]);
  S.p = protocol; S.anhaenge = files; S.pdf = null;
  S.view = "protokoll"; S.tab = 0;
  render(); schedulePreview(0);
}
async function createProtocol() {
  await flush();
  const day = new Date().toLocaleDateString("sv-SE");
  const same = S.protokolle.find((p) => p.datum === day);
  if (same && !(await ask("Neues Protokoll", `Für heute (${deDate(day)}) gibt es bereits ein Protokoll. Trotzdem ein weiteres anlegen?`, "Neu anlegen"))) return openProtocol(same.id);
  const p = await api("POST", "/api/protokolle", {});
  S.protokolle = await api("GET", "/api/protokolle");
  await openProtocol(p.id);
}

// ---------- PDF ansehen ----------
async function showPdf(protocol) {
  if (S.p && protocol.id === S.p.id) await flush();
  const d = $("#dialog");
  d.replaceChildren(h("h2", {}, "PDF wird erstellt …"), h("progress", {}));
  d.showModal();
  try {
    const [pages, file] = await Promise.all([api("POST", "/api/vorschau", protocol), PDF.file(protocol, S.einstellungen)]);
    d.classList.add("viewer");
    d.replaceChildren(
      h("div", { class: "top" }, h("h2", {}, `Sitzung vom ${deDate(protocol.datum)}`),
        h("div", { class: "row" }, btn("Speichern / Teilen", () => shareFiles([file])),
          h("button", { type: "button", class: "primary", onclick: () => d.close() }, "Schließen"))),
      h("div", { class: "sheets" }, pages.seiten.map((src, i) => h("img", { src, alt: `Seite ${i + 1}` }))));
  } catch (e) { d.close(); throw e; }
  d.onclose = () => d.classList.remove("viewer");
}

// ---------- Rahmen ----------
const VIEWS = [["protokoll", "Protokoll"], ["kontakte", "Kontakte"], ["aufgaben", "Aufgaben"], ["archiv", "Archiv"], ["einstellungen", "Einstellungen"]];
function render() {
  const scroll = $("#main").scrollTop;
  $("#nav").replaceChildren(...VIEWS.map(([key, label]) =>
    btn(label, async () => { await flush(); S.view = key; render(); $("#main").scrollTop = 0; window.scrollTo(0, 0); if (key === "protokoll") schedulePreview(0); },
      S.view === key ? "active" : "")));
  $("#preview").hidden = !(S.view === "protokoll" && S.p);
  const views = { protokoll: viewProtocol, kontakte: viewContacts, aufgaben: viewTasks, archiv: viewArchive, einstellungen: viewSettings };
  $("#main").replaceChildren(...[views[S.view]()].flat().filter(Boolean));
  $("#main").scrollTop = scroll;
}
const toTop = () => { $("#main").scrollTop = 0; window.scrollTo(0, 0); };

// ---------- Protokoll ----------
function viewProtocol() {
  if (!S.p) return [h("div", { class: "card" }, h("h1", {}, "Willkommen"),
    h("p", {}, "Lege dein erstes Protokoll an. Teilnehmer, Ort, Tagesordnung und Clubabende werden vorausgefüllt."),
    !S.kontakte.length ? h("div", { class: "note" }, "Tipp: Unter „Einstellungen → Abgleich mit Windows“ ein Backup vom PC einlesen. Dann sind Kontakte, Vorlagen, Kopfzeile und alle Protokolle da.") : null,
    h("div", { class: "row" }, btn("Neues Protokoll", createProtocol, "primary"),
      !S.kontakte.length ? btn("Zum Abgleich", () => { S.view = "einstellungen"; render(); }) : null))];
  const p = S.p;
  const dateInput = h("input", { type: "date", value: p.datum, "aria-label": "Sitzungsdatum", onchange: guard(async (e) => {
    const value = e.target.value;
    if (!value) { e.target.value = p.datum; return; }
    const [before, after] = await Promise.all([p.datum, value].map((datum) => api("POST", "/api/datum", { datum })));
    // Nur automatisch erzeugte Werte anpassen, eigene Änderungen bleiben erhalten.
    for (const key of ["clubabende", "mail_betreff", "mail_text"])
      if (JSON.stringify(p[key]) === JSON.stringify(before[key])) p[key] = after[key];
    p.datum = value; changed(); render();
  }) });
  const tabs = ["1 · Teilnehmer", "2 · Inhalt", "3 · Versand"];
  const bodies = [tabPeople, tabContent, tabSend];
  return [
    h("div", { class: "top" },
      h("div", { class: "row" }, h("h1", {}, "Sitzung vom"), dateInput,
        p.gesendet ? h("span", { class: "badge ok" }, `Gesendet am ${deDate(p.gesendet)}`) : h("span", { class: "badge" }, "Entwurf")),
      h("div", { class: "row" }, h("span", { id: "savestate", class: "muted" }, dirty ? "Wird gespeichert …" : "Gespeichert ✓"),
        btn("PDF ansehen", () => showPdf(copy(S.p)), "pdfbutton"), btn("Neues Protokoll", createProtocol))),
    h("div", { class: "steps" }, tabs.map((label, i) => btn(label, () => { S.tab = i; render(); toTop(); if (i === 2) schedulePreview(0); }, S.tab === i ? "active" : ""))),
    ...bodies[S.tab](),
    S.tab < 2 ? h("div", { class: "row" }, btn("Weiter →", () => { S.tab++; render(); toTop(); if (S.tab === 2) schedulePreview(0); }, "primary")) : null,
  ];
}

function tabPeople() {
  const p = S.p;
  const status = [["anwesend", "Anwesend"], ["entschuldigt", "Entschuldigt"], ["keine", "Nicht angeführt"]];
  const rows = p.teilnehmer.map((t) => h("tr", {},
    h("td", {}, h("strong", {}, `${t.kuerzel} ${t.name}`), h("div", { class: "muted" }, t.email || "keine E-Mail-Adresse")),
    h("td", {}, h("div", { class: "seg", role: "group", "aria-label": `Status ${t.name}` }, status.map(([key, label]) =>
      btn(label, () => { t.status = key; changed(); render(); }, t.status === key ? `on-${key}` : "", { "aria-pressed": String(t.status === key) })))),
    h("td", {}, h("label", { class: "check" }, h("input", { type: "checkbox", checked: t.mail && !!t.email, disabled: !t.email,
      onchange: (e) => { t.mail = e.target.checked; changed(); } }), "Mail"))));
  const count = (s) => p.teilnehmer.filter((t) => t.status === s).length;
  return [h("div", { class: "card" },
    h("div", { class: "top" }, h("h2", {}, `Teilnehmer · ${count("anwesend")} anwesend, ${count("entschuldigt")} entschuldigt`),
      h("div", { class: "row" },
        btn("Alle anwesend", () => { p.teilnehmer.forEach((t) => { if (t.status !== "keine") t.status = "anwesend"; }); changed(); render(); }, "small"),
        btn("Mit Kontakten abgleichen", syncContacts, "small"))),
    p.teilnehmer.length ? h("table", {}, h("tbody", {}, rows)) : h("div", { class: "muted" }, "Keine Teilnehmer. Unter „Kontakte“ anlegen und dann „Mit Kontakten abgleichen“."))];
}
function syncContacts() {
  const old = new Map(S.p.teilnehmer.map((t) => [t.kontakt_id, t]));
  S.p.teilnehmer = S.kontakte.map((c) => {
    const t = old.get(c.id);
    return { kontakt_id: c.id, kuerzel: c.kuerzel, name: c.name, email: c.email,
      status: t ? t.status : c.standard_status, mail: t ? t.mail : !!c.erhaelt_mail };
  });
  changed(); render(); toast("Teilnehmerliste aktualisiert.");
}

function appendText(index, text) {
  const point = S.p.punkte[index];
  point.text = [point.text.trimEnd(), text].filter(Boolean).join("\n");
}
function tabContent() {
  const p = S.p;
  const cards = p.punkte.map((point, i) => {
    const area = h("textarea", { value: point.text, rows: Math.min(18, Math.max(3, point.text.split("\n").length + 1)),
      "aria-label": `Bericht zu Punkt ${i + 1}`, placeholder: "-) …", oninput: (e) => { point.text = e.target.value; changed(); } });
    const quick = [];
    const set = (text) => () => { point.text = text; changed(); render(); };
    if (/beschlussf/i.test(point.titel)) quick.push(btn("✓ gegeben", set("-) gegeben"), "small"), btn("✗ nicht gegeben", set("-) nicht gegeben"), "small"));
    if (/genehmigung/i.test(point.titel)) quick.push(
      btn("✓ einstimmig genehmigt", set("-) Das Protokoll der letzten Sitzung wurde einstimmig genehmigt."), "small"),
      btn("✗ nicht genehmigt", set("-) Das Protokoll der letzten Sitzung wurde nicht genehmigt."), "small"));
    quick.push(btn("+ Stichpunkt", () => { appendText(i, "-) "); changed(); render(); const a = document.querySelectorAll("main textarea")[i]; a.focus(); a.setSelectionRange(a.value.length, a.value.length); }, "small"));
    return h("div", { class: "card" },
      h("div", { class: "row" }, h("span", { class: "number" }, String(i + 1)),
        h("input", { class: "grow", style: "flex:1", value: point.titel, "aria-label": "Titel in der Tagesordnung", onchange: (e) => { point.titel = e.target.value; changed(); render(); } }),
        btn("Entfernen", async () => {
          if (await ask("Punkt entfernen", `„${point.titel}“ samt Text aus diesem Protokoll entfernen?`, "Entfernen")) { p.punkte.splice(i, 1); changed(); render(); }
        }, "small danger")),
      h("details", { style: "margin:8px 0" }, h("summary", { class: "muted" }, "Abweichende Überschrift im Berichtsteil"),
        h("input", { value: point.ueberschrift, placeholder: point.titel, "aria-label": "Überschrift im Berichtsteil", oninput: (e) => { point.ueberschrift = e.target.value; changed(); } })),
      area, h("div", { class: "row", style: "margin-top:8px" }, quick));
  });
  const open = S.aufgaben.filter((a) => !a.erledigt && a.protokoll_id !== p.id);
  const target = Math.max(0, p.punkte.findIndex((x) => /bericht/i.test(x.titel)));
  const taskLine = (a) => `-) Offen: ${a.verantwortlich ? a.verantwortlich + ": " : ""}${a.text}${a.faellig ? ` (bis ${a.faellig})` : ""}`;
  return [
    h("div", { class: "card" }, field("Ort", h("input", { value: p.ort, oninput: (e) => { p.ort = e.target.value; changed(); } }))),
    open.length && p.punkte.length ? h("div", { class: "card" }, h("h2", {}, `Offene Aufgaben aus früheren Sitzungen (${open.length})`),
      h("table", {}, h("tbody", {}, open.map((a) => h("tr", {},
        h("td", {}, h("strong", {}, a.verantwortlich || "–"), " ", a.text, a.faellig ? h("span", { class: "muted" }, ` · bis ${a.faellig}`) : null),
        h("td", {}, h("div", { class: "row" },
          btn("In Bericht übernehmen", () => { appendText(target, taskLine(a)); changed(); render(); toast(`Bei Punkt ${target + 1} eingefügt.`); }, "small"),
          btn("Erledigt", async () => { S.aufgaben = await api("PUT", `/api/aufgaben/${a.id}`, { erledigt: 1 }); render(); }, "small")))))))) : null,
    ...cards,
    h("div", { class: "row", style: "margin-bottom:14px" }, btn("+ Tagesordnungspunkt", () => { p.punkte.push({ titel: "Neuer Punkt", ueberschrift: "", text: "" }); changed(); render(); })),
    h("div", { class: "card" }, h("h2", {}, "Nächste Clubabende"),
      h("div", { class: "muted", style: "margin-bottom:8px" }, "Vorschlag: 3. Dienstag der beiden Folgemonate. Termine kannst du frei ändern."),
      p.clubabende.map((m, i) => h("div", { class: "row", style: "margin-bottom:8px" },
        h("input", { style: "flex:1", value: m, "aria-label": `Clubabend ${i + 1}`, oninput: (e) => { p.clubabende[i] = e.target.value; changed(); } }),
        btn("Entfernen", () => { p.clubabende.splice(i, 1); changed(); render(); }, "small danger"))),
      h("div", { class: "row" }, btn("+ Termin", () => { p.clubabende.push(""); changed(); render(); }, "small"),
        btn("Neu berechnen", async () => { p.clubabende = (await api("POST", "/api/datum", { datum: p.datum })).clubabende; changed(); render(); }, "small"))),
  ];
}

// ---------- Versand ----------
const fileSize = (bytes) => (bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toFixed(1).replace(".", ",")} MB`);
async function addAttachments(files) {
  if (!files.length) return;
  const id = S.p.id;
  S.busy = "Anhänge werden übernommen …"; render();
  try {
    const list = await api("POST", `/api/protokolle/${id}/anhaenge`, files);
    if (S.p && S.p.id === id) { S.anhaenge = list; S.pdf = null; }
  } finally { S.busy = ""; render(); schedulePreview(0); }
}
function attachmentCard() {
  const p = S.p, total = S.anhaenge.reduce((sum, a) => sum + a.groesse, 0);
  const input = h("input", { type: "file", multiple: "", hidden: true, "aria-label": "Anhänge wählen", onchange: guard(async (e) => { const files = [...e.target.files]; e.target.value = ""; await addAttachments(files); }) });
  const drop = h("label", { class: "drop", tabindex: "0", onkeydown: (e) => { if (e.key === "Enter") input.click(); },
    ondragover: (e) => { e.preventDefault(); drop.classList.add("over"); }, ondragleave: () => drop.classList.remove("over"),
    ondrop: guard((e) => { e.preventDefault(); drop.classList.remove("over"); return addAttachments([...e.dataTransfer.files]); }) },
    h("strong", {}, "Datei hinzufügen"), h("div", { class: "muted" }, "Tippen und Datei auswählen (z. B. aus OneDrive)"), input);
  return h("div", { class: "card" }, h("h2", {}, `Zusätzliche Anhänge (${S.anhaenge.length})`), drop,
    S.anhaenge.length ? h("table", { style: "margin-top:12px" }, h("tbody", {}, S.anhaenge.map((a) => h("tr", {},
      h("td", {}, a.name, h("div", { class: "muted" }, fileSize(a.groesse))),
      h("td", {}, btn("Entfernen", async () => { S.anhaenge = await api("DELETE", `/api/protokolle/${p.id}/anhaenge?name=${encodeURIComponent(a.name)}`); S.pdf = null; render(); schedulePreview(0); }, "small danger")))))) : null,
    total > 14e6 ? h("div", { class: "note", style: "margin-top:10px" }, `Die Anhänge sind zusammen ${fileSize(total)} groß. E-Mails dieser Größe lehnen viele Postfächer ab.`) : null);
}
const recipientsOf = (p) => [...new Set(p.teilnehmer.filter((t) => t.mail && t.email.trim()).map((t) => t.email.trim()))];
async function copyRecipients() {
  const to = recipientsOf(S.p);
  if (!to.length) throw new Error("Es ist kein Empfänger ausgewählt.");
  await navigator.clipboard.writeText(to.join(", "));
  toast(`${to.length} Adressen kopiert. In der Mail ins Feld „An“ tippen und „Einsetzen“ wählen.`);
}
async function markSent(reset = false) {
  await flush();
  const saved = await api("POST", `/api/protokolle/${S.p.id}/gesendet`, { zuruecksetzen: reset });
  S.p.gesendet = saved.gesendet;
  const i = S.protokolle.findIndex((x) => x.id === saved.id);
  if (i >= 0) S.protokolle[i] = saved;
  render();
}
async function afterMail() {
  if (await ask("E-Mail verschickt?", "Wenn du die E-Mail abgeschickt hast, kann das Protokoll als gesendet markiert werden.", "Als gesendet markieren", null, "Noch nicht"))
    await markSent();
}
// Der Aufruf von „Teilen“ muss unmittelbar auf das Tippen folgen – daher ist das PDF vorbereitet.
function sendByMail() {
  const p = S.p;
  if (!recipientsOf(p).length) throw new Error("Es ist kein Empfänger ausgewählt.");
  const mail = { title: p.mail_betreff, text: p.mail_text };
  if (S.pdf) return shareFiles([S.pdf.file, ...S.pdf.extra], mail).then((ok) => ok && afterMail());
  return (async () => {
    await flush();
    const ready = await preparePdf();
    if (await offerFiles("PDF ist fertig", "Jetzt die Mail-App wählen.", [ready.file, ...ready.extra], "Per Mail teilen", mail)) await afterMail();
  })();
}
function savePdf() {
  if (S.pdf) return shareFiles([S.pdf.file]);
  return (async () => {
    await flush();
    const ready = await preparePdf();
    await offerFiles("PDF ist fertig", "Zum Speichern z. B. „In Dateien sichern“ und dann OneDrive wählen.", [ready.file], "Speichern / Teilen");
  })();
}
function tabSend() {
  const p = S.p, to = recipientsOf(p);
  return [h("div", { class: "card" }, h("h2", {}, `Empfänger (${to.length})`),
    h("div", {}, to.length ? to.join(", ") : "Niemand ausgewählt."),
    h("div", { class: "row", style: "margin-top:8px" }, btn("Auswahl ändern", () => { S.tab = 0; render(); }, "small"),
      btn("Adressen kopieren", copyRecipients, "small", { disabled: !to.length }))),
    h("div", { class: "card" },
      field("Betreff", h("input", { value: p.mail_betreff, oninput: (e) => { p.mail_betreff = e.target.value; changed(); } })),
      field("Nachricht", h("textarea", { rows: 8, value: p.mail_text, oninput: (e) => { p.mail_text = e.target.value; changed(); } })),
      h("div", { class: "muted" }, `Anhang: das Protokoll als PDF${S.anhaenge.length ? ` und ${S.anhaenge.length} weitere Datei(en)` : ""}.`)),
    attachmentCard(),
    h("div", { class: "note" }, "So wird gesendet:\n1. „Adressen kopieren“\n2. „Per Mail teilen“ und die Mail-App wählen (PDF, Anhänge und Text sind schon drin)\n3. In der Mail ins Feld „An“ tippen, „Einsetzen“, Betreff prüfen und senden."),
    h("div", { class: "row" },
      btn("Per Mail teilen", sendByMail, "primary", { disabled: !!S.busy }),
      btn("PDF speichern / teilen", savePdf),
      btn("PDF ansehen", () => showPdf(copy(S.p))),
      p.gesendet ? btn("Markierung „gesendet“ entfernen", () => markSent(true)) : btn("Als gesendet markieren", () => markSent()),
      S.busy ? h("span", { class: "muted" }, S.busy) : null)];
}

// ---------- Kontakte ----------
async function editContact(c) {
  const data = c ? { ...c } : { kuerzel: "", name: "", email: "", rolle: "", standard_status: "anwesend", erhaelt_mail: 1, reihenfolge: 0 };
  const input = (key, label, type = "text") => field(label, h("input", { type, value: data[key], oninput: (e) => { data[key] = e.target.value; } }));
  const select = h("select", { onchange: (e) => { data.standard_status = e.target.value; } },
    [["anwesend", "Anwesend"], ["entschuldigt", "Entschuldigt"], ["keine", "Nicht angeführt"]].map(([v, l]) => h("option", { value: v }, l)));
  select.value = data.standard_status;
  const form = h("div", {}, input("name", "Name"), input("kuerzel", "Kürzel"), input("email", "E-Mail-Adresse", "email"),
    input("rolle", "Rolle / Abteilung"), input("reihenfolge", "Position in der Liste", "number"),
    field("Vorauswahl bei neuen Protokollen", select),
    h("label", { class: "check", style: "margin-bottom:14px" }, h("input", { type: "checkbox", checked: !!data.erhaelt_mail, onchange: (e) => { data.erhaelt_mail = e.target.checked ? 1 : 0; } }), "Erhält das Protokoll per E-Mail"));
  if (!(await ask(c ? "Kontakt bearbeiten" : "Neuer Kontakt", "", "Speichern", form))) return;
  data.reihenfolge = Number(data.reihenfolge) || 0;
  S.kontakte = await api(c ? "PUT" : "POST", c ? `/api/kontakte/${c.id}` : "/api/kontakte", data);
  render();
}
function viewContacts() {
  return [h("div", { class: "top" }, h("h1", {}, "Kontakte"), btn("+ Neuer Kontakt", () => editContact(null), "primary")),
    h("div", { class: "note" }, "Änderungen gelten für neue Protokolle. Im offenen Protokoll über „Mit Kontakten abgleichen“ übernehmen."),
    h("div", { class: "card" }, S.kontakte.length ? h("table", {},
      h("thead", {}, h("tr", {}, ["Kürzel", "Name", "E-Mail", "Rolle / Abteilung", "Mail", ""].map((x) => h("th", {}, x)))),
      h("tbody", {}, S.kontakte.map((c) => h("tr", {},
        h("td", {}, h("strong", {}, c.kuerzel)), h("td", {}, c.name), h("td", {}, c.email), h("td", {}, c.rolle), h("td", {}, c.erhaelt_mail ? "✓" : "–"),
        h("td", {}, h("div", { class: "row" }, btn("Bearbeiten", () => editContact(c), "small"),
          btn("Löschen", async () => { if (await ask("Kontakt löschen", `${c.name} löschen? Alte Protokolle bleiben unverändert.\n\nHinweis: Auf dem PC bleibt der Kontakt bestehen und kommt beim nächsten Abgleich zurück.`, "Löschen")) { S.kontakte = await api("DELETE", `/api/kontakte/${c.id}`); render(); } }, "small danger")))))))
      : h("div", { class: "muted" }, "Noch keine Kontakte."))];
}

// ---------- Aufgaben ----------
function viewTasks() {
  const draft = { verantwortlich: "", text: "", faellig: "", protokoll_id: null };
  const input = (key, placeholder, style) => h("input", { placeholder, style, "aria-label": placeholder, oninput: (e) => { draft[key] = e.target.value; } });
  return [h("h1", { style: "margin-bottom:16px" }, "Aufgaben"),
    h("div", { class: "card row" }, input("verantwortlich", "Wer?", "width:110px"), input("text", "Was ist zu tun?", "flex:1;min-width:200px"), input("faellig", "Bis wann?", "width:150px"),
      btn("Hinzufügen", async () => { if (!draft.text.trim()) throw new Error("Bitte eine Aufgabe eingeben."); S.aufgaben = await api("POST", "/api/aufgaben", [draft]); render(); }, "primary")),
    h("div", { class: "card" }, S.aufgaben.length ? h("table", {},
      h("thead", {}, h("tr", {}, ["Erledigt", "Wer", "Aufgabe", "Bis", "Sitzung", ""].map((x) => h("th", {}, x)))),
      h("tbody", {}, S.aufgaben.map((a) => h("tr", { class: a.erledigt ? "done" : "" },
        h("td", {}, h("input", { type: "checkbox", checked: !!a.erledigt, "aria-label": "Erledigt: " + a.text, onchange: guard(async (e) => { S.aufgaben = await api("PUT", `/api/aufgaben/${a.id}`, { erledigt: e.target.checked ? 1 : 0 }); render(); }) })),
        h("td", {}, a.verantwortlich), h("td", {}, a.text), h("td", {}, a.faellig), h("td", {}, deDate(a.sitzung)),
        h("td", {}, btn("Löschen", async () => { if (await ask("Aufgabe löschen", a.text, "Löschen")) { S.aufgaben = await api("DELETE", `/api/aufgaben/${a.id}`); render(); } }, "small danger"))))))
      : h("div", { class: "muted" }, "Noch keine Aufgaben."))];
}

// ---------- Archiv ----------
function viewArchive() {
  const list = h("tbody", {});
  const fill = (items) => list.replaceChildren(...items.map((p) => h("tr", {},
    h("td", {}, h("strong", {}, deDate(p.datum)), h("div", { class: "muted" }, p.gesendet ? `gesendet am ${deDate(p.gesendet)}` : "Entwurf")),
    h("td", {}, h("div", { class: "row" }, btn("Öffnen", () => openProtocol(p.id), "small"),
      btn("PDF", () => showPdf(p), "small"),
      btn("Löschen", async () => {
        if (!(await ask("Protokoll löschen", `Protokoll vom ${deDate(p.datum)} auf diesem Gerät löschen? Seine Anhänge werden mit gelöscht.\n\nHinweis: Ist es auch auf dem PC vorhanden, kommt es beim nächsten Abgleich zurück.`, "Löschen"))) return;
        S.protokolle = await api("DELETE", `/api/protokolle/${p.id}`);
        if (S.p && S.p.id === p.id) { dirty = false; S.p = null; }
        S.aufgaben = (await api("GET", "/api/start")).aufgaben; render();
      }, "small danger"))))));
  let run = 0;
  const search = h("input", { type: "search", placeholder: "Archiv durchsuchen (Name, Stichwort, Datum 2025-01 …)", "aria-label": "Archiv durchsuchen", value: S.suche,
    oninput: guard(async (e) => { S.suche = e.target.value; const mine = ++run; const found = await api("GET", "/api/protokolle?suche=" + encodeURIComponent(S.suche)); if (mine === run) fill(found); }) });
  fill(S.protokolle);
  if (S.suche) setTimeout(() => search.dispatchEvent(new Event("input")));
  return [h("div", { class: "top" }, h("h1", {}, "Archiv"), btn("Neues Protokoll", createProtocol, "primary")),
    h("div", { class: "card" }, search, S.protokolle.length ? h("table", { style: "margin-top:12px" }, list) : h("div", { class: "muted", style: "margin-top:12px" }, "Noch keine Protokolle."))];
}

// ---------- Einstellungen ----------
function viewSettings() {
  const s = S.einstellungen, d = copy(s);
  const input = (key, label, type = "text") => field(label, h("input", { type, value: d[key], oninput: (e) => { d[key] = e.target.value; } }));
  const area = (key, label, rows) => field(label, h("textarea", { rows, value: d[key], oninput: (e) => { d[key] = e.target.value; } }));
  const keys = ["ort", "clubabend_zusatz", "tagesordnung", "fusszeile", "dateiname", "mail_betreff", "mail_text", "absender_name", "geraet"];
  const save = async () => {
    S.einstellungen = await api("PUT", "/api/einstellungen", Object.fromEntries(keys.map((k) => [k, d[k]])));
    S.pdf = null;
    render(); toast("Einstellungen gespeichert.");
  };
  const agenda = h("div", {});
  const drawAgenda = () => agenda.replaceChildren(...d.tagesordnung.map((point, i) => h("div", { class: "row", style: "margin-bottom:8px" },
    h("span", { class: "number" }, String(i + 1)),
    ...[["titel", "Titel"], ["ueberschrift", "Abweichende Überschrift"], ["text", "Standardtext"]].map(([k, l]) => h("input", { style: "flex:1;min-width:130px", value: point[k], placeholder: l, "aria-label": l, oninput: (e) => { point[k] = e.target.value; } })),
    btn("Entfernen", () => { d.tagesordnung.splice(i, 1); drawAgenda(); }, "small danger"))),
    btn("+ Punkt", () => { d.tagesordnung.push({ titel: "", ueberschrift: "", text: "" }); drawAgenda(); }, "small"));
  drawAgenda();
  const banner = h("input", { type: "file", accept: "image/jpeg", hidden: true, "aria-label": "Kopfzeilenbild wählen", onchange: guard(async (e) => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    S.einstellungen = await api("POST", "/api/kopfzeile", file); S.pdf = null; render(); toast("Kopfzeilenbild gespeichert.");
  }) });
  const card = (title, ...content) => h("div", { class: "card" }, h("h2", {}, title), content);
  return [h("div", { class: "top" }, h("h1", {}, "Einstellungen"), btn("Speichern", save, "primary")),
    syncCard(save),
    card("Vorlagen", h("div", { class: "muted", style: "margin-bottom:10px" }, "Gilt für neu angelegte Protokolle. Fußzeile und Dateiname gelten sofort."),
      input("ort", "Ort"), input("clubabend_zusatz", "Uhrzeit und Ort der Clubabende"), field("Tagesordnung", agenda), area("fusszeile", "Fußzeile im PDF", 3),
      input("dateiname", "Dateiname ({datum_jmt} = JJJJMMTT)"),
      h("div", { class: "row" }, h("span", {}, s.kopfzeile_vorhanden ? "Kopfzeilenbild: vorhanden ✓" : "Kopfzeilenbild: fehlt – kommt mit dem ersten Backup vom PC."),
        btn("Eigenes Bild wählen (JPG)", () => banner.click(), "small"), banner)),
    card("E-Mail", input("absender_name", "Name in der Grußformel"), input("mail_betreff", "Betreff ({datum} = Sitzungsdatum)"), area("mail_text", "Nachricht", 6),
      h("div", { class: "muted" }, "Gesendet wird über die Mail-App des Geräts (Versand → „Per Mail teilen“).")),
    card("Gerät", input("geraet", "Name dieses Geräts (steht im Backup-Dateinamen)"),
      h("div", { class: "muted" }, "Alle Daten liegen nur auf diesem Gerät, im Speicher dieser App. Wird die App bzw. der Browser-Speicher gelöscht, sind sie weg – daher regelmäßig ein Backup auf OneDrive legen."),
      h("div", { class: "row", style: "margin-top:10px" }, btn("Speichern", save, "primary")))];
}

// ---------- Abgleich mit Windows über OneDrive ----------
function reportView(report) {
  const kinds = [["neu", "Neu – kommt hinzu"], ["aktualisiert", "Wird aktualisiert (Backup ist neuer)"], ["behalten", "Bleibt wie hier (hier neuer oder abweichend)"]];
  const blocks = Object.entries(report.bereiche).flatMap(([area, groups]) => {
    const lines = kinds.filter(([k]) => groups[k].length).map(([k, title]) =>
      h("details", {}, h("summary", {}, `${title}: ${groups[k].length}`),
        h("ul", { class: "muted" }, groups[k].map((item) => h("li", {}, item)))));
    return lines.length ? [h("div", { style: "margin-bottom:10px" }, h("strong", {}, area), lines)] : [];
  });
  return h("div", { class: "report" }, blocks.length ? blocks : h("div", {}, "Keine Unterschiede – alles ist bereits vorhanden."));
}
async function importBackup(file) {
  if (!file) return;
  await flush();
  toast("Backup wird geprüft …");
  const check = await api("POST", "/api/backup/pruefen", file);
  let take = false;
  const holder = h("div", {}, reportView(check.ohne));
  const option = h("label", { class: "check", style: "margin-bottom:14px" }, h("input", { type: "checkbox", onchange: (e) => { take = e.target.checked; holder.replaceChildren(reportView(take ? check.mit : check.ohne)); } }),
    "Vorlagen und E-Mail-Texte aus dem Backup übernehmen");
  const intro = `Erstellt am ${deDate(check.ohne.erstellt)} um ${check.ohne.erstellt.slice(11, 16)} auf „${check.ohne.pc}“.\nEs wird nichts gelöscht. Vorher wird automatisch eine Sicherung im Gerät angelegt.`;
  if (!(await ask("Abgleich mit Backup", intro, "Einlesen", h("div", {}, holder, option)))) return;
  const result = await api("POST", "/api/backup/einlesen", { id: check.id, einstellungen: take });
  await ask("Abgleich abgeschlossen", `Der vorherige Stand ist im Gerät gesichert („${result.sicherung}“).`, "Fertig", reportView(result), null);
  location.reload();
}
async function createBackup(e) {
  const button = e.target, label = button.textContent;
  await flush();
  button.disabled = true; button.textContent = "Wird erstellt …";
  let file;
  try { file = await api("POST", "/api/backup"); }
  finally { button.disabled = false; button.textContent = label; }
  S.einstellungen = await api("GET", "/api/start").then((r) => r.einstellungen);
  await offerFiles("Backup ist fertig", `${file.name} (${fileSize(file.size)})\n\niPad: „In Dateien sichern“ → OneDrive → Ordner „Sitzungsprotokoll-Abgleich“ → Sichern.\nAndroid: „OneDrive“ wählen und in den Ordner „Sitzungsprotokoll-Abgleich“ hochladen.`,
    [file], "Auf OneDrive speichern");
  render();
}
function syncCard(save) {
  const s = S.einstellungen;
  const file = h("input", { type: "file", accept: ".zip,application/zip,application/x-zip-compressed", hidden: true, "aria-label": "Backup-Datei wählen",
    onchange: guard(async (e) => { const chosen = e.target.files[0]; e.target.value = ""; await importBackup(chosen); }) });
  const last = s.letztes_backup ? `Letztes Backup von diesem Gerät: ${deDate(s.letztes_backup)} um ${s.letztes_backup.slice(11, 16)}` : "Von diesem Gerät wurde noch kein Backup erstellt.";
  return h("div", { class: "card" }, h("h2", {}, "Abgleich mit Windows (über OneDrive)"),
    h("div", { class: "note" }, "Vom PC zum Tablet: Am PC „Backup erstellen“ (landet im OneDrive-Ordner „Sitzungsprotokoll-Abgleich“), hier „Backup vom PC einlesen“ und die neueste Datei wählen.\n\nVom Tablet zum PC: Hier „Backup erstellen“ und auf OneDrive speichern, am PC „Backup-Datei wählen“.\n\nEs wird nie etwas gelöscht. Neue Einträge kommen dazu, bei Änderungen gilt der zuletzt geänderte Stand."),
    h("div", { class: "row" },
      btn("Backup vom PC einlesen", () => file.click(), "primary"), file,
      btn("Backup erstellen", createBackup)),
    h("div", { class: "muted", style: "margin-top:10px" }, last),
    h("details", { style: "margin-top:10px" }, h("summary", { class: "muted" }, "Sicherung vor dem letzten Einlesen"),
      h("div", { class: "muted", style: "margin:6px 0" }, "Vor jedem Einlesen wird der bisherige Stand im Gerät gesichert (die letzten drei)."),
      btn("Letzte Sicherung speichern / teilen", async () => {
        const safety = await Backup.lastSafety();
        if (!safety) throw new Error("Es gibt noch keine Sicherung.");
        await offerFiles("Sicherung", safety.name, [safety], "Speichern / Teilen");
      }, "small")),
    h("div", { class: "muted", style: "margin-top:10px" }, "Backups enthalten persönliche Daten und sind nicht verschlüsselt – nur im eigenen OneDrive ablegen."));
}

// ---------- Start ----------
window.addEventListener("beforeunload", (e) => { if (dirty) { flush(); e.preventDefault(); e.returnValue = ""; } });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());
window.matchMedia("(max-width: 1100px)").addEventListener("change", () => schedulePreview(0));
guard(async () => {
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  const data = await api("GET", "/api/start");
  Object.assign(S, data);
  const draft = S.protokolle.find((p) => !p.gesendet) || S.protokolle[0];
  if (draft) await openProtocol(draft.id); else render();
  PDF.fonts().catch((e) => toast(e.message, true));
  const last = [S.einstellungen.letztes_backup, S.einstellungen.letzter_abgleich].sort().pop();
  const newest = S.protokolle.reduce((m, p) => (p.geaendert > m ? p.geaendert : m), "");
  if (newest && (!last || (newest > last && Date.now() - new Date(last).getTime() > 3 * 864e5)))
    toast("Erinnerung: Seit dem letzten Backup wurde etwas geändert. Bitte unter „Einstellungen“ ein Backup auf OneDrive legen.");
})();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});

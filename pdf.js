"use strict";
// PDF-Erzeugung – Nachbau von protokoll/pdf.py der Windows-App (gleiche Maße, gleicher Umbruch).
// Die Schrift (Carlito, auf lateinische Zeichen verkleinert) hat exakt dieselben Zeichenbreiten wie Calibri,
// daher brechen die Zeilen gleich um. Eingebettet wird sie ohne weiteres Verkleinern (pdf-lib verliert dabei Zeichen).
const PDF = (() => {
  const PAGE_W = 595.2, PAGE_H = 841.8;
  const LEFT = 53.16, HEAD_LEFT = 53.40, COL_B = 113.54, COL_B_WIDTH = 278.6, TITLE_CENTER = 287.1, TITLE_BASE = 133.70;
  const SIZE = 8.64, SIZE_HEAD = 10.92, LINE = 11.28, SECTION_GAP = 22.56, BOTTOM = 768.0;
  const BANNER = [72.6, 42.48, 449.88, 68.28];
  const CLUB_LABEL_X = 193.70, CLUB_DATE_X = 410.35, FOOTER_BASE = 787.92;
  // ohne Kerning und Ligaturen, wie reportlab
  const FEATURES = { liga: false, clig: false, calt: false, kern: false };
  const FONT_FILES = { R: "fonts/ProtokollSchrift-Regular.ttf", B: "fonts/ProtokollSchrift-Bold.ttf" };

  let fontsPromise = null;
  function fonts() {
    if (!fontsPromise) fontsPromise = (async () => {
      const result = {};
      for (const [key, url] of Object.entries(FONT_FILES)) {
        const response = await fetch(url);
        if (!response.ok) throw new Error("Die Schrift für das PDF konnte nicht geladen werden.");
        const bytes = new Uint8Array(await response.arrayBuffer());
        result[key] = { bytes, font: fontkit.create(bytes), cache: new Map() };
      }
      // dieselben Schriften für die Vorschau im Browser
      await Promise.all([["R", "400"], ["B", "700"]].map(([key, weight]) => {
        const face = new FontFace("ProtokollSchrift", result[key].bytes, { weight });
        document.fonts.add(face);
        return face.load();
      }));
      return result;
    })().catch((error) => { fontsPromise = null; throw error; });
    return fontsPromise;
  }

  function measure(F, key, text, size) {
    const entry = F[key];
    let units = entry.cache.get(text);
    if (units === undefined) {
      units = text ? entry.font.layout(text, FEATURES).advanceWidth / entry.font.unitsPerEm : 0;
      entry.cache.set(text, units);
    }
    return units * size;
  }
  const rstrip = (s) => s.replace(/\s+$/u, "");

  function wrapper(F) {
    // Zeilenumbruch wie in Excel: an Leerzeichen, überlange Wörter werden geteilt.
    return function wrap(text, width = COL_B_WIDTH, key = "R", size = SIZE) {
      const fits = (s) => measure(F, key, rstrip(s), size) <= width;
      const lines = [];
      const paragraphs = String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\t/g, "    ").split("\n");
      for (const paragraph of paragraphs) {
        let current = "";
        paragraph.split(" ").forEach((word, i) => {
          const candidate = i === 0 ? word : `${current} ${word}`;
          if (fits(candidate)) { current = candidate; return; }
          if (current.trim()) lines.push(rstrip(current));
          current = word;
          let chars = Array.from(current);
          while (!fits(current) && chars.length > 1) {
            let cut = chars.length - 1;
            while (cut > 1 && !fits(chars.slice(0, cut).join(""))) cut--;
            lines.push(chars.slice(0, cut).join(""));
            chars = chars.slice(cut);
            current = chars.join("");
          }
        });
        lines.push(rstrip(current));
      }
      return lines;
    };
  }

  // Erzeugt die Seiten als Liste einfacher Zeichenbefehle (y wird von oben gemessen).
  function layout(F, protocol, settings) {
    const wrap = wrapper(F);
    const pages = [];
    let page = null;
    const doc = {
      y: TITLE_BASE,
      frame() {
        page = [];
        pages.push(page);
        const [x, top, w, h] = BANNER;
        page.push({ t: "img", x, top, w, h });
        const lines = String(settings.fusszeile || "").split(/\r?\n/).filter((l) => l.trim());
        const base = FOOTER_BASE - Math.max(0, lines.length - 2) * LINE;
        lines.forEach((line, i) => page.push({ t: "text", x: PAGE_W / 2 - measure(F, "R", line, SIZE) / 2, y: base + i * LINE, s: line, f: "R", size: SIZE }));
      },
      newPage() { this.frame(); this.y = TITLE_BASE; },
      ensure(height) { if (this.y + height > BOTTOM) this.newPage(); },
      text(x, s, y = null, f = "R", size = SIZE) { if (s) page.push({ t: "text", x, y: y === null ? this.y : y, s, f, size }); },
      underlined(x, s, center = false) {
        const width = measure(F, "B", s, SIZE_HEAD);
        if (center) x -= width / 2;
        this.text(x, s, null, "B", SIZE_HEAD);
        page.push({ t: "rect", x, y: this.y + 1.92, w: width, h: 0.72 });
      },
      lines(x, lines) {
        lines.forEach((line, i) => {
          if (i) { this.y += LINE; this.ensure(0); }
          this.text(x, line);
        });
      },
      get pageNumber() { return pages.length; },
    };
    doc.frame();
    const people = (status) => protocol.teilnehmer.filter((t) => t.status === status)
      .flatMap((t) => wrap(`${t.kuerzel || ""} ${t.name || ""}`.trim()));

    const [y, m, d] = protocol.datum.split("-");
    const title = `Sitzungsprotokoll vom ${d}.${m}.${y}`;
    doc.underlined(TITLE_CENTER, title, true);

    // Anwesende: Block ist mindestens so hoch wie in der Excel-Vorlage (7 Zeilen + Abstand)
    doc.y = 157.58;
    const start = doc.y, startPage = doc.pageNumber;
    doc.text(LEFT, "Anwesende:");
    doc.lines(COL_B, people("anwesend"));
    doc.y = doc.pageNumber === startPage ? Math.max(start + 90.6, doc.y + 2 * LINE) : doc.y + 2 * LINE;

    const excused = people("entschuldigt");
    doc.ensure(LINE * Math.max(0, excused.length - 1));
    doc.text(LEFT, "Entschuldigt:");
    doc.lines(COL_B, excused);
    doc.y += 33.51;

    const place = wrap(protocol.ort || "");
    doc.ensure(LINE * (place.length - 1));
    doc.text(LEFT, "Ort:");
    doc.lines(COL_B, place);
    doc.y += 25.2;

    const points = protocol.punkte || [];
    doc.ensure(14.52 + LINE);
    doc.underlined(HEAD_LEFT, "Tagesordnung:");
    doc.y += 14.52 - LINE;
    points.forEach((point, i) => {
      doc.y += LINE;
      const titleLines = wrap(point.titel || "");
      doc.ensure(LINE * (titleLines.length - 1));
      doc.text(LEFT, `${i + 1}.`);
      doc.lines(COL_B, titleLines);
    });
    doc.y += 24.84;

    doc.ensure(23.28 + LINE);
    doc.underlined(HEAD_LEFT, "Berichte:");
    doc.y += 23.28;

    points.forEach((point, i) => {
      const number = i + 1;
      const heading = wrap(point.ueberschrift || point.titel || "", COL_B_WIDTH, "B");
      const body = rstrip(point.text || "");
      const bodyLines = body.trim() ? wrap(body) : [];
      // Überschrift nie allein am Seitenende stehen lassen
      doc.ensure(LINE * (heading.length - 1 + Math.min(2, bodyLines.length)));
      doc.text(LEFT, `Zu ${number}.`, null, "B");
      heading.forEach((line, j) => {
        if (j) doc.y += LINE;
        doc.text(COL_B, line, null, "B");
      });
      if (bodyLines.length) {
        doc.y += LINE;
        doc.ensure(0);
        doc.lines(COL_B, bodyLines);
      }
      doc.y += number < points.length ? SECTION_GAP : (bodyLines.length ? SECTION_GAP : SECTION_GAP + LINE);
    });

    const meetings = (protocol.clubabende || []).filter((x) => x.trim());
    if (meetings.length) {
      doc.ensure(LINE * (meetings.length - 1));
      doc.text(CLUB_LABEL_X, "nächste Clubabende:");
      doc.lines(CLUB_DATE_X, meetings);
    }
    return { title, pages };
  }

  async function banner() {
    const bytes = await getOne("dateien", "kopfzeile");
    return bytes ? new Uint8Array(bytes) : null;
  }

  async function bytes(protocol, settings) {
    const F = await fonts();
    const { title, pages } = layout(F, protocol, settings);
    const pdf = await PDFLib.PDFDocument.create();
    pdf.registerFontkit(fontkit);
    const font = {
      R: await pdf.embedFont(F.R.bytes, { subset: false, features: FEATURES }),
      B: await pdf.embedFont(F.B.bytes, { subset: false, features: FEATURES }),
    };
    const jpg = await banner();
    const image = jpg ? await pdf.embedJpg(jpg) : null;
    pdf.setTitle(title);
    pdf.setProducer("Sitzungsprotokoll (Tablet)");
    pdf.setCreator("Sitzungsprotokoll (Tablet)");
    const black = PDFLib.rgb(0, 0, 0);
    for (const ops of pages) {
      const page = pdf.addPage([PAGE_W, PAGE_H]);
      for (const op of ops) {
        if (op.t === "text") page.drawText(op.s, { x: op.x, y: PAGE_H - op.y, size: op.size, font: font[op.f], color: black });
        else if (op.t === "rect") page.drawRectangle({ x: op.x, y: PAGE_H - op.y, width: op.w, height: op.h, color: black });
        else if (op.t === "img" && image) page.drawImage(image, { x: op.x, y: PAGE_H - op.top - op.h, width: op.w, height: op.h });
      }
    }
    return pdf.save();
  }

  async function file(protocol, settings) {
    return new File([await bytes(protocol, settings)], fileName(protocol.datum, settings), { type: "application/pdf" });
  }

  let bannerCache = { key: null, image: null };
  async function bannerImage() {
    const jpg = await banner();
    const key = jpg ? `${jpg.byteLength}:${jpg.slice(0, 64).join(",")}:${jpg.slice(-64).join(",")}` : null;
    if (key !== bannerCache.key) {
      bannerCache = { key, image: jpg ? await createImageBitmap(new Blob([jpg], { type: "image/jpeg" })) : null };
    }
    return bannerCache.image;
  }

  // Vorschau: dieselben Zeichenbefehle auf ein Canvas, Ergebnis als Bild-Adressen
  async function images(protocol, settings, scale = 2) {
    const F = await fonts();
    const { pages } = layout(F, protocol, settings);
    const image = await bannerImage();
    return pages.map((ops) => {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(PAGE_W * scale);
      canvas.height = Math.round(PAGE_H * scale);
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.fillStyle = "#000";
      if ("fontKerning" in ctx) ctx.fontKerning = "none";
      for (const op of ops) {
        if (op.t === "text") {
          ctx.font = `${op.f === "B" ? 700 : 400} ${op.size}px ProtokollSchrift`;
          ctx.fillText(op.s, op.x, op.y);
        } else if (op.t === "rect") ctx.fillRect(op.x, op.y - op.h, op.w, op.h);
        else if (op.t === "img" && image) ctx.drawImage(image, op.x, op.top, op.w, op.h);
      }
      return canvas.toDataURL("image/png");
    });
  }

  return { bytes, file, images, fonts };
})();

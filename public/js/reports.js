// Builds the PDF and Word attendance reports in the browser. No external libraries.
const HEADERS = ["S/N", "Full Name", "Matric Number", "Department", "Faculty", "Time"];
const WIDTHS = [32, 200, 110, 150, 150, 120]; // points; total 762 on landscape A4
const MARGIN = 40, PAGE_W = 842, PAGE_H = 595;

const clean = value => String(value ?? "").normalize("NFKC").replace(/[\u0000-\u001F\u007F\uFFFE\uFFFF]/g, " ").trim();
const matricKey = record => clean(record.matricNormalized || record.matric).replace(/\s+/g, " ").toUpperCase();
const created = record => record.createdAt?.toMillis?.() ?? 0;

// One table per course per day; a student appears once in each table.
export function groupForReport(records) {
  const groups = new Map();
  for (const record of [...records].sort((a, b) => created(a) - created(b))) {
    const course = clean(record.courseNormalized || record.course);
    const day = clean(record.dayKey) || "Undated";
    const key = `${day}|${course}`;
    if (!groups.has(key)) groups.set(key, { day, course, title: "", students: new Map() });
    const group = groups.get(key);
    group.title ||= clean(record.courseTitle);
    if (!group.students.has(matricKey(record))) group.students.set(matricKey(record), record);
  }
  return [...groups.values()]
    .sort((a, b) => a.day.localeCompare(b.day) || a.course.localeCompare(b.course))
    .map(group => ({
      heading: `${group.course}${group.title ? ` - ${group.title}` : ""}`,
      day: group.day,
      rows: [...group.students.values()]
        .sort((a, b) => matricKey(a).localeCompare(matricKey(b)))
        .map((r, i) => [String(i + 1), clean(r.name), matricKey(r), clean(r.department), clean(r.faculty), clean(r.time)])
    }));
}

const subtitle = group => `Date: ${group.day}    Students present: ${group.rows.length}`;

/* ---------- PDF ---------- */

// The built-in PDF fonts are Latin-1 only, so accents they lack are dropped (e.g. Yoruba under-dots).
function latin(text) {
  return [...text].map(ch => {
    if (ch.charCodeAt(0) <= 255) return ch;
    if (/[\u0300-\u036f]/.test(ch)) return ""; // leftover accent mark
    const base = ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (base && [...base].every(c => c.charCodeAt(0) <= 255)) return base;
    return { "\u2013": "-", "\u2014": "-", "\u2018": "'", "\u2019": "'", "\u201C": '"', "\u201D": '"' }[ch] ?? "?";
  }).join("");
}

// Generous Helvetica width estimate, in ems, so wrapped text stays inside its cell.
const charWidth = ch => /[MW@%]/.test(ch) ? 0.95 : /[mw]/.test(ch) ? 0.84 : /[A-Z]/.test(ch) ? 0.72
  : /[ .,:;'!|ijlI]/.test(ch) ? 0.3 : 0.57;
const textWidth = (text, size) => [...text].reduce((sum, ch) => sum + charWidth(ch), 0) * size;

function wrap(text, width, size) {
  const lines = [""];
  for (const word of latin(text).split(/\s+/)) {
    const line = lines[lines.length - 1];
    const joined = line ? `${line} ${word}` : word;
    if (textWidth(joined, size) <= width) { lines[lines.length - 1] = joined; continue; }
    if (line) lines.push("");
    for (const ch of word) {
      if (textWidth(lines[lines.length - 1] + ch, size) > width) lines.push("");
      lines[lines.length - 1] += ch;
    }
  }
  return lines;
}

export function buildPdf(records) {
  const pages = [];
  let ops, y;
  const text = (value, x, top, size, bold, color = "0 0 0") => {
    const escaped = latin(value).replace(/[\\()]/g, "\\$&");
    ops.push(`BT /F${bold ? 2 : 1} ${size} Tf ${color} rg ${x} ${PAGE_H - top} Td (${escaped}) Tj ET`);
  };
  const newPage = () => { ops = []; pages.push(ops); y = MARGIN; text("CYBER ATTENDANCE REPORT", MARGIN, y + 10, 14, true); y += 26; };
  const row = (cells, header) => {
    const wrapped = cells.map((cell, i) => wrap(cell, WIDTHS[i] - 8, 8.5));
    const height = Math.max(...wrapped.map(lines => lines.length)) * 11 + 6;
    let x = MARGIN;
    wrapped.forEach((lines, i) => {
      ops.push(`${header ? "0.17 0.24 0.31" : "1 1 1"} rg 0.6 0.6 0.6 RG 0.5 w ${x} ${PAGE_H - y - height} ${WIDTHS[i]} ${height} re B`);
      lines.forEach((line, n) => text(line, x + 4, y + 11 + n * 11, 8.5, header, header ? "1 1 1" : "0 0 0"));
      x += WIDTHS[i];
    });
    y += height;
  };
  const rowHeight = cells => Math.max(...cells.map((c, i) => wrap(c, WIDTHS[i] - 8, 8.5).length)) * 11 + 6;
  const bottom = PAGE_H - MARGIN - 14;

  newPage();
  for (const group of groupForReport(records)) {
    const title = note => {
      for (const line of wrap(group.heading + note, 700, 11)) { text(line, MARGIN, y + 11, 11, true); y += 15; }
      text(subtitle(group), MARGIN, y + 9, 9, false);
      y += 16;
      row(HEADERS, true);
    };
    if (y + 80 > bottom) newPage();
    title("");
    for (const cells of group.rows) {
      if (y + rowHeight(cells) > bottom) { newPage(); title(" (continued)"); }
      row(cells, false);
    }
    y += 18;
  }
  pages.forEach((page, i) => { ops = page; text(`Page ${i + 1} of ${pages.length}`, PAGE_W - 100, PAGE_H - 22, 8, false); });

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"
  ];
  pages.forEach((page, i) => {
    const stream = page.join("\n");
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  });
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => { const at = pdf.length; pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    + offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Uint8Array.from(pdf, ch => ch.charCodeAt(0)); // every character is <= 255
}

/* ---------- Word (.docx) ---------- */

const xml = value => clean(value).replace(/[\uD800-\uDFFF]/g, "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const para = (value, { size = 18, bold = false, color = "000000", keep = false } = {}) =>
  `<w:p><w:pPr>${keep ? "<w:keepNext/>" : ""}<w:spacing w:after="60"/></w:pPr><w:r><w:rPr>${bold ? "<w:b/>" : ""}<w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(value)}</w:t></w:r></w:p>`;

function table(rows) {
  const border = side => `<w:${side} w:val="single" w:sz="4" w:color="999999"/>`;
  const tr = (cells, header) => `<w:tr><w:trPr><w:cantSplit/>${header ? "<w:tblHeader/>" : ""}</w:trPr>${cells.map((cell, i) =>
    `<w:tc><w:tcPr><w:tcW w:w="${WIDTHS[i] * 20}" w:type="dxa"/>${header ? '<w:shd w:val="clear" w:fill="2C3E50"/>' : ""}</w:tcPr>${para(cell, { size: 17, bold: header, color: header ? "FFFFFF" : "000000" })}</w:tc>`).join("")}</w:tr>`;
  return `<w:tbl><w:tblPr><w:tblW w:w="15240" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(border).join("")}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${WIDTHS.map(w => `<w:gridCol w:w="${w * 20}"/>`).join("")}</w:tblGrid>${tr(HEADERS, true)}${rows.map(r => tr(r, false)).join("")}</w:tbl>`;
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

// Minimal uncompressed ZIP container, which is all a .docx needs.
function zip(files) {
  const encoder = new TextEncoder();
  const le = (value, size) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255);
  const parts = [], directory = [];
  let offset = 0;
  for (const [name, content] of files) {
    const n = encoder.encode(name), data = encoder.encode(content);
    const common = [...le(20, 2), ...le(0x0800, 2), ...le(0, 2), ...le(0, 2), ...le(0x21, 2), ...le(crc32(data), 4), ...le(data.length, 4), ...le(data.length, 4), ...le(n.length, 2), ...le(0, 2)];
    parts.push(Uint8Array.from([...le(0x04034b50, 4), ...common]), n, data);
    directory.push(Uint8Array.from([...le(0x02014b50, 4), ...le(20, 2), ...common, ...le(0, 2), ...le(0, 2), ...le(0, 2), ...le(0, 4), ...le(offset, 4)]), n);
    offset += 30 + n.length + data.length;
  }
  const size = directory.reduce((sum, p) => sum + p.length, 0);
  const end = Uint8Array.from([...le(0x06054b50, 4), ...le(0, 4), ...le(files.length, 2), ...le(files.length, 2), ...le(size, 4), ...le(offset, 4), ...le(0, 2)]);
  const all = [...parts, ...directory, end];
  const out = new Uint8Array(all.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}

export function buildDocx(records) {
  const body = groupForReport(records).map(group =>
    para(group.heading, { size: 24, bold: true, keep: true }) + para(subtitle(group), { keep: true }) + table(group.rows) + para("")
  ).join("");
  return zip([
    ["[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ["_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ["word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${para("CYBER ATTENDANCE REPORT", { size: 30, bold: true })}${body}<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="800" w:right="799" w:bottom="800" w:left="799" w:header="400" w:footer="400" w:gutter="0"/></w:sectPr></w:body></w:document>`]
  ]);
}

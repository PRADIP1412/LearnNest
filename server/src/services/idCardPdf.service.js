import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FONTS_DIR = path.resolve(__dirname, '../../assets/fonts');

const FONT_REGULAR = path.join(FONTS_DIR, 'NotoSans-Regular.ttf');
const FONT_BOLD = path.join(FONTS_DIR, 'NotoSans-Bold.ttf');
const FONT_DEVANAGARI = path.join(FONTS_DIR, 'NotoSansDevanagari-Regular.ttf');
const FONT_GUJARATI = path.join(FONTS_DIR, 'NotoSansGujarati-Regular.ttf');

function hasFont(p) {
  return fs.existsSync(p);
}

function splitScriptRuns(text = '') {
  const str = String(text ?? '');
  if (!str) return [];
  const runs = [];
  let current = null;
  let buf = '';
  const pick = (ch) => {
    const code = ch.codePointAt(0);
    if (code >= 0x0900 && code <= 0x097f && hasFont(FONT_DEVANAGARI)) return 'deva';
    if (code >= 0x0a80 && code <= 0x0aff && hasFont(FONT_GUJARATI)) return 'guj';
    return 'latin';
  };
  for (const ch of str) {
    const k = pick(ch);
    if (current === null) { current = k; buf = ch; }
    else if (k === current) buf += ch;
    else { runs.push({ k, text: buf }); current = k; buf = ch; }
  }
  if (buf) runs.push({ k: current, text: buf });
  return runs;
}

function writeText(doc, text, { bold = false, ...opts } = {}) {
  const runs = splitScriptRuns(text);
  const f = (k) => (k === 'deva' ? 'NotoDeva' : k === 'guj' ? 'NotoGuj' : bold ? 'NotoBold' : 'NotoRegular');
  runs.forEach((r, i) => {
    doc.font(f(r.k)).text(r.text, { continued: i < runs.length - 1, ...opts });
  });
}

/**
 * Safely fetches PNG/JPEG image buffer (PDFKit does NOT support WebP).
 * Missing, broken, timed-out, or unsupported images return null so the PDF falls back cleanly.
 */
async function fetchImageBufferSafe(url, maxBytes = 2 * 1024 * 1024) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('png') && !ct.includes('jpeg') && !ct.includes('jpg')) return null;
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    if (!buf.length || buf.length > maxBytes) return null;
    // Double-check PNG/JPEG magic bytes
    const isPng = buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    const isJpg = buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    return isPng || isJpg ? buf : null;
  } catch {
    return null;
  }
}

function initialsOf(name = '') {
  return String(name || 'S')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase() || 'S';
}

export async function buildStudentIdCardPdfBuffer({
  card,
  student,
  courseLabel,
  batchName,
  institute,
  verifyUrl,
}) {
  const instName = institute?.instituteName || 'LearnNest Tuition';
  const [logoBuf, photoBuf, qrBuf] = await Promise.all([
    institute?.logo?.url ? fetchImageBufferSafe(institute.logo.url) : Promise.resolve(null),
    student?.avatar?.url ? fetchImageBufferSafe(student.avatar.url, 3 * 1024 * 1024) : Promise.resolve(null),
    QRCode.toBuffer(verifyUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 220,
      color: { dark: '#1F2A30', light: '#FFFEFB' },
    }),
  ]);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 36,
      info: {
        Title: `Student ID Card - ${student.name}`,
        Author: instName,
      },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    if (hasFont(FONT_REGULAR)) doc.registerFont('NotoRegular', FONT_REGULAR);
    if (hasFont(FONT_BOLD)) doc.registerFont('NotoBold', FONT_BOLD);
    if (hasFont(FONT_DEVANAGARI)) doc.registerFont('NotoDeva', FONT_DEVANAGARI);
    if (hasFont(FONT_GUJARATI)) doc.registerFont('NotoGuj', FONT_GUJARATI);

    // Centered CR80-proportioned card (scaled cleanly to 360 x 226 pt for crisp printing)
    const cardW = 360;
    const cardH = 226;
    const x = (doc.page.width - cardW) / 2;
    const y = 120;

    // Subtle cut guide label
    doc
      .font('NotoRegular')
      .fontSize(9)
      .fillColor('#5B6770')
      .text('Printable Student ID Card — cut along the dashed border', x, y - 20, {
        width: cardW,
        align: 'center',
      });

    // Dashed outer cut line
    doc
      .save()
      .dash(4, { space: 3 })
      .roundedRect(x - 6, y - 6, cardW + 12, cardH + 12, 14)
      .lineWidth(0.75)
      .strokeColor('#C6C2B8')
      .stroke()
      .restore();

    // Card background
    doc.roundedRect(x, y, cardW, cardH, 12).fillAndStroke('#FFFEFB', '#0F766E');

    // Top teal header band
    doc.save();
    doc.roundedRect(x, y, cardW, 50, 12).clip();
    doc.rect(x, y, cardW, 50).fill('#0F766E');
    doc.restore();

    let headerTextX = x + 16;
    if (logoBuf) {
      try {
        doc.image(logoBuf, x + 14, y + 10, { fit: [30, 30] });
        headerTextX = x + 52;
      } catch {
        // Ignore bad image render
      }
    }

    doc.fillColor('#FFFFFF').fontSize(13);
    writeText(doc, instName, {
      bold: true,
      x: headerTextX,
      y: y + 12,
      width: cardW - (headerTextX - x) - 96,
      lineBreak: false,
    });
    doc
      .font('NotoRegular')
      .fontSize(8.5)
      .fillColor('#D7F2EE')
      .text('STUDENT IDENTITY CARD', headerTextX, y + 30);

    doc
      .font('NotoBold')
      .fontSize(9)
      .fillColor('#FFFFFF')
      .text(card.academicYear || '', x + cardW - 92, y + 19, { width: 78, align: 'right' });

    // Photo or initials fallback
    const photoX = x + 18;
    const photoY = y + 66;
    const photoSize = 82;
    let renderedPhoto = false;
    if (photoBuf) {
      try {
        doc.save();
        doc.roundedRect(photoX, photoY, photoSize, photoSize, 8).clip();
        doc.image(photoBuf, photoX, photoY, { cover: [photoSize, photoSize] });
        doc.restore();
        doc.roundedRect(photoX, photoY, photoSize, photoSize, 8).lineWidth(1).strokeColor('#E3E0D8').stroke();
        renderedPhoto = true;
      } catch {
        renderedPhoto = false;
      }
    }
    if (!renderedPhoto) {
      doc.roundedRect(photoX, photoY, photoSize, photoSize, 8).fillAndStroke('#F7F6F2', '#E3E0D8');
      doc
        .font('NotoBold')
        .fontSize(26)
        .fillColor('#0F766E')
        .text(initialsOf(student.name), photoX, photoY + 26, { width: photoSize, align: 'center' });
    }

    // Student details
    const infoX = photoX + photoSize + 14;
    const infoW = cardW - (infoX - x) - 96;
    doc.fillColor('#1F2A30').fontSize(13);
    writeText(doc, student.name, { bold: true, x: infoX, y: y + 66, width: infoW });

    const admNo = student.studentProfile?.admissionNo || '—';
    const fields = [
      ['Admission No.', admNo],
      ['Course', courseLabel || '—'],
      ['Batch', batchName || '—'],
      ['Academic Year', card.academicYear || '—'],
    ];

    let fy = y + 92;
    for (const [lbl, val] of fields) {
      doc.font('NotoRegular').fontSize(7.5).fillColor('#5B6770').text(lbl, infoX, fy, { width: infoW });
      doc.fillColor('#1F2A30').fontSize(9.5);
      writeText(doc, val, { bold: true, x: infoX, y: fy + 9, width: infoW });
      fy += 26;
    }

    // Verification QR (holds ONLY random token URL — zero PII)
    const qrSize = 72;
    const qrX = x + cardW - qrSize - 16;
    const qrY = y + 70;
    doc.image(qrBuf, qrX, qrY, { width: qrSize, height: qrSize });
    doc
      .font('NotoRegular')
      .fontSize(6.5)
      .fillColor('#5B6770')
      .text('Staff scan to verify', qrX - 4, qrY + qrSize + 4, { width: qrSize + 8, align: 'center' });

    // Footer line
    doc
      .moveTo(x + 16, y + cardH - 28)
      .lineTo(x + cardW - 16, y + cardH - 28)
      .lineWidth(0.5)
      .strokeColor('#E3E0D8')
      .stroke();

    const issuedStr = new Date(card.issuedAt).toLocaleDateString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    doc
      .font('NotoRegular')
      .fontSize(7.5)
      .fillColor('#5B6770')
      .text(`Issued: ${issuedStr}`, x + 16, y + cardH - 20)
      .text('Valid only for enrolled academic year', x + cardW - 186, y + cardH - 20, {
        width: 170,
        align: 'right',
      });

    // Small helper note below card
    doc
      .font('NotoRegular')
      .fontSize(9)
      .fillColor('#5B6770')
      .text(
        'This QR code contains no personal information. Verification requires staff sign-in.',
        x,
        y + cardH + 20,
        { width: cardW, align: 'center' }
      );

    doc.end();
  });
}

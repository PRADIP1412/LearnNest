import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { fetchLogoBufferSafe } from './receiptPdf.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FONTS_DIR = path.resolve(__dirname, '../../assets/fonts');

const FONT_REGULAR = path.join(FONTS_DIR, 'NotoSans-Regular.ttf');
const FONT_BOLD = path.join(FONTS_DIR, 'NotoSans-Bold.ttf');
const FONT_DEVA = path.join(FONTS_DIR, 'NotoSansDevanagari-Regular.ttf');
const FONT_GUJ = path.join(FONTS_DIR, 'NotoSansGujarati-Regular.ttf');

function formatPaiseINR(paise) {
  const neg = paise < 0;
  const abs = Math.abs(Math.round(Number(paise || 0)));
  const rupees = Math.floor(abs / 100);
  const p = String(abs % 100).padStart(2, '0');
  const formatted = rupees.toLocaleString('en-IN');
  return `${neg ? '-' : ''}₹${formatted}.${p}`;
}

function pickFontName(text) {
  const s = String(text || '');
  if (/[\u0A80-\u0AFF]/.test(s) && fs.existsSync(FONT_GUJ)) return 'NotoGuj';
  if (/[\u0900-\u097F]/.test(s) && fs.existsSync(FONT_DEVA)) return 'NotoDeva';
  return 'NotoRegular';
}

/**
 * Generates a PDF salary slip buffer in memory using bundled Noto fonts.
 * Includes REVERSED banner when status === 'reversed' (admin/accountant only).
 */
export async function buildSalarySlipPdfBuffer({ salary, teacher, institute }) {
  const logoBuffer = institute?.logo?.url ? await fetchLogoBufferSafe(institute.logo.url) : null;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    if (fs.existsSync(FONT_REGULAR)) doc.registerFont('NotoRegular', FONT_REGULAR);
    if (fs.existsSync(FONT_BOLD)) doc.registerFont('NotoBold', FONT_BOLD);
    if (fs.existsSync(FONT_DEVA)) doc.registerFont('NotoDeva', FONT_DEVA);
    if (fs.existsSync(FONT_GUJ)) doc.registerFont('NotoGuj', FONT_GUJ);

    const startX = 48;
    const pageW = doc.page.width - 96;

    // Header with institute branding
    if (logoBuffer) {
      try {
        doc.image(logoBuffer, startX, 46, { fit: [44, 44] });
      } catch {
        // Never break PDF on missing/corrupt logo
      }
    }
    const textX = logoBuffer ? startX + 56 : startX;
    const instName = institute?.instituteName || 'LearnNest';
    doc
      .font(pickFontName(instName) === 'NotoRegular' ? 'NotoBold' : pickFontName(instName))
      .fontSize(18)
      .fillColor('#0F766E')
      .text(instName, textX, 46, { width: pageW - (logoBuffer ? 56 : 0) });

    const metaParts = [
      institute?.address || '',
      institute?.contactPhone || '',
      institute?.contactEmail || '',
    ].filter(Boolean);
    if (metaParts.length) {
      doc
        .font('NotoRegular')
        .fontSize(9)
        .fillColor('#5B6770')
        .text(metaParts.join(' · '), textX, doc.y + 2, {
          width: pageW - (logoBuffer ? 56 : 0),
        });
    }

    doc.x = startX;
    doc.y = Math.max(doc.y + 16, 102);

    // Title bar
    doc
      .font('NotoBold')
      .fontSize(14)
      .fillColor('#1F2A30')
      .text('SALARY SLIP', startX, doc.y);
    doc
      .font('NotoRegular')
      .fontSize(10)
      .fillColor('#5B6770')
      .text(`Month: ${salary.month}   |   Slip No: ${salary.slipNo || 'DRAFT'}`, startX, doc.y + 2);

    if (salary.status === 'reversed') {
      const bannerY = doc.y + 10;
      doc
        .save()
        .rect(startX, bannerY, pageW, 30)
        .fillColor('#FEE2E2')
        .fill()
        .restore();
      doc
        .font('NotoBold')
        .fontSize(13)
        .fillColor('#B3261E')
        .text('REVERSED', startX, bannerY + 7, { width: pageW, align: 'center' });
      doc.y = bannerY + 38;
      if (salary.reversalReason) {
        doc
          .font('NotoRegular')
          .fontSize(9)
          .fillColor('#B3261E')
          .text(`Reason: ${salary.reversalReason}`, startX, doc.y);
        doc.moveDown(0.5);
      }
    } else {
      doc.moveDown(0.8);
    }

    // Divider
    doc
      .strokeColor('#E3E0D8')
      .lineWidth(1)
      .moveTo(startX, doc.y)
      .lineTo(startX + pageW, doc.y)
      .stroke();
    doc.moveDown(0.8);

    // Teacher & payment info
    const teacherName = teacher?.name || 'Teacher';
    doc.font('NotoBold').fontSize(10).fillColor('#1F2A30').text('Teacher: ', startX, doc.y, { continued: true });
    doc.font(pickFontName(teacherName)).text(teacherName);
    doc.font('NotoBold').text('Status: ', startX, doc.y + 2, { continued: true });
    doc.font('NotoRegular').text(salary.status.toUpperCase());
    if (salary.paidDate) {
      doc.font('NotoBold').text('Paid Date: ', startX, doc.y + 2, { continued: true });
      doc.font('NotoRegular').text(`${salary.paidDate}   |   Method: ${String(salary.paidMethod || '—').toUpperCase()}`);
    }
    if (salary.paymentReference) {
      doc.font('NotoBold').text('Reference: ', startX, doc.y + 2, { continued: true });
      doc.font('NotoRegular').text(salary.paymentReference);
    }
    doc.moveDown(1);

    // Table helper
    const rowLine = (label, amountStr, bold = false, color = '#1F2A30') => {
      const y = doc.y;
      doc
        .font(bold ? 'NotoBold' : pickFontName(label))
        .fontSize(bold ? 11 : 10)
        .fillColor(color)
        .text(label, startX + 8, y, { width: pageW - 150 });
      doc
        .font(bold ? 'NotoBold' : 'NotoRegular')
        .fontSize(bold ? 11 : 10)
        .fillColor(color)
        .text(amountStr, startX + pageW - 140, y, { width: 132, align: 'right' });
      doc.y = y + (bold ? 22 : 18);
    };

    // Header row
    const headY = doc.y;
    doc.save().rect(startX, headY, pageW, 22).fillColor('#F7F6F2').fill().restore();
    doc.font('NotoBold').fontSize(9).fillColor('#5B6770').text('COMPONENT', startX + 8, headY + 6);
    doc.text('AMOUNT (INR)', startX + pageW - 140, headY + 6, { width: 132, align: 'right' });
    doc.y = headY + 28;

    rowLine('Base Salary', formatPaiseINR(salary.base), true);

    const adds = salary.additions || [];
    if (adds.length) {
      doc.moveDown(0.3);
      doc.font('NotoBold').fontSize(9).fillColor('#1E7A46').text('ADDITIONS', startX + 8, doc.y);
      doc.y += 4;
      for (const a of adds) {
        rowLine(a.label, `+ ${formatPaiseINR(a.amount)}`, false, '#1E7A46');
      }
    }

    const deds = salary.deductions || [];
    if (deds.length) {
      doc.moveDown(0.3);
      doc.font('NotoBold').fontSize(9).fillColor('#B3261E').text('DEDUCTIONS', startX + 8, doc.y);
      doc.y += 4;
      for (const d of deds) {
        rowLine(d.label, `- ${formatPaiseINR(d.amount)}`, false, '#B3261E');
      }
    }

    doc.moveDown(0.4);
    doc
      .strokeColor('#E3E0D8')
      .lineWidth(1)
      .moveTo(startX, doc.y)
      .lineTo(startX + pageW, doc.y)
      .stroke();
    doc.y += 8;

    const netY = doc.y;
    doc.save().rect(startX, netY, pageW, 28).fillColor('#F0FDFA').fill().restore();
    doc.y = netY + 6;
    rowLine('Net Payable', formatPaiseINR(salary.net), true, '#0F766E');
    doc.y = netY + 38;

    if (salary.note) {
      doc.font('NotoBold').fontSize(9).fillColor('#5B6770').text('Note:', startX, doc.y);
      doc.font(pickFontName(salary.note)).fontSize(9).fillColor('#1F2A30').text(salary.note, startX, doc.y + 2, { width: pageW });
      doc.moveDown(1);
    }

    doc.moveDown(1);
    doc
      .font('NotoRegular')
      .fontSize(8)
      .fillColor('#5B6770')
      .text(
        'This is a computer-generated salary record (no tax calculations or direct bank transfer implied).',
        startX,
        doc.y,
        { width: pageW, align: 'center' }
      );

    doc.end();
  });
}

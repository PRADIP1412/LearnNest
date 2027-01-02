import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { formatINR } from '../utils/money.js';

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

/**
 * Splits text into script runs so Latin + ₹ uses NotoSans,
 * Devanagari (Hindi) uses NotoSansDevanagari, and Gujarati uses NotoSansGujarati.
 * Note: PDFKit lacks a HarfBuzz Indic shaping engine, so complex Indic conjuncts/matras
 * may shape imperfectly (honestly flagged in part-3.2.md per Addition #8).
 */
function splitScriptRuns(text = '') {
  const str = String(text ?? '');
  if (!str) return [];
  const runs = [];
  let currentFont = null;
  let buffer = '';

  const pickFont = (ch) => {
    const code = ch.codePointAt(0);
    if (code >= 0x0900 && code <= 0x097f && hasFont(FONT_DEVANAGARI)) return 'devanagari';
    if (code >= 0x0a80 && code <= 0x0aff && hasFont(FONT_GUJARATI)) return 'gujarati';
    return 'latin';
  };

  for (const ch of str) {
    const nextFont = pickFont(ch);
    if (currentFont === null) {
      currentFont = nextFont;
      buffer = ch;
    } else if (nextFont === currentFont) {
      buffer += ch;
    } else {
      runs.push({ font: currentFont, text: buffer });
      currentFont = nextFont;
      buffer = ch;
    }
  }
  if (buffer) runs.push({ font: currentFont, text: buffer });
  return runs;
}

function writeMultiscriptText(doc, text, { bold = false, width, continued = false, ...opts } = {}) {
  const runs = splitScriptRuns(text);
  if (runs.length === 0) return;
  const fontFor = (kind) => {
    if (kind === 'devanagari') return 'NotoDeva';
    if (kind === 'gujarati') return 'NotoGuj';
    return bold ? 'NotoBold' : 'NotoRegular';
  };
  runs.forEach((run, idx) => {
    const isLast = idx === runs.length - 1;
    doc
      .font(fontFor(run.font))
      .text(run.text, {
        ...(width ? { width } : {}),
        continued: !isLast || continued,
        ...opts,
      });
  });
}

export async function fetchLogoBufferSafe(url) {
  if (!url || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const ct = String(res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('png') && !ct.includes('jpeg') && !ct.includes('jpg')) return null;
    const ab = await res.arrayBuffer();
    const buf = Buffer.from(ab);
    return buf.length > 0 && buf.length <= 2 * 1024 * 1024 ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Generates a PDF receipt Buffer for a successful (or reversed) payment.
 * Shows full amount received INCLUDING unallocated excess listed separately (Addition #4).
 * Uses dynamic institute branding (Correction #4 missing logo never breaks PDF; Correction #6 Noto Gujarati/Hindi fonts).
 */
export async function buildReceiptPdfBuffer({
  payment,
  student,
  allocations = [],
  appliedInvoiceLabel = '',
  reversed = false,
  reversalReason = '',
  reversalDate = '',
  refunds = [],
  institute = null,
}) {
  const instName = institute?.instituteName || 'LearnNest Tuition';
  const instMeta = [
    institute?.address || '',
    institute?.contactPhone || '',
    institute?.contactEmail || '',
  ]
    .filter(Boolean)
    .join(' · ');
  const logoBuf = institute?.logo?.url ? await fetchLogoBufferSafe(institute.logo.url) : null;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 48,
      info: {
        Title: `Receipt ${payment.receiptNo || ''}`,
        Author: instName,
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('NotoRegular', FONT_REGULAR);
    doc.registerFont('NotoBold', FONT_BOLD);
    if (hasFont(FONT_DEVANAGARI)) doc.registerFont('NotoDeva', FONT_DEVANAGARI);
    if (hasFont(FONT_GUJARATI)) doc.registerFont('NotoGuj', FONT_GUJARATI);

    // Header with optional logo (never fails if logo bytes are invalid)
    let textX = 48;
    const headerY = doc.y;
    if (logoBuf) {
      try {
        doc.image(logoBuf, 48, headerY, { fit: [42, 42] });
        textX = 100;
      } catch {
        // Missing/corrupt logo must never break receipt PDF generation (Correction #4)
      }
    }
    doc.x = textX;
    doc.y = headerY;
    doc.fontSize(20).fillColor('#0F766E');
    writeMultiscriptText(doc, instName, { bold: true, width: 499 - (textX - 48) });
    doc.text('');
    doc.font('NotoRegular').fontSize(10).fillColor('#5B6770').text(
      `Official Fee Payment Receipt${institute?.academicYear ? ` · ${institute.academicYear}` : ''}`,
      textX
    );
    if (instMeta) {
      doc.x = textX;
      doc.fontSize(8.5).fillColor('#5B6770');
      writeMultiscriptText(doc, instMeta, { width: 499 - (textX - 48) });
      doc.text('');
    }
    doc.y = Math.max(doc.y, headerY + (logoBuf ? 48 : 0));
    doc.x = 48;
    doc.moveDown(0.5);

    if (reversed) {
      const bannerY = doc.y;
      doc.save();
      doc.rect(48, bannerY, 499, 34).fill('#FCE8E6');
      doc.fillColor('#B3261E').font('NotoBold').fontSize(12).text(
        `REVERSED — ${reversalDate || 'Reversed'}${reversalReason ? ` (${reversalReason})` : ''}`,
        58,
        bannerY + 10,
        { width: 479 }
      );
      doc.restore();
      doc.y = bannerY + 44;
    }

    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#E3E0D8').stroke();
    doc.moveDown(0.8);

    // Receipt metadata
    doc.fillColor('#1F2A30').fontSize(10);
    doc.font('NotoBold').text('Receipt No: ', { continued: true }).font('NotoRegular').text(payment.receiptNo || '—');
    doc.font('NotoBold').text('Payment Date (IST): ', { continued: true }).font('NotoRegular').text(payment.paidDate || '—');
    doc.font('NotoBold').text('Method: ', { continued: true }).font('NotoRegular').text(String(payment.method || '').toUpperCase());
    if (payment.paymentId) {
      doc.font('NotoBold').text('Gateway Ref: ', { continued: true }).font('NotoRegular').text(payment.paymentId);
    }
    if (payment.orderId) {
      doc.font('NotoBold').text('Order ID: ', { continued: true }).font('NotoRegular').text(payment.orderId);
    }

    doc.moveDown(0.6);
    doc.font('NotoBold').text('Student: ', { continued: true });
    writeMultiscriptText(doc, student?.name || '—', { bold: false, width: 420 });
    doc.font('NotoBold').text('Student ID: ', { continued: true }).font('NotoRegular').text(student?.studentProfile?.admissionNo || '—');
    doc.moveDown(1);

    // Allocations table header
    const tableTop = doc.y;
    doc.rect(48, tableTop, 499, 24).fill('#F7F6F2');
    doc.fillColor('#1F2A30').font('NotoBold').fontSize(9.5);
    doc.text('Description', 56, tableTop + 7, { width: 250 });
    doc.text('Principal', 310, tableTop + 7, { width: 75, align: 'right' });
    doc.text('Late Fine', 390, tableTop + 7, { width: 75, align: 'right' });
    doc.text('Total', 470, tableTop + 7, { width: 69, align: 'right' });

    let y = tableTop + 30;
    doc.font('NotoRegular').fontSize(9.5).fillColor('#1F2A30');

    for (const row of allocations) {
      const desc = `${row.label || `Instalment #${row.instalmentNo || ''}`}${row.batchName ? ` (${row.batchName})` : ''}`;
      const rowTotal = (row.amount || 0) + (row.fine || 0);
      doc.text(desc, 56, y, { width: 250 });
      doc.text(formatINR(row.amount || 0), 310, y, { width: 75, align: 'right' });
      doc.text(formatINR(row.fine || 0), 390, y, { width: 75, align: 'right' });
      doc.text(formatINR(rowTotal), 470, y, { width: 69, align: 'right' });
      y += 22;
    }

    // Addition #4: show unallocated excess separately so receipt matches total captured!
    if ((payment.unallocatedAmount || 0) > 0) {
      let unallocLabel = 'Unallocated Excess (pending admin review)';
      if (payment.unallocatedStatus === 'applied') {
        unallocLabel = `Unallocated Excess (applied to ${appliedInvoiceLabel || 'invoice'})`;
      } else if (payment.unallocatedStatus === 'refunded') {
        unallocLabel = `Unallocated Excess (refunded ref: ${payment.unallocatedRefundRef || '—'})`;
      }
      doc.fillColor('#A34F0A');
      doc.text(unallocLabel, 56, y, { width: 325 });
      doc.text(formatINR(payment.unallocatedAmount), 470, y, { width: 69, align: 'right' });
      doc.fillColor('#1F2A30');
      y += 24;
    }

    doc.moveTo(48, y).lineTo(547, y).strokeColor('#E3E0D8').stroke();
    y += 10;

    doc.font('NotoBold').fontSize(12).fillColor('#1F2A30');
    doc.text('Total Received', 56, y, { width: 350 });
    doc.text(formatINR(payment.amount || 0), 420, y, { width: 119, align: 'right' });
    y += 26;

    // Prompt 9.7 FE10: Show Razorpay refunds & net retained amount separately on receipts.
    const processedRefunds = (refunds || []).filter((r) => r.status === 'processed');
    const pendingRefunds = (refunds || []).filter((r) => r.status === 'pending');
    if (processedRefunds.length > 0 || pendingRefunds.length > 0) {
      doc.moveTo(48, y).lineTo(547, y).strokeColor('#E3E0D8').stroke();
      y += 8;
      doc.font('NotoBold').fontSize(10).fillColor('#B3261E').text('Refunds', 56, y);
      y += 16;
      doc.font('NotoRegular').fontSize(9).fillColor('#1F2A30');
      let refundedTotal = 0;
      for (const rf of processedRefunds) {
        refundedTotal += Number(rf.amount || 0);
        const tag = rf.origin === 'dashboard' ? ' [Dashboard]' : '';
        const scopeLabel = rf.scope === 'unallocated_only' ? 'excess' : rf.scope;
        doc.text(
          `${rf.processedDate || '—'} · ${rf.razorpayRefundId || 'Refund'} (${scopeLabel})${tag}`,
          56,
          y,
          { width: 350 }
        );
        doc.fillColor('#B3261E').text(`-${formatINR(rf.amount || 0)}`, 420, y, { width: 119, align: 'right' });
        doc.fillColor('#1F2A30');
        y += 16;
      }
      for (const rf of pendingRefunds) {
        doc.fillColor('#A34F0A').text(
          `Pending · ${rf.razorpayRefundId || rf.receiptTag || 'Refund'} (awaiting Razorpay confirmation)`,
          56,
          y,
          { width: 350 }
        );
        doc.text(formatINR(rf.amount || 0), 420, y, { width: 119, align: 'right' });
        doc.fillColor('#1F2A30');
        y += 16;
      }
      if (refundedTotal > 0) {
        const netRetained = Math.max(0, Number(payment.amount || 0) - refundedTotal);
        y += 4;
        doc.font('NotoBold').fontSize(10.5).fillColor('#0F766E');
        doc.text('Net Retained', 56, y, { width: 350 });
        doc.text(formatINR(netRetained), 420, y, { width: 119, align: 'right' });
        doc.fillColor('#1F2A30');
        y += 22;
      }
    }
    y += 4;

    if (payment.note) {
      doc.font('NotoRegular').fontSize(9).fillColor('#5B6770').text(`Note: ${payment.note}`, 56, y, { width: 480 });
      y += 18;
    }

    doc.x = 48;
    doc.y = Math.max(y + 12, 730);
    doc.font('NotoRegular').fontSize(8.5).fillColor('#5B6770');
    writeMultiscriptText(
      doc,
      `This is a computer-generated receipt from ${instName}. Amounts shown in Indian Rupees (INR).`,
      { width: 499, align: 'center' }
    );
    doc.text('');

    doc.end();
  });
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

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

export function buildReportCardPdfBuffer(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 44,
      info: {
        Title: `Report Card - ${report.student.name}`,
        Author: 'LearnNest Tuition Management',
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

    const fontMain = hasFont(FONT_REGULAR) ? 'NotoRegular' : 'Helvetica';
    const fontBold = hasFont(FONT_BOLD) ? 'NotoBold' : 'Helvetica-Bold';

    doc.font(fontBold).fontSize(20).fillColor('#0F766E').text('LearnNest Report Card');
    doc.font(fontMain).fontSize(10).fillColor('#5B6770').text(`Generated: ${new Date(report.generatedAt).toLocaleString('en-IN')}`);
    doc.moveDown(0.8);

    // Student Header
    doc.fontSize(12).fillColor('#1F2A30');
    writeText(doc, `Student: ${report.student.name}`, { bold: true });
    doc.text('');
    doc.font(fontMain).fontSize(10).fillColor('#5B6770').text(`Admission ID: ${report.student.admissionNo}`);
    doc.moveDown(0.8);

    // Batch History (across transfers)
    doc.font(fontBold).fontSize(12).fillColor('#1F2A30').text('Batch History');
    doc.moveDown(0.3);
    for (const b of report.batchHistory || []) {
      doc.font(fontMain).fontSize(10).fillColor('#1F2A30').text(
        `• ${b.batchName} (${b.academicYear}) — ${b.status} (${b.from} to ${b.to})`
      );
    }
    doc.moveDown(0.8);

    // Attendance Summary
    doc.font(fontBold).fontSize(12).fillColor('#1F2A30').text('Attendance Summary');
    doc.moveDown(0.3);
    const attText =
      report.attendance.overallPercent != null
        ? `Overall: ${report.attendance.overallPercent}% (${report.attendance.present}/${report.attendance.total} classes)`
        : 'No marked classes yet';
    doc.font(fontMain).fontSize(10).text(attText);
    for (const s of report.attendance.subjects || []) {
      doc.text(`  - ${s.name}: ${s.percent != null ? `${s.percent}%` : '—'} (${s.present}/${s.total})`);
    }
    doc.moveDown(0.8);

    // Daily Quiz Summary
    doc.font(fontBold).fontSize(12).fillColor('#1F2A30').text('Daily Quizzes');
    doc.moveDown(0.3);
    doc.font(fontMain).fontSize(10).text(
      `Closed quizzes: ${report.dailyQuizSummary.totalClosed} · Average: ${
        report.dailyQuizSummary.percentage != null ? `${report.dailyQuizSummary.percentage}%` : '—'
      } · Current streak: ${report.dailyQuizSummary.currentStreak} day(s) · Longest: ${report.dailyQuizSummary.longestStreak} day(s)`
    );
    doc.moveDown(0.8);

    // Tests & Offline Exams
    doc.font(fontBold).fontSize(12).fillColor('#1F2A30').text('Tests, Offline Exams & DPPs (Closed Only)');
    doc.moveDown(0.3);
    if (!(report.assessments || []).length) {
      doc.font(fontMain).fontSize(10).fillColor('#5B6770').text('No closed assessments yet.');
    } else {
      for (const a of report.assessments) {
        if (doc.y > 760) doc.addPage();
        const kindLabel = a.kind === 'offline' ? 'Offline' : a.kind === 'dpp' ? 'DPP' : 'Test';
        doc.font(fontMain).fontSize(9.5).fillColor('#1F2A30').text(
          `[${kindLabel}] ${a.title} · ${a.subjectName} (${a.batchName}) · ${a.date} · ${a.status} — ${a.scoreLabel}`
        );
      }
    }

    doc.end();
  });
}

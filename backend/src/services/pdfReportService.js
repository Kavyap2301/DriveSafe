const PDFDocument = require('pdfkit');
const { POLICY_META, POLICY_STATUS, HR_APPROVAL_DISCLAIMER } = require('../config/policy');
const { periodLabel } = require('../utils/period');
const { getPrimaryPolicyMeta } = require('./policyEngineService');

/**
 * Sanitize text for PDFKit's built-in Helvetica (WinAnsiEncoding) so characters
 * like ≥, ≤, ₹ never render as garbled glyphs (e.g. `"e3`).
 */
function safeText(value) {
  return String(value ?? '')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/₹/g, 'Rs. ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2026]/g, '...')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function displayEmployeeLabel(emp) {
  const name = safeText(emp.name || 'Unknown Employee');
  const id = safeText(emp.id || '');
  if (!id || id.toUpperCase() === name.toUpperCase()) return name;
  return `${name} (${id})`;
}

function drawSectionHeading(doc, title, subtitle = '', left = 36, width = 523) {
  const needed = subtitle ? 34 : 24;
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom - 18) {
    doc.addPage();
  }
  doc.moveDown(0.35);
  const startY = doc.y;
  doc.rect(left, startY, 3.5, 15).fill('#A58245');
  doc.fillColor('#14243A').font('Helvetica-Bold').fontSize(11.5).text(safeText(title), left + 9, startY + 1, {
    width: width - 9,
    lineBreak: false,
  });
  let nextY = startY + 16;
  if (subtitle) {
    doc.fillColor('#5B6B7F').font('Helvetica').fontSize(8).text(safeText(subtitle), left + 9, nextY, {
      width: width - 9,
      lineBreak: false,
    });
    nextY += 12;
  }
  doc.y = nextY + 3;
}

function drawFooter(doc, period, pageNum, totalPages, left, pageWidth) {
  // Temporarily clear bottom margin so drawing in the footer area NEVER triggers an extra blank page!
  const prevBottom = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;
  const footerY = doc.page.height - 22;
  doc.moveTo(left, footerY - 5).lineTo(left + pageWidth, footerY - 5).lineWidth(0.5).strokeColor('#DDE3EA').stroke();
  doc.fillColor('#7D8DA0').font('Helvetica').fontSize(7.5).text(
    safeText(`DriveSafe Pro Confidential · ${periodLabel(period)} · Page ${pageNum} of ${totalPages}`),
    left,
    footerY,
    { width: pageWidth, align: 'center', lineBreak: false }
  );
  doc.page.margins.bottom = prevBottom;
}

/**
 * Generates a crisp, compact DriveSafe Pro Policy Analysis PDF using PDFKit.
 * No blank trailing pages, no overlapping lines, WinAnsi-safe symbols.
 */
async function generatePolicyPdf(reportDoc, targetPeriod = null) {
  const period = targetPeriod || reportDoc.period;
  const periodData = (reportDoc.records || []).find((r) => r.period === period);
  const employees = periodData?.employees || [];
  const summary = reportDoc.summary || {};
  const departments = reportDoc.departments || [];
  const dataQuality = reportDoc.dataQuality || {};
  const highestSpeed = reportDoc.highestRecordedSpeed || null;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margins: { top: 32, bottom: 38, left: 36, right: 36 },
      bufferPages: true,
      info: {
        Title: `DriveSafe Pro Policy Analysis - ${periodLabel(period)}`,
        Author: 'DriveSafe Pro',
        Subject: 'Employee Speed Violation Policy Analysis Report',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
    const bottomLimit = doc.page.height - doc.page.margins.bottom;

    const ensureSpace = (needed) => {
      if (doc.y + needed > bottomLimit) {
        doc.addPage();
        return true;
      }
      return false;
    };

    // ------------------------------------------------------------------
    // HEADER BANNER
    // ------------------------------------------------------------------
    doc.rect(0, 0, doc.page.width, 78).fill('#14243A');
    doc.fillColor('#E3C789').font('Helvetica-Bold').fontSize(8.5).text(
      'DRIVESAFE PRO | EMPLOYEE TRAFFIC SAFETY & COMPLIANCE',
      left,
      20,
      { width: pageWidth, lineBreak: false }
    );
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(19).text(
      'Policy Analysis Report',
      left,
      33,
      { width: pageWidth, lineBreak: false }
    );
    doc.fillColor('#C6D0DD').font('Helvetica').fontSize(9).text(
      safeText(
        `Period: ${periodLabel(period)}  |  Source: ${reportDoc.file}  |  Mode: ${
          reportDoc.maintainMaster ? 'Master History (YES)' : 'Current Excel Only (NO)'
        }  |  Generated: ${new Date().toISOString().slice(0, 10)}`
      ),
      left,
      56,
      { width: pageWidth, lineBreak: false, ellipsis: true }
    );

    doc.y = 88;

    // Disclaimer box
    doc.rect(left, doc.y, pageWidth, 24).fill('#FBF7EE').stroke('#E3D7BF');
    doc.fillColor('#634609').font('Helvetica-Bold').fontSize(7.1).text(
      safeText(`NOTICE: ${HR_APPROVAL_DISCLAIMER}`),
      left + 8,
      doc.y + 8.5,
      { width: pageWidth - 16, height: 10, lineBreak: false, ellipsis: true }
    );
    doc.y += 32;

    // ------------------------------------------------------------------
    // 1. MONTHLY SUMMARY KPIs (Compact 6-card row / 2x3 grid)
    // ------------------------------------------------------------------
    drawSectionHeading(doc, '1. Monthly Summary', '', left, pageWidth);

    const totalEmp = employees.length || summary.totalEmployees || 0;
    const totalViol = employees.reduce((s, e) => s + (e.violations || 0), 0);
    const kpis = [
      { label: 'Total Employees', value: totalEmp, color: '#14243A', bg: '#E9EEF5' },
      { label: 'Total Violations', value: totalViol, color: '#14243A', bg: '#E9EEF5' },
      { label: 'Counselling (1st Mo)', value: employees.filter((e) => e.statuses?.includes(POLICY_STATUS.COUNSELLING)).length, color: '#634609', bg: '#FFF1C7' },
      { label: 'Warning (2nd Mo)', value: employees.filter((e) => e.statuses?.includes(POLICY_STATUS.WARNING)).length, color: '#793813', bg: '#FFEADC' },
      { label: '3rd Consecutive Mo', value: employees.filter((e) => e.statuses?.includes(POLICY_STATUS.THIRD)).length, color: '#892530', bg: '#FBE3E7' },
      { label: 'Quarterly (>7)', value: employees.filter((e) => e.statuses?.includes(POLICY_STATUS.QUARTERLY)).length, color: '#5A3981', bg: '#EEE7FA' },
    ];

    const gap = 6;
    const boxW = (pageWidth - gap * 5) / 6;
    const boxH = 38;
    const gridY = doc.y;
    kpis.forEach((kpi, idx) => {
      const x = left + idx * (boxW + gap);
      doc.rect(x, gridY, boxW, boxH).fill(kpi.bg).stroke('#DCE2EA');
      doc.fillColor(kpi.color).font('Helvetica-Bold').fontSize(15).text(String(kpi.value), x + 7, gridY + 6, { width: boxW - 14, lineBreak: false });
      doc.fillColor('#445166').font('Helvetica').fontSize(6.7).text(kpi.label, x + 7, gridY + 25, { width: boxW - 12, lineBreak: false, ellipsis: true });
    });
    doc.y = gridY + boxH + 6;

    if (highestSpeed) {
      doc.fillColor('#14243A').font('Helvetica-Bold').fontSize(8).text(
        safeText(
          `Highest Recorded Speed: ${highestSpeed.recordedSpeed} km/h` +
          `${highestSpeed.speedLimit ? ` (Limit: ${highestSpeed.speedLimit} km/h)` : ''} - ` +
          `${highestSpeed.employeeName} (${highestSpeed.employeeId || 'Missing ID'}, ${highestSpeed.department})`
        ),
        left,
        doc.y,
        { width: pageWidth, lineBreak: false, ellipsis: true }
      );
      doc.y += 12;
    }

    // ------------------------------------------------------------------
    // 2. COMPANY POLICY TRIGGERS & LEGEND (Compact 2-column grid)
    // ------------------------------------------------------------------
    drawSectionHeading(doc, '2. Company Policy Triggers & Actions', '', left, pageWidth);
    const rules = [
      ['Yellow', '1st Consecutive Month (3+): Counselling (HR approval)', '#FFF1C7', '#634609'],
      ['Orange', '2nd Consecutive Month (3+): Warning + Rs. 200 (HR approval)', '#FFEADC', '#793813'],
      ['Red', '3rd Consecutive Month (3+): Rs. 500 + accom. review (HR approval)', '#FBE3E7', '#892530'],
      ['Purple', 'Quarterly >7 (Jan-Mar/Apr-Jun/Jul-Sep/Oct-Dec): Warning + review', '#EEE7FA', '#5A3981'],
      ['Grey', 'Missing Info / ID: Verify before HR review (auto-removed)', '#EDF0F4', '#445166'],
      ['Green', 'No Policy Trigger: No action required', '#E2F4EC', '#155F49'],
    ];
    const rColW = (pageWidth - 8) / 2;
    const rStartY = doc.y;
    rules.forEach(([colorName, text, bg, fg], idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = left + col * (rColW + 8);
      const y = rStartY + row * 18;
      doc.rect(x, y, 36, 14).fill(bg).stroke('#D2DAE4');
      doc.fillColor(fg).font('Helvetica-Bold').fontSize(6.6).text(colorName, x, y + 4, { width: 36, align: 'center', lineBreak: false });
      doc.fillColor('#334155').font('Helvetica').fontSize(6.9).text(safeText(text), x + 41, y + 4, { width: rColW - 43, lineBreak: false, ellipsis: true });
    });
    doc.y = rStartY + 3 * 18 + 2;

    // ------------------------------------------------------------------
    // 3. DEPARTMENT-WISE ANALYSIS
    // ------------------------------------------------------------------
    drawSectionHeading(doc, '3. Department-Wise Analysis', '', left, pageWidth);
    if (!departments.length) {
      doc.fillColor('#5B6B7F').font('Helvetica').fontSize(8.5).text('No department records available.', left, doc.y);
      doc.y += 14;
    } else {
      const dCols = [
        { label: 'Department', w: 145, align: 'left' },
        { label: 'Employees', w: 54, align: 'center' },
        { label: 'Violations', w: 54, align: 'center' },
        { label: 'Avg/Emp', w: 50, align: 'center' },
        { label: 'Counselling', w: 58, align: 'center' },
        { label: 'Warning', w: 50, align: 'center' },
        { label: '3rd Mo', w: 46, align: 'center' },
        { label: 'Quarterly', w: 66, align: 'center' },
      ];
      ensureSpace(18);
      let x = left;
      const hy = doc.y;
      doc.rect(left, hy, pageWidth, 16).fill('#14243A');
      dCols.forEach((c) => {
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.2).text(c.label, x + 4, hy + 5, { width: c.w - 8, align: c.align, lineBreak: false });
        x += c.w;
      });
      doc.y = hy + 16;

      departments.forEach((d, idx) => {
        ensureSpace(15);
        const ry = doc.y;
        doc.rect(left, ry, pageWidth, 14.5).fill(idx % 2 === 0 ? '#FFFFFF' : '#F6F8FA').stroke('#E2E6EB');
        const vals = [
          safeText(d.department),
          String(d.employees),
          String(d.totalViolations),
          String(d.avgViolationsPerEmployee ?? 0),
          String(d.counsellingCases),
          String(d.warningCases),
          String(d.thirdMonthCases),
          String(d.quarterlyCases),
        ];
        let cx = left;
        dCols.forEach((c, i) => {
          doc.fillColor('#14243A').font(i === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.2).text(
            vals[i],
            cx + 4,
            ry + 4,
            { width: c.w - 8, align: c.align, lineBreak: false, ellipsis: true }
          );
          cx += c.w;
        });
        doc.y = ry + 14.5;
      });
      doc.y += 4;
    }

    // ------------------------------------------------------------------
    // 4. DATA QUALITY SUMMARY (Kept right on Page 1 so summary is complete!)
    // ------------------------------------------------------------------
    drawSectionHeading(doc, '4. Data Quality Summary', '', left, pageWidth);
    const dqItems = [
      `Missing IDs / Owner (auto-removed): ${dataQuality.missingIdCount || 0}`,
      `Duplicates removed: ${dataQuality.duplicateRowCount || 0}`,
      `Invalid rows: ${dataQuality.invalidRowCount || 0}`,
      `Empty rows skipped: ${dataQuality.emptyRowsRemoved || 0}`,
      `Total/summary rows skipped: ${dataQuality.summaryRowsSkipped || 0}`,
    ];
    doc.rect(left, doc.y, pageWidth, 19).fill('#F6F8FA').stroke('#E2E6EB');
    doc.fillColor('#1E293B').font('Helvetica').fontSize(7.4).text(
      safeText(dqItems.join('   |   ')),
      left + 8,
      doc.y + 6,
      { width: pageWidth - 16, lineBreak: false, ellipsis: true }
    );
    doc.y += 24;

    if (Array.isArray(dataQuality.missingIds) && dataQuality.missingIds.length > 0) {
      dataQuality.missingIds.slice(0, 5).forEach((m) => {
        ensureSpace(11);
        doc.fillColor('#64748B').font('Helvetica').fontSize(6.9).text(
          safeText(`  - Row ${m.rowNumber}: ${m.employeeName} | ${m.department} | Vehicle: ${m.vehicleNumber || 'N/A'} | ${m.reason}`),
          left + 4,
          doc.y,
          { width: pageWidth - 8, lineBreak: false, ellipsis: true }
        );
        doc.y += 10;
      });
    }

    // ------------------------------------------------------------------
    // 5. POLICY TRIGGERED CASES (Highlighted cards for actionable cases only!)
    // ------------------------------------------------------------------
    const triggered = employees.filter((e) => (e.statuses || []).some((s) => s !== POLICY_STATUS.CLEAR));
    drawSectionHeading(
      doc,
      '5. Actionable Policy Trigger Cases',
      triggered.length
        ? `${triggered.length} employee(s) requiring HR review (sorted by severity & violations)`
        : 'No employees triggered a monthly or quarterly policy rule in this period.',
      left,
      pageWidth
    );

    triggered.forEach((emp) => {
      const meta = getPrimaryPolicyMeta(emp.statuses || []);
      const statusText = (emp.statuses || []).map((s) => POLICY_META[s]?.shortLabel || s).join(', ');
      const actionText = safeText(emp.action || 'No action required');
      const reasonText = safeText(
        (emp.policyTriggers || []).map((t) => t.reason).join(' | ') || (emp.findings || []).join(' ')
      );
      const datedEvents = (emp.events || []).filter((ev) => ev.date || ev.time || ev.recordedSpeed !== null);
      const eventsLine = datedEvents.length
        ? safeText(
          `Dates/Times: ${datedEvents
            .slice(0, 5)
            .map((ev) => `${ev.date || '-'}${ev.time ? ` ${ev.time}` : ''}${ev.recordedSpeed != null ? ` (${ev.recordedSpeed} km/h)` : ''}`)
            .join(', ')}${datedEvents.length > 5 ? ` +${datedEvents.length - 5} more` : ''}`
        )
        : '';

      const cardH = eventsLine ? 44 : 34;
      ensureSpace(cardH + 4);
      const cy = doc.y;
      doc.rect(left, cy, pageWidth, cardH).fill(meta.pdfBgHex).stroke('#D8DFE7');
      doc.rect(left, cy, 3.5, cardH).fill(meta.pdfHex);

      doc.fillColor('#14243A').font('Helvetica-Bold').fontSize(8.2).text(
        safeText(`${displayEmployeeLabel(emp)}  |  ${emp.department || 'Unassigned'}  |  ${emp.vehicle || 'No Vehicle'}`),
        left + 9,
        cy + 5,
        { width: pageWidth - 115, lineBreak: false, ellipsis: true }
      );
      doc.fillColor(meta.pdfHex).font('Helvetica-Bold').fontSize(7.8).text(
        `Viol: ${emp.violations} | Qtr: ${emp.quarterly ?? 'N/A'}`,
        left + pageWidth - 105,
        cy + 5,
        { width: 98, align: 'right', lineBreak: false }
      );
      doc.fillColor('#334155').font('Helvetica-Bold').fontSize(7.1).text(
        safeText(`${statusText}  -  ${actionText}`),
        left + 9,
        cy + 16,
        { width: pageWidth - 16, lineBreak: false, ellipsis: true }
      );
      doc.fillColor('#475569').font('Helvetica').fontSize(6.6).text(
        reasonText,
        left + 9,
        cy + 25,
        { width: pageWidth - 16, lineBreak: false, ellipsis: true }
      );
      if (eventsLine) {
        doc.fillColor('#14243A').font('Helvetica').fontSize(6.5).text(
          eventsLine,
          left + 9,
          cy + 34,
          { width: pageWidth - 16, lineBreak: false, ellipsis: true }
        );
      }
      doc.y = cy + cardH + 3.5;
    });

    // ------------------------------------------------------------------
    // 6. COMPLETE EMPLOYEE-WISE FINDINGS TABLE (Compact, crisp, fits ~42 rows/page!)
    // ------------------------------------------------------------------
    const eCols = [
      { label: '#', w: 20, align: 'center' },
      { label: 'Employee Name / ID', w: 146, align: 'left' },
      { label: 'Department', w: 80, align: 'left' },
      { label: 'Vehicle', w: 62, align: 'left' },
      { label: 'Viol.', w: 28, align: 'center' },
      { label: 'Qtr.', w: 28, align: 'center' },
      { label: 'Policy Status', w: 78, align: 'center' },
      { label: 'Recommended Action', w: 81, align: 'left' },
    ];

    const drawEmpTableHeader = () => {
      const hy = doc.y;
      doc.rect(left, hy, pageWidth, 16).fill('#14243A');
      let hx = left;
      eCols.forEach((c) => {
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(6.9).text(c.label, hx + 3, hy + 5, { width: c.w - 6, align: c.align, lineBreak: false });
        hx += c.w;
      });
      doc.y = hy + 16;
    };

    // Start full table neatly on a fresh page if fewer than 160pt remain
    if (doc.y > bottomLimit - 160) {
      doc.addPage();
    }
    drawSectionHeading(
      doc,
      '6. Complete Employee-Wise Findings',
      `All ${employees.length} employee record(s) sorted by monthly violations`,
      left,
      pageWidth
    );
    drawEmpTableHeader();

    employees.forEach((emp, idx) => {
      if (doc.y + 15 > bottomLimit) {
        doc.addPage();
        drawEmpTableHeader();
      }
      const meta = getPrimaryPolicyMeta(emp.statuses || []);
      const ry = doc.y;
      doc.rect(left, ry, pageWidth, 14.5).fill(idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC').stroke('#E4E9EF');

      const statusShort = (emp.statuses || []).map((s) => POLICY_META[s]?.shortLabel || s).join(', ');
      const actionShort = safeText(emp.action || 'No action required').replace(/\s*\(recommended,\s*subject to HR approval\)/i, ' (HR)');
      const rowVals = [
        String(idx + 1),
        displayEmployeeLabel(emp),
        safeText(emp.department || 'Unassigned'),
        safeText(emp.vehicle || '-'),
        String(emp.violations ?? 0),
        emp.quarterly !== null && emp.quarterly !== undefined ? String(emp.quarterly) : '-',
        safeText(statusShort),
        safeText(actionShort),
      ];

      let cx = left;
      eCols.forEach((c, i) => {
        if (i === 6) {
          doc.rect(cx + 1.5, ry + 1.5, c.w - 3, 11.5).fill(meta.pdfBgHex);
          doc.fillColor(meta.pdfHex).font('Helvetica-Bold').fontSize(6.1).text(
            rowVals[i],
            cx + 2,
            ry + 4.5,
            { width: c.w - 4, align: 'center', lineBreak: false, ellipsis: true }
          );
        } else {
          doc.fillColor('#14243A').font(i === 1 ? 'Helvetica-Bold' : 'Helvetica').fontSize(6.2).text(
            rowVals[i],
            cx + 3,
            ry + 4.4,
            { width: c.w - 6, height: 8.5, align: c.align, lineBreak: false, ellipsis: true }
          );
        }
        cx += c.w;
      });
      doc.y = ry + 14.5;
    });

    // ------------------------------------------------------------------
    // PAGE FOOTERS (Safe: bottom margin zeroed temporarily => ZERO blank pages!)
    // ------------------------------------------------------------------
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i += 1) {
      doc.switchToPage(i);
      drawFooter(doc, period, i + 1, range.count, left, pageWidth);
    }

    doc.end();
  });
}

module.exports = { generatePolicyPdf };

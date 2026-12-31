const ExcelJS = require('exceljs');
const { POLICY_META, POLICY_STATUS, HR_APPROVAL_DISCLAIMER } = require('../config/policy');
const { periodLabel, comparePeriods } = require('../utils/period');
const { getPrimaryPolicyMeta } = require('./policyEngineService');
const MonthlySummary = require('../models/MonthlySummary');
const UploadHistory = require('../models/UploadHistory');

const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF14243A' } };
const HEADER_FONT = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11, name: 'Calibri' };
const SUBHEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3EDDF' } };
const SUBHEADER_FONT = { bold: true, color: { argb: 'FF634609' }, size: 10, name: 'Calibri' };
const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FFD5DCE4' } },
  left: { style: 'thin', color: { argb: 'FFD5DCE4' } },
  bottom: { style: 'thin', color: { argb: 'FFD5DCE4' } },
  right: { style: 'thin', color: { argb: 'FFD5DCE4' } },
};

function styleHeaderRow(row) {
  row.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = HEADER_FONT;
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = THIN_BORDER;
  });
  row.height = 28;
}

function addColorLegendSheet(workbook) {
  const legendSheet = workbook.addWorksheet('Color Legend & Policy Rules');
  legendSheet.columns = [
    { header: 'Highlight Color', key: 'color', width: 20 },
    { header: 'Policy Category', key: 'label', width: 36 },
    { header: 'Trigger Rule', key: 'rule', width: 52 },
    { header: 'Recommended Action (Requires HR Approval)', key: 'action', width: 54 },
  ];

  styleHeaderRow(legendSheet.getRow(1));

  const order = [
    POLICY_STATUS.COUNSELLING,
    POLICY_STATUS.WARNING,
    POLICY_STATUS.THIRD,
    POLICY_STATUS.QUARTERLY,
    POLICY_STATUS.CLEAR,
    POLICY_STATUS.MISSING,
  ];

  order.forEach((statusKey) => {
    const meta = POLICY_META[statusKey];
    const row = legendSheet.addRow({
      color: meta.colorName,
      label: meta.shortLabel,
      rule: meta.description,
      action: meta.action,
    });
    row.eachCell((cell, colIdx) => {
      cell.border = THIN_BORDER;
      cell.alignment = { vertical: 'middle', wrapText: true };
      if (colIdx === 1 || colIdx === 2) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: meta.excelFillHex } };
        cell.font = { bold: true, color: { argb: meta.excelFontHex }, size: 10 };
      }
    });
    row.height = 24;
  });

  legendSheet.addRow([]);
  const disclaimerRow = legendSheet.addRow([`IMPORTANT: ${HR_APPROVAL_DISCLAIMER}`]);
  legendSheet.mergeCells(`A${disclaimerRow.number}:D${disclaimerRow.number}`);
  disclaimerRow.getCell(1).fill = SUBHEADER_FILL;
  disclaimerRow.getCell(1).font = SUBHEADER_FONT;
  disclaimerRow.getCell(1).alignment = { vertical: 'middle', wrapText: true };
  disclaimerRow.height = 28;

  const noteRow = legendSheet.addRow([
    'Overlap Note: Monthly consecutive rules (3+ violations) and Quarterly rules (>7 in Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec) operate independently. When an employee triggers both, the row fill reflects the highest severity and the Quarterly Trigger column highlights Purple while Policy Status lists all overlapping triggers.',
  ]);
  legendSheet.mergeCells(`A${noteRow.number}:D${noteRow.number}`);
  noteRow.getCell(1).font = { italic: true, size: 10, color: { argb: 'FF445166' } };
  noteRow.getCell(1).alignment = { vertical: 'middle', wrapText: true };
  noteRow.height = 36;
}

/**
 * Generates Highlighted Excel buffer for a report & period using ExcelJS.
 * Preserves original records AND provides an employee-level policy summary sheet,
 * filters, formatting, and a colour legend.
 */
async function generateHighlightedExcel(reportDoc, targetPeriod = null) {
  const period = targetPeriod || reportDoc.period;
  const periodData = (reportDoc.records || []).find((r) => r.period === period);
  const employees = periodData?.employees || [];
  const empByKey = new Map(employees.map((e) => [e.key, e]));

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'DriveSafe Pro';
  workbook.created = new Date();
  workbook.title = `DriveSafe Pro Highlighted Report - ${periodLabel(period)}`;

  // ------------------------------------------------------------------
  // Sheet 1: Employee Policy Analysis (Highlighted Summary)
  // ------------------------------------------------------------------
  const summarySheet = workbook.addWorksheet('Policy Analysis Summary', {
    views: [{ state: 'frozen', ySplit: 3 }],
  });

  const bannerRow = summarySheet.addRow([
    `DriveSafe Pro — Highlighted Speed Violation Analysis | ${periodLabel(period)} | Mode: ${
      reportDoc.maintainMaster ? 'Master History (YES)' : 'Current Excel Only (NO)'
    }`,
  ]);
  summarySheet.mergeCells('A1:L1');
  bannerRow.getCell(1).font = { bold: true, size: 13, color: { argb: 'FF14243A' } };
  bannerRow.getCell(1).fill = SUBHEADER_FILL;
  bannerRow.height = 28;

  const disclaimerBanner = summarySheet.addRow([HR_APPROVAL_DISCLAIMER]);
  summarySheet.mergeCells('A2:L2');
  disclaimerBanner.getCell(1).font = { italic: true, size: 9.5, color: { argb: 'FF634609' } };
  disclaimerBanner.height = 20;

  const summaryHeaders = [
    'Employee ID',
    'Employee Name',
    'Department',
    'Vehicle Number',
    'Monthly Violations',
    'Quarterly Total',
    'Consecutive Months (3+)',
    'Highest Speed (km/h)',
    'Policy Status',
    'Quarterly Trigger',
    'Recommended Action',
    'Reason',
  ];
  const headerRow = summarySheet.addRow(summaryHeaders);
  styleHeaderRow(headerRow);

  summarySheet.columns = [
    { width: 15 },
    { width: 24 },
    { width: 18 },
    { width: 16 },
    { width: 16 },
    { width: 15 },
    { width: 18 },
    { width: 18 },
    { width: 34 },
    { width: 18 },
    { width: 42 },
    { width: 58 },
  ];

  for (const emp of employees) {
    const statuses = emp.statuses || [POLICY_STATUS.CLEAR];
    const primaryMeta = getPrimaryPolicyMeta(statuses);
    const hasQuarterly = statuses.includes(POLICY_STATUS.QUARTERLY);
    const statusLabels = statuses.map((s) => POLICY_META[s]?.shortLabel || s).join(' | ');
    const reasonText = (emp.policyTriggers || []).map((t) => t.reason).join(' | ') || (emp.findings || []).join(' ');

    const row = summarySheet.addRow([
      emp.id || 'Missing',
      emp.name || 'Unknown Employee',
      emp.department || 'Unassigned',
      emp.vehicle || '',
      emp.violations ?? 0,
      emp.quarterly !== null && emp.quarterly !== undefined ? emp.quarterly : 'N/A (Missing history)',
      emp.consecutiveMonths ?? 0,
      emp.highestSpeed ?? '',
      statusLabels,
      hasQuarterly ? 'YES (>7 in Qtr)' : (emp.quarterly !== null && emp.quarterly !== undefined ? 'No' : 'Unknown'),
      emp.action || 'No action required',
      reasonText,
    ]);

    row.eachCell((cell, colNumber) => {
      cell.border = THIN_BORDER;
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: primaryMeta.excelFillHex },
      };
      cell.font = {
        color: { argb: primaryMeta.excelFontHex },
        bold: colNumber === 9,
        size: 10,
      };
      // Explicitly highlight Quarterly Trigger column in Purple when triggered so overlapping triggers never hide!
      if (colNumber === 10 && hasQuarterly) {
        cell.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: POLICY_META[POLICY_STATUS.QUARTERLY].excelFillHex },
        };
        cell.font = {
          bold: true,
          color: { argb: POLICY_META[POLICY_STATUS.QUARTERLY].excelFontHex },
          size: 10,
        };
      }
    });
    row.height = Math.max(22, Math.min(80, Math.ceil(reasonText.length / 65) * 16));
  }

  summarySheet.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: Math.max(3, summarySheet.rowCount), column: summaryHeaders.length },
  };

  // ------------------------------------------------------------------
  // Sheet 2: Original Records (Preserved with Policy Highlighting)
  // ------------------------------------------------------------------
  const origRows = (reportDoc.originalRows || []).filter((r) => !targetPeriod || r.period === period);
  if (origRows.length > 0) {
    const origSheet = workbook.addWorksheet('Original Records (Highlighted)', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    const origHeaders =
      reportDoc.detectedHeaders && reportDoc.detectedHeaders.length
        ? reportDoc.detectedHeaders
        : Object.keys(origRows[0].originalRow || {});

    const allHeaders = [
      'Source Row',
      ...origHeaders,
      'Duplicate Flag',
      'Data Issues',
      'Policy Status',
      'Recommended Action',
      'Reason',
    ];

    const hRow = origSheet.addRow(allHeaders);
    styleHeaderRow(hRow);

    origSheet.columns = allHeaders.map((h) => ({
      width:
        h === 'Reason' ? 50
          : h === 'Recommended Action' ? 38
            : h === 'Policy Status' ? 28
              : h === 'Data Issues' ? 30
                : Math.max(14, Math.min(28, h.length + 4)),
    }));

    for (const r of origRows) {
      const emp = empByKey.get(r.employeeKey);
      const statuses = r.isDuplicate
        ? [POLICY_STATUS.MISSING]
        : emp?.statuses || [POLICY_STATUS.CLEAR];
      const meta = getPrimaryPolicyMeta(statuses);
      const statusText = r.isDuplicate
        ? 'Duplicate Record (Excluded from count)'
        : statuses.map((s) => POLICY_META[s]?.shortLabel || s).join(' | ');
      const actionText = r.isDuplicate
        ? 'Review duplicate entry'
        : emp?.action || 'No action required';
      const reasonText = r.isDuplicate
        ? `Duplicate of row ${r.duplicateOfRow || 'earlier entry'}`
        : (emp?.policyTriggers || []).map((t) => t.reason).join(' | ') || (emp?.findings || []).join(' ');

      const values = [
        r.sourceRowNumber ?? '',
        ...origHeaders.map((h) => r.originalRow?.[h] ?? ''),
        r.isDuplicate ? 'DUPLICATE' : 'Valid',
        (r.dataIssues || []).join('; '),
        statusText,
        actionText,
        reasonText,
      ];

      const row = origSheet.addRow(values);
      row.eachCell((cell) => {
        cell.border = THIN_BORDER;
        cell.alignment = { vertical: 'middle', wrapText: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: meta.excelFillHex } };
        cell.font = { color: { argb: meta.excelFontHex }, size: 9.5 };
      });
    }

    origSheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: Math.max(1, origSheet.rowCount), column: allHeaders.length },
    };
  }

  // ------------------------------------------------------------------
  // Sheet 3: Department Summary
  // ------------------------------------------------------------------
  const deptSheet = workbook.addWorksheet('Department Summary', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const deptHeaders = [
    'Department',
    'Employees',
    'Total Violations',
    'Avg Violations / Employee',
    'Counselling Cases',
    'Warning Cases',
    '3rd Month Cases',
    'Quarterly Cases (>7)',
    'Missing Info Cases',
    'Highest Speed (km/h)',
  ];
  styleHeaderRow(deptSheet.addRow(deptHeaders));
  deptSheet.columns = deptHeaders.map(() => ({ width: 20 }));

  const deptList = reportDoc.departments || [];
  for (const d of deptList) {
    const row = deptSheet.addRow([
      d.department,
      d.employees,
      d.totalViolations,
      d.avgViolationsPerEmployee,
      d.counsellingCases,
      d.warningCases,
      d.thirdMonthCases,
      d.quarterlyCases,
      d.missingCases,
      d.highestSpeed ?? '',
    ]);
    row.eachCell((cell) => {
      cell.border = THIN_BORDER;
      cell.alignment = { vertical: 'middle' };
    });
  }
  deptSheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, deptSheet.rowCount), column: deptHeaders.length },
  };

  // ------------------------------------------------------------------
  // Sheet 4: Color Legend & Policy Rules
  // ------------------------------------------------------------------
  addColorLegendSheet(workbook);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

/**
 * Generates the Updated Master Excel workbook containing ALL historical periods
 * merged from MongoDB (YES mode only).
 */
async function generateMasterExcel() {
  const summaries = await MonthlySummary.find({ employeeId: { $ne: null } }).sort({ period: 1, violations: -1 }).lean();
  const uploads = await UploadHistory.find({ status: { $nin: ['Deleted', 'Superseded'] } }).sort({ createdAt: -1 }).lean();
  const periods = [...new Set(summaries.map((s) => s.period))].sort(comparePeriods);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'DriveSafe Pro';
  workbook.created = new Date();
  workbook.title = 'DriveSafe Pro Master Excel';

  // Group all records into ONE entry per unique employee (no repeated employee names!)
  const empMap = new Map();
  for (const s of summaries) {
    const key = s.employeeId || s.employeeKey;
    if (!empMap.has(key)) {
      empMap.set(key, {
        id: s.employeeId || 'Missing',
        name: s.name || 'Unknown Employee',
        department: s.department || 'Unassigned',
        vehicle: s.vehicle || '',
        vehicles: new Set(s.vehicle ? [s.vehicle] : []),
        highestSpeed: s.highestSpeed ?? null,
        byPeriod: new Map(), // period -> MonthlySummary doc
        latest: s,
        totalViolations: 0,
      });
    }
    const entry = empMap.get(key);
    if (s.vehicle) entry.vehicles.add(s.vehicle);
    if (entry.name === 'Unknown Employee' && s.name) entry.name = s.name;
    if (entry.department === 'Unassigned' && s.department) entry.department = s.department;
    if (s.highestSpeed != null && (entry.highestSpeed == null || s.highestSpeed > entry.highestSpeed)) {
      entry.highestSpeed = s.highestSpeed;
    }
    entry.byPeriod.set(s.period, s);
    entry.totalViolations += Number(s.violations) || 0;
    if (!entry.latest || comparePeriods(s.period, entry.latest.period) >= 0) {
      entry.latest = s;
    }
  }

  const employeeList = [...empMap.values()].sort((a, b) => b.totalViolations - a.totalViolations);

  // Helper: 1-based column index -> Excel letter(s) (A, B, ..., Z, AA, ...)
  const colLetter = (colNum) => {
    let n = colNum;
    let out = '';
    while (n > 0) {
      const rem = (n - 1) % 26;
      out = String.fromCharCode(65 + rem) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  };

  // ------------------------------------------------------------------
  // Sheet 1: Master Register (ONE row per employee, months as columns!)
  // ------------------------------------------------------------------
  const fixedLeftCount = 4; // ID, Name, Department, Vehicle
  const headers = [
    'Employee ID',
    'Employee Name',
    'Department',
    'Vehicle Number',
    ...periods.map(periodLabel),
    'Total Violations',
    'Latest Quarter Total',
    'Consecutive Months (3+)',
    'Highest Speed (km/h)',
    'Policy Status',
    'Recommended Action',
  ];

  const masterSheet = workbook.addWorksheet('Master Register', {
    views: [{ state: 'frozen', xSplit: 4, ySplit: 3 }],
  });
  const lastColLetter = colLetter(headers.length);
  const banner = masterSheet.addRow([
    `DriveSafe Pro — Master Excel Register (1 Row per Employee) | ${employeeList.length} Employee(s) | ${periods.length} Month(s) | Generated ${new Date().toISOString().slice(0, 10)}`,
  ]);
  masterSheet.mergeCells(`A1:${lastColLetter}1`);
  banner.getCell(1).font = { bold: true, size: 13, color: { argb: 'FF14243A' } };
  banner.getCell(1).fill = SUBHEADER_FILL;
  banner.height = 28;

  const subNote = masterSheet.addRow([HR_APPROVAL_DISCLAIMER]);
  masterSheet.mergeCells(`A2:${lastColLetter}2`);
  subNote.getCell(1).font = { italic: true, size: 9.5, color: { argb: 'FF634609' } };
  subNote.height = 19;

  styleHeaderRow(masterSheet.addRow(headers));
  masterSheet.columns = [
    { width: 16 }, // Employee ID
    { width: 26 }, // Employee Name
    { width: 18 }, // Department
    { width: 18 }, // Vehicle Number
    ...periods.map(() => ({ width: 14 })), // Month columns
    { width: 16 }, // Total Violations
    { width: 18 }, // Latest Quarter Total
    { width: 20 }, // Consecutive Months
    { width: 18 }, // Highest Speed
    { width: 32 }, // Policy Status
    { width: 44 }, // Recommended Action
  ];

  const monthTotals = new Array(periods.length).fill(0);
  let grandTotal = 0;

  for (const emp of employeeList) {
    const latest = emp.latest || {};
    const statuses = latest.statuses?.length ? latest.statuses : [POLICY_STATUS.CLEAR];
    const primaryMeta = getPrimaryPolicyMeta(statuses);
    const hasQuarterly = statuses.includes(POLICY_STATUS.QUARTERLY);
    const vehiclesText = [...emp.vehicles].join(', ') || emp.vehicle || '';

    const monthCells = periods.map((p, idx) => {
      const rec = emp.byPeriod.get(p);
      if (rec) {
        const v = Number(rec.violations) || 0;
        monthTotals[idx] += v;
        return v;
      }
      return ''; // Missing month stays blank (never invented as zero!)
    });
    grandTotal += emp.totalViolations;

    const row = masterSheet.addRow([
      emp.id,
      emp.name,
      emp.department,
      vehiclesText,
      ...monthCells,
      emp.totalViolations,
      latest.quarterly !== null && latest.quarterly !== undefined ? latest.quarterly : 'N/A',
      latest.consecutiveMonths ?? 0,
      emp.highestSpeed ?? '',
      statuses.map((st) => POLICY_META[st]?.shortLabel || st).join(' | '),
      latest.action || 'No action required',
    ]);

    const rowNum = row.number;
    // Set live Excel SUM formula for Total Violations when month columns exist
    if (periods.length > 0) {
      const totalColIdx = fixedLeftCount + periods.length + 1;
      const startL = colLetter(fixedLeftCount + 1);
      const endL = colLetter(fixedLeftCount + periods.length);
      row.getCell(totalColIdx).value = {
        formula: `SUM(${startL}${rowNum}:${endL}${rowNum})`,
        result: emp.totalViolations,
      };
    }

    row.eachCell((cell, colIdx) => {
      cell.border = THIN_BORDER;
      cell.alignment = {
        vertical: 'middle',
        horizontal: colIdx > fixedLeftCount && colIdx <= fixedLeftCount + periods.length + 4 ? 'center' : 'left',
        wrapText: true,
      };
      cell.font = { size: 9.5, color: { argb: 'FF14243A' }, bold: colIdx === 2 || colIdx === fixedLeftCount + periods.length + 1 };

      // Individual month cell color reflects that employee's exact status in that month
      if (colIdx > fixedLeftCount && colIdx <= fixedLeftCount + periods.length) {
        const p = periods[colIdx - fixedLeftCount - 1];
        const rec = emp.byPeriod.get(p);
        if (rec) {
          const mMeta = getPrimaryPolicyMeta(rec.statuses?.length ? rec.statuses : [POLICY_STATUS.CLEAR]);
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: mMeta.excelFillHex } };
          cell.font = { bold: (Number(rec.violations) || 0) >= 3, color: { argb: mMeta.excelFontHex }, size: 10 };
        }
      } else if (colIdx === fixedLeftCount + periods.length + 2 && hasQuarterly) {
        // Purple highlight for Quarterly Trigger (>7)
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: POLICY_META[POLICY_STATUS.QUARTERLY].excelFillHex } };
        cell.font = { bold: true, color: { argb: POLICY_META[POLICY_STATUS.QUARTERLY].excelFontHex }, size: 10 };
      } else if (colIdx === headers.length - 1 || colIdx === headers.length) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: primaryMeta.excelFillHex } };
        cell.font = { bold: colIdx === headers.length - 1, color: { argb: primaryMeta.excelFontHex }, size: 9.5 };
      }
    });
    row.height = 22;
  }

  // Bottom Totals row
  const totalsRow = masterSheet.addRow([
    'TOTAL',
    `${employeeList.length} Employee(s)`,
    '',
    '',
    ...monthTotals,
    grandTotal,
    '',
    '',
    '',
    '',
    '',
  ]);
  totalsRow.eachCell((cell, colIdx) => {
    cell.border = THIN_BORDER;
    cell.fill = SUBHEADER_FILL;
    cell.font = { bold: true, color: { argb: 'FF14243A' }, size: 10 };
    cell.alignment = {
      vertical: 'middle',
      horizontal: colIdx > fixedLeftCount && colIdx <= fixedLeftCount + periods.length + 1 ? 'center' : 'left',
    };
  });
  totalsRow.height = 24;

  masterSheet.autoFilter = {
    from: { row: 3, column: 1 },
    to: { row: Math.max(3, 3 + employeeList.length), column: headers.length },
  };

  // ------------------------------------------------------------------
  // Sheet 2: Monthly Detail Log (Detailed per-period audit rows)
  // ------------------------------------------------------------------
  const detailSheet = workbook.addWorksheet('Monthly Detail Log', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const detailHeaders = [
    'Period',
    'Month',
    'Employee ID',
    'Employee Name',
    'Department',
    'Vehicle Number',
    'Monthly Violations',
    'Quarterly Total',
    'Consecutive Months',
    'Highest Speed (km/h)',
    'Policy Status',
    'Recommended Action',
  ];
  styleHeaderRow(detailSheet.addRow(detailHeaders));
  detailSheet.columns = [
    { width: 12 }, { width: 18 }, { width: 15 }, { width: 24 }, { width: 18 },
    { width: 16 }, { width: 16 }, { width: 15 }, { width: 16 }, { width: 18 },
    { width: 32 }, { width: 44 },
  ];

  for (const s of summaries) {
    const statuses = s.statuses?.length ? s.statuses : [POLICY_STATUS.CLEAR];
    const meta = getPrimaryPolicyMeta(statuses);
    const row = detailSheet.addRow([
      s.period,
      periodLabel(s.period),
      s.employeeId || 'Missing',
      s.name,
      s.department,
      s.vehicle,
      s.violations,
      s.quarterly !== null && s.quarterly !== undefined ? s.quarterly : 'N/A',
      s.consecutiveMonths ?? 0,
      s.highestSpeed ?? '',
      statuses.map((st) => POLICY_META[st]?.shortLabel || st).join(' | '),
      s.action || 'No action required',
    ]);
    row.eachCell((cell, colIdx) => {
      cell.border = THIN_BORDER;
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: meta.excelFillHex } };
      cell.font = { color: { argb: meta.excelFontHex }, bold: colIdx === 11, size: 9.5 };
    });
  }
  detailSheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: Math.max(1, detailSheet.rowCount), column: detailHeaders.length },
  };

  // Sheet 3: Upload History
  const uploadSheet = workbook.addWorksheet('Upload History', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  const uHeaders = ['File Name', 'Period', 'Format', 'Upload Date', 'Employees', 'Total Violations', 'Duplicates', 'Missing IDs', 'Invalid Rows', 'Status'];
  styleHeaderRow(uploadSheet.addRow(uHeaders));
  uploadSheet.columns = uHeaders.map((h) => ({ width: h === 'File Name' ? 30 : 16 }));
  for (const u of uploads) {
    const row = uploadSheet.addRow([
      u.fileName,
      periodLabel(u.period),
      u.format,
      new Date(u.createdAt).toISOString().slice(0, 19).replace('T', ' '),
      u.employeesCount,
      u.totalViolations,
      u.duplicateRowCount,
      u.missingIdCount,
      u.invalidRowCount,
      u.status,
    ]);
    row.eachCell((cell) => {
      cell.border = THIN_BORDER;
    });
  }

  // Sheet 4: Legend
  addColorLegendSheet(workbook);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

module.exports = {
  generateHighlightedExcel,
  generateMasterExcel,
};

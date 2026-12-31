const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const XLSX = require('xlsx');
const { parseExcelWorkbook, previewColumns } = require('../src/services/excelParserService');

async function buildTransactionXlsx() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Violations');
  ws.addRow(['Employee ID', 'Employee Name', 'Department', 'Vehicle Number', 'Violation Date', 'Violation Time', 'Recorded Speed', 'Speed Limit']);
  ws.addRow(['E001', 'Alice Kumar', 'Operations', 'MH01AB1234', '2026-01-05', '09:15', 75, 40]);
  // Exact duplicate row
  ws.addRow(['E001', 'Alice Kumar', 'Operations', 'MH01AB1234', '2026-01-05', '09:15', 75, 40]);
  // Empty row
  ws.addRow([null, null, null, null, null, null, null, null]);
  // Missing Employee ID
  ws.addRow(['', 'Mystery Driver', 'Logistics', 'MH01ZZ9999', '2026-01-12', '14:20', 62, 40]);
  // Invalid recorded speed
  ws.addRow(['E002', 'Bob Singh', 'Security', 'MH02CD5678', '2026-01-18', '18:00', 'FAST', 40]);
  ws.addRow(['E001', 'Alice Kumar', 'Operations', 'MH01AB1234', '2026-01-20', '10:30', 68, 40]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function buildSummaryCustomHeadersXlsx() {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Summary');
  ws.addRow(['DriveSafe Export Banner']);
  ws.addRow(['Staff Code', 'Full Driver', 'Unit', 'Plate', 'Total Offences', 'Top Speed']);
  ws.addRow(['S101', 'Priya Nair', 'HR', 'DL01XX1111', 4, 82]);
  ws.addRow(['S101', 'Priya Nair', 'HR', 'DL01XX1111', 4, 82]); // duplicate employee summary
  ws.addRow(['S102', 'Rahul Verma', 'Facilities', 'DL02YY2222', 2, 55]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function buildLegacyXls() {
  const rows = [
    ['Emp ID', 'Name', 'Dept', 'Vehicle', 'Violations'],
    ['L001', 'Kiran Shah', 'Operations', 'GJ01AA0001', 3],
    ['L002', 'Meera Rao', 'Logistics', 'GJ01BB0002', 1],
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'biff8' });
}

describe('Excel Parser Service', () => {
  it('parses transaction-level .xlsx detecting duplicates, empty rows, missing IDs, and invalid speeds', async () => {
    const buffer = await buildTransactionXlsx();
    const result = await parseExcelWorkbook(buffer, 'jan-tx.xlsx', { defaultPeriod: '2026-01' });

    assert.equal(result.reader, 'exceljs');
    assert.equal(result.format, 'transaction');
    assert.equal(result.dataQuality.emptyRowsRemoved, 1);
    assert.equal(result.dataQuality.duplicateRowCount, 1);
    assert.equal(result.dataQuality.missingIdCount, 1);
    assert.equal(result.dataQuality.invalidRowCount, 1);
    assert.equal(result.records.length, 5);
    assert.equal(result.records.filter((r) => r.isDuplicate).length, 1);
  });

  it('supports title banners, monthly summary format, and custom columnMapping', async () => {
    const buffer = await buildSummaryCustomHeadersXlsx();
    const preview = await previewColumns(buffer, 'summary.xlsx');
    assert.equal(preview.headerRowNumber, 2);
    assert.ok(preview.headers.includes('Staff Code'));

    const result = await parseExcelWorkbook(buffer, 'summary.xlsx', {
      defaultPeriod: '2026-02',
      columnMapping: {
        employeeId: 'Staff Code',
        employeeName: 'Full Driver',
        department: 'Unit',
        vehicleNumber: 'Plate',
        violationCount: 'Total Offences',
        recordedSpeed: 'Top Speed',
      },
    });

    assert.equal(result.format, 'monthly-summary');
    assert.equal(result.dataQuality.duplicateRowCount, 1);
    assert.equal(result.records[0].employeeId, 'S101');
    assert.equal(result.records[0].violationCount, 4);
  });

  it('supports legacy binary .xls workbooks', async () => {
    const buffer = buildLegacyXls();
    const result = await parseExcelWorkbook(buffer, 'legacy.xls', { defaultPeriod: '2026-03' });

    assert.equal(result.reader, 'xlsx-xls-compat');
    assert.equal(result.format, 'monthly-summary');
    assert.equal(result.records.length, 2);
    assert.equal(result.records[0].employeeId, 'L001');
    assert.equal(result.records[0].violationCount, 3);
  });

  it('uses Vehicle Owner as Employee ID, reads Total, and skips (blank) & Grand Total pivot rows', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Sept 2026');
    ws.addRow(['Vehicle Owner', 'Registration Number', 'Owner Contact', 'Owner Dept', 'Total']);
    ws.addRow(['AJAYSINH B RANA', 'GJ16DC9107', 'OG-W1B', 'PRODUCTS', 2]);
    ws.addRow(['ANILKUMAR SHARMA', 'GJ16DK6489', 'MG-V', 'HR', 4]);
    ws.addRow(['(blank)', '(blank)', '(blank)', '(blank)', '']);
    ws.addRow(['Grand Total', '', '', '', 6]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());

    const result = await parseExcelWorkbook(buffer, 'Sept 2026.xlsx', { defaultPeriod: '2026-09' });

    assert.equal(result.format, 'monthly-summary');
    assert.equal(result.records.length, 2);
    assert.equal(result.dataQuality.emptyRowsRemoved, 1);
    assert.equal(result.dataQuality.summaryRowsSkipped, 1);
    assert.equal(result.dataQuality.missingIdCount, 0);
    assert.equal(result.records[0].employeeId, 'AJAYSINH B RANA');
    assert.equal(result.records[0].employeeName, 'AJAYSINH B RANA');
    assert.equal(result.records[0].department, 'PRODUCTS');
    assert.equal(result.records[0].vehicleNumber, 'GJ16DC9107');
    assert.equal(result.records[0].violationCount, 2);
    assert.equal(result.records[1].violationCount, 4);
    assert.equal(result.columnMapping.violationCount, 'Total');
  });

  it('auto-selects raw Sheet1 with Employee ID/Speed/Datetime over PivotTable Sheet2, and handles Sheet5 typo header', async () => {
    const wb = new ExcelJS.Workbook();
    // Sheet2: PivotTable (tab #1)
    const ws2 = wb.addWorksheet('Sheet2');
    ws2.addRow(['Vehicle Owner', 'Registration Number', 'Owner Contact', 'Owner Dept', 'Count of Vehicle Owner']);
    ws2.addRow(['BHAUMIK PATEL', 'GJ16AV3754', 'LMS', 'HR', 2]);
    ws2.addRow(['', 'GJ16AV7810', 'LMS', 'HR', 1]);
    ws2.addRow(['Total Result', '', '', '', 3]);
    // Sheet5: 44-row style with "Monthly violance"
    const ws5 = wb.addWorksheet('Sheet5');
    ws5.addRow(['S.No', 'Vehicle Owner', 'Registration Number', 'Owner Dept', 'Owner Contact', 'Monthly violance']);
    ws5.addRow([1, 'JITENDRA H TUR', 'GJ16DS1138', 'COPPER', 'MG', 2]);
    // Sheet1: Raw transaction sheet (tab #3)
    const ws1 = wb.addWorksheet('Sheet1');
    ws1.addRow(['Campus Name', 'Incident Datetime', 'Registration Number', 'Speed of Offence', 'Speed Limit', 'Employee ID', 'Vehicle Owner', 'Owner Dept', 'Violation Frequency']);
    ws1.addRow(['BirlaCopper', '2026-09-30T13:47:36', 'GJ16AV3754', 41, 40, 14609, 'BHAUMIK PATEL', 'HR', 267]);
    ws1.addRow(['BirlaCopper', '2026-09-29T13:47:27', 'GJ16AV3754', 52, 40, 14609, 'BHAUMIK PATEL', 'HR', 266]);
    ws1.addRow(['BirlaCopper', '2026-09-28T07:49:59', 'GJ16AV7810', 67, 40, 14609, 'BHAUMIK PATEL', 'HR', 399]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());

    // Default auto-select picks Sheet1 (raw complete data)
    const autoRes = await parseExcelWorkbook(buffer, 'Sept 2026.xlsx', { defaultPeriod: '2026-09' });
    assert.equal(autoRes.sheetName, 'Sheet1');
    assert.equal(autoRes.format, 'transaction');
    assert.equal(autoRes.dataQuality.missingIdCount, 0);
    assert.equal(autoRes.records[0].employeeId, '14609');
    assert.equal(autoRes.records[2].recordedSpeed, 67);
    assert.equal(autoRes.records[0].violationTime, '13:47:36');

    // Explicit Sheet2 (PivotTable) forward-fills blank continuation row & skips Total Result
    const pivotRes = await parseExcelWorkbook(buffer, 'Sept 2026.xlsx', { defaultPeriod: '2026-09', sheetName: 'Sheet2' });
    assert.equal(pivotRes.sheetName, 'Sheet2');
    assert.equal(pivotRes.dataQuality.missingIdCount, 0);
    assert.equal(pivotRes.dataQuality.summaryRowsSkipped, 1);
    assert.equal(pivotRes.records.length, 2);
    assert.equal(pivotRes.records[1].employeeId, 'BHAUMIK PATEL');

    // Explicit Sheet5 reads "Monthly violance"
    const s5Res = await parseExcelWorkbook(buffer, 'Sept 2026.xlsx', { defaultPeriod: '2026-09', sheetName: 'Sheet5' });
    assert.equal(s5Res.sheetName, 'Sheet5');
    assert.equal(s5Res.records[0].violationCount, 2);
    assert.equal(s5Res.columnMapping.violationCount, 'Monthly violance');
  });
});

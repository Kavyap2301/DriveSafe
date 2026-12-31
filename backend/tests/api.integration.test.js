process.env.NODE_ENV = 'test';
process.env.AI_PROVIDER = 'rule-based';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const mongoose = require('mongoose');
const { connectDB, disconnectDB } = require('../src/config/db');
const createApp = require('../src/app');
const Employee = require('../src/models/Employee');
const MonthlySummary = require('../src/models/MonthlySummary');
const ViolationRecord = require('../src/models/ViolationRecord');
const UploadHistory = require('../src/models/UploadHistory');
const AuditLog = require('../src/models/AuditLog');
const AnalysisReport = require('../src/models/AnalysisReport');

const TEST_MONGO_URI = process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/drivesafe_pro_test';

async function makeMonthlyWorkbook(rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['Employee ID', 'Employee Name', 'Department', 'Vehicle Number', 'Violation Count', 'Recorded Speed', 'Speed Limit']);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function buildFormData(buffer, filename, { month, year, maintainMaster }) {
  const form = new FormData();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  form.append('file', blob, filename);
  form.append('month', String(month));
  form.append('year', String(year));
  form.append('maintainMaster', String(maintainMaster));
  return form;
}

describe('DriveSafe Pro API Integration Tests', () => {
  let server;
  let baseUrl;
  let adminToken;
  let hrToken;
  let safetyToken;
  let janReportId;
  let marReportId;

  before(async () => {
    await connectDB(TEST_MONGO_URI);
    await mongoose.connection.db.dropDatabase();
    const app = createApp();
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}/api`;
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db.dropDatabase();
    }
    if (server) await new Promise((resolve) => server.close(resolve));
    await disconnectDB();
  });

  it('health & policy rules endpoints respond cleanly', async () => {
    const hRes = await fetch(`${baseUrl}/health`);
    assert.equal(hRes.status, 200);
    const h = await hRes.json();
    assert.equal(h.status, 'healthy');
    assert.equal(h.database, 'connected');

    const pRes = await fetch(`${baseUrl}/policy/rules`);
    assert.equal(pRes.status, 200);
    const p = await pRes.json();
    assert.equal(p.monthlyThreshold, 3);
    assert.equal(p.quarterlyThreshold, 7);
  });

  it('authentication and role-based access work across Admin, HR, and Safety roles', async () => {
    // First user becomes Admin
    const regAdmin = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Test Admin', email: 'admin@test.local', password: 'Password123!' }),
    });
    assert.equal(regAdmin.status, 201);
    const adminBody = await regAdmin.json();
    assert.equal(adminBody.user.role, 'Admin');
    adminToken = adminBody.token;

    // Non-admin cannot self-register as HR
    const forbiddenReg = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Sneaky HR', email: 'sneaky@test.local', password: 'Password123!', role: 'HR' }),
    });
    assert.equal(forbiddenReg.status, 403);

    // Admin creates HR and Safety accounts
    const regHr = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Test HR', email: 'hr@test.local', password: 'Password123!', role: 'HR' }),
    });
    assert.equal(regHr.status, 201);
    hrToken = (await regHr.json()).token;

    const regSafety = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ name: 'Test Safety', email: 'safety@test.local', password: 'Password123!', role: 'Safety' }),
    });
    assert.equal(regSafety.status, 201);
    safetyToken = (await regSafety.json()).token;

    // Audit logs blocked for Safety, allowed for HR
    const auditDenied = await fetch(`${baseUrl}/audit-logs`, { headers: { Authorization: `Bearer ${safetyToken}` } });
    assert.equal(auditDenied.status, 403);

    const auditOk = await fetch(`${baseUrl}/audit-logs`, { headers: { Authorization: `Bearer ${hrToken}` } });
    assert.equal(auditOk.status, 200);
  });

  it('NO mode (Current Excel Only) analyzes completely without saving historical records or Master Excel', async () => {
    const buffer = await makeMonthlyWorkbook([
      ['EMP01', 'Amit Patel', 'Operations', 'GJ01AA1111', 4, 88, 40],
      ['EMP02', 'Neha Joshi', 'Logistics', 'GJ01BB2222', 2, 54, 40],
      ['', 'Unknown Driver', 'Facilities', 'GJ01CC3333', 1, 50, 40],
      ['EMP01', 'Amit Patel', 'Operations', 'GJ01AA1111', 4, 88, 40], // duplicate
    ]);

    const res = await fetch(`${baseUrl}/analysis`, {
      method: 'POST',
      body: buildFormData(buffer, 'current-only.xlsx', { month: 2, year: 2026, maintainMaster: false }),
    });
    assert.equal(res.status, 201);
    const report = await res.json();

    assert.equal(report.maintainMaster, false);
    assert.equal(report.mode, 'current-only');
    assert.equal(report.period, '2026-02');
    assert.equal(report.master, undefined);
    assert.equal(report.trends, undefined);

    const empRows = report.records.find((r) => r.period === '2026-02').employees;
    const amit = empRows.find((e) => e.id === 'EMP01');
    assert.equal(amit.violations, 4); // duplicate NOT double counted
    assert.equal(amit.quarterly, null); // missing Jan history NOT treated as zero!
    assert.ok(amit.statuses.includes('counselling'));
    // Missing ID / Vehicle Owner rows are automatically removed from analysis table, while kept in dataQuality
    assert.ok(!empRows.some((e) => !e.id));
    assert.equal(empRows.length, 2);
    assert.equal(report.highestRecordedSpeed.recordedSpeed, 88);
    assert.equal(report.dataQuality.duplicateRowCount, 1);
    assert.equal(report.dataQuality.missingIdCount, 1);

    // Confirm ZERO historical records were persisted!
    assert.equal(await Employee.countDocuments({}), 0);
    assert.equal(await MonthlySummary.countDocuments({}), 0);
    assert.equal(await ViolationRecord.countDocuments({}), 0);
    assert.equal(await UploadHistory.countDocuments({}), 0);

    // Master Excel download must be blocked in NO mode
    const masterDenied = await fetch(`${baseUrl}/analysis/${report.id}/downloads/master-excel?period=2026-02`);
    assert.equal(masterDenied.status, 400);

    // Highlighted Excel download works & contains real xlsx bytes + color legend
    const xlRes = await fetch(`${baseUrl}/analysis/${report.id}/downloads/highlighted-excel?period=2026-02`);
    assert.equal(xlRes.status, 200);
    assert.match(xlRes.headers.get('content-type'), /spreadsheetml/);
    const xlBuf = Buffer.from(await xlRes.arrayBuffer());
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlBuf);
    assert.ok(wb.getWorksheet('Policy Analysis Summary'));
    assert.ok(wb.getWorksheet('Original Records (Highlighted)'));
    assert.ok(wb.getWorksheet('Color Legend & Policy Rules'));

    // Policy PDF download works & returns real PDF bytes
    const pdfRes = await fetch(`${baseUrl}/analysis/${report.id}/downloads/policy-pdf?period=2026-02`);
    assert.equal(pdfRes.status, 200);
    assert.match(pdfRes.headers.get('content-type'), /application\/pdf/);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    assert.equal(pdfBuf.subarray(0, 5).toString(), '%PDF-');

    // AI assistant works in NO mode with rule-based answers
    const aiRes = await fetch(`${baseUrl}/analysis/${report.id}/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Find employees with missing IDs' }),
    });
    assert.equal(aiRes.status, 200);
    const aiBody = await aiRes.json();
    assert.match(aiBody.text, /missing Employee ID/i);
    assert.ok(aiBody.table?.rows?.length >= 1);
  });

  it('YES mode merges Jan/Feb/Mar history, enforces policy progression, blocks duplicates & powers HR approvals', async () => {
    const janBuf = await makeMonthlyWorkbook([
      ['E001', 'Asha Verma', 'Operations', 'MH01AA1001', 3, 72, 40],
      ['E002', 'Rohan Mehta', 'Logistics', 'MH01BB2002', 3, 66, 40],
      ['E003', 'Vikram Nair', 'Security', 'MH01CC3003', 1, 48, 40],
    ]);
    const febBuf = await makeMonthlyWorkbook([
      ['E001', 'Asha Verma', 'Operations', 'MH01AA1001', 3, 75, 40],
      ['E002', 'Rohan Mehta', 'Logistics', 'MH01BB2002', 2, 55, 40], // breaks consecutive streak!
      ['E003', 'Vikram Nair', 'Security', 'MH01CC3003', 1, 45, 40],
    ]);
    const marBuf = await makeMonthlyWorkbook([
      ['E001', 'Asha Verma', 'Operations', 'MH01AA1001', 3, 94, 40],
      ['E002', 'Rohan Mehta', 'Logistics', 'MH01BB2002', 3, 68, 40],
      ['E003', 'Vikram Nair', 'Security', 'MH01CC3003', 1, 47, 40],
    ]);

    // Upload Jan
    const rJan = await fetch(`${baseUrl}/analysis`, {
      method: 'POST',
      body: buildFormData(janBuf, 'jan-2026.xlsx', { month: 1, year: 2026, maintainMaster: true }),
    });
    assert.equal(rJan.status, 201);
    const jan = await rJan.json();
    janReportId = jan.id;
    assert.ok(jan.master);
    assert.equal(jan.master.periods.length, 1);

    // Duplicate upload of exact same Jan file is blocked (409 Conflict)
    const rJanDup = await fetch(`${baseUrl}/analysis`, {
      method: 'POST',
      body: buildFormData(janBuf, 'jan-2026.xlsx', { month: 1, year: 2026, maintainMaster: true }),
    });
    assert.equal(rJanDup.status, 409);

    // Upload Feb
    const rFeb = await fetch(`${baseUrl}/analysis`, {
      method: 'POST',
      body: buildFormData(febBuf, 'feb-2026.xlsx', { month: 2, year: 2026, maintainMaster: true }),
    });
    assert.equal(rFeb.status, 201);
    const feb = await rFeb.json();
    const febEmps = feb.records.find((r) => r.period === '2026-02').employees;
    assert.ok(febEmps.find((e) => e.id === 'E001').statuses.includes('warning'));
    assert.ok(febEmps.find((e) => e.id === 'E002').statuses.includes('clear'));

    // Upload Mar
    const rMar = await fetch(`${baseUrl}/analysis`, {
      method: 'POST',
      body: buildFormData(marBuf, 'mar-2026.xlsx', { month: 3, year: 2026, maintainMaster: true }),
    });
    assert.equal(rMar.status, 201);
    const mar = await rMar.json();
    marReportId = mar.id;

    assert.equal(mar.master.periods.length, 3);
    assert.equal(mar.trends.length, 3);
    const marEmps = mar.records.find((r) => r.period === '2026-03').employees;

    // E001: Jan=3, Feb=3, Mar=3 => third consecutive + quarterly (9 > 7)
    const e1 = marEmps.find((e) => e.id === 'E001');
    assert.ok(e1.statuses.includes('third'));
    assert.ok(e1.statuses.includes('quarterly'));
    assert.equal(e1.quarterly, 9);
    assert.equal(e1.consecutiveMonths, 3);

    // E002: Jan=3, Feb=2 (break!), Mar=3 => counselling + quarterly (8 > 7)
    const e2 = marEmps.find((e) => e.id === 'E002');
    assert.ok(e2.statuses.includes('counselling'));
    assert.ok(e2.statuses.includes('quarterly'));
    assert.ok(!e2.statuses.includes('third'));
    assert.equal(e2.quarterly, 8);

    // E003: Jan=1, Feb=1, Mar=1 => clear
    const e3 = marEmps.find((e) => e.id === 'E003');
    assert.deepEqual(e3.statuses, ['clear']);
    assert.equal(e3.quarterly, 3);

    // Master Excel download succeeds in YES mode
    const masterRes = await fetch(`${baseUrl}/analysis/${marReportId}/downloads/master-excel?period=2026-03`);
    assert.equal(masterRes.status, 200);
    const masterBuf = Buffer.from(await masterRes.arrayBuffer());
    const masterWb = new ExcelJS.Workbook();
    await masterWb.xlsx.load(masterBuf);
    const masterSheet = masterWb.getWorksheet('Master Register');
    assert.ok(masterSheet);
    // Verify ONE row per employee (3 data rows: E001, E002, E003; header row 3; banner rows 1-2; totals row 7)
    assert.equal(masterSheet.getRow(3).getCell(5).value, 'January 2026');
    assert.equal(masterSheet.getRow(3).getCell(6).value, 'February 2026');
    assert.equal(masterSheet.getRow(3).getCell(7).value, 'March 2026');
    assert.equal(masterSheet.getRow(4).getCell(1).value, 'E001');
    assert.equal(masterSheet.getRow(4).getCell(5).value, 3);
    assert.equal(masterSheet.getRow(4).getCell(6).value, 3);
    assert.equal(masterSheet.getRow(4).getCell(7).value, 3);
    assert.equal(masterSheet.getRow(5).getCell(1).value, 'E002');
    assert.equal(masterSheet.getRow(6).getCell(1).value, 'E003');
    assert.equal(masterSheet.getRow(7).getCell(1).value, 'TOTAL');
    assert.ok(masterWb.getWorksheet('Monthly Detail Log'));
    assert.ok(masterWb.getWorksheet('Upload History'));

    // Employee history, policy findings & department analysis APIs
    const histRes = await fetch(`${baseUrl}/employees/E001/history`);
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.equal(hist.monthlyHistory.length, 3);

    const deptRes = await fetch(`${baseUrl}/departments?period=2026-03`);
    assert.equal(deptRes.status, 200);
    const deptBody = await deptRes.json();
    assert.equal(deptBody.highestRecordedSpeed.recordedSpeed, 94);

    // AI assistant handles quarterly & department queries over real data
    const qRes = await fetch(`${baseUrl}/analysis/${marReportId}/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Find quarterly violations above 7' }),
    });
    const qBody = await qRes.json();
    assert.equal(qBody.table.rows.length, 2); // E001 and E002

    // HR Approval workflow: HR can approve, Safety cannot
    const listRes = await fetch(`${baseUrl}/hr-approvals?period=2026-03`, {
      headers: { Authorization: `Bearer ${hrToken}` },
    });
    assert.equal(listRes.status, 200);
    const approvals = (await listRes.json()).approvals;
    assert.ok(approvals.length >= 2);
    const e1Approval = approvals.find((a) => a.employeeId === 'E001');

    const deniedApprove = await fetch(`${baseUrl}/hr-approvals/${e1Approval._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${safetyToken}` },
      body: JSON.stringify({ approvalStatus: 'Approved' }),
    });
    assert.equal(deniedApprove.status, 403);

    const okApprove = await fetch(`${baseUrl}/hr-approvals/${e1Approval._id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${hrToken}` },
      body: JSON.stringify({ approvalStatus: 'Approved', comments: 'Reviewed by HR committee' }),
    });
    assert.equal(okApprove.status, 200);
    assert.equal((await okApprove.json()).approval.approvalStatus, 'Approved');

    // Audit logs recorded upload, duplicate block, analysis, AI query, download, and HR approval
    const logs = await AuditLog.find({}).lean();
    const actions = new Set(logs.map((l) => l.action));
    assert.ok(actions.has('EXCEL_UPLOAD'));
    assert.ok(actions.has('EXCEL_DUPLICATE_BLOCKED'));
    assert.ok(actions.has('ANALYSIS_RUN'));
    assert.ok(actions.has('AI_QUERY'));
    assert.ok(actions.has('REPORT_DOWNLOADED'));
    assert.ok(actions.has('MASTER_DOWNLOADED'));
    assert.ok(actions.has('HR_APPROVAL_UPDATED'));
    assert.ok(janReportId);

    // Upload deletion recalculates history & removes orphaned data cleanly
    const uploadsRes = await fetch(`${baseUrl}/uploads`);
    assert.equal(uploadsRes.status, 200);
    const uploadsList = (await uploadsRes.json()).uploads;
    const janUpload = uploadsList.find((u) => u.period === '2026-01');
    assert.ok(janUpload);

    // Unauthorized role (Security not allowed to delete uploads) — test Safety allowed when authed
    const delRes = await fetch(`${baseUrl}/uploads/${janUpload.id}?reportId=${marReportId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(delRes.status, 200);
    const delBody = await delRes.json();
    assert.equal(delBody.success, true);
    assert.equal(delBody.master.periods.length, 2); // Only Feb & Mar remain
    const marAfterDel = delBody.records.find((r) => r.period === '2026-03').employees;
    // E001 now has ONLY Feb=3 and Mar=3 => warning (2nd consecutive), NOT third!
    assert.ok(marAfterDel.find((e) => e.id === 'E001').statuses.includes('warning'));
    assert.ok(!marAfterDel.find((e) => e.id === 'E001').statuses.includes('third'));

    // Download saved original file (Feb)
    const febUpload = delBody.master.uploads.find((u) => u.period === '2026-02');
    assert.ok(febUpload);
    const dlSavedRes = await fetch(`${baseUrl}/uploads/${febUpload.id}/download`);
    assert.equal(dlSavedRes.status, 200);
    assert.match(dlSavedRes.headers.get('content-type'), /spreadsheetml/);
    const dlSavedBuf = Buffer.from(await dlSavedRes.arrayBuffer());
    assert.ok(dlSavedBuf.length > 0);
    const dlWb = new ExcelJS.Workbook();
    await dlWb.xlsx.load(dlSavedBuf);
    assert.ok(dlWb.worksheets.length >= 1);

    // Replace saved file (Feb) with corrected workbook where E001 has 1 violation -> breaks streak!
    const correctedFeb = await makeMonthlyWorkbook([
      ['E001', 'Asha Verma', 'Operations', 'MH01AA1001', 1, 50, 40],
      ['E002', 'Rohan Mehta', 'Logistics', 'MH01BB2002', 2, 55, 40],
      ['E003', 'Vikram Nair', 'Security', 'MH01CC3003', 1, 45, 40],
    ]);
    const replaceForm = new FormData();
    replaceForm.append('file', new Blob([correctedFeb], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'feb-2026-fixed.xlsx');
    const repRes = await fetch(`${baseUrl}/uploads/${febUpload.id}/replace`, {
      method: 'POST',
      body: replaceForm,
    });
    assert.equal(repRes.status, 200);
    const repBody = await repRes.json();
    assert.equal(repBody.file, 'feb-2026-fixed.xlsx');
    const marAfterReplace = repBody.records.find((r) => r.period === '2026-03').employees;
    // Now Feb=1 (<3), so Mar=3 for E001 is ONLY counselling (NOT warning!)
    assert.ok(marAfterReplace.find((e) => e.id === 'E001').statuses.includes('counselling'));
    assert.ok(!marAfterReplace.find((e) => e.id === 'E001').statuses.includes('warning'));
    // Upload transaction-level sheet with dates, times, speeds & locations
    const txWb = new ExcelJS.Workbook();
    const txWs = txWb.addWorksheet('Violations');
    txWs.addRow(['Campus Name', 'Location Name', 'Incident Datetime', 'Event Type', 'Registration Number', 'Speed of Offence', 'Speed Limit', 'Employee ID', 'Vehicle Owner', 'Owner Dept']);
    txWs.addRow(['BirlaCopper', 'ColonyToValueCircle', '2026-09-30T13:47:36', 'OverSpeed', 'GJ16AV3754', 52, 40, 'TX01', 'Test Driver', 'HR']);
    txWs.addRow(['BirlaCopper', 'MainGate', '2026-09-29T08:15:20', 'OverSpeed', 'GJ16AV3754', 64, 40, 'TX01', 'Test Driver', 'HR']);
    const txBuf = Buffer.from(await txWb.xlsx.writeBuffer());
    const txRes = await fetch(`${baseUrl}/analysis`, {
      method: 'POST',
      body: buildFormData(txBuf, 'sept-tx.xlsx', { month: 9, year: 2026, maintainMaster: false }),
    });
    assert.equal(txRes.status, 201);
    const txReport = await txRes.json();
    const txEmp = txReport.records.find((r) => r.period === '2026-09').employees[0];
    assert.equal(txEmp.events.length, 2);
    assert.equal(txEmp.events[0].date, '2026-09-30');
    assert.equal(txEmp.events[0].time, '13:47:36');
    assert.equal(txEmp.events[0].location, 'ColonyToValueCircle');
    assert.equal(txEmp.events[0].recordedSpeed, 52);

    const txAi = await fetch(`${baseUrl}/analysis/${txReport.id}/assistant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Show violation dates and times for Test Driver' }),
    });
    const txAiBody = await txAi.json();
    assert.equal(txAi.status, 200);
    assert.equal(txAiBody.table.rows.length, 2);
    assert.equal(txAiBody.table.rows[0][2], '2026-09-30');
  });
});

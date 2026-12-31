const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateEmployeePolicy } = require('../src/services/policyEngineService');
const { getQuarterInfo } = require('../src/utils/period');

describe('Company Policy Engine', () => {
  it('calculates calendar quarters accurately (Jan-Mar, Apr-Jun, Jul-Sep, Oct-Dec)', () => {
    assert.deepEqual(getQuarterInfo('2026-01').months, ['2026-01', '2026-02', '2026-03']);
    assert.deepEqual(getQuarterInfo('2026-04').months, ['2026-04', '2026-05', '2026-06']);
    assert.deepEqual(getQuarterInfo('2026-08').months, ['2026-07', '2026-08', '2026-09']);
    assert.deepEqual(getQuarterInfo('2026-12').months, ['2026-10', '2026-11', '2026-12']);
  });

  it('triggers Counselling for 1st consecutive month with 3+ violations', () => {
    const result = evaluateEmployeePolicy({
      employeeId: 'E100',
      currentViolations: 3,
      period: '2026-01',
      employeeHistoryMap: new Map([['2026-01', 3]]),
      availablePeriodsSet: new Set(['2026-01']),
      maintainMaster: true,
    });

    assert.ok(result.statuses.includes('counselling'));
    assert.equal(result.consecutiveMonths, 1);
    assert.match(result.action, /Counselling/i);
    assert.match(result.action, /HR approval/i);
    assert.equal(result.requiresHrApproval, true);
  });

  it('triggers Warning + ₹200 penalty for 2nd consecutive month with 3+ violations', () => {
    const result = evaluateEmployeePolicy({
      employeeId: 'E101',
      currentViolations: 3,
      period: '2026-02',
      employeeHistoryMap: new Map([
        ['2026-01', 3],
        ['2026-02', 3],
      ]),
      availablePeriodsSet: new Set(['2026-01', '2026-02']),
      maintainMaster: true,
    });

    assert.ok(result.statuses.includes('warning'));
    assert.equal(result.consecutiveMonths, 2);
    assert.match(result.action, /Warning/i);
    assert.match(result.action, /₹200/);
    assert.match(result.action, /HR approval/i);
  });

  it('triggers ₹500 penalty + accommodation review AND quarterly overlap for 3rd consecutive month (9 total)', () => {
    const result = evaluateEmployeePolicy({
      employeeId: 'E102',
      currentViolations: 3,
      period: '2026-03',
      employeeHistoryMap: new Map([
        ['2026-01', 3],
        ['2026-02', 3],
        ['2026-03', 3],
      ]),
      availablePeriodsSet: new Set(['2026-01', '2026-02', '2026-03']),
      maintainMaster: true,
    });

    assert.ok(result.statuses.includes('third'));
    assert.ok(result.statuses.includes('quarterly'));
    assert.equal(result.consecutiveMonths, 3);
    assert.equal(result.quarterly, 9);
    assert.match(result.action, /₹500/);
    assert.match(result.action, /accommodation review/i);
  });

  it('breaks consecutive sequence when a month is below 3, while quarterly >7 triggers independently', () => {
    // Jan=3, Feb=2 (breaks streak!), Mar=3 => Counselling (NOT 3rd!) + Quarterly (8 > 7!)
    const result = evaluateEmployeePolicy({
      employeeId: 'E103',
      currentViolations: 3,
      period: '2026-03',
      employeeHistoryMap: new Map([
        ['2026-01', 3],
        ['2026-02', 2],
        ['2026-03', 3],
      ]),
      availablePeriodsSet: new Set(['2026-01', '2026-02', '2026-03']),
      maintainMaster: true,
    });

    assert.equal(result.consecutiveMonths, 1);
    assert.ok(result.statuses.includes('counselling'));
    assert.ok(result.statuses.includes('quarterly'));
    assert.ok(!result.statuses.includes('warning'));
    assert.ok(!result.statuses.includes('third'));
    assert.equal(result.quarterly, 8);
  });

  it('triggers ONLY quarterly when monthly <3 but quarterly total >7', () => {
    // Jan=3, Feb=3, Mar=2 => Total=8 (>7), Mar monthly=2 (<3)
    const result = evaluateEmployeePolicy({
      employeeId: 'E104',
      currentViolations: 2,
      period: '2026-03',
      employeeHistoryMap: new Map([
        ['2026-01', 3],
        ['2026-02', 3],
        ['2026-03', 2],
      ]),
      availablePeriodsSet: new Set(['2026-01', '2026-02', '2026-03']),
      maintainMaster: true,
    });

    assert.deepEqual(result.statuses, ['quarterly']);
    assert.equal(result.quarterly, 8);
    assert.match(result.action, /accommodation review/i);
  });

  it('does NOT trigger quarterly when quarterly total is exactly 7', () => {
    const result = evaluateEmployeePolicy({
      employeeId: 'E105',
      currentViolations: 2,
      period: '2026-03',
      employeeHistoryMap: new Map([
        ['2026-01', 3],
        ['2026-02', 2],
        ['2026-03', 2],
      ]),
      availablePeriodsSet: new Set(['2026-01', '2026-02', '2026-03']),
      maintainMaster: true,
    });

    assert.deepEqual(result.statuses, ['clear']);
    assert.equal(result.quarterly, 7);
    assert.equal(result.requiresHrApproval, false);
  });

  it('never treats missing prior month history as zero', () => {
    // Jan=4, Feb=MISSING (not in availablePeriodsSet), Mar=4
    const result = evaluateEmployeePolicy({
      employeeId: 'E106',
      currentViolations: 4,
      period: '2026-03',
      employeeHistoryMap: new Map([
        ['2026-01', 4],
        ['2026-03', 4],
      ]),
      availablePeriodsSet: new Set(['2026-01', '2026-03']),
      maintainMaster: true,
    });

    assert.equal(result.consecutiveMonths, 1);
    assert.equal(result.missingHistory, true);
    assert.deepEqual(result.missingPriorMonths, ['2026-02']);
    assert.equal(result.isQuarterlyComplete, false);
    // Observed quarterly is 8 (4+4), so even without Feb we know >7 IS already exceeded!
    assert.ok(result.statuses.includes('quarterly'));
    assert.ok(result.statuses.includes('counselling'));
    assert.match(result.findings.join(' '), /2026|February/i);
  });

  it('in NO mode returns null quarterly when prior quarter months are unknown and observed <= 7', () => {
    const result = evaluateEmployeePolicy({
      employeeId: 'E107',
      currentViolations: 4,
      period: '2026-03',
      employeeHistoryMap: new Map([['2026-03', 4]]),
      availablePeriodsSet: new Set(['2026-03']),
      maintainMaster: false,
    });

    assert.equal(result.quarterly, null);
    assert.equal(result.observedQuarterly, 4);
    assert.ok(result.statuses.includes('counselling'));
    assert.ok(!result.statuses.includes('quarterly'));
    assert.equal(result.missingHistory, true);
  });

  it('flags missing Employee ID with Grey missing status without linking history', () => {
    const result = evaluateEmployeePolicy({
      employeeId: null,
      currentViolations: 2,
      period: '2026-02',
      employeeHistoryMap: new Map(),
      availablePeriodsSet: new Set(['2026-01', '2026-02']),
      maintainMaster: true,
    });

    assert.ok(result.statuses.includes('missing'));
    assert.equal(result.quarterly, null);
    assert.equal(result.requiresHrApproval, true);
  });
});

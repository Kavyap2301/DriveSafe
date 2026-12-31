const {
  MONTHLY_VIOLATION_THRESHOLD,
  QUARTERLY_VIOLATION_THRESHOLD,
  POLICY_STATUS,
  POLICY_META,
  HR_APPROVAL_DISCLAIMER,
} = require('../config/policy');
const {
  getPreviousPeriod,
  getQuarterInfo,
  periodLabel,
  comparePeriods,
} = require('../utils/period');

/**
 * Evaluate the exact DriveSafe Pro Company Policy Rules for one employee in one target period.
 *
 * Input:
 * - employeeId: string | null (null => missing ID, cannot link to historical records)
 * - currentViolations: number
 * - period: "YYYY-MM"
 * - employeeHistoryMap: Map<period, number> (ONLY explicitly recorded months for this employee)
 * - availablePeriodsSet: Set<period> (months for which an upload/dataset actually exists)
 * - dataIssues: string[] (optional row-level data quality issues)
 * - maintainMaster: boolean (true = YES historical mode, false = NO current-file-only mode)
 *
 * Rules enforced strictly:
 * 1. 1st consecutive month with 3+ violations -> Counselling (Yellow)
 * 2. 2nd consecutive month with 3+ violations -> Warning + ₹200 penalty (Orange)
 * 3. 3rd consecutive month (or more) with 3+ violations -> ₹500 penalty + accommodation review (Red)
 * 4. More than 7 violations (>7) in a calendar quarter -> Warning + accommodation review (Purple)
 * 5. A month below 3 (<3) breaks the consecutive sequence.
 * 6. Monthly and quarterly rules operate independently. Show ALL overlapping triggers.
 * 7. Missing history is NEVER treated as zero and never invented.
 * 8. All actions are recommendations requiring authorized HR approval.
 */
function evaluateEmployeePolicy({
  employeeId,
  currentViolations,
  period,
  employeeHistoryMap = new Map(),
  availablePeriodsSet = new Set([period]),
  dataIssues = [],
  maintainMaster = true,
}) {
  const triggers = [];
  const findings = [];
  const statuses = [];
  const violations = Number(currentViolations) || 0;
  let consecutiveMonths = 0;
  let missingHistory = false;
  const missingPriorMonths = [];

  // Build observed history timeline (ONLY months with real records — never fabricate!)
  const historyEntries = [];
  const allKnownPeriods = new Set([...employeeHistoryMap.keys(), period]);
  const sortedKnown = [...allKnownPeriods].sort(comparePeriods);
  for (const p of sortedKnown) {
    if (comparePeriods(p, period) > 0) continue;
    const count = p === period ? violations : employeeHistoryMap.get(p);
    if (count !== undefined && count !== null) {
      historyEntries.push({ period: p, violations: Number(count) });
    }
  }

  // Flag missing Employee ID immediately (cannot reliably link historical records)
  const hasMissingId = !employeeId;
  if (hasMissingId) {
    statuses.push(POLICY_STATUS.MISSING);
    triggers.push({
      rule: 'missing-employee-id',
      status: POLICY_STATUS.MISSING,
      action: POLICY_META[POLICY_STATUS.MISSING].action,
      reason: 'Employee ID is missing. Historical matching cannot be performed without a verified Employee ID.',
      requiresHrApproval: true,
    });
    findings.push('Missing Employee ID — cannot link to previous monthly records. Verify identity before any HR action.');
  }

  // ------------------------------------------------------------------
  // 1. MONTHLY CONSECUTIVE RULE (3+ violations in consecutive months)
  // ------------------------------------------------------------------
  if (violations >= MONTHLY_VIOLATION_THRESHOLD) {
    if (hasMissingId) {
      // We can still note current-month violation count >= 3 without inventing history
      consecutiveMonths = 1;
      missingHistory = true;
      statuses.push(POLICY_STATUS.COUNSELLING);
      triggers.push({
        rule: 'monthly-consecutive-1',
        status: POLICY_STATUS.COUNSELLING,
        action: POLICY_META[POLICY_STATUS.COUNSELLING].action,
        reason: `${violations} violations recorded in ${periodLabel(period)} (≥${MONTHLY_VIOLATION_THRESHOLD}). Prior consecutive history could not be checked because Employee ID is missing.`,
        requiresHrApproval: true,
      });
      findings.push(
        `Current month (${periodLabel(period)}) has ${violations} violations (≥${MONTHLY_VIOLATION_THRESHOLD}), triggering 1st-month Counselling recommendation. Prior months cannot be linked until Employee ID is verified.`
      );
    } else {
      consecutiveMonths = 1;
      let prevCursor = getPreviousPeriod(period, 1);
      let guard = 0;

      while (prevCursor && guard < 24) {
        if (!availablePeriodsSet.has(prevCursor)) {
          // Dataset for this prior month does NOT exist — missing history!
          // NEVER treat missing history as zero or invent records!
          missingHistory = true;
          missingPriorMonths.push(prevCursor);
          break;
        }

        const hasExplicitRecord = employeeHistoryMap.has(prevCursor);
        const prevViolations = hasExplicitRecord ? Number(employeeHistoryMap.get(prevCursor)) : 0;

        if (prevViolations >= MONTHLY_VIOLATION_THRESHOLD) {
          consecutiveMonths += 1;
          prevCursor = getPreviousPeriod(prevCursor, 1);
          guard += 1;
        } else {
          // Explicitly recorded month with < 3 violations (or absent from an uploaded violation log)
          // breaks the consecutive sequence.
          break;
        }
      }

      if (consecutiveMonths >= 3) {
        statuses.push(POLICY_STATUS.THIRD);
        const extraNote = consecutiveMonths > 3 ? ` (${consecutiveMonths} consecutive months)` : '';
        triggers.push({
          rule: 'monthly-consecutive-3',
          status: POLICY_STATUS.THIRD,
          action: POLICY_META[POLICY_STATUS.THIRD].action,
          reason: `3rd+ consecutive month with ≥${MONTHLY_VIOLATION_THRESHOLD} violations${extraNote} ending ${periodLabel(period)} (${violations} violations this month).`,
          requiresHrApproval: true,
        });
        findings.push(
          `Third consecutive month trigger${extraNote}: ${violations} violations in ${periodLabel(period)}. Recommendation: ₹500 penalty + accommodation review (requires authorized HR approval).`
        );
      } else if (consecutiveMonths === 2) {
        statuses.push(POLICY_STATUS.WARNING);
        const prevLabel = periodLabel(getPreviousPeriod(period, 1));
        const missingNote = missingHistory && missingPriorMonths.length
          ? ` Note: history prior to ${prevLabel} is unavailable (${periodLabel(missingPriorMonths[0])} not uploaded) and was not treated as zero.`
          : '';
        triggers.push({
          rule: 'monthly-consecutive-2',
          status: POLICY_STATUS.WARNING,
          action: POLICY_META[POLICY_STATUS.WARNING].action,
          reason: `2nd consecutive month with ≥${MONTHLY_VIOLATION_THRESHOLD} violations (${prevLabel} and ${periodLabel(period)}; ${violations} violations this month).${missingNote}`,
          requiresHrApproval: true,
        });
        findings.push(
          `Second consecutive month trigger: ≥${MONTHLY_VIOLATION_THRESHOLD} violations in ${prevLabel} and ${periodLabel(period)}. Recommendation: Warning + ₹200 penalty (requires authorized HR approval).${missingNote}`
        );
      } else {
        statuses.push(POLICY_STATUS.COUNSELLING);
        const missingNote = !maintainMaster
          ? ' Analysed in Current Excel Only mode — prior monthly history was not loaded or assumed.'
          : missingHistory && missingPriorMonths.length
            ? ` Note: ${periodLabel(missingPriorMonths[0])} record is missing and was not treated as zero.`
            : '';
        triggers.push({
          rule: 'monthly-consecutive-1',
          status: POLICY_STATUS.COUNSELLING,
          action: POLICY_META[POLICY_STATUS.COUNSELLING].action,
          reason: `1st consecutive month with ≥${MONTHLY_VIOLATION_THRESHOLD} violations (${violations} in ${periodLabel(period)}).${missingNote}`,
          requiresHrApproval: true,
        });
        findings.push(
          `First consecutive month trigger: ${violations} violations in ${periodLabel(period)} (≥${MONTHLY_VIOLATION_THRESHOLD}). Recommendation: Counselling (requires authorized HR approval).${missingNote}`
        );
      }
    }
  } else {
    findings.push(
      `Monthly count (${violations}) in ${periodLabel(period)} is below the ${MONTHLY_VIOLATION_THRESHOLD}-violation monthly threshold. Consecutive monthly sequence is broken/not triggered.`
    );
  }

  // ------------------------------------------------------------------
  // 2. QUARTERLY RULE (> 7 violations in calendar quarter — independent!)
  // ------------------------------------------------------------------
  const quarter = getQuarterInfo(period);
  let observedQuarterly = 0;
  let missingQuarterMonths = [];

  if (quarter) {
    for (const qMonth of quarter.months) {
      if (qMonth === period) {
        observedQuarterly += violations;
      } else if (hasMissingId) {
        if (comparePeriods(qMonth, period) < 0) {
          missingQuarterMonths.push(qMonth);
        }
      } else if (availablePeriodsSet.has(qMonth)) {
        const val = employeeHistoryMap.get(qMonth);
        observedQuarterly += val !== undefined && val !== null ? Number(val) : 0;
      } else if (comparePeriods(qMonth, period) < 0) {
        // Prior month in this calendar quarter has no uploaded data — DO NOT treat as zero!
        missingQuarterMonths.push(qMonth);
      }
    }
  }

  // Also check if an entire quarter exceeds threshold even when prior months are missing:
  // If observed violations ALONE already exceed 7 (e.g., 8 violations in the current month),
  // we KNOW for certain the quarterly limit is breached!
  const isQuarterlyComplete = missingQuarterMonths.length === 0;
  const quarterlyTotal = isQuarterlyComplete ? observedQuarterly : null;

  if (observedQuarterly > QUARTERLY_VIOLATION_THRESHOLD) {
    statuses.push(POLICY_STATUS.QUARTERLY);
    const partialNote = !isQuarterlyComplete
      ? ` (already exceeds ${QUARTERLY_VIOLATION_THRESHOLD} based on available records; ${missingQuarterMonths.map(periodLabel).join(', ')} data unavailable)`
      : '';
    triggers.push({
      rule: 'quarterly-over-7',
      status: POLICY_STATUS.QUARTERLY,
      action: POLICY_META[POLICY_STATUS.QUARTERLY].action,
      reason: `${observedQuarterly} violations in ${quarter.label} (${quarter.rangeLabel}), which exceeds the limit of ${QUARTERLY_VIOLATION_THRESHOLD}${partialNote}.`,
      requiresHrApproval: true,
    });
    findings.push(
      `Quarterly violation trigger (${quarter.label}, ${quarter.rangeLabel}): ${observedQuarterly} violations (>${QUARTERLY_VIOLATION_THRESHOLD})${partialNote}. Recommendation: Warning + accommodation review (requires authorized HR approval).`
    );
  } else if (!isQuarterlyComplete) {
    missingHistory = true;
    findings.push(
      `Quarterly total for ${quarter.label} (${quarter.rangeLabel}) cannot be confirmed because prior month data (${missingQuarterMonths.map(periodLabel).join(', ')}) is unavailable. Observed violations: ${observedQuarterly}. Missing months are not treated as zero.`
    );
  }

  // ------------------------------------------------------------------
  // 3. DATA QUALITY / NO TRIGGER HANDLING
  // ------------------------------------------------------------------
  if (dataIssues.length > 0 && !statuses.includes(POLICY_STATUS.MISSING)) {
    const severeDataIssue = dataIssues.some((msg) =>
      msg.includes('Missing Employee ID') || msg.includes('Invalid violation')
    );
    if (severeDataIssue) {
      statuses.push(POLICY_STATUS.MISSING);
      triggers.push({
        rule: 'data-quality-issue',
        status: POLICY_STATUS.MISSING,
        action: POLICY_META[POLICY_STATUS.MISSING].action,
        reason: `Data quality issue(s) detected: ${dataIssues.join('; ')}`,
        requiresHrApproval: true,
      });
    }
  }

  if (statuses.length === 0) {
    statuses.push(POLICY_STATUS.CLEAR);
    findings.push(
      `No monthly or quarterly policy rule triggered for ${periodLabel(period)}.`
    );
  }

  // Build combined recommended action string preserving ALL overlapping triggers
  const actionableTriggers = triggers.filter((t) => t.status !== POLICY_STATUS.CLEAR);
  let action = 'No action required';
  if (actionableTriggers.length === 1) {
    action = actionableTriggers[0].action;
  } else if (actionableTriggers.length > 1) {
    // Deduplicate overlapping action wording cleanly while keeping both monthly & quarterly items
    const uniqueParts = [];
    const seenLabels = new Set();
    for (const t of actionableTriggers) {
      const base = t.action.replace(/\s*\(recommended, subject to HR approval\)$/i, '').replace(/\s*\(subject to HR approval\)$/i, '').trim();
      if (!seenLabels.has(base)) {
        seenLabels.add(base);
        uniqueParts.push(base);
      }
    }
    action = `${uniqueParts.join(' + ')} (recommended, subject to HR approval)`;
  }

  // Deduplicate status codes preserving highest-priority ordering for display consistency
  const uniqueStatuses = [...new Set(statuses)].sort(
    (a, b) => (POLICY_META[b]?.priority || 0) - (POLICY_META[a]?.priority || 0)
  );

  // Pick primary colour/status for single-colour row highlighting
  const primaryStatus = uniqueStatuses[0] || POLICY_STATUS.CLEAR;

  return {
    statuses: uniqueStatuses,
    primaryStatus,
    action,
    findings,
    triggers,
    quarterly: quarterlyTotal !== null ? quarterlyTotal : (observedQuarterly > QUARTERLY_VIOLATION_THRESHOLD ? observedQuarterly : null),
    observedQuarterly,
    quarterKey: quarter ? quarter.key : null,
    quarterLabel: quarter ? `${quarter.label} (${quarter.rangeLabel})` : null,
    isQuarterlyComplete,
    missingQuarterMonths,
    consecutiveMonths,
    missingHistory,
    missingPriorMonths,
    history: historyEntries,
    requiresHrApproval: actionableTriggers.length > 0,
    hrApprovalDisclaimer: actionableTriggers.length > 0 ? HR_APPROVAL_DISCLAIMER : null,
  };
}

/**
 * Return the highest-priority colour meta for an array of statuses.
 */
function getPrimaryPolicyMeta(statuses = []) {
  if (!statuses.length) return POLICY_META[POLICY_STATUS.CLEAR];
  const sorted = [...statuses].sort(
    (a, b) => (POLICY_META[b]?.priority || 0) - (POLICY_META[a]?.priority || 0)
  );
  return POLICY_META[sorted[0]] || POLICY_META[POLICY_STATUS.CLEAR];
}

module.exports = {
  evaluateEmployeePolicy,
  getPrimaryPolicyMeta,
};

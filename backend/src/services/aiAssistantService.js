const env = require('../config/env');
const { POLICY_META, POLICY_STATUS } = require('../config/policy');
const { periodLabel } = require('../utils/period');

function formatStatusList(statuses = []) {
  return statuses.map((s) => POLICY_META[s]?.shortLabel || s).join(', ');
}

/**
 * Deterministic rule-based query engine using ONLY actual uploaded / saved report data.
 * Serves as the primary fallback when Gemini/OpenAI keys are not configured or unavailable.
 */
function answerWithRules(reportDoc, question) {
  const q = String(question || '').toLowerCase();
  const period = reportDoc.period;
  const periodData = (reportDoc.records || []).find((r) => r.period === period);
  const employees = periodData?.employees || [];
  const departments = reportDoc.departments || [];
  const dataQuality = reportDoc.dataQuality || {};
  const highestSpeed = reportDoc.highestRecordedSpeed || null;
  const modeLabel = reportDoc.maintainMaster ? 'Master History (YES mode)' : 'Current Excel Only (NO mode)';

  // 1. Missing employee IDs
  if (q.includes('missing id') || q.includes('missing employee') || q.includes('without id') || q.includes('blank id')) {
    const missingFromDq = dataQuality.missingIds || [];
    const missingEmps = employees.filter((e) => !e.id);
    if (!missingFromDq.length && !missingEmps.length) {
      return {
        text: `Good news — no records with missing Employee IDs were found in ${periodLabel(period)} (${modeLabel}).`,
        source: 'rule-based',
      };
    }
    const rows = missingFromDq.length
      ? missingFromDq.slice(0, 25).map((m) => [m.rowNumber, m.employeeName, m.department, m.vehicleNumber || '—', m.violationCount ?? '—', m.reason])
      : missingEmps.map((e) => ['—', e.name, e.department, e.vehicle || '—', e.violations, 'Missing Employee ID']);
    return {
      text: `Found ${missingFromDq.length || missingEmps.length} record(s) with missing Employee IDs / Vehicle Owner in ${periodLabel(period)}. These rows were automatically excluded from the main analysis table and cannot be matched to historical records until verified.`,
      table: {
        columns: missingFromDq.length
          ? ['Row', 'Employee Name', 'Department', 'Vehicle', 'Violations', 'Issue']
          : ['Row', 'Employee Name', 'Department', 'Vehicle', 'Violations', 'Issue'],
        rows,
      },
      source: 'rule-based',
    };
  }

  // 2. Duplicate records
  if (q.includes('duplicate')) {
    const dups = dataQuality.duplicateRecords || [];
    if (!dups.length) {
      return {
        text: `No duplicate records were detected for ${periodLabel(period)} (${modeLabel}).`,
        source: 'rule-based',
      };
    }
    return {
      text: `Detected ${dups.length} duplicate record(s) in ${periodLabel(period)}. Duplicates were flagged and excluded from violation counts to prevent double-counting.`,
      table: {
        columns: ['Row', 'Employee ID', 'Employee Name', 'Date', 'Reason'],
        rows: dups.slice(0, 25).map((d) => [
          d.rowNumber,
          d.employeeId || 'Missing',
          d.employeeName || 'Unknown',
          d.violationDate || d.period || '—',
          d.reason || 'Duplicate entry',
        ]),
      },
      source: 'rule-based',
    };
  }

  // 3. Quarterly violations (>7)
  if (q.includes('quarterly') || q.includes('quarter') || q.includes('above 7') || q.includes('>7') || q.includes('> 7')) {
    const qMatches = employees.filter((e) => e.statuses?.includes(POLICY_STATUS.QUARTERLY));
    if (!qMatches.length) {
      const incompleteNote = !reportDoc.maintainMaster
        ? ' Note: In Current Excel Only mode, prior months in the calendar quarter are unavailable and are not treated as zero.'
        : '';
      return {
        text: `No employees exceeded 7 violations in the calendar quarter for ${periodLabel(period)} based on available data.${incompleteNote}`,
        source: 'rule-based',
      };
    }
    return {
      text: `Found ${qMatches.length} employee(s) exceeding 7 violations in the calendar quarter (${periodLabel(period)}). All actions require authorized HR approval.`,
      table: {
        columns: ['Employee ID', 'Name', 'Department', 'Monthly', 'Quarterly Total', 'Policy Status', 'Recommended Action'],
        rows: qMatches.sort((a, b) => (b.quarterly || 0) - (a.quarterly || 0)).map((e) => [
          e.id || 'Missing', e.name, e.department, e.violations, e.quarterly ?? 'N/A', formatStatusList(e.statuses), e.action,
        ]),
      },
      source: 'rule-based',
    };
  }

  // 4. Third consecutive month cases
  if (q.includes('third') || q.includes('3rd') || q.includes('500') || q.includes('accommodation')) {
    const third = employees.filter((e) => e.statuses?.includes(POLICY_STATUS.THIRD));
    if (!third.length) {
      const note = !reportDoc.maintainMaster
        ? ' Prior monthly history is not loaded in Current Excel Only mode, so multi-month streaks cannot be evaluated beyond the uploaded file.'
        : '';
      return {
        text: `No third consecutive month violation cases were triggered in ${periodLabel(period)}.${note}`,
        source: 'rule-based',
      };
    }
    return {
      text: `Found ${third.length} third consecutive month case(s) in ${periodLabel(period)}. Recommended action (pending HR approval): ₹500 penalty + accommodation review.`,
      table: {
        columns: ['Employee ID', 'Name', 'Department', 'Violations', 'Consecutive Months', 'Quarterly', 'Recommended Action'],
        rows: third.map((e) => [e.id || 'Missing', e.name, e.department, e.violations, e.consecutiveMonths || 3, e.quarterly ?? 'N/A', e.action]),
      },
      source: 'rule-based',
    };
  }

  // 5. Counselling cases
  if (q.includes('counsel')) {
    const cases = employees.filter((e) => e.statuses?.includes(POLICY_STATUS.COUNSELLING));
    if (!cases.length) {
      return { text: `No employees are currently flagged for Counselling in ${periodLabel(period)}.`, source: 'rule-based' };
    }
    return {
      text: `Found ${cases.length} employee(s) recommended for Counselling (1st consecutive month with 3+ violations) in ${periodLabel(period)}.`,
      table: {
        columns: ['Employee ID', 'Name', 'Department', 'Violations', 'Policy Status', 'Recommended Action'],
        rows: cases.map((e) => [e.id || 'Missing', e.name, e.department, e.violations, formatStatusList(e.statuses), e.action]),
      },
      source: 'rule-based',
    };
  }

  // 6. Warning cases
  if (q.includes('warning') || q.includes('second') || q.includes('2nd') || q.includes('200')) {
    const cases = employees.filter((e) => e.statuses?.includes(POLICY_STATUS.WARNING));
    if (!cases.length) {
      return { text: `No second consecutive month Warning cases were found in ${periodLabel(period)}.`, source: 'rule-based' };
    }
    return {
      text: `Found ${cases.length} second consecutive month Warning case(s) in ${periodLabel(period)}.`,
      table: {
        columns: ['Employee ID', 'Name', 'Department', 'Violations', 'Quarterly', 'Recommended Action'],
        rows: cases.map((e) => [e.id || 'Missing', e.name, e.department, e.violations, e.quarterly ?? 'N/A', e.action]),
      },
      source: 'rule-based',
    };
  }

  // 7. Department comparison
  if (q.includes('department') || q.includes('dept')) {
    if (!departments.length) {
      return { text: `No department breakdown is available for ${periodLabel(period)}.`, source: 'rule-based' };
    }
    const top = departments[0];
    return {
      text: `Department comparison for ${periodLabel(period)}: ${top.department} has the highest violations (${top.totalViolations} across ${top.employees} employee(s)).`,
      table: {
        columns: ['Department', 'Employees', 'Total Violations', 'Avg / Emp', 'Counselling', 'Warning', '3rd Month', 'Quarterly'],
        rows: departments.map((d) => [
          d.department, d.employees, d.totalViolations, d.avgViolationsPerEmployee,
          d.counsellingCases, d.warningCases, d.thirdMonthCases, d.quarterlyCases,
        ]),
      },
      source: 'rule-based',
    };
  }

  // 8. Highest recorded speed
  if (q.includes('highest speed') || q.includes('fastest') || q.includes('max speed') || q.includes('top speed')) {
    if (!highestSpeed) {
      return { text: `No recorded speed values were present in the uploaded workbook for ${periodLabel(period)}.`, source: 'rule-based' };
    }
    return {
      text: `The highest recorded speed in ${periodLabel(period)} was ${highestSpeed.recordedSpeed} km/h` +
        `${highestSpeed.speedLimit ? ` (speed limit: ${highestSpeed.speedLimit} km/h)` : ''} by ${highestSpeed.employeeName} (${highestSpeed.employeeId || 'Missing ID'}, ${highestSpeed.department}).`,
      table: {
        columns: ['Employee ID', 'Name', 'Department', 'Vehicle', 'Recorded Speed', 'Speed Limit', 'Date'],
        rows: [[
          highestSpeed.employeeId || 'Missing',
          highestSpeed.employeeName,
          highestSpeed.department,
          highestSpeed.vehicleNumber || '—',
          `${highestSpeed.recordedSpeed} km/h`,
          highestSpeed.speedLimit ? `${highestSpeed.speedLimit} km/h` : '—',
          highestSpeed.violationDate || '—',
        ]],
      },
      source: 'rule-based',
    };
  }

  // 8b. Violation date/time / employee-specific incident log
  const asksDateTime = q.includes('date') || q.includes('time') || q.includes('when ') || q.includes('incident') || q.includes('history of') || q.includes('details of') || q.includes('event');
  const matchedEmployees = employees.filter((e) => {
    const nameLow = (e.name || '').toLowerCase();
    const idLow = (e.id || '').toLowerCase();
    const vehLow = (e.vehicle || '').toLowerCase();
    const tokens = nameLow.split(/\s+/).filter((t) => t.length >= 4);
    return (
      (idLow && idLow.length >= 3 && q.includes(idLow)) ||
      (vehLow && vehLow.length >= 5 && q.includes(vehLow)) ||
      (nameLow && q.includes(nameLow)) ||
      tokens.some((t) => q.includes(t))
    );
  });

  if (asksDateTime || matchedEmployees.length === 1) {
    const pool = matchedEmployees.length ? matchedEmployees : employees;
    const flatEvents = pool.flatMap((e) =>
      (e.events || [])
        .filter((ev) => ev.date || ev.time || ev.recordedSpeed !== null)
        .map((ev) => ({
          id: e.id || 'Missing',
          name: e.name,
          date: ev.date || '—',
          time: ev.time || '—',
          vehicle: ev.vehicleNumber || e.vehicle || '—',
          speed: ev.recordedSpeed !== null && ev.recordedSpeed !== undefined ? `${ev.recordedSpeed} km/h` : '—',
          limit: ev.speedLimit !== null && ev.speedLimit !== undefined ? `${ev.speedLimit} km/h` : '—',
          location: ev.location || ev.campus || '—',
        }))
    );

    if (flatEvents.length > 0) {
      flatEvents.sort((a, b) => `${b.date}T${b.time}`.localeCompare(`${a.date}T${a.time}`));
      const label = matchedEmployees.length === 1
        ? `${matchedEmployees[0].name} (${matchedEmployees[0].id || 'Missing ID'})`
        : `${pool.length} employee(s)`;
      return {
        text: `Showing ${Math.min(flatEvents.length, 50)} of ${flatEvents.length} recorded violation event(s) with date and time for ${label} in ${periodLabel(period)}:`,
        table: {
          columns: ['Employee ID', 'Employee Name', 'Date', 'Time', 'Vehicle', 'Speed', 'Limit', 'Location'],
          rows: flatEvents.slice(0, 50).map((ev) => [ev.id, ev.name, ev.date, ev.time, ev.vehicle, ev.speed, ev.limit, ev.location]),
        },
        source: 'rule-based',
      };
    }

    if (asksDateTime) {
      return {
        text: `No individual violation dates or times were present in the uploaded sheet for ${periodLabel(period)}. Upload a transaction-level sheet (such as Sheet1 with Incident Datetime / Speed columns) to inspect exact dates and times.`,
        source: 'rule-based',
      };
    }
  }

  // 9. Repeat offenders
  if (q.includes('repeat')) {
    const repeats = reportDoc.repeatOffenders || [];
    if (!repeats.length) {
      return { text: `No repeat offenders were identified in ${periodLabel(period)} based on available records.`, source: 'rule-based' };
    }
    return {
      text: `Identified ${repeats.length} repeat offender(s) in ${periodLabel(period)} (${modeLabel}).`,
      table: {
        columns: ['Employee ID', 'Name', 'Department', 'Violations', 'Consecutive Months', 'Quarterly', 'Policy Status'],
        rows: repeats.slice(0, 15).map((r) => [
          r.id || 'Missing', r.name, r.department, r.violations, r.consecutiveMonths || 0, r.quarterly ?? 'N/A', formatStatusList(r.statuses),
        ]),
      },
      source: 'rule-based',
    };
  }

  // 10. Top 10 (or top N) offenders
  if (q.includes('top ') || q.includes('worst') || q.includes('highest violat') || q.includes('most violat')) {
    const nMatch = q.match(/top\s+(\d+)/);
    const limit = Math.min(25, Math.max(1, nMatch ? Number(nMatch[1]) : 10));
    const top = [...employees].sort((a, b) => b.violations - a.violations).slice(0, limit);
    if (!top.length) {
      return { text: `No employee records are available for ${periodLabel(period)}.`, source: 'rule-based' };
    }
    return {
      text: `Here are the top ${top.length} offender(s) in ${periodLabel(period)} ranked by monthly violations:`,
      table: {
        columns: ['Rank', 'Employee ID', 'Name', 'Department', 'Violations', 'Quarterly', 'Policy Status'],
        rows: top.map((e, idx) => [idx + 1, e.id || 'Missing', e.name, e.department, e.violations, e.quarterly ?? 'N/A', formatStatusList(e.statuses)]),
      },
      source: 'rule-based',
    };
  }

  // 11. 3+ violation employees
  if (q.includes('3 or more') || q.includes('3+') || q.includes('three or more') || q.includes('at least 3') || q.includes('>= 3')) {
    const matches = employees.filter((e) => e.violations >= 3).sort((a, b) => b.violations - a.violations);
    if (!matches.length) {
      return { text: `No employees have 3 or more violations in ${periodLabel(period)}.`, source: 'rule-based' };
    }
    return {
      text: `Found ${matches.length} employee(s) with 3 or more violations in ${periodLabel(period)}:`,
      table: {
        columns: ['Employee ID', 'Name', 'Department', 'Violations', 'Quarterly', 'Policy Status', 'Recommended Action'],
        rows: matches.map((e) => [e.id || 'Missing', e.name, e.department, e.violations, e.quarterly ?? 'N/A', formatStatusList(e.statuses), e.action]),
      },
      source: 'rule-based',
    };
  }

  // 12. General summary fallback
  const s = reportDoc.summary || {};
  return {
    text: `Summary for ${periodLabel(period)} (${modeLabel}):\n` +
      `• Total employees: ${employees.length}\n` +
      `• Total violations: ${employees.reduce((sum, e) => sum + e.violations, 0)}\n` +
      `• Counselling cases: ${s.counsellingCases ?? 0}\n` +
      `• Warning cases (2nd consecutive month): ${s.warningCases ?? 0}\n` +
      `• Third consecutive month cases: ${s.thirdMonthCases ?? 0}\n` +
      `• Quarterly cases (>7): ${s.quarterlyCases ?? 0}\n` +
      `• Missing IDs: ${dataQuality.missingIdCount ?? 0} | Duplicates: ${dataQuality.duplicateRowCount ?? 0}\n\n` +
      `Try asking: "Find employees with 3 or more violations", "Show top 10 offenders", "Compare department-wise violations", "Show counselling cases", "Find quarterly violations above 7", "Find duplicate records", or "Show employees with missing IDs".`,
    source: 'rule-based',
  };
}

function buildContextForLlm(reportDoc) {
  const period = reportDoc.period;
  const periodData = (reportDoc.records || []).find((r) => r.period === period);
  const employees = (periodData?.employees || []).slice(0, 120).map((e) => ({
    id: e.id,
    name: e.name,
    department: e.department,
    vehicle: e.vehicle,
    violations: e.violations,
    quarterly: e.quarterly,
    consecutiveMonths: e.consecutiveMonths,
    highestSpeed: e.highestSpeed,
    statuses: e.statuses,
    action: e.action,
  }));

  return JSON.stringify({
    period,
    mode: reportDoc.maintainMaster ? 'historical-master' : 'current-excel-only',
    summary: reportDoc.summary,
    departments: reportDoc.departments,
    highestRecordedSpeed: reportDoc.highestRecordedSpeed,
    dataQuality: {
      emptyRowsRemoved: reportDoc.dataQuality?.emptyRowsRemoved || 0,
      missingIdCount: reportDoc.dataQuality?.missingIdCount || 0,
      missingIdsSample: (reportDoc.dataQuality?.missingIds || []).slice(0, 15),
      duplicateRowCount: reportDoc.dataQuality?.duplicateRowCount || 0,
      duplicateSample: (reportDoc.dataQuality?.duplicateRecords || []).slice(0, 15),
      invalidRowCount: reportDoc.dataQuality?.invalidRowCount || 0,
    },
    employees,
  });
}

async function callGemini(prompt, context) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.geminiModel)}:generateContent?key=${encodeURIComponent(env.geminiApiKey)}`;
  const systemText = [
    'You are DriveSafe AI, an internal traffic safety compliance assistant.',
    'Answer strictly using ONLY the JSON report data provided. Never invent missing months, employees, or numbers.',
    'Remind users that all policy actions are recommendations requiring authorized HR approval.',
    'Respond in valid JSON ONLY with shape: {"text": "string", "table": {"columns": ["..."], "rows": [["..."]]}} (omit table if not helpful).',
  ].join(' ');

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts: [{ text: `Data:\n${context}\n\nQuestion: ${prompt}` }] }],
      generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`Gemini API returned ${res.status}`);
  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const parsed = JSON.parse(rawText);
  if (typeof parsed.text !== 'string') throw new Error('Unexpected Gemini response shape');
  return { text: parsed.text, ...(parsed.table ? { table: parsed.table } : {}), source: 'gemini' };
}

async function callOpenAI(prompt, context) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${env.openaiApiKey}`,
    },
    body: JSON.stringify({
      model: env.openaiModel,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            'You are DriveSafe AI, an internal compliance analyst. Answer strictly using ONLY the provided JSON data. Never invent historical data. All actions require HR approval. Return JSON: {"text":"...","table":{"columns":[...],"rows":[[...]]}} (table optional).',
        },
        { role: 'user', content: `Data:\n${context}\n\nQuestion: ${prompt}` },
      ],
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`OpenAI API returned ${res.status}`);
  const data = await res.json();
  const rawText = data?.choices?.[0]?.message?.content || '';
  const parsed = JSON.parse(rawText);
  if (typeof parsed.text !== 'string') throw new Error('Unexpected OpenAI response shape');
  return { text: parsed.text, ...(parsed.table ? { table: parsed.table } : {}), source: 'openai' };
}

async function askAssistant(reportDoc, question) {
  const trimmed = String(question || '').trim();
  const provider = env.aiProvider;
  const tryGemini = (provider === 'auto' || provider === 'gemini') && Boolean(env.geminiApiKey);
  const tryOpenAI = (provider === 'auto' || provider === 'openai') && Boolean(env.openaiApiKey);

  if (tryGemini || tryOpenAI) {
    const context = buildContextForLlm(reportDoc);
    if (tryGemini) {
      try {
        return await callGemini(trimmed, context);
      } catch (err) {
        console.warn('Gemini assistant fallback to rule-based:', err.message);
      }
    }
    if (tryOpenAI) {
      try {
        return await callOpenAI(trimmed, context);
      } catch (err) {
        console.warn('OpenAI assistant fallback to rule-based:', err.message);
      }
    }
  }

  return answerWithRules(reportDoc, trimmed);
}

module.exports = {
  askAssistant,
  answerWithRules,
};

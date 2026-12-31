const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

function toPeriod(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || y < 1990 || y > 2100) {
    throw new Error(`Invalid year: ${year}`);
  }
  if (!Number.isInteger(m) || m < 1 || m > 12) {
    throw new Error(`Invalid month: ${month}`);
  }
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
}

function isValidPeriod(period) {
  return typeof period === 'string' && PERIOD_RE.test(period.trim());
}

function parsePeriod(period) {
  const match = String(period || '').trim().match(PERIOD_RE);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) };
}

function periodLabel(period) {
  const parsed = parsePeriod(period);
  if (!parsed) return String(period || 'Unknown');
  return `${MONTH_NAMES[parsed.month - 1]} ${parsed.year}`;
}

function getPreviousPeriod(period, offset = 1) {
  const parsed = parsePeriod(period);
  if (!parsed) return null;
  const date = new Date(Date.UTC(parsed.year, parsed.month - 1 - offset, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getNextPeriod(period, offset = 1) {
  return getPreviousPeriod(period, -offset);
}

/**
 * Calendar quarters:
 * Q1: Jan-Mar (1-3)
 * Q2: Apr-Jun (4-6)
 * Q3: Jul-Sep (7-9)
 * Q4: Oct-Dec (10-12)
 */
function getQuarterInfo(period) {
  const parsed = parsePeriod(period);
  if (!parsed) return null;
  const quarter = Math.ceil(parsed.month / 3);
  const startMonth = (quarter - 1) * 3 + 1;
  const months = [0, 1, 2].map((i) => toPeriod(parsed.year, startMonth + i));
  const monthsUpToCurrent = months.filter((p) => p <= period);
  return {
    year: parsed.year,
    quarter,
    key: `${parsed.year}-Q${quarter}`,
    label: `Q${quarter} ${parsed.year}`,
    rangeLabel:
      quarter === 1 ? 'Jan–Mar'
        : quarter === 2 ? 'Apr–Jun'
          : quarter === 3 ? 'Jul–Sep'
            : 'Oct–Dec',
    months,
    monthsUpToCurrent,
  };
}

function comparePeriods(a, b) {
  return String(a).localeCompare(String(b));
}

function getPeriodsBetween(startPeriod, endPeriod) {
  if (!isValidPeriod(startPeriod) || !isValidPeriod(endPeriod)) return [];
  if (comparePeriods(startPeriod, endPeriod) > 0) return [];
  const result = [];
  let cursor = startPeriod;
  let guard = 0;
  while (cursor && comparePeriods(cursor, endPeriod) <= 0 && guard < 240) {
    result.push(cursor);
    cursor = getNextPeriod(cursor, 1);
    guard += 1;
  }
  return result;
}

module.exports = {
  MONTH_NAMES,
  toPeriod,
  isValidPeriod,
  parsePeriod,
  periodLabel,
  getPreviousPeriod,
  getNextPeriod,
  getQuarterInfo,
  comparePeriods,
  getPeriodsBetween,
};

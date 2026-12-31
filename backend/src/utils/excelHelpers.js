const { isValidPeriod, toPeriod } = require('./period');

const FIELD_ALIASES = {
  employeeId: [
    'employee id', 'emp id', 'empid', 'emp code', 'employee code', 'staff id',
    'badge id', 'badge no', 'badge number', 'worker id', 'employee no',
    'emp no', 'personnel id', 'id number', 'id no', 'id',
  ],
  employeeName: [
    'employee name', 'emp name', 'full name', 'staff name', 'driver name',
    'worker name', 'vehicle owner name', 'vehicle owner', 'veh owner name',
    'veh owner', 'owner name', 'owner', 'name', 'employee',
  ],
  department: [
    'department', 'dept name', 'dept', 'division', 'team', 'unit', 'section',
    'business unit', 'branch',
  ],
  vehicleNumber: [
    'vehicle number', 'vehicle no', 'veh number', 'veh no', 'registration number',
    'registration no', 'reg no', 'reg number', 'number plate', 'license plate',
    'licence plate', 'plate number', 'plate no', 'vehicle plate', 'car number',
    'bike number', 'vehicle', 'plate',
  ],
  violationDate: [
    'violation date', 'incident datetime', 'incident date', 'offence date', 'offense date',
    'date of violation', 'event date', 'recorded date', 'report date',
    'date', 'period', 'month',
  ],
  violationTime: [
    'violation time', 'incident time', 'offence time', 'offense time',
    'time of violation', 'event time', 'recorded time', 'time', 'timestamp',
  ],
  recordedSpeed: [
    'recorded speed', 'speed of offence', 'speed of offense', 'actual speed',
    'measured speed', 'vehicle speed', 'detected speed', 'max speed',
    'highest speed', 'top speed', 'speed km h', 'speed kmph', 'speed kph',
    'overspeed', 'speed',
  ],
  speedLimit: [
    'speed limit', 'posted limit', 'allowed speed', 'max allowed speed',
    'permitted speed', 'limit km h', 'limit kmph', 'limit kph', 'limit',
  ],
  violationCount: [
    'violation count', 'total violations', 'monthly violations', 'monthly violation',
    'monthly violance', 'count of vehicle owner', 'number of violations',
    'no of violations', 'count of violations', 'violations count', 'violations',
    'offence count', 'offense count', 'offences', 'offenses', 'incidents',
    'total count', 'total violation', 'total offence', 'total offense',
    'grand total', 'total result', 'count', 'total',
  ],
};

// Generic single-word aliases that should only match exact headers (never substring match)
const EXACT_ONLY_ALIASES = new Set(['id', 'name', 'owner', 'total', 'count', 'date', 'time', 'speed', 'limit', 'plate', 'month', 'period', 'vehicle', 'employee']);

function isBlankPlaceholder(val) {
  const lowered = cleanString(val).toLowerCase();
  return lowered === '' || lowered === '(blank)' || lowered === 'blank' || lowered === '(empty)' || lowered === 'empty';
}

function isSummaryTotalRow(val) {
  const lowered = cleanString(val).toLowerCase();
  return ['grand total', 'total result', 'total', 'sub total', 'subtotal', 'overall total'].includes(lowered);
}

function normalizeHeader(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function unwrapCellValue(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) return val;
  if (typeof val === 'object') {
    if (Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text || '').join('').trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return unwrapCellValue(val.result);
    }
    if ('text' in val && val.text !== undefined) {
      return String(val.text).trim();
    }
    if ('hyperlink' in val && val.text) {
      return String(val.text).trim();
    }
    if ('error' in val) {
      return null;
    }
  }
  return val;
}

function cleanString(val) {
  const unwrapped = unwrapCellValue(val);
  if (unwrapped === null || unwrapped === undefined) return '';
  if (unwrapped instanceof Date) return unwrapped.toISOString();
  return String(unwrapped).replace(/\s+/g, ' ').trim();
}

function normalizeEmployeeId(val) {
  const raw = cleanString(val);
  if (!raw) return null;
  const lowered = raw.toLowerCase();
  if (['n/a', 'na', 'nil', 'none', 'null', 'missing', 'unknown', '(blank)', 'blank', '-', '--', '?'].includes(lowered)) {
    return null;
  }
  return raw.toUpperCase();
}

function parseNumber(val) {
  const unwrapped = unwrapCellValue(val);
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') return null;
  if (typeof unwrapped === 'number') {
    return Number.isFinite(unwrapped) ? unwrapped : null;
  }
  const str = String(unwrapped)
    .replace(/km\s*\/?\s*h|kmph|kph|mph/gi, '')
    .replace(/,/g, '')
    .trim();
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) ? num : null;
}

function excelSerialToDate(serial) {
  // Excel epoch starts 1899-12-30 UTC (accounts for Lotus 1-2-3 leap year bug)
  const utcDays = Math.floor(serial - 25569);
  const utcValue = utcDays * 86400;
  const dateInfo = new Date(utcValue * 1000);
  const fractionalDay = serial - Math.floor(serial);
  if (fractionalDay > 0) {
    const totalSeconds = Math.round(fractionalDay * 86400);
    dateInfo.setUTCSeconds(dateInfo.getUTCSeconds() + totalSeconds);
  }
  return dateInfo;
}

function parseDateValue(val) {
  const unwrapped = unwrapCellValue(val);
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') return { valid: false, empty: true, iso: null, period: null, raw: '' };
  if (unwrapped instanceof Date && !Number.isNaN(unwrapped.getTime())) {
    const y = unwrapped.getUTCFullYear();
    const m = unwrapped.getUTCMonth() + 1;
    const d = unwrapped.getUTCDate();
    return {
      valid: true,
      empty: false,
      date: unwrapped,
      iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      period: toPeriod(y, m),
      raw: unwrapped.toISOString(),
    };
  }
  if (typeof unwrapped === 'number' && unwrapped > 20000 && unwrapped < 80000) {
    const date = excelSerialToDate(unwrapped);
    if (!Number.isNaN(date.getTime())) {
      const y = date.getUTCFullYear();
      const m = date.getUTCMonth() + 1;
      const d = date.getUTCDate();
      return {
        valid: true,
        empty: false,
        date,
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        period: toPeriod(y, m),
        raw: date.toISOString(),
      };
    }
  }
  const str = String(unwrapped).trim();
  if (!str) return { valid: false, empty: true, iso: null, period: null, raw: '' };

  if (isValidPeriod(str)) {
    return { valid: true, empty: false, iso: `${str}-01`, period: str, raw: str };
  }

  // DD/MM/YYYY or DD-MM-YYYY or YYYY-MM-DD
  let match = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (match) {
    const [, y, m, d] = match.map(Number);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        valid: true,
        empty: false,
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        period: toPeriod(y, m),
        raw: str,
      };
    }
  }

  match = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  if (match) {
    let [, a, b, y] = match.map(Number);
    // Assume DD/MM/YYYY unless second number > 12 (MM/DD/YYYY)
    let d = a;
    let m = b;
    if (b > 12 && a <= 12) {
      m = a;
      d = b;
    }
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        valid: true,
        empty: false,
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        period: toPeriod(y, m),
        raw: str,
      };
    }
  }

  const parsed = new Date(str);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getUTCFullYear();
    const m = parsed.getUTCMonth() + 1;
    const d = parsed.getUTCDate();
    if (y >= 1990 && y <= 2100) {
      return {
        valid: true,
        empty: false,
        date: parsed,
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        period: toPeriod(y, m),
        raw: str,
      };
    }
  }

  return { valid: false, empty: false, iso: null, period: null, raw: str };
}

function parseTimeValue(val) {
  const unwrapped = unwrapCellValue(val);
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') return '';
  if (unwrapped instanceof Date && !Number.isNaN(unwrapped.getTime())) {
    const hh = String(unwrapped.getUTCHours()).padStart(2, '0');
    const mm = String(unwrapped.getUTCMinutes()).padStart(2, '0');
    const ss = String(unwrapped.getUTCSeconds()).padStart(2, '0');
    return ss === '00' ? `${hh}:${mm}` : `${hh}:${mm}:${ss}`;
  }
  if (typeof unwrapped === 'number' && unwrapped >= 0 && unwrapped < 1) {
    const totalSeconds = Math.round(unwrapped * 86400);
    const hh = String(Math.floor(totalSeconds / 3600) % 24).padStart(2, '0');
    const mm = String(Math.floor((totalSeconds % 3600) / 60)).padStart(2, '0');
    return `${hh}:${mm}`;
  }
  return cleanString(unwrapped);
}

/**
 * Auto-detect column mapping from header row strings.
 * Optional customMapping overrides auto-detection ({ canonicalField: headerNameOrIndex }).
 */
function detectColumnMapping(headers, customMapping = null) {
  const normalizedHeaders = headers.map((h) => normalizeHeader(h));
  const mapping = {}; // canonicalField -> 0-based column index
  const usedIndices = new Set();

  // 1) Apply explicit custom mapping first
  if (customMapping && typeof customMapping === 'object') {
    for (const [field, target] of Object.entries(customMapping)) {
      if (!(field in FIELD_ALIASES) || target === null || target === undefined || target === '') continue;
      let idx = -1;
      if (typeof target === 'number' && Number.isInteger(target) && target >= 0 && target < headers.length) {
        idx = target;
      } else {
        const normTarget = normalizeHeader(target);
        idx = normalizedHeaders.findIndex((h) => h === normTarget);
        if (idx === -1) {
          idx = normalizedHeaders.findIndex((h) => h && normTarget && (h.includes(normTarget) || normTarget.includes(h)));
        }
      }
      if (idx !== -1) {
        mapping[field] = idx;
        usedIndices.add(idx);
      }
    }
  }

  // 2) Exact alias match for unmapped fields
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (mapping[field] !== undefined) continue;
    for (const alias of aliases) {
      const idx = normalizedHeaders.findIndex((h, i) => !usedIndices.has(i) && h === alias);
      if (idx !== -1) {
        mapping[field] = idx;
        usedIndices.add(idx);
        break;
      }
    }
  }

  // 3) Substring match fallback for remaining unmapped fields
  for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
    if (mapping[field] !== undefined) continue;
    for (const alias of aliases) {
      if (alias.length < 4 || EXACT_ONLY_ALIASES.has(alias)) continue; // Avoid greedy match on generic words
      const idx = normalizedHeaders.findIndex((h, i) => !usedIndices.has(i) && h.includes(alias));
      if (idx !== -1) {
        mapping[field] = idx;
        usedIndices.add(idx);
        break;
      }
    }
  }

  return mapping;
}

module.exports = {
  FIELD_ALIASES,
  normalizeHeader,
  unwrapCellValue,
  cleanString,
  isBlankPlaceholder,
  isSummaryTotalRow,
  normalizeEmployeeId,
  parseNumber,
  parseDateValue,
  parseTimeValue,
  detectColumnMapping,
};

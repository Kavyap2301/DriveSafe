/**
 * Exact DriveSafe Pro Company Policy Rules & Visual Definitions
 *
 * All actions are recommendations requiring authorized HR approval —
 * never automatic penalties or evictions.
 */

const MONTHLY_VIOLATION_THRESHOLD = 3; // 3+ violations in a month triggers policy progression
const QUARTERLY_VIOLATION_THRESHOLD = 7; // More than 7 (> 7, i.e., 8+) in a calendar quarter

const POLICY_STATUS = {
  COUNSELLING: 'counselling',
  WARNING: 'warning',
  THIRD: 'third',
  QUARTERLY: 'quarterly',
  CLEAR: 'clear',
  MISSING: 'missing',
};

const POLICY_META = {
  [POLICY_STATUS.COUNSELLING]: {
    label: 'Counselling (1st consecutive month)',
    shortLabel: 'Counselling',
    excelFillHex: 'FFFFF1C7', // Yellow
    excelFontHex: 'FF634609',
    excelBorderHex: 'FFC29324',
    pdfHex: '#C29324',
    pdfBgHex: '#FFF1C7',
    action: 'Counselling (recommended, subject to HR approval)',
    colorName: 'Yellow',
    description: 'First consecutive month with 3 or more violations.',
    priority: 30,
  },
  [POLICY_STATUS.WARNING]: {
    label: 'Warning + ₹200 penalty (2nd consecutive month)',
    shortLabel: 'Second consecutive month',
    excelFillHex: 'FFFFEADC', // Orange
    excelFontHex: 'FF793813',
    excelBorderHex: 'FFC66B32',
    pdfHex: '#C66B32',
    pdfBgHex: '#FFEADC',
    action: 'Warning + ₹200 penalty (recommended, subject to HR approval)',
    colorName: 'Orange',
    description: 'Second consecutive month with 3 or more violations.',
    priority: 50,
  },
  [POLICY_STATUS.THIRD]: {
    label: '₹500 penalty + accommodation review (3rd consecutive month)',
    shortLabel: 'Third consecutive month',
    excelFillHex: 'FFFBE3E7', // Red
    excelFontHex: 'FF892530',
    excelBorderHex: 'FFB84650',
    pdfHex: '#B84650',
    pdfBgHex: '#FBE3E7',
    action: '₹500 penalty + accommodation review (recommended, subject to HR approval)',
    colorName: 'Red',
    description: 'Third consecutive month (or beyond) with 3 or more violations.',
    priority: 60,
  },
  [POLICY_STATUS.QUARTERLY]: {
    label: 'Quarterly violation (>7 in calendar quarter)',
    shortLabel: 'Quarterly violation',
    excelFillHex: 'FFEEE7FA', // Purple
    excelFontHex: 'FF5A3981',
    excelBorderHex: 'FF8060A9',
    pdfHex: '#8060A9',
    pdfBgHex: '#EEE7FA',
    action: 'Warning + accommodation review (recommended, subject to HR approval)',
    colorName: 'Purple',
    description: 'More than 7 violations in a calendar quarter (Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec).',
    priority: 40,
  },
  [POLICY_STATUS.MISSING]: {
    label: 'Missing information',
    shortLabel: 'Missing information',
    excelFillHex: 'FFEDF0F4', // Grey
    excelFontHex: 'FF445166',
    excelBorderHex: 'FF64748B',
    pdfHex: '#64748B',
    pdfBgHex: '#EDF0F4',
    action: 'Verify missing employee ID / incomplete record details before HR review',
    colorName: 'Grey',
    description: 'Missing Employee ID or essential data; cannot reliably link to historical records.',
    priority: 20,
  },
  [POLICY_STATUS.CLEAR]: {
    label: 'No policy trigger',
    shortLabel: 'No policy trigger',
    excelFillHex: 'FFE2F4EC', // Green
    excelFontHex: 'FF155F49',
    excelBorderHex: 'FF25866B',
    pdfHex: '#25866B',
    pdfBgHex: '#E2F4EC',
    action: 'No action required',
    colorName: 'Green',
    description: 'Valid employee record with no monthly or quarterly policy rule triggered.',
    priority: 10,
  },
};

const ROLES = {
  ADMIN: 'Admin',
  SECURITY: 'Security',
  HR: 'HR',
  SAFETY: 'Safety',
};

const ALL_ROLES = Object.values(ROLES);

const HR_APPROVAL_DISCLAIMER =
  'All policy actions are recommendations requiring authorized HR approval. No penalty or accommodation action is applied automatically.';

module.exports = {
  MONTHLY_VIOLATION_THRESHOLD,
  QUARTERLY_VIOLATION_THRESHOLD,
  POLICY_STATUS,
  POLICY_META,
  ROLES,
  ALL_ROLES,
  HR_APPROVAL_DISCLAIMER,
};

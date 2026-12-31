const path = require('path');
const ExcelJS = require('exceljs');
const XLSX = require('xlsx');
const ApiError = require('../utils/ApiError');
const {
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
} = require('../utils/excelHelpers');
const { sha256Text } = require('../utils/crypto');

const ZIP_MAGIC = [0x50, 0x4b]; // .xlsx (OOXML zip)
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0]; // legacy .xls (BIFF / OLE2)

function isZipBuffer(buffer) {
  return buffer.length >= 2 && buffer[0] === ZIP_MAGIC[0] && buffer[1] === ZIP_MAGIC[1];
}

function isOleBuffer(buffer) {
  return (
    buffer.length >= 4 &&
    buffer[0] === OLE_MAGIC[0] &&
    buffer[1] === OLE_MAGIC[1] &&
    buffer[2] === OLE_MAGIC[2] &&
    buffer[3] === OLE_MAGIC[3]
  );
}

/**
 * Score a worksheet's rows so multi-sheet workbooks automatically pick the best
 * raw/complete sheet (e.g. a sheet with Employee ID + Speed + Incident Datetime)
 * instead of an incomplete PivotTable summary tab.
 */
function scoreSheetRows(rows) {
  if (!rows || !rows.length) return -1;
  const headerIdx = findHeaderRow(rows);
  const headers = rows[headerIdx].values.map((v) => cleanString(v));
  const mapping = detectColumnMapping(headers);
  let score = 0;
  if (mapping.employeeId !== undefined) score += 40; // Strongest preference: real Employee ID column
  if (mapping.employeeName !== undefined) score += 10;
  if (mapping.vehicleNumber !== undefined) score += 10;
  if (mapping.recordedSpeed !== undefined) score += 15;
  if (mapping.speedLimit !== undefined) score += 10;
  if (mapping.violationDate !== undefined) score += 15;
  if (mapping.department !== undefined) score += 5;
  if (mapping.violationCount !== undefined) score += 5;
  // Penalize PivotTable "Count of ..." headers slightly when a richer raw sheet exists
  if (headers.some((h) => /^count of /i.test(h))) score -= 20;
  // Small tiebreaker for richer row counts
  score += Math.min(rows.length, 50) * 0.1;
  return score;
}

function extractExcelJsSheetRows(worksheet) {
  const maxCol = Math.max(worksheet.columnCount || 0, 1);
  const rows = [];
  const rowCount = worksheet.rowCount || 0;

  for (let rowNumber = 1; rowNumber <= rowCount; rowNumber += 1) {
    const row = worksheet.getRow(rowNumber);
    const values = [];
    const colLimit = Math.max(row.cellCount || 0, maxCol);
    for (let col = 1; col <= colLimit; col += 1) {
      const cell = row.getCell(col);
      values.push(unwrapCellValue(cell.value));
    }
    rows.push({ rowNumber, values });
  }

  while (rows.length > 0 && isRowEmpty(rows[rows.length - 1].values)) {
    rows.pop();
  }
  return rows;
}

/**
 * Reads an Excel buffer (.xlsx via ExcelJS, legacy .xls via SheetJS) into
 * raw matrix rows: { sheetName, sheets, rows: any[][] }
 */
async function readWorkbookRows(buffer, originalName = 'upload.xlsx', preferredSheet = null) {
  if (!buffer || !buffer.length) {
    throw ApiError.badRequest('The uploaded Excel file is empty.');
  }

  const ext = path.extname(originalName || '').toLowerCase();

  // Prefer ExcelJS for OOXML (.xlsx) files
  if (isZipBuffer(buffer) || (ext === '.xlsx' && !isOleBuffer(buffer))) {
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(buffer);
      if (!workbook.worksheets.length) {
        throw ApiError.badRequest('The Excel workbook contains no worksheets.');
      }

      const sheets = workbook.worksheets.map((ws) => ws.name);
      let worksheet = preferredSheet ? workbook.getWorksheet(preferredSheet) : null;
      let rows = [];

      if (worksheet) {
        rows = extractExcelJsSheetRows(worksheet);
      } else {
        // Choose the highest-scoring non-empty sheet automatically
        let bestScore = -Infinity;
        for (const ws of workbook.worksheets) {
          if (ws.actualRowCount === 0) continue;
          const candidateRows = extractExcelJsSheetRows(ws);
          const s = scoreSheetRows(candidateRows);
          if (s > bestScore) {
            bestScore = s;
            worksheet = ws;
            rows = candidateRows;
          }
        }
        if (!worksheet) {
          worksheet = workbook.worksheets[0];
          rows = extractExcelJsSheetRows(worksheet);
        }
      }

      return { sheetName: worksheet.name, sheets, rows, reader: 'exceljs' };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      // Fallback to SheetJS if ExcelJS encountered a non-standard .xlsx structure
      if (!isOleBuffer(buffer)) {
        throw ApiError.badRequest(`Unable to read Excel file "${originalName}". Ensure it is a valid, uncorrupted .xlsx or .xls workbook.`);
      }
    }
  }

  // Legacy BIFF .xls (Excel 97-2003) reader fallback
  try {
    const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: false });
    if (!wb.SheetNames.length) {
      throw ApiError.badRequest('The Excel workbook contains no worksheets.');
    }
    const sheets = wb.SheetNames;
    let sheetName = preferredSheet && sheets.includes(preferredSheet) ? preferredSheet : null;
    let rows = [];

    if (sheetName) {
      const matrix = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null, raw: true, blankrows: false });
      rows = matrix.map((values, idx) => ({ rowNumber: idx + 1, values: Array.isArray(values) ? values.map((v) => unwrapCellValue(v)) : [] }));
    } else {
      let bestScore = -Infinity;
      for (const name of sheets) {
        if (!wb.Sheets[name] || !wb.Sheets[name]['!ref']) continue;
        const matrix = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true, blankrows: false });
        const candidateRows = matrix.map((values, idx) => ({ rowNumber: idx + 1, values: Array.isArray(values) ? values.map((v) => unwrapCellValue(v)) : [] }));
        const s = scoreSheetRows(candidateRows);
        if (s > bestScore) {
          bestScore = s;
          sheetName = name;
          rows = candidateRows;
        }
      }
      if (!sheetName) {
        sheetName = sheets[0];
      }
    }

    return { sheetName, sheets, rows, reader: 'xlsx-xls-compat' };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw ApiError.badRequest(`Unable to read Excel file "${originalName}". Ensure it is a valid .xlsx or .xls file.`);
  }
}

/**
 * Finds the most likely header row within the first 15 rows by scoring alias hits.
 */
function findHeaderRow(rows) {
  const limit = Math.min(rows.length, 15);
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < limit; i += 1) {
    const candidate = rows[i].values;
    const nonEmpty = candidate.filter((v) => cleanString(v) !== '').length;
    if (nonEmpty < 2) continue;

    let score = 0;
    const normCells = candidate.map((v) => normalizeHeader(v)).filter(Boolean);
    for (const cellText of normCells) {
      for (const aliases of Object.values(FIELD_ALIASES)) {
        if (aliases.includes(cellText)) {
          score += 3;
          break;
        }
        if (aliases.some((a) => a.length >= 4 && cellText.includes(a))) {
          score += 1;
          break;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

function isRowEmpty(values) {
  return !values.some((v) => cleanString(v) !== '');
}

/**
 * Determines whether the uploaded sheet is 'monthly-summary' or 'transaction'.
 */
function detectFormat(mapping, records, explicitFormat = null) {
  if (explicitFormat === 'monthly-summary' || explicitFormat === 'transaction') {
    return explicitFormat;
  }
  const hasViolationCountCol = mapping.violationCount !== undefined;
  const hasDateCol = mapping.violationDate !== undefined;
  const hasTimeCol = mapping.violationTime !== undefined;
  const hasSpeedCol = mapping.recordedSpeed !== undefined;

  if (hasViolationCountCol) {
    const countsGreaterThanOne = records.some((r) => typeof r.violationCount === 'number' && r.violationCount > 1);
    if (countsGreaterThanOne || (!hasTimeCol && !hasDateCol)) {
      return 'monthly-summary';
    }
    if (hasViolationCountCol && !hasTimeCol && !hasSpeedCol) {
      return 'monthly-summary';
    }
  }

  return hasViolationCountCol && !hasDateCol && !hasTimeCol ? 'monthly-summary' : 'transaction';
}

/**
 * Inspect columns and preview auto-mapping without running full policy analysis.
 */
async function previewColumns(buffer, originalName, sheetName = null) {
  const { sheetName: selectedSheet, sheets, rows, reader } = await readWorkbookRows(buffer, originalName, sheetName);
  if (!rows.length) {
    throw ApiError.badRequest('The uploaded Excel worksheet has no data.');
  }
  const headerIdx = findHeaderRow(rows);
  const rawHeaders = rows[headerIdx].values.map((v, i) => cleanString(v) || `Column ${i + 1}`);
  const mappingIndices = detectColumnMapping(rawHeaders);
  const columnMapping = {};
  for (const [field, idx] of Object.entries(mappingIndices)) {
    columnMapping[field] = rawHeaders[idx];
  }
  const sampleRows = rows.slice(headerIdx + 1, headerIdx + 6).map((r) => {
    const obj = {};
    rawHeaders.forEach((h, i) => {
      obj[h] = r.values[i] ?? '';
    });
    return obj;
  });

  return {
    sheetName: selectedSheet,
    sheets,
    headerRowNumber: rows[headerIdx].rowNumber,
    headers: rawHeaders,
    detectedMapping: columnMapping,
    supportedFields: Object.keys(FIELD_ALIASES),
    rowCount: Math.max(0, rows.length - headerIdx - 1),
    sampleRows,
    reader,
  };
}

/**
 * Parse and validate an Excel workbook for DriveSafe Pro.
 */
async function parseExcelWorkbook(buffer, originalName, options = {}) {
  const {
    defaultPeriod,
    columnMapping: customMapping = null,
    sheetName = null,
    format: explicitFormat = null,
  } = options;

  const { sheetName: selectedSheet, sheets, rows, reader } = await readWorkbookRows(buffer, originalName, sheetName);
  if (!rows.length) {
    throw ApiError.badRequest('The uploaded Excel worksheet is empty.');
  }

  const headerIdx = findHeaderRow(rows);
  const headerRow = rows[headerIdx];
  const rawHeaders = headerRow.values.map((v, i) => cleanString(v) || `Column ${i + 1}`);

  // Trim trailing empty placeholder headers
  let lastNonEmptyHeader = rawHeaders.length - 1;
  while (lastNonEmptyHeader > 0 && cleanString(headerRow.values[lastNonEmptyHeader]) === '') {
    lastNonEmptyHeader -= 1;
  }
  const headers = rawHeaders.slice(0, lastNonEmptyHeader + 1);

  let parsedCustomMapping = customMapping;
  if (typeof customMapping === 'string' && customMapping.trim()) {
    try {
      parsedCustomMapping = JSON.parse(customMapping);
    } catch {
      throw ApiError.badRequest('Invalid columnMapping JSON format.');
    }
  }

  const mappingIndices = detectColumnMapping(headers, parsedCustomMapping);

  if (
    mappingIndices.employeeId === undefined &&
    mappingIndices.employeeName === undefined &&
    mappingIndices.vehicleNumber === undefined
  ) {
    throw ApiError.badRequest(
      'Could not identify Employee ID, Employee Name, or Vehicle Number columns in the uploaded Excel file. Please check the headers or provide a columnMapping.',
      { detectedHeaders: headers, supportedFields: Object.keys(FIELD_ALIASES) }
    );
  }

  // Detect whether the workbook uses Vehicle Owner / Employee Name as the identifier in place of Employee ID
  const useNameAsEmployeeId =
    mappingIndices.employeeId === undefined && mappingIndices.employeeName !== undefined;

  // Convert mapping indices to readable field -> header name
  const readableMapping = {};
  for (const [field, idx] of Object.entries(mappingIndices)) {
    readableMapping[field] = headers[idx];
  }
  if (useNameAsEmployeeId) {
    readableMapping.employeeId = `${headers[mappingIndices.employeeName]} (used as Employee ID)`;
  }

  // Detect whether this sheet is a PivotTable summary (e.g. "Count of ..." header or "Total Result" footer)
  const dataRows = rows.slice(headerIdx + 1);
  const isPivotSummary =
    headers.some((h) => /^count of /i.test(h)) ||
    dataRows.some((r) => isSummaryTotalRow(r.values[0]));

  let emptyRowsRemoved = 0;
  let summaryRowsSkipped = 0;
  let lastPivotOwner = null;
  let lastPivotDept = null;
  const parsedRecords = [];
  const invalidRows = [];
  const missingIds = [];

  for (const entry of dataRows) {
    const vals = entry.values.slice(0, headers.length);
    if (isRowEmpty(vals) || !vals.some((v) => !isBlankPlaceholder(v))) {
      emptyRowsRemoved += 1;
      continue;
    }

    const getField = (field) => {
      const idx = mappingIndices[field];
      return idx !== undefined ? vals[idx] : undefined;
    };

    // Skip PivotTable / Excel footer summary rows (e.g. "Grand Total", "Total Result", "Sub Total")
    const primaryLabelRaw =
      getField('employeeId') ?? getField('employeeName') ?? getField('vehicleNumber') ?? '';
    if (isSummaryTotalRow(primaryLabelRaw) || isSummaryTotalRow(getField('employeeName'))) {
      summaryRowsSkipped += 1;
      continue;
    }

    // Preserve original row keyed by headers
    const originalRow = {};
    headers.forEach((h, i) => {
      const cellVal = unwrapCellValue(vals[i]);
      originalRow[h] = cellVal instanceof Date ? cellVal.toISOString().slice(0, 10) : (cellVal ?? '');
    });

    const rowIssues = [];
    let rawName = isBlankPlaceholder(getField('employeeName')) ? '' : cleanString(getField('employeeName'));
    const department = isBlankPlaceholder(getField('department'))
      ? 'Unassigned'
      : cleanString(getField('department'));
    // In a confirmed PivotTable summary, blank owner cells on continuation rows inherit the group owner above
    if (isPivotSummary && useNameAsEmployeeId) {
      if (rawName) {
        lastPivotOwner = rawName;
        lastPivotDept = department;
      } else if (lastPivotOwner && department === lastPivotDept) {
        rawName = lastPivotOwner;
      }
    }
    const rawEmpId = useNameAsEmployeeId
      ? rawName
      : (isBlankPlaceholder(getField('employeeId')) ? '' : cleanString(getField('employeeId')));
    const employeeId = normalizeEmployeeId(useNameAsEmployeeId ? rawName : getField('employeeId'));
    const employeeName = rawName || (employeeId ? `Employee ${employeeId}` : 'Unknown Employee');
    const vehicleNumber = isBlankPlaceholder(getField('vehicleNumber'))
      ? ''
      : cleanString(getField('vehicleNumber')).toUpperCase();

    const rawDate = getField('violationDate');
    const parsedDate = parseDateValue(rawDate);
    let violationDate = '';
    let rowPeriod = defaultPeriod;

    if (!parsedDate.empty) {
      if (parsedDate.valid) {
        violationDate = parsedDate.iso;
        // If workbook has explicit dates across months in transaction mode, keep row period unless outside valid range
        rowPeriod = parsedDate.period || defaultPeriod;
      } else {
        violationDate = parsedDate.raw;
        rowIssues.push(`Invalid violation date "${parsedDate.raw}"`);
      }
    }

    let violationTime = parseTimeValue(getField('violationTime'));
    if (!violationTime && parsedDate.valid && typeof parsedDate.raw === 'string') {
      const isoTimeMatch = parsedDate.raw.match(/T(\d{2}:\d{2}(?::\d{2})?)/);
      if (isoTimeMatch) violationTime = isoTimeMatch[1];
    }

    const rawRecordedSpeed = getField('recordedSpeed');
    const recordedSpeed = parseNumber(rawRecordedSpeed);
    if (cleanString(rawRecordedSpeed) !== '' && recordedSpeed === null) {
      rowIssues.push(`Invalid recorded speed "${cleanString(rawRecordedSpeed)}"`);
    } else if (recordedSpeed !== null && (recordedSpeed < 0 || recordedSpeed > 400)) {
      rowIssues.push(`Recorded speed out of plausible range (${recordedSpeed} km/h)`);
    }

    const rawSpeedLimit = getField('speedLimit');
    const speedLimit = parseNumber(rawSpeedLimit);
    if (cleanString(rawSpeedLimit) !== '' && speedLimit === null) {
      rowIssues.push(`Invalid speed limit "${cleanString(rawSpeedLimit)}"`);
    } else if (speedLimit !== null && (speedLimit <= 0 || speedLimit > 250)) {
      rowIssues.push(`Speed limit out of plausible range (${speedLimit} km/h)`);
    }

    if (recordedSpeed !== null && speedLimit !== null && recordedSpeed <= speedLimit) {
      rowIssues.push(`Recorded speed (${recordedSpeed}) does not exceed speed limit (${speedLimit})`);
    }

    const rawViolationCount = getField('violationCount');
    let violationCount = null;
    if (mappingIndices.violationCount !== undefined) {
      const parsedCount = parseNumber(rawViolationCount);
      if (cleanString(rawViolationCount) !== '' && parsedCount === null) {
        rowIssues.push(`Invalid violation count "${cleanString(rawViolationCount)}"`);
        violationCount = 0;
      } else if (parsedCount !== null && (parsedCount < 0 || !Number.isFinite(parsedCount))) {
        rowIssues.push(`Negative or invalid violation count (${parsedCount})`);
        violationCount = 0;
      } else if (parsedCount !== null) {
        violationCount = Math.round(parsedCount);
      } else {
        violationCount = 0;
      }
    } else {
      violationCount = 1; // Transaction log: 1 violation per event row
    }

    if (!employeeId) {
      const missingLabel = useNameAsEmployeeId
        ? (headers[mappingIndices.employeeName] || 'Vehicle Owner')
        : 'Employee ID';
      rowIssues.push(rawEmpId ? `Invalid/placeholder ${missingLabel} "${rawEmpId}"` : `Missing ${missingLabel}`);
      missingIds.push({
        rowNumber: entry.rowNumber,
        employeeName,
        department,
        vehicleNumber,
        violationDate,
        violationCount,
        reason: rawEmpId ? `Placeholder ${missingLabel} "${rawEmpId}"` : `${missingLabel} is blank`,
      });
    }

    if (!rawName) {
      rowIssues.push('Missing Employee Name');
    }

    // Group key: real Employee ID if available, otherwise deterministic key for the unnamed/missing-ID record
    const employeeKey = employeeId
      ? `EMP:${employeeId}`
      : `MISSING:${sha256Text(`${employeeName.toLowerCase()}|${vehicleNumber}|${department.toLowerCase()}`).slice(0, 10)}`;

    const record = {
      sourceRowNumber: entry.rowNumber,
      period: rowPeriod || defaultPeriod,
      employeeKey,
      employeeId,
      employeeName,
      department,
      vehicleNumber,
      violationDate,
      violationTime,
      recordedSpeed,
      speedLimit,
      violationCount,
      originalRow,
      isDuplicate: false,
      duplicateOfRow: null,
      dataIssues: rowIssues,
      dedupeKey: '',
    };

    parsedRecords.push(record);

    if (rowIssues.some((msg) => msg.startsWith('Invalid') || msg.includes('out of plausible range') || msg.includes('Negative'))) {
      invalidRows.push({
        rowNumber: entry.rowNumber,
        employeeId,
        employeeName,
        issues: rowIssues.filter((msg) => msg.startsWith('Invalid') || msg.includes('out of plausible range') || msg.includes('Negative')),
      });
    }
  }

  if (!parsedRecords.length) {
    throw ApiError.badRequest('No non-empty data rows were found below the header row.');
  }

  const format = detectFormat(mappingIndices, parsedRecords, explicitFormat);

  // If format was inferred as monthly-summary, default missing violationDate period to requested defaultPeriod
  // (and keep explicit multi-month dates if provided).
  if (format === 'monthly-summary') {
    for (const rec of parsedRecords) {
      if (!rec.violationDate) {
        rec.period = defaultPeriod;
      }
    }
  }

  // Duplicate detection within the uploaded file
  const seenKeys = new Map(); // dedupeKey -> first rowNumber
  const duplicateRecords = [];

  for (const rec of parsedRecords) {
    let key;
    if (format === 'monthly-summary') {
      // Include vehicleNumber so multi-vehicle owners in a PivotTable aren't falsely flagged as duplicates
      key = `${rec.period}|${rec.employeeKey}|${rec.vehicleNumber || ''}`;
    } else {
      // Duplicate transaction event
      key = [
        rec.period,
        rec.employeeKey,
        rec.violationDate || '',
        rec.violationTime || '',
        rec.vehicleNumber || '',
        rec.recordedSpeed ?? '',
        rec.speedLimit ?? '',
        rec.violationCount,
      ].join('|');
    }
    rec.dedupeKey = sha256Text(key);

    if (seenKeys.has(rec.dedupeKey)) {
      rec.isDuplicate = true;
      rec.duplicateOfRow = seenKeys.get(rec.dedupeKey);
      rec.dataIssues.push(`Duplicate of row ${rec.duplicateOfRow}`);
      duplicateRecords.push({
        rowNumber: rec.sourceRowNumber,
        duplicateOfRow: rec.duplicateOfRow,
        employeeId: rec.employeeId,
        employeeName: rec.employeeName,
        period: rec.period,
        violationDate: rec.violationDate,
        violationTime: rec.violationTime,
        recordedSpeed: rec.recordedSpeed,
        vehicleNumber: rec.vehicleNumber,
        violationCount: rec.violationCount,
        reason:
          format === 'monthly-summary'
            ? `Duplicate employee entry for ${rec.period} (matches row ${rec.duplicateOfRow})`
            : `Duplicate violation event matching row ${rec.duplicateOfRow}`,
      });
    } else {
      seenKeys.set(rec.dedupeKey, rec.sourceRowNumber);
    }
  }

  const periodsCovered = [...new Set(parsedRecords.map((r) => r.period).filter(Boolean))].sort();

  return {
    sheetName: selectedSheet,
    sheets,
    reader,
    format,
    headers,
    headerRowNumber: headerRow.rowNumber,
    columnMapping: readableMapping,
    mappingIndices,
    periodsCovered,
    records: parsedRecords,
    dataQuality: {
      rawRowCount: dataRows.length,
      validRowCount: parsedRecords.filter((r) => !r.isDuplicate).length,
      emptyRowsRemoved,
      summaryRowsSkipped,
      missingIds,
      missingIdCount: missingIds.length,
      invalidRows,
      invalidRowCount: invalidRows.length,
      duplicateRecords,
      duplicateRowCount: duplicateRecords.length,
    },
  };
}

module.exports = {
  readWorkbookRows,
  previewColumns,
  parseExcelWorkbook,
};

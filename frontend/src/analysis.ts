export const months = Array.from({length: 12}, (_, i) =>
  new Intl.DateTimeFormat('en', {month: 'long', timeZone: 'UTC'}).format(new Date(Date.UTC(2024, i, 1))),
)
export const periodLabel = (period: string) => {
  const [year, month] = period.split('-').map(Number)
  return `${months[month - 1]} ${year}`
}
export const statuses = {
  counselling: {label: 'Counselling', color: '#c29324', style: 'bg-[#fff1c7] text-[#634609]'},
  warning: {label: 'Second consecutive month', color: '#c66b32', style: 'bg-[#ffeadc] text-[#793813]'},
  third: {label: 'Third consecutive month', color: '#b84650', style: 'bg-[#fbe3e7] text-[#892530]'},
  quarterly: {label: 'Quarterly violation', color: '#8060a9', style: 'bg-[#eee7fa] text-[#5a3981]'},
  clear: {label: 'No policy trigger', color: '#25866b', style: 'bg-[#e2f4ec] text-[#155f49]'},
  missing: {label: 'Missing information', color: '#64748b', style: 'bg-[#edf0f4] text-[#445166]'},
}
export type Status = keyof typeof statuses
export type ViolationEvent = {
  date: string; time: string; vehicleNumber: string
  recordedSpeed: number | null; speedLimit: number | null; violationCount: number
  location?: string; campus?: string; eventType?: string; contact?: string; email?: string
  sourceRowNumber?: number | null
}
export type Employee = {
  key: string; id: string | null; name: string; department: string; vehicle: string
  violations: number; quarterly: number | null; statuses: Status[]; action: string
  findings: string[]; history: {period: string; violations: number}[]
  highestSpeed?: number | null; speedLimit?: number | null; avgSpeed?: number | null
  events?: ViolationEvent[]
}
export type Upload = {
  id: string; file: string; period: string; uploadedAt: string; employees: number; violations: number; status: string
}
export type DataQuality = {
  rawRowCount?: number; validRowCount?: number; emptyRowsRemoved?: number; summaryRowsSkipped?: number
  missingIdCount?: number; duplicateRowCount?: number; invalidRowCount?: number
}
export type Report = {
  id: string; file: string; period: string
  records: {period: string; employees: Employee[]}[]
  trends?: {period: string; violations: number}[]
  master?: {status: string; updatedAt: string; employees: number; monthlyRecords: number; periods: string[]; uploads: Upload[]}
  dataQuality?: DataQuality
}
export type Download = 'highlighted-excel' | 'policy-pdf' | 'master-excel'
export type Answer = {text: string; table?: {columns: string[]; rows: (string | number)[][]}}

const base = import.meta.env.VITE_DRIVESAFE_API_BASE?.trim().replace(/\/+$/, '')
export const liveAvailable = Boolean(base)

export type ApiRequestError = Error & {status?: number; code?: string; existingUploadId?: string}

async function request(path: string, options?: RequestInit) {
  if (!base) throw new Error('The analysis service is not configured. Your file was not uploaded. You can try Demo mode without company data.')
  const response = await fetch(`${base}${path}`, {credentials: 'include', ...options})
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const err: ApiRequestError = new Error(typeof body?.message === 'string' ? body.message : `The analysis service returned an error (${response.status}).`)
    err.status = response.status
    if (typeof body?.details?.code === 'string') err.code = body.details.code
    if (typeof body?.details?.existingUploadId === 'string') err.existingUploadId = body.details.existingUploadId
    throw err
  }
  return response
}

export async function analyze(file: File, period: string, master: boolean, signal: AbortSignal, allowReplace = false): Promise<Report> {
  const data = new FormData()
  data.append('file', file)
  const [year, month] = period.split('-')
  data.append('month', String(Number(month)))
  data.append('year', year)
  data.append('maintainMaster', String(master))
  if (allowReplace) data.append('allowReplace', 'true')
  const report = await (await request('/analysis', {method: 'POST', body: data, signal})).json()
  if (!report || typeof report.id !== 'string' || !Array.isArray(report.records) || !report.records.some((r: Report['records'][number]) => r && Array.isArray(r.employees))) {
    throw new Error('The analysis service returned an unexpected report format. Check the API connection.')
  }
  const hasRequestedPeriod = report.records.some((r: Report['records'][number]) => r?.period === period && Array.isArray(r.employees))
  const resolvedPeriod = hasRequestedPeriod
    ? period
    : (typeof report.period === 'string' && report.records.some((r: Report['records'][number]) => r?.period === report.period)
        ? report.period
        : report.records[report.records.length - 1].period)
  return {...report, period: resolvedPeriod, file: file.name}
}

export async function analyzeBatch(files: File[], year: number, selectedMonths: number[], master: boolean, signal: AbortSignal, allowReplace = false): Promise<Report> {
  const data = new FormData()
  files.forEach(f => data.append('files', f))
  data.append('year', String(year))
  data.append('month', String(selectedMonths[0] ?? 1))
  data.append('months', JSON.stringify(selectedMonths))
  data.append('maintainMaster', String(master))
  if (allowReplace) data.append('allowReplace', 'true')
  const report = await (await request('/analysis/batch', {method: 'POST', body: data, signal})).json()
  if (!report || typeof report.id !== 'string' || !Array.isArray(report.records) || !report.records.some((r: Report['records'][number]) => r && Array.isArray(r.employees))) {
    throw new Error('The analysis service returned an unexpected report format. Check the API connection.')
  }
  return report
}

export async function ask(id: string, question: string): Promise<Answer> {
  const answer = await (await request(`/analysis/${encodeURIComponent(id)}/assistant`, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({question}),
  })).json()
  if (typeof answer?.text !== 'string') throw new Error('The assistant did not return a readable response.')
  return answer
}

export type DeleteUploadResult = {
  success: boolean
  message: string
  deletedUploadId: string
  records: Report['records']
  trends?: Report['trends']
  master?: Report['master']
  dataQuality?: Report['dataQuality']
}

export async function deleteUpload(uploadId: string, reportId?: string): Promise<DeleteUploadResult> {
  const query = reportId ? `?${new URLSearchParams({reportId})}` : ''
  const result = await (await request(`/uploads/${encodeURIComponent(uploadId)}${query}`, {
    method: 'DELETE',
  })).json()
  return result
}

export async function loadSavedHistory(): Promise<Report> {
  const report = await (await request('/master/report')).json()
  if (!report || typeof report.id !== 'string' || !Array.isArray(report.records)) {
    throw new Error('Could not load saved Master Excel history.')
  }
  return report
}

export async function downloadSavedUpload(uploadId: string, fileName: string) {
  const response = await request(`/uploads/${encodeURIComponent(uploadId)}/download`)
  const blob = await response.blob()
  if (!blob.size || blob.type.includes('text/html') || blob.type.includes('application/json')) {
    throw new Error('The service did not return a downloadable Excel file.')
  }
  saveBlob(blob, fileName || 'drivesafe-upload.xlsx')
}

export async function replaceUpload(uploadId: string, file: File): Promise<Report & {message?: string}> {
  const data = new FormData()
  data.append('file', file)
  const result = await (await request(`/uploads/${encodeURIComponent(uploadId)}/replace`, {
    method: 'POST',
    body: data,
  })).json()
  if (!result || typeof result.id !== 'string' || !Array.isArray(result.records)) {
    throw new Error('The analysis service returned an unexpected report format after replacing the file.')
  }
  return result
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export async function downloadReport(report: Report, kind: Download, demo: boolean, period: string) {
  const periodRecords = report.records.find(r => r.period === period)?.employees ?? []
  const filename = `${demo ? 'demo-' : ''}${kind}-${period}.${kind === 'policy-pdf' ? 'pdf' : 'xlsx'}`
  if (!demo) {
    const response = await request(`/analysis/${encodeURIComponent(report.id)}/downloads/${kind}?${new URLSearchParams({period})}`)
    const blob = await response.blob()
    if (!blob.size || blob.type.includes('text/html') || blob.type.includes('application/json')) throw new Error('The service did not return a downloadable report.')
    saveBlob(blob, filename)
    return
  }
  if (kind === 'policy-pdf') {
    const {jsPDF} = await import('jspdf')
    const doc = new jsPDF()
    doc.text('DriveSafe Pro | Demo policy analysis', 16, 20)
    doc.setFontSize(11)
    doc.text(`Fictional test data - ${periodLabel(period)}`, 16, 30)
    periodRecords.forEach((row, index) => doc.text(
      `${row.name}: ${row.violations} violations | ${row.statuses.map(s => statuses[s].label).join(', ')}`, 16, 42 + index * 8,
    ))
    doc.save(filename)
    return
  }
  const {default: writeXlsxFile} = await import('write-excel-file/browser')
  const sets = kind === 'master-excel' ? report.records : [{period, employees: periodRecords}]
  await writeXlsxFile([
    [{value: 'FICTIONAL DEMO DATA', fontWeight: 'bold'}],
    ['Period', 'Employee ID', 'Name', 'Department', 'Vehicle', 'Violations', 'Quarterly', 'Policy status', 'Action'].map(value => ({value, fontWeight: 'bold' as const})),
    ...sets.flatMap(set => set.employees.map(row => [
      ...[set.period, row.id ?? '', row.name, row.department, row.vehicle, row.violations, row.quarterly ?? '', row.statuses.map(s => statuses[s].label).join(', '), row.action].map(value => ({value})),
    ])),
  ], {columns: [15, 16, 22, 18, 15, 14, 14, 38, 36].map(width => ({width}))}).toFile(filename)
}

export function demoReport(period: string, master: boolean): Report {
  const [y, m] = period.split('-').map(Number)
  const previous = [2, 1, 0].map(offset => {
    const month = new Date(Date.UTC(y, m - 1 - offset, 1))
    return month.toISOString().slice(0, 7)
  })
  const fixture: [string, string, number, number, Status[], string][] = [
    ['Alex Morgan', 'Operations', 5, 13, ['third', 'quarterly'], 'Refer for HR policy review'],
    ['Jordan Lee', 'Logistics', 4, 8, ['warning', 'quarterly'], 'Review warning with HR'],
    ['Casey Patel', 'Facilities', 3, 3, ['counselling'], 'Schedule a counselling session'],
    ['Riley Chen', 'Logistics', 2, 4, ['clear'], 'No action required'],
    ['Taylor Reed', 'Operations', 1, 2, ['clear'], 'No action required'],
    ['Jamie Brooks', 'Facilities', 2, 2, ['missing'], 'Verify employee ID'],
    ['Avery Ellis', 'Security', 1, 1, ['clear'], 'No action required'],
    ['Morgan James', 'Security', 3, 3, ['counselling'], 'Schedule a counselling session'],
  ]
  const file = 'drivesafe-demo.xlsx'
  const records = (master ? previous : [period]).map((p, i, periods) => ({
    period: p,
    employees: fixture.map(([name, department, violations, quarterly, flags, action], n) => {
      const counts = n === 0 ? [4, 4, 5] : n === 1 ? [0, 4, 4] : n === 3 ? [1, 1, 2] : n === 4 ? [0, 1, 1] : [0, 0, violations]
      const current = i === periods.length - 1
      const rowFlags: Status[] = current ? (master ? flags : n === 0 || n === 1 ? ['counselling'] : flags) : counts[i] >= 3 ? [n === 0 && i === 1 ? 'warning' : 'counselling'] : ['clear']
      const rowAction = rowFlags.includes('third') ? action : rowFlags.includes('warning') ? 'Review warning with HR' : rowFlags.includes('counselling') ? 'Schedule a counselling session' : rowFlags.includes('missing') ? action : 'No action required'
      return {
        key: `demo-${n + 1}`, id: n === 5 ? null : `DS-${1001 + n}`, name, department, vehicle: `DEMO-${n + 1}`,
        violations: current ? violations : counts[i], quarterly: master ? (current ? quarterly : counts.slice(0, i + 1).reduce((a, b) => a + b, 0)) : null,
        statuses: rowFlags, action: rowAction,
        findings: rowFlags.map(s => `Sample finding: ${statuses[s].label}. ${rowAction}.`),
        history: (master ? previous : [period]).slice(0, i + 1).map((period, j) => ({period, violations: master ? counts[j] : violations})),
      } satisfies Employee
    }).filter(row => row.violations > 0),
  }))
  const now = new Date().toISOString()
  const trends = records.map(r => ({period: r.period, violations: r.employees.reduce((sum, e) => sum + e.violations, 0)}))
  return {id: 'demo', period, file, records, ...(master ? {
    trends,
    master: {status: 'Demo history', updatedAt: now, employees: fixture.length, monthlyRecords: records.reduce((sum, r) => sum + r.employees.length, 0), periods: previous,
      uploads: records.map((r, i) => ({id: `demo-${i}`, file, period: r.period, uploadedAt: now, employees: r.employees.length, violations: trends[i].violations, status: 'Sample only'})),
    },
  } : {})}
}

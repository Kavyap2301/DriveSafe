import {useEffect, useMemo, useRef, useState} from 'react'
import type {FormEvent, ReactNode} from 'react'
import Chart from 'chart.js/auto'
import type {ChartConfiguration} from 'chart.js'
import {ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, ChartNoAxesCombined, Check, ChevronLeft, ChevronRight, CircleAlert, ClipboardCheck, Database, Download as DownloadIcon, Eye, FileSpreadsheet, FileText, RefreshCw, Search, Send, Sparkles, Trash2, TriangleAlert, Users, X} from 'lucide-react'
import {ask, deleteUpload, downloadReport, downloadSavedUpload, periodLabel, replaceUpload, statuses} from './analysis'
import type {Answer, Download, Employee, Report, Status} from './analysis'

const panel = 'min-w-0 rounded-[16px] border border-[#e0e5eb] bg-white shadow-[0_4px_16px_#14243a07]'
const subtle = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-[#d7dfe8] bg-white px-3.5 text-sm font-semibold text-navy transition hover:border-[#a4afbd] hover:bg-[#f4f7fa] disabled:cursor-not-allowed disabled:opacity-55'
const input = 'min-h-11 w-full rounded-lg border border-[#d7dfe8] bg-white px-3 text-sm text-navy placeholder:text-muted'
const title = 'm-0 text-xl font-bold tracking-[-.025em]'
const table = 'table table-hover align-middle mb-0 text-sm [&_td]:p-3 [&_th]:p-3 [&_th]:bg-[#f4f6f9] [&_th]:text-navy [&_td]:text-ink [&_td]:border-line [&_th]:border-line'
const formatNumber = new Intl.NumberFormat().format
const displayDate = (date: string) => {
  const parsed = new Date(date)
  return Number.isNaN(parsed.valueOf()) ? 'Not available' : new Intl.DateTimeFormat(undefined, {dateStyle: 'medium'}).format(parsed)
}
const metricDefs = [
  {label: 'Total Employees', icon: Users, tint: 'bg-[#e9eef5] text-navy'},
  {label: 'Total Violations', icon: ChartNoAxesCombined, tint: 'bg-[#e9eef5] text-navy'},
  {label: 'Counselling Required', icon: ClipboardCheck, tint: statuses.counselling.style},
  {label: 'Warning Cases', icon: TriangleAlert, tint: statuses.warning.style},
  {label: 'Third Consecutive Month Cases', icon: CircleAlert, tint: statuses.third.style},
  {label: 'Quarterly Policy Cases', icon: Check, tint: statuses.quarterly.style},
]
const questions = ['Find employees with 3 or more violations', 'Show violation dates and times', 'Show top 10 offenders', 'Find repeat offenders', 'Compare department-wise violations', 'Show counselling cases', 'Find quarterly violations above 7', 'Find duplicate records', 'Show employees with missing IDs']
const statusKeys = Object.keys(statuses) as Status[]
const columns = [
  ['id', 'Employee ID'], ['name', 'Employee Name'], ['department', 'Department'], ['vehicle', 'Vehicle Number'],
  ['violations', 'Monthly Violations'], ['quarterly', 'Quarterly Total'], ['statuses', 'Policy Status'], ['action', 'Recommended Action'],
] as const
type SortKey = typeof columns[number][0]

function Badge({status}: {status: Status}) {
  const def = statuses[status]
  return def ? <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-semibold ${def.style}`}>{def.label}</span> : null
}

function ChartPanel({label, description, config, entries, wide = false}: {label: string; description: string; config: ChartConfiguration; entries: [string, number, string?][]; wide?: boolean}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const populated = entries.some(([, value]) => value > 0)
  useEffect(() => {
    if (!canvas.current || !populated) return
    const chart = new Chart(canvas.current, config)
    return () => chart.destroy()
  }, [config, populated])
  return <section className={`${panel} p-4 sm:p-5 ${wide ? 'lg:col-span-2' : ''}`}>
    <h3 className="m-0 text-lg font-bold">{label}</h3>
    <p className="mt-1 mb-4 text-sm text-muted">{description}</p>
    {populated ? <div className="relative" style={{height: config.type === 'bar' ? Math.min(480, Math.max(195, entries.length * 28)) : 200}}><canvas ref={canvas} role="img" aria-label={`${label}. Data values are available below.`}/></div> :
      <div className="grid min-h-[130px] place-items-center rounded-lg bg-[#f5f7fa] text-sm text-muted">No violations or cases to chart.</div>}
    {entries.length > 0 && <details className="mt-2 text-sm">
      <summary className="min-h-11 cursor-pointer content-center rounded text-muted">View chart data</summary>
      <ul className="m-0 grid list-none gap-1 p-0 sm:grid-cols-2">
        {entries.map(([name, value, color]) => <li key={name} className="flex items-center justify-between gap-2 rounded-md bg-[#f6f8fa] px-2.5 py-1.5">
          <span className="flex items-center gap-2">{color && <i aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{background: color}}/>}{name}</span><strong>{formatNumber(value)}</strong>
        </li>)}
      </ul>
    </details>}
  </section>
}

function Analytics({rows, trends}: {rows: Employee[]; trends: NonNullable<Report['trends']>}) {
  const graph = useMemo(() => {
    const dept = new Map<string, number>()
    rows.forEach(r => dept.set(r.department || 'Unassigned', (dept.get(r.department || 'Unassigned') || 0) + r.violations))
    const departments = [...dept.entries()].sort((a, b) => b[1] - a[1])
    const policies: [string, number, string][] = statusKeys.map(s => [statuses[s].label, rows.filter(r => r.statuses.includes(s)).length, statuses[s].color])
    const history: [string, number][] = [...trends].sort((a, b) => a.period.localeCompare(b.period)).map(r => [periodLabel(r.period), r.violations])
    const common = {responsive: true, maintainAspectRatio: false, animation: false as const, plugins: {legend: {display: false}}}
    const bar: ChartConfiguration = {
      type: 'bar', data: {labels: departments.map(x => x[0]), datasets: [{label: 'Violations', data: departments.map(x => x[1]), backgroundColor: '#25866b', borderRadius: 5, maxBarThickness: 22}]},
      options: {...common, indexAxis: 'y', scales: {x: {beginAtZero: true, ticks: {precision: 0, color: '#536174'}}, y: {grid: {display: false}, ticks: {color: '#536174', callback(value) {const label = this.getLabelForValue(Number(value)); return label.length > 16 ? `${label.slice(0, 15)}…` : label}}}}},
    }
    const donut: ChartConfiguration = {
      type: 'doughnut', data: {labels: policies.map(x => x[0]), datasets: [{label: 'Cases', data: policies.map(x => x[1]), backgroundColor: policies.map(x => x[2]), borderWidth: 3, borderColor: '#fff'}]},
      options: {...common},
    }
    const line: ChartConfiguration = {
      type: 'line', data: {labels: history.map(x => x[0]), datasets: [{label: 'Violations', data: history.map(x => x[1]), tension: .21, borderColor: '#25866b', backgroundColor: '#25866b', pointRadius: 4}]},
      options: {...common, scales: {y: {beginAtZero: true, ticks: {precision: 0, color: '#536174'}}, x: {ticks: {color: '#536174', maxRotation: 0}}}},
    }
    return {bar, donut, line, departments, policies, history}
  }, [rows, trends])
  return <div className="grid gap-4 lg:grid-cols-2">
    <ChartPanel label="Department-Wise Violations" description="Total violations by department in the current view." config={graph.bar} entries={graph.departments}/>
    <ChartPanel label="Policy Status Distribution" description="Employees can appear in more than one policy category." config={graph.donut} entries={graph.policies}/>
    {graph.history.length > 1 && <ChartPanel wide label="Monthly Violation Trends" description="Total recorded violations across available historical months, independent of employee filters." config={graph.line} entries={graph.history}/>}
  </div>
}

function Detail({employee, close}: {employee: Employee; close: () => void}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog?.showModal()
    return () => { dialog?.close(); trigger?.focus() }
  }, [])
  const info: [string, string | number][] = [
    ['Employee ID', employee.id || 'Missing'],
    ['Department', employee.department || 'Unassigned'],
    ['Vehicle number', employee.vehicle || 'Not provided'],
    ['Monthly violations', employee.violations],
    ['Quarterly total', employee.quarterly ?? 'Not available'],
    ...(employee.highestSpeed != null ? [['Highest speed', `${employee.highestSpeed} km/h${employee.speedLimit != null ? ` (limit ${employee.speedLimit})` : ''}`] as [string, string]] : []),
  ]
  const events = (employee.events ?? []).filter(ev => ev.date || ev.time || ev.recordedSpeed != null || ev.location || ev.vehicleNumber)
  const hasDateTime = events.some(ev => ev.date || ev.time)
  return <dialog ref={ref} aria-labelledby="employee-title" onCancel={e => { e.preventDefault(); close() }} onClick={e => { if (e.target === e.currentTarget) close() }}
    className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-full max-w-[540px] border-0 bg-white p-0 text-navy shadow-2xl backdrop:bg-[#14243a80]">
    <div className="min-h-full p-5 sm:p-7">
      <div className="flex items-start justify-between gap-2 border-b border-line pb-4">
        <div><p className="mb-1 text-sm font-semibold text-bronze">Employee details</p><h2 id="employee-title" className="m-0 text-2xl font-bold">{employee.name}</h2></div>
        <button autoFocus type="button" onClick={close} aria-label="Close employee details" className={`${subtle} size-11 shrink-0 p-0`}><X size={18}/></button>
      </div>
      <dl className="grid grid-cols-2 gap-3 py-4 text-sm">{info.map(([label, value]) => <div key={label} className="rounded-lg bg-[#f5f7fa] p-3"><dt className="text-muted">{label}</dt><dd className="m-0 mt-1 font-semibold">{value}</dd></div>)}</dl>
      <h3 className="text-lg font-bold">Policy findings</h3>
      <div className="flex flex-wrap gap-1.5">{employee.statuses.map(s => <Badge key={s} status={s}/>)}</div>
      {employee.findings.length > 0 ? <ul className="my-3 list-disc space-y-1 pl-5 text-sm text-muted">{employee.findings.map((finding, i) => <li key={i}>{finding}</li>)}</ul> : <p className="mt-3 text-sm text-muted">No policy reasoning was provided for this record.</p>}
      <h3 className="mt-5 text-lg font-bold">Recommended HR action</h3>
      <p className="rounded-lg bg-[#f6f1e7] p-3 text-sm">{employee.action || 'Not provided'}</p>
      {events.length > 0 && <>
        <h3 className="mt-5 text-lg font-bold">{hasDateTime ? 'Violation dates, times & details' : 'Violation details'}</h3>
        <div className="table-responsive rounded-lg border border-line" tabIndex={0} role="region" aria-label="Violation events">
          <table className="table table-sm mb-0 text-xs [&_td]:px-2.5 [&_td]:py-2 [&_th]:bg-[#f4f6f9] [&_th]:px-2.5 [&_th]:py-2 [&_th]:text-navy">
            <thead><tr>{hasDateTime && <th scope="col">Date</th>}{hasDateTime && <th scope="col">Time</th>}<th scope="col">Vehicle</th><th scope="col">Speed</th><th scope="col">Location / Info</th></tr></thead>
            <tbody>{events.map((ev, idx) => <tr key={idx}>
              {hasDateTime && <td className="whitespace-nowrap font-semibold">{ev.date || '—'}</td>}
              {hasDateTime && <td className="whitespace-nowrap">{ev.time || '—'}</td>}
              <td className="whitespace-nowrap">{ev.vehicleNumber || '—'}</td>
              <td className="whitespace-nowrap">{ev.recordedSpeed != null ? `${ev.recordedSpeed}${ev.speedLimit != null ? ` / ${ev.speedLimit}` : ''} km/h` : '—'}</td>
              <td>{[ev.location, ev.campus, ev.eventType, ev.contact].filter(Boolean).join(' · ') || (ev.violationCount > 1 ? `${ev.violationCount} violations` : '—')}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {events[0]?.email && <p className="mt-2 mb-0 text-xs text-muted">Email: <strong className="text-navy">{events[0].email}</strong></p>}
      </>}
      <h3 className="mt-5 text-lg font-bold">Monthly violation history</h3>
      {employee.history.length ? <ul className="list-none divide-y divide-line p-0 text-sm">{employee.history.map(h => <li key={h.period} className="flex justify-between gap-2 py-2.5"><span>{periodLabel(h.period)}</span><strong>{h.violations}</strong></li>)}</ul> : <p className="text-sm text-muted">No monthly history is available.</p>}
    </div>
  </dialog>
}

function Assistant({report, demo}: {report: Report; demo: boolean}) {
  const [question, setQuestion] = useState('')
  const [messages, setMessages] = useState<{q: string; a?: Answer; error?: string}[]>([])
  const [busy, setBusy] = useState(false)
  const prompt = useRef<HTMLInputElement>(null)
  async function send(event: FormEvent) {
    event.preventDefault()
    const q = question.trim()
    if (!q || busy) return
    setMessages(old => [...old, {q}]); setQuestion(''); setBusy(true)
    try {
      if (demo) throw new Error('AI responses require the live analysis endpoint. Demo mode does not generate answers.')
      const a = await ask(report.id, q)
      setMessages(old => [...old.slice(0, -1), {q, a}])
    } catch (e) {
      setMessages(old => [...old.slice(0, -1), {q, error: e instanceof Error ? e.message : 'The assistant is unavailable.'}])
    } finally {
      setBusy(false)
    }
  }
  return <section id="assistant" aria-labelledby="assistant-title" className={`${panel} scroll-mt-5 p-4 sm:p-6`}>
    <div className="flex items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#f4eee2] text-bronze"><Sparkles size={19} aria-hidden="true"/></span>
      <div><h2 id="assistant-title" className={title}>Ask DriveSafe AI</h2><p className="m-0 mt-1 text-sm text-muted">Ask questions about your uploaded speed violation data.</p></div>
    </div>
    {demo && <p className="mt-4 mb-0 text-sm text-bronze">Demo preview only. Answers require a live connection.</p>}
    <div className="mt-4 flex flex-wrap gap-2">{questions.map(q => <button key={q} type="button" onClick={() => { setQuestion(`${q}.`); prompt.current?.focus() }} className={`${subtle} text-left`}>{q}</button>)}</div>
    <div role="log" aria-label="Assistant conversation" className="mt-4 grid gap-3">
      {messages.map(({q, a, error}, i) => <div key={i} className="grid min-w-0 gap-2 text-sm">
        <p className="m-0 justify-self-end rounded-xl bg-navy p-3 break-all text-white"><strong>You: </strong>{q}</p>
        {(a || error) && <div className="min-w-0 rounded-xl bg-[#f4f6f9] p-3">
          <p className="m-0 whitespace-pre-wrap wrap-anywhere">{a?.text || error}</p>
          {a?.table && <div className="table-responsive mt-3" tabIndex={0} role="region" aria-label="Assistant results table"><table className={table}><thead><tr>{a.table.columns.map((c, j) => <th scope="col" key={j}>{c}</th>)}</tr></thead>
            <tbody>{a.table.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody></table></div>}
        </div>}
      </div>)}
      {busy && <p className="m-0 text-sm text-muted">Waiting for the assistant…</p>}
    </div>
    <form onSubmit={send} className="mt-4 flex flex-col gap-2 sm:flex-row"><input ref={prompt} aria-label="Question for DriveSafe AI" className={input} value={question} maxLength={2000} onChange={e => setQuestion(e.target.value)} placeholder="Ask about your violation data…"/>
      <button type="submit" disabled={!question.trim() || busy} className="flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-navy px-4 text-sm font-semibold text-white hover:bg-[#243b55] disabled:opacity-60"><Send size={16} aria-hidden="true"/>Send</button>
    </form>
  </section>
}

export default function Results({report: initialReport, demo, masterMode, onReset}: {report: Report; demo: boolean; masterMode: boolean; onReset: () => void}) {
  const [report, setReport] = useState<Report>(initialReport)
  const [period, setPeriod] = useState(initialReport.period)
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState('')
  const [policy, setPolicy] = useState<Status | ''>('')
  const [sort, setSort] = useState<{key: SortKey; asc: boolean}>({key: 'violations', asc: false})
  const [page, setPage] = useState(1)
  const [employee, setEmployee] = useState<Employee | null>(null)
  const [history, setHistory] = useState(false)
  const [toast, setToast] = useState('')
  const [error, setError] = useState('')
  const [downloading, setDownloading] = useState<Download | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [replacingId, setReplacingId] = useState<string | null>(null)
  const [downloadingUploadId, setDownloadingUploadId] = useState<string | null>(null)
  const replaceInput = useRef<HTMLInputElement>(null)
  const replaceTarget = useRef<{id: string; file: string; period: string} | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { setReport(initialReport); setPeriod(initialReport.period) }, [initialReport])
  useEffect(() => { heading.current?.focus() }, [])
  const records = useMemo(() => masterMode ? report.records : report.records.filter(r => r.period === report.period), [report, masterMode])
  const rows = records.find(r => r.period === period)?.employees ?? []
  const departments = [...new Set(rows.map(r => r.department).filter(Boolean))].sort()
  const filtered = useMemo(() => rows.filter(row => {
    const q = search.trim().toLowerCase()
    return (!q || row.name.toLowerCase().includes(q) || row.id?.toLowerCase().includes(q)) &&
      (!department || row.department === department) && (!policy || row.statuses.includes(policy))
  }), [rows, search, department, policy])
  const sorted = useMemo(() => [...filtered].sort((a, b) => {
    const av = a[sort.key], bv = b[sort.key]
    if (av == null || bv == null) return av == null ? (bv == null ? 0 : 1) : -1
    const diff = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), undefined, {numeric: true})
    return sort.asc ? diff : -diff
  }), [filtered, sort])
  const count = (s: Status) => filtered.filter(r => r.statuses.includes(s)).length
  const stats = [new Set(filtered.map(r => r.id || r.key)).size, filtered.reduce((sum, e) => sum + e.violations, 0), count('counselling'), count('warning'), count('third'), count('quarterly')]
  const pageSize = 6
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const pageIndex = Math.min(page, pages)
  const pageRows = sorted.slice((pageIndex - 1) * pageSize, pageIndex * pageSize)
  const trends = useMemo(() => masterMode ? (report.trends ?? []) : [], [report, masterMode])
  const nav = [['analysis', 'Analysis'], ['employees', 'Employee Records'], ['assistant', 'AI Assistant'], ...(masterMode ? [['history', 'Upload History']] : [])]
  const master = masterMode ? report.master : undefined

  function pickPeriod(value: string) {
    setPeriod(value); setDepartment(''); setPage(1)
  }
  function sortBy(key: SortKey) {
    setSort(old => ({key, asc: old.key === key ? !old.asc : true})); setPage(1)
  }
  async function download(kind: Download) {
    if (downloading) return
    setToast(''); setError(''); setDownloading(kind)
    try {
      await downloadReport(report, kind, demo, period)
      setToast('Download started.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not download the report.') }
    finally { setDownloading(null) }
  }
  async function removeUpload(uploadId: string, fileName: string, uploadPeriod: string) {
    if (removingId) return
    if (!window.confirm(`Remove saved file "${fileName}" (${periodLabel(uploadPeriod)}) and recalculate analytics?`)) return
    setToast(''); setError(''); setRemovingId(uploadId)
    try {
      if (demo) {
        const nextUploads = (report.master?.uploads ?? []).filter(u => u.id !== uploadId)
        const remainingPeriods = new Set(nextUploads.map(u => u.period))
        const nextRecords = report.records.filter(r => remainingPeriods.has(r.period))
        const nextTrends = (report.trends ?? []).filter(t => remainingPeriods.has(t.period))
        setReport(old => ({
          ...old,
          records: nextRecords,
          trends: nextTrends,
          master: old.master ? {
            ...old.master,
            uploads: nextUploads,
            periods: [...remainingPeriods].sort(),
            monthlyRecords: nextRecords.reduce((s, r) => s + r.employees.length, 0),
          } : undefined,
        }))
        if (!nextRecords.some(r => r.period === period) && nextRecords.length) {
          setPeriod(nextRecords[nextRecords.length - 1].period)
        }
        setToast(`Removed "${fileName}" from demo history.`)
        return
      }
      const updated = await deleteUpload(uploadId, report.id)
      setReport(old => ({
        ...old,
        records: updated.records,
        trends: updated.trends ?? old.trends,
        master: updated.master ?? old.master,
        dataQuality: updated.dataQuality ?? old.dataQuality,
      }))
      if (!updated.records.some(r => r.period === period)) {
        if (updated.records.length) setPeriod(updated.records[updated.records.length - 1].period)
      }
      setToast(updated.message || `Removed "${fileName}" and recalculated analytics.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not remove the uploaded file.')
    } finally {
      setRemovingId(null)
    }
  }
  async function downloadUploadFile(uploadId: string, fileName: string) {
    if (downloadingUploadId) return
    setToast(''); setError(''); setDownloadingUploadId(uploadId)
    try {
      if (demo) {
        setToast('Original file download is available in live mode only.')
        return
      }
      await downloadSavedUpload(uploadId, fileName)
      setToast(`Downloading "${fileName}".`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not download the saved file.')
    } finally {
      setDownloadingUploadId(null)
    }
  }
  function triggerReplaceUpload(uploadId: string, fileName: string, uploadPeriod: string) {
    if (replacingId) return
    if (demo) {
      setError('Replacing uploaded files is available in live mode only.')
      return
    }
    replaceTarget.current = {id: uploadId, file: fileName, period: uploadPeriod}
    replaceInput.current?.click()
  }
  async function handleReplaceSelected(file: File | undefined) {
    const target = replaceTarget.current
    replaceTarget.current = null
    if (!file || !target) return
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setError('Choose a valid Excel workbook ending in .xlsx or .xls.')
      return
    }
    if (!window.confirm(`Replace "${target.file}" (${periodLabel(target.period)}) with "${file.name}" and recalculate all analytics?`)) return
    setToast(''); setError(''); setReplacingId(target.id)
    try {
      const updated = await replaceUpload(target.id, file)
      setReport(updated)
      setPeriod(updated.period)
      setToast(updated.message || `Replaced "${target.file}" with "${file.name}".`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not replace the uploaded file.')
    } finally {
      setReplacingId(null)
    }
  }
  function downloadButton(kind: Download, label: ReactNode) {
    return <button type="button" disabled={downloading !== null} className={subtle} onClick={() => void download(kind)}><DownloadIcon size={16} aria-hidden="true"/>{downloading === kind ? 'Preparing download…' : label}</button>
  }

  return <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-5 px-4 py-6 sm:px-8 lg:px-[60px]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav aria-label="Report navigation" className="flex flex-wrap items-center gap-1">{nav.map(([id, label]) => <a key={id} href={`#${id}`} onClick={() => { if (id === 'history') setHistory(true) }} className="flex min-h-11 items-center rounded-lg px-3 text-sm font-semibold text-navy no-underline hover:bg-[#ebe6d9]">{label}</a>)}</nav>
      <button onClick={onReset} type="button" className={subtle}><ArrowLeft size={16} aria-hidden="true"/>New upload</button>
    </div>
    {demo && <div role="note" className="rounded-lg border border-[#e3d7bf] bg-[#f4eee2] px-4 py-3 text-sm text-bronze"><strong>Demo mode:</strong> This report contains fictional test data, not company findings.</div>}
    <section id="analysis" aria-labelledby="analysis-title" className="scroll-mt-5 space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="mb-1 text-sm font-bold tracking-wide text-bronze">MONTHLY COMPLIANCE REPORT</p>
          <h1 ref={heading} tabIndex={-1} id="analysis-title" className="m-0 text-3xl font-[800] tracking-[-.045em] outline-none sm:text-[38px]">Speed Violation Analysis</h1>
          <p className="mt-2 mb-0 text-sm wrap-anywhere text-muted">{periodLabel(report.period)} · {report.file}</p>
          {period !== report.period && <p className="mt-1 mb-0 text-sm font-semibold text-bronze">Viewing records for {periodLabel(period)}</p>}
        </div>
        <div role="status" className="flex items-center gap-2 rounded-full bg-[#e5f3ea] px-3 py-1.5 text-xs font-semibold text-[#155f49]"><Check size={14} aria-hidden="true"/>Analysis complete</div>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        {metricDefs.map(({label, icon: Icon, tint}, i) => <div key={label} className={`${panel} p-3.5`}>
          <span className={`mb-2 grid size-9 place-items-center rounded-lg ${tint}`}><Icon size={17} aria-hidden="true"/></span><strong className="block text-2xl tracking-tight">{formatNumber(stats[i])}</strong><span className="text-sm font-medium text-muted">{label}</span>
        </div>)}
      </div>
      {report.dataQuality && <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border border-line bg-[#f8fafb] px-4 py-2.5 text-sm text-muted">
        <strong className="text-navy">Data quality:</strong>
        <span>Missing IDs / Owner (auto-removed): <strong className="text-navy">{formatNumber(report.dataQuality.missingIdCount ?? 0)}</strong></span>
        <span>Duplicates removed: <strong className="text-navy">{formatNumber(report.dataQuality.duplicateRowCount ?? 0)}</strong></span>
        <span>Invalid rows: <strong className="text-navy">{formatNumber(report.dataQuality.invalidRowCount ?? 0)}</strong></span>
        <span>Empty rows skipped: <strong className="text-navy">{formatNumber(report.dataQuality.emptyRowsRemoved ?? 0)}</strong></span>
        {Boolean(report.dataQuality.summaryRowsSkipped) && <span>Total/summary rows skipped: <strong className="text-navy">{formatNumber(report.dataQuality.summaryRowsSkipped ?? 0)}</strong></span>}
      </div>}
      <Analytics rows={filtered} trends={trends}/>
    </section>
    <section id="employees" aria-labelledby="employees-title" className={`${panel} scroll-mt-5 overflow-hidden`}>
      <div className="space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 id="employees-title" className={title}>Employee Records</h2><p className="mt-1 mb-0 text-sm text-muted">Search and review employee-level policy findings. Excel exports include the full selected month.</p></div>{downloadButton('highlighted-excel', 'Download Excel')}</div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <label className="grid gap-1 text-sm font-semibold">Search employees<span className="relative"><Search size={17} className="pointer-events-none absolute top-3.5 left-3 text-muted"/><input type="search" value={search} onChange={e => { setSearch(e.target.value); setPage(1) }} placeholder="Name or employee ID" className={`${input} pl-9`}/></span></label>
          <label className="grid gap-1 text-sm font-semibold">Department<select className={input} value={department} onChange={e => { setDepartment(e.target.value); setPage(1) }}><option value="">All departments</option>{departments.map(d => <option key={d}>{d}</option>)}</select></label>
          <label className="grid gap-1 text-sm font-semibold">Month<select className={input} value={period} onChange={e => pickPeriod(e.target.value)}>{[...records].sort((a, b) => b.period.localeCompare(a.period)).map(r => <option key={r.period} value={r.period}>{periodLabel(r.period)}</option>)}</select></label>
          <label className="grid gap-1 text-sm font-semibold">Policy status<select className={input} value={policy} onChange={e => { setPolicy(e.target.value as Status | ''); setPage(1) }}><option value="">All statuses</option>{statusKeys.map(s => <option key={s} value={s}>{statuses[s].label}</option>)}</select></label>
        </div>
        <div className="flex flex-wrap items-center gap-1.5"><span className="mr-1 text-sm font-semibold">Policy legend</span>{statusKeys.map(s => <Badge status={s} key={s}/>)}</div>
      </div>
      <div className="table-responsive border-y border-line" tabIndex={0} role="region" aria-label="Scrollable employee analysis table">
        <table className={`${table} min-w-[1110px]`}>
          <thead><tr>{columns.map(([key, label]) => {
            const Icon = sort.key !== key ? ArrowUpDown : sort.asc ? ArrowUp : ArrowDown
            return <th key={key} scope="col" aria-sort={sort.key === key ? sort.asc ? 'ascending' : 'descending' : undefined}><button type="button" onClick={() => sortBy(key)} className="flex min-h-11 items-center gap-1.5 rounded-md text-left"><span>{label}</span><Icon size={13} className="shrink-0 text-muted" aria-hidden="true"/></button></th>
          })}<th scope="col">View Details</th></tr></thead>
          <tbody>{pageRows.length === 0 ? <tr><td colSpan={9} className="text-center">No employees match the current view.</td></tr> : pageRows.map(r => <tr key={r.key}>
            <td className="whitespace-nowrap">{r.id || 'Missing'}</td><td className="font-semibold">{r.name}</td><td>{r.department || 'Unassigned'}</td><td>{r.vehicle || '—'}</td><td>{r.violations}</td><td>{r.quarterly ?? '—'}</td>
            <td><div className="flex min-w-[122px] flex-wrap gap-1">{r.statuses.map(s => <Badge key={s} status={s}/>)}</div></td>
            <td>{r.action || '—'}</td><td><button type="button" onClick={() => setEmployee(r)} aria-label={`View details for ${r.name}`} className={`${subtle} size-11 p-0`}><Eye size={17}/></button></td>
          </tr>)}</tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm sm:px-6">
        <p className="m-0 text-muted" role="status">{sorted.length ? `Showing ${(pageIndex - 1) * pageSize + 1}–${Math.min(pageIndex * pageSize, sorted.length)} of ${sorted.length} employees` : '0 employees'}</p>
        <div className="flex items-center gap-2"><button aria-label="Previous page" type="button" disabled={pageIndex <= 1} onClick={() => setPage(pageIndex - 1)} className={`${subtle} size-11 p-0`}><ChevronLeft size={17}/></button><span>Page {pageIndex} of {pages}</span><button aria-label="Next page" type="button" disabled={pageIndex >= pages} onClick={() => setPage(pageIndex + 1)} className={`${subtle} size-11 p-0`}><ChevronRight size={17}/></button></div>
      </div>
    </section>
    {employee && <Detail employee={employee} close={() => setEmployee(null)}/>}
    <Assistant report={report} demo={demo}/>
    {masterMode && <section id="history" aria-labelledby="history-title" className={`${panel} scroll-mt-5 space-y-4 p-4 sm:p-6`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-[#f4eee2] text-bronze"><Database size={19}/></span><div><h2 id="history-title" className={title}>Master Excel</h2><p className="m-0 mt-1 text-sm text-muted">Historical workbook and monthly upload activity.</p></div></div>
        {master && <div className="flex flex-wrap gap-2">{downloadButton('master-excel', 'Download Master Excel')}<button type="button" className={subtle} aria-expanded={history} aria-controls="upload-history" onClick={() => setHistory(v => !v)}>{history ? 'Hide upload history' : 'View upload history'}</button></div>}
      </div>
      {master ? <>
        <dl className="m-0 grid grid-cols-2 gap-2 text-sm lg:grid-cols-4">{[['Status', master.status], ['Last updated', displayDate(master.updatedAt)], ['Total employees', formatNumber(master.employees)], ['Monthly records', formatNumber(master.monthlyRecords)]].map(([label, value]) => <div key={label} className="rounded-lg bg-[#f4f6f9] p-3"><dt className="text-muted">{label}</dt><dd className="m-0 mt-1 font-bold">{value}</dd></div>)}</dl>
        <p className="m-0 text-sm"><strong>Available months:</strong> {master.periods.length ? master.periods.map(periodLabel).join(' · ') : 'None returned'}</p>
        <div id="upload-history" hidden={!history}>
          <h3 className="text-lg font-bold">Upload history</h3>
          <input ref={replaceInput} type="file" accept=".xlsx,.xls" hidden aria-label="Replacement Excel workbook" onChange={e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; void handleReplaceSelected(f) }}/>
          <div className="table-responsive" tabIndex={0} role="region" aria-label="Scrollable upload history table">
            <table className={`${table} min-w-[960px]`}><thead><tr>{['File Name', 'Month', 'Upload Date', 'Employees', 'Total Violations', 'Status', 'Action'].map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
              <tbody>{master.uploads.length ? master.uploads.map(u => <tr key={u.id}><td>{u.file}</td><td>{periodLabel(u.period)}</td><td>{displayDate(u.uploadedAt)}</td><td>{u.employees}</td><td>{u.violations}</td><td>{u.status}</td>
                <td><div className="flex flex-wrap items-center gap-1.5">
                  {records.some(r => r.period === u.period) ? <a href="#employees" onClick={() => { pickPeriod(u.period); setPolicy(''); setSearch('') }} className={`${subtle} no-underline`}>View records<ArrowRight size={14} aria-hidden="true"/></a> : <span>Records unavailable</span>}
                  <button type="button" disabled={downloadingUploadId !== null} onClick={() => void downloadUploadFile(u.id, u.file)} aria-label={`Download ${u.file}`} className={subtle}>
                    <DownloadIcon size={14} aria-hidden="true"/>{downloadingUploadId === u.id ? 'Downloading…' : 'Download'}
                  </button>
                  <button type="button" disabled={replacingId !== null || removingId !== null} onClick={() => triggerReplaceUpload(u.id, u.file, u.period)} aria-label={`Replace ${u.file} (${periodLabel(u.period)})`} className={`${subtle} border-[#d5c3a1] text-bronze hover:border-[#ae8950] hover:bg-[#fbf7ee]`}>
                    <RefreshCw size={14} aria-hidden="true"/>{replacingId === u.id ? 'Replacing…' : 'Replace'}
                  </button>
                  <button type="button" disabled={removingId !== null || replacingId !== null} onClick={() => void removeUpload(u.id, u.file, u.period)} aria-label={`Remove ${u.file} (${periodLabel(u.period)})`} className={`${subtle} border-[#e5b5ba] text-[#852d39] hover:border-[#c97e86] hover:bg-[#fdf0f1]`}>
                    <Trash2 size={14} aria-hidden="true"/>{removingId === u.id ? 'Removing…' : 'Remove'}
                  </button>
                </div></td>
              </tr>) : <tr><td colSpan={7}>No upload history was returned.</td></tr>}</tbody>
            </table>
          </div>
        </div>
      </> : <p className="m-0 rounded-lg bg-[#f4f6f9] p-3 text-sm text-muted">The analysis service did not return Master Excel information.</p>}
    </section>}
    <section className={`${panel} p-4 sm:p-6`} aria-labelledby="downloads-title">
      <div className="flex items-center gap-3"><span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#e9eef5] text-navy"><FileText size={19}/></span><div><h2 id="downloads-title" className={title}>Downloads &amp; Reports</h2><p className="mt-1 mb-0 text-sm text-muted">Export analysis files for {periodLabel(period)}.</p></div></div>
      <div className="mt-4 flex flex-wrap gap-2">{downloadButton('highlighted-excel', <><FileSpreadsheet size={15} aria-hidden="true"/>Download Highlighted Excel</>)}{downloadButton('policy-pdf', 'Download Policy Analysis PDF')}{master && downloadButton('master-excel', 'Download Updated Master Excel')}</div>
    </section>
    {(toast || error) && <div role={error ? 'alert' : 'status'} className={`fixed right-4 bottom-5 z-20 flex max-w-[min(90vw,480px)] items-center gap-3 rounded-xl border p-3 pl-4 text-sm font-semibold shadow-lg ${error ? 'border-[#e5b5ba] bg-[#fdf0f1] text-[#852d39]' : 'border-[#c7e4d8] bg-[#eef9f3] text-[#155f49]'}`}>
      {toast || error}<button type="button" className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-black/5" aria-label="Dismiss notification" onClick={() => { setToast(''); setError('') }}><X size={17}/></button>
    </div>}
  </main>
}

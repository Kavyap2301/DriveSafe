import {lazy, Suspense, useEffect, useRef, useState} from 'react'
import type {FormEvent, ReactNode} from 'react'
import {ArrowRight, CalendarDays, Check, ChevronDown, Database, FileSearch, FileSpreadsheet, FlaskConical, LockKeyhole, ShieldCheck, Sparkles, Upload, UserRound, X} from 'lucide-react'
import {analyze, analyzeBatch, demoReport, liveAvailable, loadSavedHistory, months, periodLabel} from './analysis'
import type {ApiRequestError, Report} from './analysis'

const Results = lazy(() => import('./Results'))
const stages = ['Reading Excel file', 'Validating employee records', 'Calculating employee-wise violations', 'Checking monthly and quarterly policy', 'Generating analysis report']
const sampleWorkbook = 'drivesafe-demo.xlsx'

function BrandMark() {
  return <svg width="28" height="31" viewBox="0 0 28 31" fill="none" aria-hidden="true">
    <path d="M14 2 25 6v8c0 7-4.4 11.3-11 15C7.4 25.3 3 21 3 14V6l11-4Z" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
    <path d="m8.5 20.5 3-11h5l3 11M14 10.8v2.2m0 2.4v2.4m0 2.4v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

function ExcelArt() {
  return <div className="grid size-[62px] place-items-center rounded-[17px] bg-[#e6f2eb] text-[#22745a]" aria-hidden="true">
    <svg width="34" height="38" viewBox="0 0 34 38" fill="none">
      <path d="M9 3.5h11l7 7v20.8a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3V6.5a3 3 0 0 1 3-3Z" fill="#f9fffb" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/>
      <path d="M20 3.7v5a2 2 0 0 0 2 2h5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/>
      <rect x="10.5" y="16" width="12" height="12" rx="1.3" fill="#d8eee2" stroke="currentColor" strokeWidth="1.35"/>
      <path d="M10.5 22h12m-6-6v12" stroke="currentColor" strokeWidth="1.25"/>
    </svg>
  </div>
}

function Header() {
  const [open, setOpen] = useState(false)
  const profile = useRef<HTMLButtonElement>(null)
  return <header className="border-b border-[#2b394e] bg-navy text-white">
    <div className="mx-auto flex min-h-[76px] max-w-[1440px] items-center justify-between gap-3 px-4 sm:px-10 lg:px-[60px]">
      <div className="flex min-w-0 items-center gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-[12px] border border-[#6f614c] bg-[#273345] text-gold"><BrandMark/></div>
        <div className="min-w-0">
          <div className="text-[21px] leading-[1.15] font-[750] tracking-[-.035em]">DriveSafe <span className="text-[#e3c789]">Pro</span></div>
          <div className="mt-1 hidden text-sm leading-tight text-[#c6d0dd] sm:block">Employee Traffic Safety &amp; Compliance</div>
        </div>
      </div>
      <div className="relative" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }} onKeyDown={e => { if (e.key === 'Escape') { setOpen(false); profile.current?.focus() } }}>
        <button ref={profile} type="button" aria-label="Safety Team workspace information" aria-expanded={open} aria-controls="workspace-info" onClick={() => setOpen(v => !v)} className="flex min-h-11 items-center gap-2.5 rounded-lg px-1.5 text-left transition hover:bg-white/10 sm:px-2.5">
          <span className="grid size-9 place-items-center rounded-full border border-[#685e50] bg-[#303949] text-[#efd39c]"><UserRound size={16} aria-hidden="true"/></span>
          <span className="hidden lg:block"><span className="block text-sm font-semibold">Safety Team</span><span className="block text-sm text-[#c6d0dd]">Compliance workspace</span></span>
          <ChevronDown size={15} className="text-[#c6d0dd]" aria-hidden="true"/>
        </button>
        <div id="workspace-info" hidden={!open} className="absolute right-0 z-10 mt-2 w-64 rounded-xl border border-line bg-white p-4 text-sm text-muted shadow-lg">
          <strong className="mb-1 block text-navy">Safety Team workspace</strong>
          {liveAvailable ? 'Account access is managed by your organization’s existing service.' : 'No live service or account is connected to this preview.'}
        </div>
      </div>
    </div>
  </header>
}

function StepTitle({number, children, aside}: {number: string; children: ReactNode; aside?: ReactNode}) {
  return <div className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 gap-y-1">
    <h2 className="m-0 flex items-center gap-2.5 text-[15px] font-bold tracking-[-.01em]"><span className="grid size-7 place-items-center rounded-lg bg-[#f4eee2] text-xs font-bold text-bronze">{number}</span>{children}</h2>
    {aside}
  </div>
}

const field = 'h-11 w-full appearance-none rounded-lg border border-[#d8dfe7] bg-white px-3.5 pr-9 text-sm font-medium text-navy transition hover:border-[#93a1b0]'
const primary = 'flex min-h-[49px] w-full items-center justify-center gap-2.5 rounded-lg border border-[#263a54] bg-navy px-4 text-sm font-bold text-white shadow-[0_2px_3px_#14243a1a] transition hover:bg-[#233a57] disabled:cursor-not-allowed disabled:opacity-65'

export default function App() {
  const today = new Date()
  const [month, setMonth] = useState(today.getMonth() + 1)
  const [selectedMonths, setSelectedMonths] = useState<number[]>([today.getMonth() + 1])
  const [multiMonth, setMultiMonth] = useState(false)
  const [year, setYear] = useState(today.getFullYear())
  const [master, setMaster] = useState(false)
  const [demo, setDemo] = useState(false)
  const [files, setFiles] = useState<File[]>([])
  const file = files[0] ?? null
  const [drag, setDrag] = useState(false)
  const [error, setError] = useState('')
  const [duplicateConflict, setDuplicateConflict] = useState(false)
  const [stage, setStage] = useState<number | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [loadingHistory, setLoadingHistory] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const abort = useRef<AbortController | null>(null)
  const dragDepth = useRef(0)
  const period = `${year}-${String(month).padStart(2, '0')}`
  const busy = stage !== null

  useEffect(() => {
    if (!busy || !demo) return
    const interval = window.setInterval(() => setStage(old => old === null ? null : Math.min(old + 1, stages.length - 1)), 620)
    return () => window.clearInterval(interval)
  }, [busy, demo])

  useEffect(() => {
    if (busy) heading.current?.focus()
  }, [busy])

  async function selectFile(fileList: FileList | null) {
    if (!fileList?.length) return
    const incoming = Array.from(fileList)
    if (incoming.length > 12 || files.length + incoming.length > 12) {
      setError('You can attach up to 12 Excel workbooks at once.')
      return
    }
    const snapshots: File[] = []
    for (const next of incoming) {
      if (!/\.(xlsx|xls)$/i.test(next.name)) { setError('Choose Excel workbooks ending in .xlsx or .xls.'); return }
      if (!next.size) { setError(`"${next.name}" is empty. Choose a different file.`); return }
      try {
        // Read bytes into memory immediately so Excel/OneDrive locks or updates never cause ERR_UPLOAD_FILE_CHANGED
        const bytes = await next.arrayBuffer()
        snapshots.push(new File([bytes], next.name, {type: next.type || 'application/octet-stream', lastModified: next.lastModified}))
      } catch {
        setError(`Could not read "${next.name}". If it is open in Excel or syncing in OneDrive, save/close it and select it again.`)
        return
      }
    }
    setError('')
    setDuplicateConflict(false)
    setFiles(prev => {
      const existingKeys = new Set(prev.map(f => `${f.name}:${f.size}:${f.lastModified}`))
      const uniqueNew = snapshots.filter(f => !existingKeys.has(`${f.name}:${f.size}:${f.lastModified}`))
      return [...prev, ...uniqueNew]
    })
  }

  function removeFileAt(index: number) {
    setFiles(prev => prev.filter((_, i) => i !== index))
    setError('')
    setDuplicateConflict(false)
  }

  function toggleMonth(m: number) {
    setDuplicateConflict(false)
    setError('')
    setSelectedMonths(prev => {
      if (prev.includes(m)) {
        return prev.length === 1 ? prev : prev.filter(x => x !== m)
      }
      return [...prev, m].sort((a, b) => a - b)
    })
  }

  function applyMonthPreset(list: number[]) {
    setDuplicateConflict(false)
    setError('')
    setSelectedMonths([...list].sort((a, b) => a - b))
    setMonth(list[0])
    setMultiMonth(list.length > 1)
  }

  function changeMode(next: boolean) {
    setDemo(next); setFiles([]); setReport(null); setError(''); setDuplicateConflict(false)
    window.scrollTo({top: 0})
    window.requestAnimationFrame(() => heading.current?.focus())
  }

  async function runSubmit(allowReplace = false) {
    if (busy) return
    if (!demo && files.length === 0) {
      setError('Select one or more Excel workbooks before starting the analysis.')
      document.getElementById('browse-workbook')?.focus()
      return
    }
    if (!demo && !liveAvailable) {
      setError('The analysis service is not connected. Your file was not uploaded. Try Demo mode with fictional data.')
      return
    }
    setError('')
    setDuplicateConflict(false)
    setStage(0)
    const controller = new AbortController()
    abort.current = controller
    const activeMonths = multiMonth && selectedMonths.length ? selectedMonths : [month]
    try {
      if (demo) await new Promise(resolve => window.setTimeout(resolve, 3300))
      if (controller.signal.aborted) return
      const result = demo
        ? demoReport(period, master)
        : (files.length > 1
            ? await analyzeBatch(files, year, activeMonths, master, controller.signal, allowReplace)
            : await analyze(files[0], `${year}-${String(activeMonths[0]).padStart(2, '0')}`, master, controller.signal, allowReplace))
      if (!controller.signal.aborted) {
        setReport(result)
        window.scrollTo({top: 0})
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        console.error('DriveSafe analysis error:', e)
        const apiErr = e as ApiRequestError
        setDuplicateConflict(apiErr?.code === 'DUPLICATE_UPLOAD' || apiErr?.status === 409)
        const isNetworkError =
          e instanceof TypeError && /fetch|network|load/i.test(e.message)
        setError(
          isNetworkError
            ? `Could not reach the analysis service (${e.message}). Please hard-refresh (Ctrl+Shift+R) and try again. If a file is open in Excel, close it first.`
            : (e instanceof Error && e.message
                ? e.message
                : 'An unexpected error occurred during analysis. Please refresh and try again.')
        )
      }
    } finally {
      if (abort.current === controller) {
        setStage(null)
        abort.current = null
      }
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void runSubmit(false)
  }

  function cancel() {
    abort.current?.abort(); abort.current = null; setStage(null)
    window.requestAnimationFrame(() => heading.current?.focus())
  }

  async function viewSavedHistory() {
    if (loadingHistory || busy) return
    setError('')
    if (demo) {
      setMaster(true)
      setReport(demoReport(period, true))
      window.scrollTo({top: 0})
      return
    }
    if (!liveAvailable) {
      setError('The analysis service is not connected. Try Demo mode to preview historical records.')
      return
    }
    setLoadingHistory(true)
    try {
      const saved = await loadSavedHistory()
      setMaster(true)
      setReport(saved)
      window.scrollTo({top: 0})
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load saved history.')
    } finally {
      setLoadingHistory(false)
    }
  }

  const chosen = demo ? sampleWorkbook : files.length > 1 ? `${files.length} workbooks selected` : file?.name

  return <div className="flex min-h-screen flex-col">
    <Header/>
    {report ? <Suspense fallback={<div className="mx-auto my-16 text-sm" role="status">Opening analysis report…</div>}>
      <Results report={report} demo={demo} masterMode={master} onReset={() => changeMode(demo)}/>
    </Suspense> : <main className="mx-auto w-full max-w-[816px] flex-1 px-4 pt-8 pb-7 sm:px-6 sm:pt-[34px]">
      <div className="mb-[24px] text-center">
        <div className="mb-2.5 inline-flex items-center gap-2 rounded-full border border-[#e3d7bf] bg-[#f3eddf] px-3 py-1.5 text-xs leading-none font-bold tracking-[.12em] text-bronze uppercase">
          {demo ? <FlaskConical size={13} aria-hidden="true"/> : <span className="size-[6px] rounded-full bg-[#a58245]" aria-hidden="true"/>}
          {demo ? 'Demo mode · Fictional data' : 'Monthly compliance'}
        </div>
        <h1 ref={heading} tabIndex={-1} className="m-0 text-[29px] leading-[1.15] font-[800] tracking-[-.045em] outline-none sm:text-[38px]">
          {busy ? 'Analyzing your workbook' : 'Upload Monthly Speed Violation Excel'}
        </h1>
        <p className="mx-auto mt-2.5 mb-0 max-w-[630px] text-sm leading-6 text-muted sm:text-[15px]">
          {busy ? `${periodLabel(period)} · ${chosen}` : demo ? 'Preview the workflow using a fictional workbook. No files are uploaded.' : 'Upload your monthly employee violation data to generate intelligent insights and policy analysis.'}
        </p>
      </div>
      {busy ? <section className="rounded-[18px] border border-[#e2e6eb] bg-white p-6 shadow-[0_5px_20px_#14243a08] sm:p-9" aria-labelledby="progress-title">
        <div className="flex justify-center motion-safe:animate-pulse"><ExcelArt/></div>
        <h2 id="progress-title" className="mt-4 mb-2 text-center text-lg font-bold">{demo ? 'Processing demo workbook' : 'Processing workbook'}</h2>
        <p role="status" className="mb-4 text-center text-sm text-muted">{demo ? `${stages[stage]}…` : 'Waiting for the analysis service to return your report…'}</p>
        <progress aria-label="Analysis progress" max={stages.length} value={demo ? stage + 1 : undefined} className="h-3 w-full overflow-hidden rounded-full accent-emerald"/>
        {demo && <ol className="mx-auto mt-4 mb-4 max-w-sm list-none space-y-3 p-0 text-sm">{stages.map((s, i) => <li key={s} className={`flex items-center gap-3 ${i === stage ? 'font-bold' : 'text-muted'}`} aria-current={i === stage ? 'step' : undefined}>
          <span className="grid size-6 place-items-center rounded-full bg-line text-xs">{i < stage ? <Check size={14} aria-label="Complete"/> : i + 1}</span>{s}
        </li>)}</ol>}
        <button type="button" onClick={cancel} className="mx-auto mt-3 block min-h-11 rounded-lg px-4 text-sm font-semibold text-muted hover:bg-ivory">Cancel analysis</button>
      </section> : <form onSubmit={submit} className="overflow-hidden rounded-[18px] border border-[#e2e6eb] bg-white shadow-[0_5px_22px_#14243a08]">
        <div className="space-y-[15px] px-4 pt-5 pb-4 sm:px-7">
          <section className="space-y-2.5">
            <StepTitle number="01" aside={<span className="rounded-md bg-[#eef1f5] px-2 py-1 text-xs font-semibold tracking-wide text-muted">XLSX / XLS</span>}>Upload Excel file</StepTitle>
            <input ref={fileInput} type="file" multiple accept=".xlsx,.xls" aria-label="Excel workbooks" hidden onChange={e => { void selectFile(e.currentTarget.files); e.currentTarget.value = '' }}/>
            <div onDragEnter={e => { e.preventDefault(); if (!demo) { dragDepth.current++; setDrag(true) } }}
              onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = demo ? 'none' : 'copy' }}
              onDragLeave={e => { e.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDrag(false) }}
              onDrop={e => { e.preventDefault(); dragDepth.current = 0; setDrag(false); if (!demo) void selectFile(e.dataTransfer.files) }}
              className={`flex min-h-[174px] flex-col items-center justify-center rounded-xl border-[1.5px] border-dashed p-3 text-center transition ${drag ? 'border-emerald bg-[#edf8f2]' : 'border-[#a8b5c4] bg-[#f8fafb]'}`}>
              <ExcelArt/>
              <p className="mt-2.5 mb-0 text-[16px] leading-6 font-bold tracking-[-.015em]">{drag ? 'Drop your Excel file(s) to attach them' : demo ? 'Sample workbook ready' : 'Drag & Drop Your Excel File(s) Here'}</p>
              {demo ? <p className="m-0 flex min-h-11 items-center text-sm text-muted">{sampleWorkbook}</p> : <p className="m-0 flex min-h-11 flex-wrap items-center justify-center gap-x-1 text-sm text-muted">or <button id="browse-workbook" type="button" onClick={() => fileInput.current?.click()} className="min-h-11 rounded-sm font-bold text-[#27496a] underline decoration-[#95a8ba] underline-offset-3 hover:text-navy">{files.length ? 'add more files' : 'browse files'}</button> from your computer (multiple supported)</p>}
            </div>
            {files.length > 0 && <div className="space-y-1.5">{files.map((f, idx) => <div key={`${f.name}-${f.lastModified}-${idx}`} className="flex items-center gap-3 rounded-lg border border-[#dce9e2] bg-[#f3faf6] px-3 py-1 text-sm">
              <FileSpreadsheet size={19} aria-hidden="true" className="shrink-0 text-[#176747]"/><div className="min-w-0 flex-1"><div className="truncate font-semibold" title={f.name}>{f.name}</div><div className="text-muted">{f.size < 1024 ? `${f.size} B` : f.size < 1024 ** 2 ? `${(f.size / 1024).toFixed(1)} KB` : `${(f.size / 1024 ** 2).toFixed(1)} MB`} · Ready to analyze</div></div>
              <button type="button" aria-label={`Remove ${f.name}`} onClick={() => { removeFileAt(idx); document.getElementById('browse-workbook')?.focus() }} className="grid size-10 shrink-0 place-items-center rounded-lg hover:bg-[#e3f2e8]"><X size={16}/></button>
            </div>)}</div>}
          </section>
          <section className="space-y-2.5 border-t border-line pt-[13px]">
            <StepTitle number="02" aside={<button type="button" onClick={() => {
              if (!multiMonth) { setSelectedMonths([month]); setMultiMonth(true) }
              else { setMonth(selectedMonths[0] ?? month); setMultiMonth(false) }
            }} className="rounded-md bg-[#f4eee2] px-2.5 py-1 text-xs font-bold text-bronze transition hover:bg-[#e9ddc6]">{multiMonth ? 'Single month' : 'Select multiple months'}</button>}>Select reporting period</StepTitle>
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              {multiMonth ? <div className="grid min-w-0 gap-1.5 text-sm font-semibold">Months selected
                <div className="flex h-11 items-center rounded-lg border border-[#d8dfe7] bg-[#f8fafb] px-3.5 text-sm font-medium text-navy">{selectedMonths.length} month{selectedMonths.length === 1 ? '' : 's'} ({selectedMonths.map(m => months[m - 1].slice(0, 3)).join(', ')})</div>
              </div> : <label className="grid min-w-0 gap-1.5 text-sm font-semibold">Month
                <span className="relative block"><select value={month} onChange={e => { const val = Number(e.target.value); setMonth(val); setSelectedMonths([val]); setDuplicateConflict(false) }} className={field}>{months.map((m, i) => <option value={i + 1} key={m}>{m}</option>)}</select><ChevronDown className="pointer-events-none absolute top-3.5 right-3 text-muted" size={16}/></span>
              </label>}
              <label className="grid min-w-0 gap-1.5 text-sm font-semibold">Year
                <span className="relative block"><select value={year} onChange={e => { setYear(Number(e.target.value)); setDuplicateConflict(false) }} className={field}>{Array.from({length: 27}, (_, i) => today.getFullYear() + 1 - i).map(y => <option key={y}>{y}</option>)}</select><CalendarDays className="pointer-events-none absolute top-3.5 right-3 text-muted" size={16}/></span>
              </label>
            </div>
            {multiMonth && <div className="space-y-2 rounded-xl border border-[#e3d7bf] bg-[#fbf9f4] p-3">
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6">
                {months.map((m, i) => {
                  const num = i + 1
                  const active = selectedMonths.includes(num)
                  return <button key={m} type="button" onClick={() => toggleMonth(num)} aria-pressed={active}
                    className={`min-h-9 rounded-lg border px-2 text-xs font-semibold transition ${active ? 'border-navy bg-navy text-white' : 'border-[#dbe2ea] bg-white text-navy hover:border-[#ae8950]'}`}>
                    {m.slice(0, 3)}
                  </button>
                })}
              </div>
              <div className="flex flex-wrap gap-1.5 pt-0.5 text-xs">
                {([['Q1 (Jan–Mar)', [1, 2, 3]], ['Q2 (Apr–Jun)', [4, 5, 6]], ['Q3 (Jul–Sep)', [7, 8, 9]], ['Q4 (Oct–Dec)', [10, 11, 12]], ['All 12', [1,2,3,4,5,6,7,8,9,10,11,12]]] as [string, number[]][]).map(([label, list]) =>
                  <button key={label} type="button" onClick={() => applyMonthPreset(list)} className="rounded-md border border-[#d5c3a1] bg-white px-2.5 py-1 font-semibold text-bronze hover:bg-[#f4eee2]">{label}</button>
                )}
              </div>
            </div>}
          </section>
          <section className="space-y-2 border-t border-line pt-[13px]">
            <StepTitle number="03">Master Excel preference</StepTitle>
            <p id="master-question" className="m-0 text-sm text-muted">Do you want to maintain Master Excel with previous monthly records?</p>
            <div role="radiogroup" aria-labelledby="master-question" aria-describedby="master-description" className="grid gap-2.5 sm:grid-cols-2 sm:gap-3">
              {([{value: true, title: 'Yes, maintain history', icon: Database}, {value: false, title: 'No, analyze current file only', icon: FileSearch}]).map(({value, title, icon: Icon}) => (
                <label key={title} className={`relative flex min-h-[58px] cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm leading-tight font-semibold transition focus-within:outline-2 focus-within:outline-offset-2 ${master === value ? 'border-[#ae8950] bg-[#fbf7ee]' : 'border-[#dbe2ea] hover:bg-[#f8fafc]'}`}>
                  <input type="radio" className="sr-only" name="master" checked={master === value} onChange={() => setMaster(value)}/>
                  <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${master === value ? 'bg-[#f0e5d0] text-bronze' : 'bg-[#eef2f6] text-muted'}`}><Icon size={16} aria-hidden="true"/></span>
                  <span className="flex-1">{title}</span>
                  <span aria-hidden="true" className={`grid size-4 shrink-0 place-items-center rounded-full border ${master === value ? 'border-[#927039]' : 'border-[#94a1b0]'}`}>{master === value && <span className="size-2 rounded-full bg-[#927039]"/>}</span>
                </label>
              ))}
            </div>
            <p id="master-description" className="m-0 text-sm leading-5 text-muted">{master ? 'Previous monthly records will be maintained for historical and quarterly analysis.' : 'Only the current workbook will be analyzed. No historical records will be maintained.'}</p>
            {master && <div className="pt-1"><button type="button" disabled={loadingHistory} onClick={() => void viewSavedHistory()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-[#d5c3a1] bg-[#fbf7ee] px-3.5 text-sm font-semibold text-bronze transition hover:border-[#ae8950] hover:bg-[#f4eee2] disabled:opacity-60"><Database size={15} aria-hidden="true"/>{loadingHistory ? 'Loading saved history…' : 'View saved history & past uploads'}</button></div>}
          </section>
        </div>
        <div className="border-t border-line bg-[#fafbfc] px-4 py-3.5 sm:px-7">
          {error && <div role="alert" className="mb-3 space-y-2.5 rounded-lg border border-[#e5b5ba] bg-[#fdf0f1] p-3 text-sm text-[#852d39]">
            <p className="m-0">{error}</p>
            {duplicateConflict && file && <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void runSubmit(true)} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#b84650] bg-white px-3 text-xs font-bold text-[#892530] transition hover:bg-[#fbe3e7]">Replace existing upload</button>
              <button type="button" onClick={() => void viewSavedHistory()} className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#d5c3a1] bg-[#fbf7ee] px-3 text-xs font-bold text-bronze transition hover:bg-[#f4eee2]">View saved history</button>
            </div>}
          </div>}
          <button type="submit" className={`${primary} relative`}><Sparkles size={17} className="text-[#e3c789]" aria-hidden="true"/>Analyze Excel<ArrowRight size={17} className="absolute right-4 text-[#e3c789]" aria-hidden="true"/></button>
        </div>
      </form>}
      <p className="mt-3.5 mb-0 flex items-center justify-center gap-2 text-center text-sm text-muted"><ShieldCheck size={16} className="shrink-0 text-[#247052]" aria-hidden="true"/>For authorized Security, HR, and Safety teams.</p>
    </main>}
    <footer className="border-t border-[#e5e2da] bg-[#f6f4ee]">
      <div className="mx-auto flex min-h-[57px] max-w-[1440px] flex-wrap items-center justify-between gap-x-2 px-4 py-1 text-sm text-muted sm:px-10 lg:px-[60px]">
        <span className="inline-flex items-center gap-2"><LockKeyhole size={14} aria-hidden="true"/>Internal use only</span>
        {!busy && <button type="button" onClick={() => changeMode(!demo)} className="flex min-h-11 items-center gap-1.5 rounded-md px-1.5 font-semibold text-muted hover:text-navy hover:underline"><FlaskConical size={15} aria-hidden="true"/>{demo ? 'Exit demo mode' : 'Try demo mode'}</button>}
      </div>
    </footer>
  </div>
}

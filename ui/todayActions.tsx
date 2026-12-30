// Today page action center widgets: one-line experience capture, user-designated focus and next action,
// recent project/job progress, and explainable stale reminders. Uses only existing bridge save + snapshot.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { ArrowRight, Bell, BookOpen, Crosshair, Plus, TrendingUp, X } from "lucide-react"
import { Capsule, Dot, Section, SectionHead, tint } from "./pulse/marks"
import type { AchievementView, SaveValues, SnapshotRecord } from "./bridge"
import { Expander } from "./todayCharts"
import {
  ACTION_STATUSES, RECENT_PROGRESS_DAYS, STALE_ACTION_DAYS, STALE_GOAL_DAYS, buildRecentProgress, buildStaleReminders,
  formatActionBody, kindColor, latestKeyMap, localDayDiff, recordTitle, validateActionValues,
  type ActionItem, type ActionStatus,
} from "./todayModel"

export type TodaySaveResult = { ok: boolean; key?: string | null; error?: string }
export type TodaySave = (values: SaveValues, previous?: string | null) => Promise<TodaySaveResult>

export function QuickCapture({ save, select }: { save: TodaySave; select: (key: string) => void }) {
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [savedKey, setSavedKey] = useState<string | null>(null)
  const pending = useRef(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending.current) return
    const body = text.trim()
    if (!body) { setError("写一句话再保存。"); setSavedKey(null); return }
    pending.current = true
    setBusy(true)
    setError("")
    setSavedKey(null)
    try {
      const res = await save({ kind: "经历", when: "", state: "", body, links: [] }, null)
      if (res.ok) {
        setText("")
        setSavedKey(res.key ?? null)
      } else {
        setError(res.error || "保存失败，请重试。")
      }
    } catch {
      setError("无法确认保存结果，请保留输入并检查档案。")
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <Section name="quick-capture" accent="var(--series-6)">
      <SectionHead title="一句话记经历" icon={BookOpen} accent="var(--series-6)" meta="只写正文 · 回车保存" />
      <form onSubmit={submit} className="flex flex-col sm:flex-row gap-2 min-w-0">
        <label className="sr-only" htmlFor="today-quick-experience">一句话记经历</label>
        <input id="today-quick-experience" name="body" value={text} disabled={busy}
          onChange={e => { setText(e.target.value); if (error) setError(""); if (savedKey) setSavedKey(null) }}
          placeholder="刚才做了什么？写一句话即可保存为经历" className="flex-1 min-w-0" autoComplete="off" />
        <button type="submit" className="action primary shrink-0" disabled={busy || !text.trim()}>
          {busy ? "保存中…" : "保存为经历"}
        </button>
      </form>
      {error && <p role="alert" className="m-0 text-xs text-flare break-words">{error}</p>}
      {savedKey && !error && (
        <p className="m-0 text-xs text-ash">
          已保存为经历 ·{" "}
          <button type="button" className="font-semibold text-glow hover:text-halo cursor-pointer" onClick={() => select(savedKey)}>
            打开这条记录<ArrowRight size={11} className="inline ml-0.5" />
          </button>
        </p>
      )}
      <p className="m-0 text-[11px] text-pewter leading-snug">只填正文；保存失败会保留输入。</p>
    </Section>
  )
}

type ActionSeed = {
  previousKey: string | null
  when: string
  focus: string
  next: string
  status: ActionStatus
  review: string
  links: string[]
}

const newActionSeed = (): ActionSeed => ({ previousKey: null, when: "", focus: "", next: "", status: "进行中", review: "", links: [] })

const seedFromItem = (item: ActionItem): ActionSeed => ({
  previousKey: item.key,
  when: item.record.when || "",
  focus: item.focus,
  next: item.next,
  status: item.status,
  review: item.review,
  links: [...(item.record.links || [])],
})

const completeSeed = (item: ActionItem): ActionSeed => ({ ...seedFromItem(item), status: "已完成" })

const continueSeed = (item: ActionItem): ActionSeed => ({
  previousKey: null,
  when: "",
  focus: item.focus,
  next: "",
  status: "进行中",
  review: "",
  links: [...new Set([...(item.record.links || []), item.key])],
})

function ActionDialog({ seed, rows, all, achievements, save, onCancel, onSaved }: {
  seed: ActionSeed
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  achievements: AchievementView[]
  save: TodaySave
  onCancel: () => void
  onSaved: (key: string | null) => void
}) {
  const dialog = useRef<HTMLDialogElement | null>(null)
  const pending = useRef(false)
  const [focus, setFocus] = useState(seed.focus)
  const [next, setNext] = useState(seed.next)
  const [status, setStatus] = useState<ActionStatus>(seed.status)
  const [review, setReview] = useState(seed.review)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const selfUid = seed.previousKey ? all[seed.previousKey]?.uid : undefined
  const latestKeys = useMemo(() => latestKeyMap(all), [all])

  useEffect(() => {
    const el = dialog.current
    if (el && !el.open) el.showModal()
  }, [])

  const close = () => { if (!busy) onCancel() }

  const options = useMemo(() => {
    const rank: Record<string, number> = { 目标: 0, 项目: 1, 求职: 2, 决策: 3, 经历: 4, 判断: 5, 人物: 6 }
    const seen = new Set<string>()
    const list: SnapshotRecord[] = []
    for (const r of rows || []) {
      if (!r || r.uid === selfUid || seen.has(r.key)) continue
      seen.add(r.key)
      list.push(r)
    }
    list.sort((a, b) =>
      (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) ||
      (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0) ||
      a.key.localeCompare(b.key))
    for (const key of seed.links) {
      const r = all[key]
      if (r && !seen.has(key) && r.uid !== selfUid) { seen.add(key); list.push(r) }
    }
    return list
  }, [rows, all, seed.links, selfUid])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending.current) return
    const values = { focus, next, status, review }
    const invalid = validateActionValues(values)
    if (invalid) { setError(invalid); return }
    const form = new FormData(e.currentTarget)
    const links = form.getAll("refs").map(String)
    pending.current = true
    setBusy(true)
    setError("")
    try {
      const res = await save({ kind: "项目", when: seed.previousKey ? seed.when : "", state: "", body: formatActionBody(values), links }, seed.previousKey)
      if (!res.ok) { setError(res.error || "保存失败，请重试。"); return }
      onSaved(res.key ?? null)
    } catch {
      setError("无法确认保存结果，请保留内容并检查档案。")
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="glass-raised rounded-xl w-[640px] p-4 sm:p-6" aria-label="今日重点与下一步"
      onCancel={e => { e.preventDefault(); close() }}>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <SectionHead icon={Crosshair} accent="var(--glow)" title={seed.previousKey ? "修订行动 · 保留旧版" : "今日重点与下一步"}
          actions={<button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭编辑" onClick={close} disabled={busy}><X size={18} /></button>} />
        {seed.previousKey && (
          <p className="m-0 text-xs text-ash">
            正在修订 <span className="font-mono text-halo">{seed.previousKey}</span>；保存会追加新版本，旧版仍可在「全部」中查看。
            {seed.when ? ` 原发生时间「${seed.when}」保持不变。` : ""}
          </p>
        )}
        <label className="text-sm">今日重点
          <input autoFocus value={focus} onChange={e => setFocus(e.target.value)} disabled={busy}
            placeholder="例如：把求职材料改到能投出去" className="mt-1 block w-full" />
        </label>
        <label className="text-sm">下一步行动
          <input value={next} onChange={e => setNext(e.target.value)} disabled={busy}
            placeholder="例如：改完项目经历的第一条并请朋友看一眼" className="mt-1 block w-full" />
        </label>
        <div className="flex flex-wrap gap-3 text-sm">
          <label className="min-w-[150px]">状态（由本人指定）
            <select value={status} disabled={busy} onChange={e => setStatus(e.target.value as ActionStatus)} className="mt-1 block w-full">
              {ACTION_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>
          <label className="flex-1 min-w-[200px]">回看结果（可选）
            <input value={review} disabled={busy} onChange={e => setReview(e.target.value)}
              placeholder={status === "已完成" ? "写下实际结果，之后可再修订补充" : "完成后再回来填写"} className="mt-1 block w-full" />
          </label>
        </div>
        <details className="rounded-md border border-[color:var(--line-1)] p-2 min-w-0" open={seed.links.length > 0 || undefined}>
          <summary className="cursor-pointer select-none text-sm font-semibold text-ash hover:text-halo">
            关联依据（可选）{seed.links.length > 0 ? ` · 已选 ${seed.links.length} 条` : ""}
          </summary>
          <p className="m-0 mt-1.5 text-[11px] text-pewter leading-snug">
            勾选已有目标、项目、求职、决策等记录作为依据；首页行动卡可点回对应原文。
          </p>
          {options.length === 0 ? (
            <p className="m-0 mt-2 text-xs text-ash">档案里还没有可关联的其他记录。</p>
          ) : (
            <div className="max-h-[26vh] overflow-auto rounded-md border border-[color:var(--line-1)] p-1 mt-2">
              {options.map(r => {
                const latestKey = latestKeys.get(r.uid)
                const isLatest = !latestKey || latestKey === r.key
                return (
                  <label key={r.key} className="flex items-center flex-wrap gap-2 text-xs py-1.5 px-1.5 cursor-pointer rounded hover:bg-[color:var(--surface-3)]">
                    <input type="checkbox" name="refs" value={r.key} defaultChecked={seed.links.includes(r.key)} disabled={busy} />
                    <span style={{ color: kindColor(r.kind) }} className="shrink-0 font-semibold">{r.kind}</span>
                    <span className="flex-1 min-w-[120px] break-words text-bone">{recordTitle(r, achievements)}</span>
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-pewter">{r.key}{isLatest ? "" : " · 旧版"}</span>
                  </label>
                )
              })}
            </div>
          )}
        </details>
        {error && <p role="alert" className="m-0 text-flare break-words">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" className="action" disabled={busy} onClick={close}>取消</button>
          <button type="submit" className="action primary" disabled={busy}>{busy ? "保存中…" : seed.previousKey ? "保存新版本" : "保存行动"}</button>
        </div>
      </form>
    </dialog>
  )
}

function ActionCard({ item, achievements, todayKey, onOpen, onEdit, onComplete, onContinue }: {
  item: ActionItem
  achievements: AchievementView[]
  todayKey: string
  onOpen: (key: string) => void
  onEdit: () => void
  onComplete: () => void
  onContinue: () => void
}) {
  const done = item.status === "已完成"
  const accent = done ? "var(--series-3)" : "var(--hand)"
  const days = localDayDiff(item.dayKey, todayKey)
  return (
    <li className="flex flex-col gap-1.5 rounded-md py-2 px-2.5 min-w-0"
      style={{ background: `linear-gradient(90deg, ${tint(accent, 9)}, ${tint(accent, 2)} 80%)`, boxShadow: `inset 0 0 0 1px ${tint(accent, 20)}` }}
      data-action-status={item.status}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] min-w-0">
        <Capsule color={accent}>{item.status}</Capsule>
        <span className="font-mono text-pewter shrink-0">{item.key}</span>
        <span className="text-ash">{done ? "最近保存" : "保存于"} {item.dayKey || "时间未知"} · 第 {item.version} 版</span>
        {!done && Number.isFinite(days) && days > 0 && (
          <span className="text-ash" title="按本地日历日计算，仅表示保存距今的天数，不代表进度">已跨 {days} 天保留</span>
        )}
      </div>
      <div className="text-[13.5px] font-semibold text-halo leading-snug break-words">{item.focus}</div>
      <div className="text-xs text-bone leading-relaxed break-words">
        <span className="font-semibold text-ash">下一步：</span>{item.next}
      </div>
      {done && (
        <div className="rounded px-2 py-1 text-xs text-bone leading-relaxed break-words" style={{ background: "var(--surface-1)" }}>
          <span className="font-semibold text-ash">回看结果：</span>{item.review || <span className="text-pewter">尚未填写，可点「编辑」补充</span>}
        </div>
      )}
      {item.links.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[11px] font-semibold text-ash shrink-0">依据（精确版本）</span>
          {item.links.map(link => link.record ? (
            <button key={link.key} type="button" onClick={() => onOpen(link.key)}
              title={`打开精确版本 ${link.key} · ${link.isLatest ? "当前最新版" : `关联的是旧版，未自动替换（最新 ${link.latestKey || "未知"}）`}`}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-bone hover:text-halo hover:bg-[var(--surface-3)] cursor-pointer max-w-full min-w-0">
              <Dot color={kindColor(link.record.kind)} size={5} />
              <span style={{ color: kindColor(link.record.kind) }} className="font-semibold shrink-0">{link.record.kind}</span>
              <span className="break-words line-clamp-1">{recordTitle(link.record, achievements)}</span>
              <span className="font-mono text-[10px] text-pewter shrink-0">{link.key}</span>
              {!link.isLatest && <span style={{ color: "var(--series-4)" }} className="shrink-0">旧版</span>}
            </button>
          ) : (
            <span key={link.key} className="text-[11px] font-mono break-all" style={{ color: "var(--series-4)" }} title="当前快照中找不到该版本">依据缺失 {link.key}</span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1 pt-0.5 text-[11.5px]">
        {!done && (
          <button type="button" onClick={onComplete} className="px-2 py-0.5 rounded font-semibold cursor-pointer"
            style={{ background: tint("var(--series-3)", 20), color: "var(--halo)" }}>完成并回看</button>
        )}
        {done && (
          <button type="button" onClick={onContinue} className="px-2 py-0.5 rounded font-semibold cursor-pointer"
            style={{ background: tint("var(--glow)", 20), color: "var(--halo)" }}>继续下一步</button>
        )}
        <button type="button" onClick={onEdit} className="font-semibold text-ash hover:text-halo cursor-pointer">编辑</button>
        <button type="button" onClick={() => onOpen(item.key)} className="font-semibold text-ash hover:text-halo cursor-pointer">打开记录</button>
      </div>
    </li>
  )
}

export function ActionCenter({ rows, all, achievements, active, done, save, select, todayKey }: {
  rows: SnapshotRecord[]
  all: Record<string, SnapshotRecord>
  achievements: AchievementView[]
  active: ActionItem[]
  done: ActionItem[]
  save: TodaySave
  select: (key: string) => void
  todayKey: string
}) {
  const [seed, setSeed] = useState<ActionSeed | null>(null)
  const [allDone, setAllDone] = useState(false)
  const shownDone = allDone ? done : done.slice(0, 2)

  return (
    <>
      <Section name="today-actions" accent="var(--glow)">
        <SectionHead title="今日重点与下一步" icon={Crosshair} accent="var(--glow)"
          meta={active.length || done.length ? `${active.length} 进行中 · ${done.length} 已完成` : undefined}
          actions={<button type="button" className="action primary !py-1 !px-2.5 !text-xs" onClick={() => setSeed(newActionSeed())}><Plus size={13} />指定今日重点</button>} />
        {active.length === 0 && done.length === 0 ? (
          <p className="m-0 text-xs text-ash leading-relaxed">写下今天最想推进的事和下一步，可关联已有记录作为依据。</p>
        ) : (
          <>
            {active.length > 0 ? (
              <ul className="flex flex-col gap-1.5 m-0 p-0 list-none min-w-0">
                {active.map(item => (
                  <ActionCard key={item.key} item={item} achievements={achievements} todayKey={todayKey}
                    onOpen={select} onEdit={() => setSeed(seedFromItem(item))}
                    onComplete={() => setSeed(completeSeed(item))} onContinue={() => setSeed(continueSeed(item))} />
                ))}
              </ul>
            ) : (
              <p className="m-0 text-xs text-ash leading-relaxed">当前没有进行中的行动。可以指定新的今日重点，或从已完成的回看结果继续下一步。</p>
            )}
            {done.length > 0 && (
              <div className="flex flex-col gap-1.5 pt-2 border-t border-[color:var(--line-1)] min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-bone">已完成 · 回看结果</span>
                  <span className="text-pewter">按最近保存时间</span>
                </div>
                <ul className="flex flex-col gap-1.5 m-0 p-0 list-none min-w-0">
                  {shownDone.map(item => (
                    <ActionCard key={item.key} item={item} achievements={achievements} todayKey={todayKey}
                      onOpen={select} onEdit={() => setSeed(seedFromItem(item))}
                      onComplete={() => setSeed(completeSeed(item))} onContinue={() => setSeed(continueSeed(item))} />
                  ))}
                </ul>
                {done.length > 2 && (
                  <Expander open={allDone} onToggle={() => setAllDone(v => !v)}
                    more={`展开其余 ${done.length - 2} 条已完成`} less="收起为最近 2 条" name="today-actions-done" />
                )}
              </div>
            )}
          </>
        )}
        <p className="m-0 text-[11px] text-pewter leading-snug">
          状态由你明确选择；未完成行动跨日保留，修订会保留旧版。
        </p>
      </Section>
      {seed && (
        <ActionDialog seed={seed} rows={rows} all={all} achievements={achievements} save={save}
          onCancel={() => setSeed(null)} onSaved={() => setSeed(null)} />
      )}
    </>
  )
}

export function RecentProgressSection({ rows, now, select }: {
  rows: SnapshotRecord[]
  now: Date
  select: (key: string) => void
}) {
  const items = useMemo(() => buildRecentProgress(rows, now), [rows, now])
  const [allOpen, setAllOpen] = useState(false)
  const shown = allOpen ? items : items.slice(0, 4)
  return (
    <Section name="progress" accent="var(--series-2)">
      <SectionHead title="近期推进" icon={TrendingUp} accent="var(--series-2)" meta={`近 ${RECENT_PROGRESS_DAYS} 天 · 项目/求职`} />
      {items.length === 0 ? (
        <p className="m-0 text-xs text-ash leading-relaxed">
          暂无近期项目或求职更新。
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-1 m-0 p-0 list-none min-w-0 -mx-1">
            {shown.map(item => (
              <li key={item.key} className="min-w-0">
                <button type="button" onClick={() => select(item.key)} title={`打开精确版本 ${item.key}`}
                  className="w-full text-left rounded px-1.5 py-1.5 hover:bg-[var(--surface-1)] cursor-pointer min-w-0">
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-pewter">
                    <Dot color={kindColor(item.kind)} size={6} />
                    <span style={{ color: kindColor(item.kind) }} className="font-semibold">{item.kind}</span>
                    <span className="font-mono">v{item.version}</span>
                    <span>保存于 {item.dayKey}</span>
                    <span className="ml-auto">{item.days === 0 ? "今天" : `${item.days} 天前保存`}</span>
                  </span>
                  <span className="block text-[13px] leading-snug text-bone line-clamp-2 break-words mt-0.5">{item.title}</span>
                </button>
              </li>
            ))}
          </ul>
          {items.length > 4 && (
            <Expander open={allOpen} onToggle={() => setAllOpen(v => !v)}
              more={`展开其余 ${items.length - 4} 条`} less="只显示最近 4 条" name="today-progress" />
          )}
        </>
      )}
      <p className="m-0 text-[11px] text-pewter leading-snug">
        口径：按最近保存的本地日期；仅说明档案有更新，不代表实际进度或结果。
      </p>
    </Section>
  )
}

export function StaleRemindersSection({ rows, now, select }: {
  rows: SnapshotRecord[]
  now: Date
  select: (key: string) => void
}) {
  const items = useMemo(() => buildStaleReminders(rows, now), [rows, now])
  return (
    <Section name="stale" accent="var(--series-4)">
      <SectionHead title="长期未更新提醒" icon={Bell} accent="var(--series-4)" meta={items.length ? `${items.length} 项` : "暂无"} />
      {items.length === 0 ? (
        <p className="m-0 text-xs text-ash leading-relaxed">
          暂无需要提醒的条目。
        </p>
      ) : (
        <ul className="flex flex-col gap-1.5 m-0 p-0 list-none min-w-0">
          {items.map(item => (
            <li key={item.id} className="rounded-md px-2.5 py-2 min-w-0"
              style={{ background: tint("var(--series-4)", 8), boxShadow: `inset 0 0 0 1px ${tint("var(--series-4)", 18)}` }}>
              <button type="button" onClick={() => select(item.key)} title={`打开 ${item.key}`} className="w-full text-left cursor-pointer min-w-0">
                <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-ash">
                  <Capsule color="var(--series-4)">{item.sourceLabel}</Capsule>
                  <span className="ml-auto font-mono">{item.days} 天未保存</span>
                </span>
                <span className="block text-[13px] text-bone font-semibold leading-snug break-words mt-1">{item.title}</span>
                <span className="block text-[11px] text-ash leading-snug break-words mt-0.5">{item.message}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="m-0 text-[11px] text-pewter leading-snug">
        口径：按最近保存的本地日期，目标满 {STALE_GOAL_DAYS} 天、进行中行动/承诺满 {STALE_ACTION_DAYS} 天未保存新版本时提醒；仅提示补记进展，不代表实际进度、完成或停滞。
      </p>
    </Section>
  )
}

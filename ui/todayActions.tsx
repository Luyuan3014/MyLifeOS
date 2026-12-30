// Today page action widgets: user-designated focus and next action, exact version links,
// recent project/job progress, and explainable stale reminders. Uses only existing bridge save + snapshot.
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Bell, Check, CheckCircle2, Circle, Crosshair, Link2, Play, SquarePen, TrendingUp, X } from "lucide-react"
import { Dot, Section, SectionHead, tint } from "./pulse/marks"
import type { AchievementView, SaveValues, SnapshotRecord } from "./bridge"
import { Expander } from "./todayCharts"
import { mergeSelectedLinksPreserveOrder } from "./planModel"
import {
  ACTION_STATUSES, RECENT_PROGRESS_DAYS, STALE_ACTION_DAYS, STALE_GOAL_DAYS, buildRecentProgress, buildStaleReminders,
  formatActionBody, kindColor, latestKeyMap, localDayDiff, recordTitle, validateActionValues,
  type ActionItem, type ActionStatus,
} from "./todayModel"

export type TodaySaveResult = { ok: boolean; key?: string | null; error?: string }
export type TodaySave = (values: SaveValues, previous?: string | null) => Promise<TodaySaveResult>

export type ActionSeed = {
  previousKey: string | null
  when: string
  focus: string
  next: string
  status: ActionStatus
  review: string
  links: string[]
  fromComposer?: boolean
}

export const newActionSeed = (overrides: Partial<ActionSeed> = {}): ActionSeed => ({
  previousKey: null, when: "", focus: "", next: "", status: "进行中", review: "", links: [], fromComposer: false, ...overrides,
})

export const actionSeedClearsComposer = (seed: ActionSeed | null): boolean => !!seed?.fromComposer

export const seedFromItem = (item: ActionItem): ActionSeed => ({
  previousKey: item.key,
  when: item.record.when || "",
  focus: item.focus,
  next: item.next,
  status: item.status,
  review: item.review,
  links: [...(item.record.links || [])],
})

export const completeSeed = (item: ActionItem): ActionSeed => ({ ...seedFromItem(item), status: "已完成" })

export const continueSeed = (item: ActionItem): ActionSeed => ({
  previousKey: null,
  when: "",
  focus: item.focus,
  next: "",
  status: "进行中",
  review: "",
  links: [...new Set([...(item.record.links || []), item.key])],
})

export function ActionDialog({ seed, rows, all, achievements, save, onCancel, onSaved }: {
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
    if (el && !el.open) {
      el.showModal()
      el.querySelector<HTMLInputElement>("[data-autofocus]")?.focus()
    }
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
    const links = mergeSelectedLinksPreserveOrder(seed.links, form.getAll("refs").map(String))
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
        <SectionHead icon={Crosshair} accent="var(--glow)" title={seed.previousKey ? "修订行动 · 保留旧版" : "加入今日"}
          actions={<button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭编辑" onClick={close} disabled={busy}><X size={18} /></button>} />
        {seed.previousKey && (
          <p className="m-0 text-xs text-ash">
            正在修订 <span className="font-mono text-halo">{seed.previousKey}</span>；保存会追加新版本，旧版仍可在「全部」中查看。
            {seed.when ? ` 原发生时间「${seed.when}」保持不变。` : ""}
          </p>
        )}
        <label className="text-sm">今日重点
          <input data-autofocus={!seed.focus ? "true" : undefined} value={focus} onChange={e => setFocus(e.target.value)} disabled={busy}
            placeholder="例如：把求职材料改到能投出去" className="mt-1 block w-full" />
        </label>
        <label className="text-sm">下一步行动
          <input data-autofocus={seed.focus ? "true" : undefined} value={next} onChange={e => setNext(e.target.value)} disabled={busy}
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
            勾选已有目标、项目、求职、决策等记录作为依据；每条链接指向精确版本。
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
    <li className="today-action-card" data-action-status={item.status} title={`精确版本 ${item.key}`}>
      <div className="today-action-main">
        <span aria-hidden className="today-action-state" style={{ color: accent, background: tint(accent, 12) }}>
          {done ? <CheckCircle2 size={18} /> : <Circle size={18} />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="today-action-title-row">
            <h3 className="today-action-title">{item.focus}</h3>
            <span className="today-action-meta">
              {done ? "已完成" : "进行中"} · {item.dayKey || "时间未知"} · 第 {item.version} 版
              {!done && Number.isFinite(days) && days > 0 ? ` · 已跨 ${days} 天保留` : ""}
            </span>
          </div>
          <p className="today-action-next"><span>下一步</span>{item.next}</p>
          {done && (
            <p className="today-action-review">
              <span>回看结果</span>{item.review || <em>尚未填写，可点「编辑回看」补充</em>}
            </p>
          )}
          {item.links.length > 0 && (
            <div className="today-action-links">
              <span className="today-action-links-label"><Link2 size={12} />依据 · 精确版本</span>
              {item.links.map(link => link.record ? (
                <button key={link.key} type="button" onClick={() => onOpen(link.key)}
                  title={`打开精确版本 ${link.key} · ${link.isLatest ? "当前最新版" : `关联的是旧版，未自动替换（最新 ${link.latestKey || "未知"}）`}`}
                  className="today-link-chip">
                  <Dot color={kindColor(link.record.kind)} size={5} />
                  <span style={{ color: kindColor(link.record.kind) }} className="font-semibold shrink-0">{link.record.kind}</span>
                  <span className="today-link-title">{recordTitle(link.record, achievements)}</span>
                  <span className="today-link-key">{link.key}</span>
                  {!link.isLatest && <span className="today-link-old">旧版</span>}
                </button>
              ) : (
                <span key={link.key} className="today-link-missing" title="当前快照中找不到该版本">依据缺失 {link.key}</span>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="today-action-buttons">
        {!done ? (
          <button type="button" onClick={onComplete} className="today-action-complete"><Check size={14} />完成并回看</button>
        ) : (
          <button type="button" onClick={onContinue} className="today-action-continue"><Play size={13} />继续下一步</button>
        )}
        <button type="button" onClick={onEdit} className="today-text-button"><SquarePen size={13} />{done ? "编辑回看" : "编辑"}</button>
        <button type="button" onClick={() => onOpen(item.key)} className="today-text-button">打开记录</button>
      </div>
    </li>
  )
}

export function ActionCenter({ active, done, achievements, todayKey, onOpen, onEdit, onComplete, onContinue }: {
  active: ActionItem[]
  done: ActionItem[]
  achievements: AchievementView[]
  todayKey: string
  onOpen: (key: string) => void
  onEdit: (item: ActionItem) => void
  onComplete: (item: ActionItem) => void
  onContinue: (item: ActionItem) => void
}) {
  const [allDone, setAllDone] = useState(false)
  if (active.length === 0 && done.length === 0) return null
  const shownDone = allDone ? done : done.slice(0, 2)
  const card = (item: ActionItem) => (
    <ActionCard key={item.key} item={item} achievements={achievements} todayKey={todayKey}
      onOpen={onOpen} onEdit={() => onEdit(item)} onComplete={() => onComplete(item)} onContinue={() => onContinue(item)} />
  )

  return (
    <section className="today-actions" data-today-actions aria-label="今日行动">
      {active.length > 0 ? (
        <>
          <div className="today-actions-head"><h2>进行中</h2><span>{active.length} 项</span></div>
          <ul className="today-action-list">{active.map(card)}</ul>
          {done.length > 0 && (
            <details className="today-done-fold">
              <summary>已完成与回看 · {done.length}</summary>
              <ul className="today-action-list">{shownDone.map(card)}</ul>
              {done.length > 2 && (
                <Expander open={allDone} onToggle={() => setAllDone(v => !v)}
                  more={`展开其余 ${done.length - 2} 条已完成`} less="收起为最近 2 条" name="today-actions-done" />
              )}
            </details>
          )}
        </>
      ) : (
        <>
          <div className="today-actions-head"><h2>已完成</h2><span>回看结果，或继续下一步</span></div>
          <ul className="today-action-list">{shownDone.map(card)}</ul>
          {done.length > 2 && (
            <Expander open={allDone} onToggle={() => setAllDone(v => !v)}
              more={`展开其余 ${done.length - 2} 条已完成`} less="收起为最近 2 条" name="today-actions-done" />
          )}
        </>
      )}
    </section>
  )
}

export function RecentProgressSection({ rows, now, select }: {
  rows: SnapshotRecord[]
  now: Date
  select: (key: string) => void
}) {
  const items = useMemo(() => buildRecentProgress(rows, now), [rows, now])
  const [allOpen, setAllOpen] = useState(false)
  if (items.length === 0) return null
  const shown = allOpen ? items : items.slice(0, 4)
  return (
    <Section name="progress" accent="var(--series-2)">
      <SectionHead title="近期推进" icon={TrendingUp} accent="var(--series-2)" meta={`近 ${RECENT_PROGRESS_DAYS} 天 · 项目/求职`} />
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
  if (items.length === 0) return null
  return (
    <Section name="stale" accent="var(--series-4)">
      <SectionHead title="长期未更新提醒" icon={Bell} accent="var(--series-4)" meta={`${items.length} 项`} />
      <ul className="flex flex-col gap-1.5 m-0 p-0 list-none min-w-0">
        {items.map(item => (
          <li key={item.id} className="today-stale-item">
            <button type="button" onClick={() => select(item.key)} title={`打开 ${item.key}`} className="w-full text-left cursor-pointer min-w-0">
              <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-ash">
                <span className="inline-flex items-center gap-1.5"><Dot color="var(--series-4)" size={6} />{item.sourceLabel}</span>
                <span className="ml-auto font-mono">{item.days} 天未保存</span>
              </span>
              <span className="block text-[13px] text-bone font-semibold leading-snug break-words mt-1">{item.title}</span>
              <span className="block text-[11px] text-ash leading-snug break-words mt-0.5">{item.message}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="m-0 text-[11px] text-pewter leading-snug">
        口径：按最近保存的本地日期，普通目标满 {STALE_GOAL_DAYS} 天、进行中行动/承诺满 {STALE_ACTION_DAYS} 天未保存新版本时提醒；规划目标在「规划」页管理，仅提示补记进展。
      </p>
    </Section>
  )
}

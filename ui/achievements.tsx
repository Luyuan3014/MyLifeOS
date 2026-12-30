// Dashboard marks adapted from Daniel Miessler’s LifeOS Pulse (MIT, commit b0f3e245):
// app/hillclimb/HillClimbViews.tsx、app/atlas/atlasMarks.tsx、app/skills/SkillsViews.tsx。See THIRD_PARTY_NOTICES.md。
import {useEffect, useRef, useState, type ReactNode} from "react"
import {ArrowRight, BookOpen, BriefcaseBusiness, CheckCircle2, FilePenLine, History, LayoutGrid, ListChecks, Plus, ShieldCheck, Sparkles, SquarePen, X} from "lucide-react"
import {PageHeader} from "./pulse/chrome"
import {Capsule, Dot, Section, SectionHead, SegmentBar, Legend, tint} from "./pulse/marks"
import {bridge, type AchievementView, type Snapshot, type SnapshotRecord} from "./bridge"
import {BarRow, Ring, QuietState, Expander} from "./todayCharts"
import {capabilityGroups, completenessStats, evidenceBreakdown, gapGroups, achievementMatrix, SERIES} from "./todayModel"

export const ACHIEVEMENT_HEADER = "【MyLifeOS 成果整理 v1】"
const warning = "var(--series-4)"
const okColor = "var(--series-6)"

export type AchFormSeed = {
  previousKey: string | null
  uid: string
  action: string
  result: string
  quant: string
  capability: string
  when: string
  links: string[]
}

export function formatAchievementBody(values: {action: string, result: string, quant: string, capability: string}): string {
  const line = (prefix: string, value: string) => prefix + value.trim().replace(/[\r\n]+/g, " ")
  return [
    ACHIEVEMENT_HEADER,
    line("- 个人行动：", values.action),
    line("- 结果：", values.result),
    line("- 量化依据：", values.quant),
    line("- 能力判断：", values.capability),
  ].join("\n")
}

export function seedForNew(sourceKey: string | null, all: Record<string, SnapshotRecord>): AchFormSeed {
  return {
    previousKey: null,
    uid: "",
    action: "",
    result: "",
    quant: "",
    capability: "",
    when: sourceKey && all[sourceKey] ? all[sourceKey].when : "",
    links: sourceKey ? [sourceKey] : [],
  }
}

export function seedForEdit(a: AchievementView): AchFormSeed {
  return {
    previousKey: a.key,
    uid: a.uid,
    action: a.action,
    result: a.result,
    quant: a.quant,
    capability: a.capability,
    when: a.when,
    links: [...a.links],
  }
}

function accentForStatus(status: string): string {
  if (status === "已核对" || status === "原文当前版" || status === "已确认判断") return okColor
  if (status === "待复核" || status === "数字待核" || status === "含已撤回依据") return warning
  if (status === "已撤回" || status === "依据缺失" || status === "引用格式无效") return "var(--series-1)"
  return "var(--series-2)"
}

function latestRecordOf(uid: string, records: SnapshotRecord[]): SnapshotRecord | undefined {
  let best: SnapshotRecord | undefined
  for (const r of records) {
    if (r.uid === uid && (!best || r.version > best.version)) best = r
  }
  return best
}

function EvidenceBody({record, label}: {record?: SnapshotRecord, label: string}) {
  return <div className="rounded-lg border border-[color:var(--line-1)] p-3 min-w-0 bg-[var(--surface-1)]">
    <div className="text-xs text-ash mb-2 flex flex-wrap items-center gap-2">
      <span>{label}</span>
      {record && <span className="font-mono">{record.key}</span>}
      {record && record.kind === "判断" && <Capsule color={accentForStatus(record.state === "已确认" ? "已确认判断" : "待确认")}>{record.state}</Capsule>}
      {record && record.kind !== "判断" && <span>{record.kind}{record.when ? ` · ${record.when}` : ""}</span>}
    </div>
    {record
      ? <div className="whitespace-pre-wrap break-words text-sm leading-7">{record.body}</div>
      : <div className="text-sm text-flare">当前快照中找不到该精确版本原文。</div>}
  </div>
}

export function AchievementEditor({seed, book, all, cancel, saved}: {
  seed: AchFormSeed
  book: Snapshot
  all: Record<string, SnapshotRecord>
  cancel: () => void
  saved: (snapshot: Snapshot) => void
}) {
  const dialog = useRef<HTMLDialogElement | null>(null)
  const [links, setLinks] = useState<string[]>([...seed.links])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  useEffect(() => { dialog.current?.showModal() }, [])
  const close = () => { if (!busy && (!dirty || confirm("放弃未保存的成果修改？"))) cancel() }

  const optionMap = new Map<string, SnapshotRecord>()
  for (const key of book.latest) {
    const r = all[key]
    if (r && (r.kind === "经历" || r.kind === "判断")) optionMap.set(r.key, r)
  }
  for (const key of [...seed.links, ...links]) {
    const r = all[key]
    if (r && !optionMap.has(r.key)) optionMap.set(r.key, r)
  }
  const options = [...optionMap.values()]
  const expOptions = options.filter(r => r.kind === "经历")
  const judgeOptions = options.filter(r => r.kind === "判断")

  const toggle = (key: string) => {
    setDirty(true)
    setLinks(ls => ls.includes(key) ? ls.filter(k => k !== key) : [...ls, key])
  }
  const switchTo = (from: string, to: string) => {
    setDirty(true)
    setLinks(ls => {
      const next = ls.map(k => k === from ? to : k)
      return [...new Set(next)]
    })
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const text = (name: string) => String(form.get(name) ?? "")
    const body = formatAchievementBody({
      action: text("action"), result: text("result"), quant: text("quant"), capability: text("capability"),
    })
    setBusy(true)
    setError("")
    try {
      const result = await bridge.save({kind: "项目", when: text("when"), state: "", body, links}, seed.previousKey)
      if ("error" in result) setError(result.error)
      else saved(result)
    } catch {
      setError("无法确认保存结果，请保留正文并检查档案。")
    } finally {
      setBusy(false)
    }
  }

  const renderOptions = (items: SnapshotRecord[]) => items.map(r => {
    const latest = book.latest.includes(r.key)
    return <label key={r.key} className="flex items-center gap-3 text-sm py-1.5 cursor-pointer">
      <input type="checkbox" checked={links.includes(r.key)} onChange={() => toggle(r.key)}/>
      <span className="shrink-0 text-xs font-mono text-ash">{r.key}</span>
      <span className="shrink-0" style={{color: r.kind === "经历" ? "var(--series-6)" : "var(--series-1)"}}>
        {r.kind}{latest ? "" : " · 旧版"}
      </span>
      <span className="truncate">{r.body.trim().split("\n")[0]}</span>
      {r.kind === "判断" && <span className="ml-auto shrink-0 text-xs text-ash">{r.state}</span>}
    </label>
  })

  return <dialog ref={dialog} className="glass-raised rounded-xl w-[880px] p-6" aria-label="成果整理编辑"
    onCancel={e => { e.preventDefault(); close() }}>
    <form onSubmit={submit} onChange={() => setDirty(true)} className="flex flex-col gap-5">
      <SectionHead icon={SquarePen} accent="var(--hand)"
        title={seed.previousKey ? "修订成果 · 追加新版并保留旧版" : "从经历整理成果"}
        actions={<button type="button" aria-label="关闭" onClick={close}><X size={18}/></button>}/>
      <p className="text-xs text-ash leading-6">
        个人行动、结果、量化依据由你本人填写；原文仅按精确版本关联供核对，系统不会从原文自动摘句带入第三人身份或编造数字。保存后由 Blood 重新计算待补问题与核对状态。
      </p>

      <fieldset className="min-w-0">
        <legend className="text-sm mb-2">关联经历原文（精确到版本，成果需至少关联一条经历）</legend>
        <div className="max-h-[20vh] overflow-auto rounded-lg border border-[color:var(--line-1)] p-2">
          {!expOptions.length && <span className="text-sm text-ash">档案中还没有「经历」记录，请先在「经历」页记录。</span>}
          {renderOptions(expOptions)}
        </div>
      </fieldset>

      {judgeOptions.length > 0 && <fieldset className="min-w-0">
        <legend className="text-sm mb-2">关联已有能力判断（可选 · 判断属推断，保留其确认状态）</legend>
        <div className="max-h-[14vh] overflow-auto rounded-lg border border-[color:var(--line-1)] p-2">
          {renderOptions(judgeOptions)}
        </div>
      </fieldset>}

      {links.length > 0 && <div className="space-y-3">
        <div className="text-sm text-ash">已选精确版本原文核对{links.length ? `（${links.length}）` : ""}</div>
        {links.map(key => {
          const rec = all[key]
          const latest = rec ? latestRecordOf(rec.uid, book.records) : undefined
          const stale = !!(rec && latest && latest.key !== rec.key)
          return <div key={key} className="space-y-2">
            {stale && <div className="flex flex-wrap items-center gap-3 text-xs rounded-md p-2" style={{color: warning, background: "color-mix(in srgb, var(--series-4) 10%, transparent)"}}>
              <span>所引版本 {key} 已有新版 {latest!.key}，不会自动替换。请对照下方两版原文后决定是否改引新版。</span>
              <button type="button" className="action !py-1 !px-2 text-xs" onClick={() => switchTo(key, latest!.key)}>改用新版 {latest!.version}</button>
            </div>}
            {stale && rec && latest
              ? <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <EvidenceBody record={rec} label="当前勾选的旧版原文"/>
                  <EvidenceBody record={latest} label="最新版原文（供对照）"/>
                </div>
              : <EvidenceBody record={rec} label="所选原文（逐字）"/>}
          </div>
        })}
      </div>}

      <div className="grid grid-cols-1 gap-4">
        <label className="text-sm">个人行动（本人填写）
          <input type="text" name="action" maxLength={2000} defaultValue={seed.action} className="mt-1 block w-full"
            placeholder="你本人具体做了什么，例如：编写交付检查清单"/>
        </label>
        <label className="text-sm">结果（本人填写）
          <input type="text" name="result" maxLength={2000} defaultValue={seed.result} className="mt-1 block w-full"
            placeholder="可观察的结果，例如：两组采用了清单（无依据的数字会被追问）"/>
        </label>
        <label className="text-sm">量化依据（本人填写说明，可留空）
          <input type="text" name="quant" maxLength={2000} defaultValue={seed.quant} className="mt-1 block w-full"
            placeholder="数字或耗时数据的出处；原文没有工时数据就留空，不要估算"/>
        </label>
        <label className="text-sm">能力判断（可选 · 本人推断，默认标为待确认）
          <input type="text" name="capability" maxLength={2000} defaultValue={seed.capability} className="mt-1 block w-full"
            placeholder="例如：善于把经验整理成流程（单独标注，不混入成果草稿）"/>
        </label>
        <label className="text-sm">发生时间（可留空）
          <input type="text" name="when" maxLength={2000} defaultValue={seed.when} className="mt-1 block w-full" placeholder="例如：去年、约 2025 年"/>
        </label>
      </div>

      {error && <p role="alert" className="text-flare text-sm">{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className="action" onClick={close}>取消</button>
        <button className="action primary" disabled={busy}>{busy ? "保存中…" : "保存并核对"}</button>
      </div>
    </form>
  </dialog>
}

function AchievementCard({a, all, select, onEdit}: {
  a: AchievementView
  all: Record<string, SnapshotRecord>
  select: (key: string) => void
  onEdit: (a: AchievementView) => void
}) {
  const accent = accentForStatus(a.status)
  return <Section name={`achievement-${a.key}`} accent={accent} id={`ach-${a.key}`}>
    <SectionHead icon={BriefcaseBusiness} accent={accent} title={a.draft || "（尚未填写行动与结果）"}
      meta={`v${a.version}`}
      actions={<>
        <button className="action" onClick={() => select(a.key)}><History size={15}/>历史版本</button>
        <button className="action primary" onClick={() => onEdit(a)}><FilePenLine size={15}/>{a.review ? "核对并修订" : "修订成果"}</button>
      </>}/>

    <div className="flex flex-wrap items-center gap-2 text-xs">
      <Capsule color={accent}>{a.status}</Capsule>
      {a.review && <Capsule color={warning}>待复核</Capsule>}
      {!a.ready && !a.review && <Capsule color={warning}>核对未通过 · 勿直接对外使用</Capsule>}
      <span className="font-mono text-ash">{a.key}</span>
      {a.when && <span className="text-ash">发生时间：{a.when}</span>}
    </div>

    {a.review && <div className="rounded-md p-3 text-sm leading-6" style={{color: warning, background: "color-mix(in srgb, var(--series-4) 10%, transparent)"}}>
      引用的原文或判断依据已有新版：本成果仍保留旧版链接、未自动换到新版本。请对照下方新旧原文，点「核对并修订」手动改引新版本或调整表述。
    </div>}

    <div className="rounded-lg border border-[color:var(--line-1)] p-3 space-y-1">
      <div className="flex flex-wrap items-center gap-2 text-xs text-ash">
        <Capsule color="var(--hand)">本人填写</Capsule>
        <span>{a.draft_source}</span>
      </div>
      <p className="m-0 text-[15px] leading-7">{a.draft || "（个人行动与结果待补充）"}</p>
      {a.unverified_numbers.length > 0 && <p className="m-0 text-xs" style={{color: warning}}>
        待核实数字（在原文有效依据中未找到）：{a.unverified_numbers.join("、")}
      </p>}
    </div>

    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
      <div className="rounded-lg border border-[color:var(--line-1)] p-3 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Capsule color="var(--series-2)">本人填写</Capsule>
          <span className="text-ash">量化依据 · {a.quant_origin}</span>
        </div>
        <div className="leading-6 break-words">{a.quant || <span className="text-ash">未填写</span>}</div>
      </div>
      <div className="rounded-lg border border-[color:var(--line-1)] p-3 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Capsule color={a.capability_status.includes("已确认") ? okColor : "var(--series-5)"}>推断</Capsule>
          <span className="text-ash">{a.capability_status}</span>
        </div>
        <div className="leading-6 break-words">{a.capability || <span className="text-ash">未填写能力判断</span>}</div>
      </div>
    </div>

    <div className="space-y-2">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <ListChecks size={15}/>待补问题与核对提示
        <span className="font-mono text-xs text-ash font-normal">{a.question_count}（必补 {a.blocking_count}）</span>
      </div>
      {a.questions.length === 0
        ? <p className="m-0 text-sm text-ash">当前没有待补问题。</p>
        : <ul className="m-0 pl-0 list-none space-y-1.5">
            {a.questions.map((q, i) => <li key={`${q.code}-${i}`} className="flex items-start gap-2 text-sm leading-6">
              <span className="mt-1 shrink-0"><Capsule color={q.blocking ? warning : "var(--pewter)"}>{q.blocking ? "必补" : "建议"}</Capsule></span>
              <span className="min-w-0 break-words">{q.text}</span>
            </li>)}
          </ul>}
    </div>

    <div className="space-y-2.5 border-t border-[color:var(--line-1)] pt-3">
      <div className="text-xs text-ash leading-6">
        原文证据按精确版本逐字展示，仅供本人核对；其中可能含第三人代称或私人细节，不会自动写入上方成果草稿。点击编号可打开该精确版本。
      </div>
      {a.evidence.length === 0 && <p className="m-0 text-sm text-ash">尚未关联原文证据。</p>}
      {a.evidence.map((item, idx) => <div key={`${item.key}-${idx}`} className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button type="button" className="font-mono underline text-glow cursor-pointer" onClick={() => select(item.key)}>{item.key}</button>
          <Capsule color={accentForStatus(item.status)}>{item.status}</Capsule>
          <span className="text-ash">{item.origin}</span>
          {item.kind === "判断" && <span className="text-ash">状态：{item.state}</span>}
        </div>
        {item.stale && item.latest_key && all[item.latest_key]
          ? <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <EvidenceBody record={all[item.key]} label="本成果引用的旧版原文"/>
                <button type="button" className="text-xs text-glow cursor-pointer" onClick={() => select(item.key)}>打开旧版 {item.key}</button>
              </div>
              <div className="space-y-1.5">
                <EvidenceBody record={all[item.latest_key]} label="当前最新版原文（未自动引用）"/>
                <button type="button" className="text-xs text-glow cursor-pointer" onClick={() => select(item.latest_key)}>打开新版 {item.latest_key}</button>
              </div>
            </div>
          : <div className="space-y-1.5">
              <EvidenceBody record={all[item.key]} label={item.origin}/>
              <button type="button" className="text-xs text-glow cursor-pointer" onClick={() => select(item.key)}>在档案中查看此精确版本 <ArrowRight size={12} className="inline"/></button>
            </div>}
      </div>)}
    </div>
  </Section>
}

// ── 经历成果可视化面板 ──
// 视觉语言移植自上游 app/hillclimb/HillClimbViews.tsx (ClimbGlance/Tile/ExperimentsPanel/HillsTab)、
// app/atlas/atlasMarks.tsx (Ring, BarRow, HeatMatrix, QuietState, Expander)、app/skills/SkillsViews.tsx。

function statusMatrixColor(status: string): string {
  switch (status) {
    case "已核对": return "var(--series-3)"
    case "待复核": return "var(--series-4)"
    case "待补充": return "var(--series-2)"
    case "数字待核": return "var(--series-8)"
    case "含已撤回依据": return "var(--series-1)"
    case "格式无效": return "var(--series-7)"
    default: return "var(--pewter)"
  }
}

const STATUS_SHORT: Record<string, string> = {
  已核对: "核对", 待复核: "复核", 待补充: "待补", 数字待核: "数字", 含已撤回依据: "撤回", 格式无效: "格式",
}

function AchJumpList({ items, select, onEdit }: {
  items: AchievementView[]
  select: (key: string) => void
  onEdit: (a: AchievementView) => void
}) {
  if (!items.length) return <p className="m-0 text-xs text-pewter py-1">该筛选下没有成果。</p>
  return (
    <ul className="m-0 p-0 list-none flex flex-col gap-1.5 max-h-[300px] overflow-y-auto pr-1 min-w-0">
      {items.map(a => (
        <li key={a.key} className="flex flex-wrap items-center gap-2 rounded-md px-2.5 py-2 min-w-0"
          style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px " + tint(a.status === "已核对" ? okColor : accentForStatus(a.status), 20) }}>
          <Capsule color={accentForStatus(a.status)}>{a.status || "未标注"}</Capsule>
          <span className="font-mono text-[11px] text-pewter shrink-0">{a.key}</span>
          {a.blocking_count > 0 && <span className="text-[11px]" style={{ color: warning }}>必补 {a.blocking_count}</span>}
          <span className="w-full min-w-0 break-words text-[13px] text-bone leading-snug" title={a.draft || a.action || ""}>
            {a.draft || a.action || "（尚未填写行动与结果）"}
          </span>
          <span className="ml-auto flex items-center gap-2 shrink-0">
            <button type="button" onClick={() => select(a.key)} className="text-xs font-semibold text-glow hover:text-halo cursor-pointer">
              打开记录<ArrowRight size={11} className="inline ml-0.5"/>
            </button>
            <button type="button" onClick={() => onEdit(a)} className="action !py-0.5 !px-2.5 !text-xs">
              <FilePenLine size={12}/>修订
            </button>
          </span>
        </li>
      ))}
    </ul>
  )
}

function DrillBox({ title, note, items, onClose, select, onEdit, children }: {
  title: string; note?: string; items: AchievementView[]; onClose: () => void
  select: (key: string) => void; onEdit: (a: AchievementView) => void; children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-2 rounded-md p-3 min-w-0" style={{ background: "var(--surface-1)", boxShadow: "inset 0 0 0 1px var(--line-2)" }}>
      <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
        <span className="font-semibold text-bone text-[13px] break-words min-w-0">{title}</span>
        <span className="font-mono text-pewter">{items.length} 条成果</span>
        <button type="button" onClick={onClose} className="ml-auto text-pewter hover:text-halo cursor-pointer inline-flex items-center gap-0.5 text-xs">
          <X size={13}/>收起
        </button>
      </div>
      {note && <p className="m-0 text-[12px] text-ash leading-snug break-words">{note}</p>}
      {children}
      <AchJumpList items={items} select={select} onEdit={onEdit}/>
    </div>
  )
}

function CapabilityPanel({ list, select, onEdit }: {
  list: AchievementView[]; select: (key: string) => void; onEdit: (a: AchievementView) => void
}) {
  const { groups, totals } = capabilityGroups(list)
  const [allGroups, setAllGroups] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const max = Math.max(1, ...groups.map(g => g.count))
  const shown = allGroups ? groups : groups.slice(0, 8)
  const pickedGroup = picked !== null ? groups.find(g => g.key === picked) : undefined
  const allBlank = groups.length === 1 && groups[0].key === ""

  return (
    <Section name="ach-capability" accent="var(--series-5)">
      <SectionHead icon={Sparkles} accent="var(--series-5)" title="能力分布" meta={`${groups.length} 项表述`}/>

      <div className="grid grid-cols-3 gap-2 min-w-0">
        {[
          { k: "已确认支撑", v: totals.supported, c: "var(--series-3)", hint: "能力判断与已确认判断一致，或由关联已确认判断支撑（Blood capability_status）" },
          { k: "待确认推断", v: totals.inferred, c: "var(--series-4)", hint: "本人填写的能力判断，尚未作为已确认判断核对" },
          { k: "未填写且无支撑", v: totals.unfilled, c: "var(--pewter)", hint: "能力判断留空，且没有关联已确认判断支撑" },
        ].map(t => (
          <div key={t.k} title={t.hint} className="min-w-0 rounded-md px-2.5 py-2"
            style={{ background: tint(t.c, 10), boxShadow: "inset 0 0 0 1px " + tint(t.c, 24) }}>
            <div className="text-[11.5px] font-semibold text-pewter leading-tight break-words">{t.k}</div>
            <div className="font-sans font-light text-[26px] leading-tight tabular-nums" style={{ color: t.c }}>{t.v}</div>
          </div>
        ))}
      </div>

      {allBlank ? (
        <QuietState tone="warn"
          title="成果尚未填写「能力判断」"
          body={totals.supported > 0
            ? `有 ${totals.supported} 条成果已由关联的已确认判断支撑；如需在成果正文中写明能力表述，可修订时补上。`
            : "能力判断属于本人推断，系统不会从经历自由文字里自动抽取。修订成果时可补写，也可关联一条已确认判断。"}
          actions={<button type="button" className="action !py-1.5 !px-3 !text-xs" onClick={() => onEdit(list[0])}>
            <FilePenLine size={13}/>修订第一条成果
          </button>}/>
      ) : (
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-[12px] font-semibold text-pewter">按你填写的「能力判断」表述归组（点行下钻）</span>
          {shown.map((g, i) => (
            <BarRow key={g.key || "__blank__"} label={g.label}
              note={<span className="font-mono text-[11px]">· {Math.round((g.count / list.length) * 100)}%</span>}
              rightText={`${g.count} 条`}
              value={g.count} max={max} color={SERIES[i % SERIES.length]}
              active={picked === g.key}
              title={`${g.label}：${g.count} 条（支撑 ${g.supported} · 待确认 ${g.inferred} · 未填 ${g.unfilled}），点击查看成果`}
              onClick={() => setPicked(picked === g.key ? null : g.key)}/>
          ))}
          {groups.length > 8 && (
            <div className="pt-1">
              <Expander open={allGroups} onToggle={() => setAllGroups(o => !o)}
                more={`展开全部 ${groups.length} 项表述`} less="只显示前 8 项" name="ach-cap-more"/>
            </div>
          )}
        </div>
      )}

      {pickedGroup && (
        <DrillBox
          title={`能力表述：${pickedGroup.label}`}
          note={`已确认支撑 ${pickedGroup.supported} · 待确认推断 ${pickedGroup.inferred} · 未填能力 ${pickedGroup.unfilled}。点「打开记录」核对精确原文，点「修订」调整该成果。`}
          items={pickedGroup.items} onClose={() => setPicked(null)} select={select} onEdit={onEdit}/>
      )}

      {!allBlank && groups.length === 1 && (
        <p className="m-0 text-xs text-ash leading-relaxed">当前所有成果都使用同一项能力表述；出现不同表述后，上方会并列成多项分布。</p>
      )}
      <p className="m-0 text-[11.5px] text-pewter leading-relaxed">
        口径：仅按 capability 原文合并首尾空格归组，不做语义归类或 AI 摘要；「支撑 / 待确认 / 未填」直接取自 Blood 的 capability_status。
      </p>
    </Section>
  )
}

function EvidencePanel({ list, select, onEdit }: {
  list: AchievementView[]; select: (key: string) => void; onEdit: (a: AchievementView) => void
}) {
  const dims = completenessStats(list)
  const ev = evidenceBreakdown(list)
  const gaps = gapGroups(list)
  const [dimKey, setDimKey] = useState<string | null>(null)
  const [gapCode, setGapCode] = useState<string | null>(null)
  const [openGaps, setOpenGaps] = useState(false)

  const readyCount = list.filter(a => a.ready).length
  const checkedCount = list.filter(a => a.status === "已核对").length
  const dim = dimKey ? dims.find(d => d.key === dimKey) : undefined
  const gap = gapCode ? gaps.find(g => g.code === gapCode) : undefined
  const shownGaps = openGaps ? gaps : gaps.slice(0, 5)
  const gapMax = Math.max(1, ...gaps.map(g => g.items.length))

  return (
    <Section name="ach-evidence" accent="var(--series-3)">
      <SectionHead icon={ShieldCheck} accent="var(--series-3)" title="证据完整度与缺口" meta={`${list.length} 条成果`}/>

      <div className="flex flex-wrap items-center gap-4 min-w-0">
        <Ring pct={list.length ? (readyCount / list.length) * 100 : null}
          color={readyCount === list.length ? "var(--series-3)" : "var(--series-4)"} size={80}
          label={`${list.length} 条成果中 ${readyCount} 条通过必填项核对（Blood ready）`} display={`${readyCount}/${list.length}`}/>
        <div className="flex-1 min-w-[180px] flex flex-col gap-1 text-xs min-w-0">
          <span className="text-sm font-semibold text-bone">必填项核对通过 {readyCount} / {list.length}</span>
          <span className="text-ash leading-relaxed">状态为「已核对」（无旧版待复核、撤回依据或待核数字）的成果为 <b className="font-mono text-halo">{checkedCount}</b> 条。</span>
          <span className="text-pewter leading-relaxed">圆环显示 Blood <span className="font-mono">ready</span> 比例；「已核对」更严格，两者口径不同。</span>
        </div>
      </div>

      <div className="flex flex-col gap-2 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] font-semibold text-pewter">
          <span>关联原文与判断构成</span>
          <span className="font-mono font-normal">{ev.total} 条精确版本关联</span>
        </div>
        {ev.total > 0 ? (
          <>
            <SegmentBar name="ach-ev-kind" parts={ev.parts} height={8}
              label={ev.parts.map(p => `${p.label} ${p.value}`).join("，")}/>
            <Legend parts={ev.parts}/>
          </>
        ) : <p className="m-0 text-xs text-ash">还没有任何精确版本关联。成果需至少关联一条「经历」原文才能作为有效依据。</p>}
      </div>

      <div className="flex flex-col gap-1 min-w-0">
        <span className="text-[12px] font-semibold text-pewter">字段与原文完整度（点行看缺口）</span>
        {dims.map(d => (
          <BarRow key={d.key} label={d.label}
            note={d.optional ? <span className="text-[11px] text-pewter">可选</span> : undefined}
            value={d.done} max={Math.max(1, d.total)} rightText={`${d.done}/${d.total}`}
            color={d.optional ? "var(--series-2)" : d.done === d.total ? "var(--series-3)" : "var(--series-4)"}
            active={dimKey === d.key}
            title={`${d.label}：${d.done}/${d.total}（${d.note}）— 点击查看未满足的成果`}
            onClick={() => setDimKey(dimKey === d.key ? null : d.key)}/>
        ))}
      </div>

      {dim && (
        dim.missing.length === 0
          ? <div className="text-xs rounded-md px-3 py-2 text-ash flex items-center justify-between gap-2"
              style={{ background: "var(--surface-1)" }}>
              <span>「{dim.label}」已全部满足（{dim.done}/{dim.total}）。</span>
              <button type="button" onClick={() => setDimKey(null)} className="text-pewter hover:text-halo cursor-pointer">收起</button>
            </div>
          : <DrillBox title={`未满足「${dim.label}」的成果`} items={dim.missing}
              note={dim.optional ? `可选项（${dim.note}）：列出仅供补全参考，未填不一定是必补缺口。` : `判断标准：${dim.note}。`}
              onClose={() => setDimKey(null)} select={select} onEdit={onEdit}/>
      )}

      <div className="flex flex-col gap-2 pt-1 border-t border-[color:var(--line-1)] min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-[12.5px] font-semibold text-bone">缺口清单（Blood 待补问题）</span>
          <span className="font-mono text-[11.5px] text-pewter">{gaps.length} 类</span>
        </div>
        {gaps.length === 0 ? (
          <QuietState tone="good" icon={<CheckCircle2 size={15}/>} title="当前没有待补问题"
            body="Blood 没有列出必补或建议核对项；下方每张成果卡仍保留逐字原文核对与新旧版本对照。"/>
        ) : (
          <>
            <div className="flex flex-col gap-1 min-w-0">
              {shownGaps.map(g => (
                <BarRow key={g.code}
                  label={<span className="inline-flex items-center gap-1.5 flex-wrap"><Capsule color={g.blocking ? warning : "var(--pewter)"}>{g.blocking ? "必补" : "建议"}</Capsule><span>{g.label}</span></span>}
                  value={g.items.length} max={gapMax} color={g.blocking ? warning : "var(--series-5)"}
                  rightText={`${g.items.length} 条`}
                  active={gapCode === g.code}
                  title={`${g.label}（涉及 ${g.items.length} 条成果，出现 ${g.occurrences} 次），点击展开`}
                  onClick={() => setGapCode(gapCode === g.code ? null : g.code)}/>
              ))}
            </div>
            {gaps.length > 5 && (
              <Expander open={openGaps} onToggle={() => setOpenGaps(o => !o)}
                more={`展开全部 ${gaps.length} 类缺口`} less="只显示前 5 类" name="ach-gaps"/>
            )}
          </>
        )}
      </div>

      {gap && (
        <DrillBox title={`缺口：${gap.label}`} items={gap.items} onClose={() => setGapCode(null)} select={select} onEdit={onEdit}
          note={`必补/建议状态以每行徽标为准；下方为 Blood 生成的原始问题说明（最多列 ${Math.min(4, gap.samples.length)} 条示例）。`}>
          <ul className="m-0 p-0 list-none flex flex-col gap-1 text-[12px] text-ash leading-relaxed">
            {gap.samples.slice(0, 4).map((s, i) => <li key={i} className="break-words">· {s}</li>)}
          </ul>
        </DrillBox>
      )}
    </Section>
  )
}

function AchievementMatrixPanel({ list, select, onEdit }: {
  list: AchievementView[]; select: (key: string) => void; onEdit: (a: AchievementView) => void
}) {
  const matrix = achievementMatrix(list)
  const [openRows, setOpenRows] = useState(false)
  const [drill, setDrill] = useState<{ row: string | null; col: string } | null>(null)
  let peak = 1
  for (const r of matrix.rows) for (const c of matrix.cols) peak = Math.max(peak, matrix.value(r.key, c))

  const shownRows = openRows ? matrix.rows : matrix.rows.slice(0, 10)
  const phoneCols = 4
  const hide = (i: number) => (i >= phoneCols ? " hidden sm:table-cell" : "")
  const statusParts = matrix.cols.map(c => ({
    key: c, label: c, value: list.filter(a => (a.status || "未标注") === c).length, color: statusMatrixColor(c),
  }))

  let drillItems: AchievementView[] = []
  let drillTitle = ""
  if (drill) {
    if (drill.row !== null) {
      drillItems = matrix.cellItems(drill.row, drill.col)
      const rLabel = matrix.rows.find(r => r.key === drill.row)?.label || drill.row
      drillTitle = `矩阵格：${rLabel} × ${drill.col}`
    } else {
      drillItems = list.filter(a => (a.status || "未标注") === drill.col)
      drillTitle = `核对状态：${drill.col}`
    }
  }

  return (
    <Section name="ach-matrix" accent="var(--series-2)">
      <SectionHead icon={LayoutGrid} accent="var(--series-2)" title="成果矩阵" meta={`${matrix.rows.length} 项表述 × ${matrix.cols.length} 种核对状态`}/>

      <div className="flex flex-col gap-2 min-w-0">
        <SegmentBar name="ach-status" parts={statusParts} height={8}
          label={`核对状态分布：${statusParts.map(p => `${p.label} ${p.value}`).join("，")}`}/>
        <div className="flex flex-wrap gap-1.5">
          {statusParts.map(p => {
            const active = !!drill && drill.row === null && drill.col === p.key
            return (
              <button key={p.key} type="button" aria-pressed={active}
                onClick={() => setDrill(active ? null : { row: null, col: p.key })}
                title={`查看全部「${p.label}」成果`}
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold text-bone hover:text-halo cursor-pointer"
                style={{ background: tint(p.color, active ? 24 : 11), boxShadow: "inset 0 0 0 1px " + tint(p.color, active ? 70 : 32) }}>
                <span aria-hidden className="w-2 h-2 rounded-[2px]" style={{ background: p.color }}/>
                <span>{p.label}</span><span className="font-mono text-halo">{p.value}</span>
              </button>
            )
          })}
        </div>
      </div>

      <div className="min-w-0">
        <table data-matrix="ach-cap-status" aria-label="能力判断与核对状态交叉矩阵" className="w-full border-separate border-spacing-[3px] text-[12.5px] table-fixed">
          <thead>
            <tr>
              <th scope="col" className="w-[32%] sm:w-[28%] text-left font-semibold text-pewter text-[12px] pb-1">能力判断表述</th>
              {matrix.cols.map((c, i) => (
                <th key={c} scope="col" className={"font-semibold text-pewter text-[12px] leading-tight align-bottom pb-1 break-words" + hide(i)} title={c}>
                  <span className="sm:hidden">{STATUS_SHORT[c] || c}</span>
                  <span className="hidden sm:inline">{c}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shownRows.map(r => {
              const rowCol = SERIES[r.colorIndex % SERIES.length]
              return (
                <tr key={r.key || "__blank__"}>
                  <th scope="row" className="text-left align-middle font-normal pr-2 py-1.5 min-w-0">
                    <span className="block text-[12.5px] font-semibold text-bone leading-snug line-clamp-2 break-words" title={r.label}>{r.label}</span>
                    <span className="block font-mono text-[11px] text-pewter">共 {r.items.length} 条</span>
                  </th>
                  {matrix.cols.map((c, i) => {
                    const v = matrix.value(r.key, c)
                    const col = statusMatrixColor(c)
                    const selected = !!drill && drill.row === r.key && drill.col === c
                    return (
                      <td key={c} className={"p-0" + hide(i)}>
                        {v === 0
                          ? <div title={`${r.label} × ${c}：0`} className="h-[32px] rounded-[4px] flex items-center justify-center font-mono text-[12px] text-pewter"
                              style={{ background: "var(--lead)", opacity: 0.65 }}>·</div>
                          : <button type="button" onClick={() => setDrill(selected ? null : { row: r.key, col: c })}
                              aria-pressed={selected} aria-label={`${r.label} × ${c}：${v} 条成果`}
                              title={`${r.label} × ${c}：${v} 条成果（点击查看）`}
                              className="h-[32px] w-full rounded-[4px] flex items-center justify-center font-mono text-[12px] cursor-pointer"
                              style={{
                                background: tint(col, 14 + Math.round(66 * Math.sqrt(v / peak))),
                                color: (v / peak > 0.45 ? "var(--abyss)" : "var(--halo)"),
                                boxShadow: selected ? "inset 0 0 0 2px var(--halo)" : "inset 0 0 0 1px " + tint(col, 40),
                              }}>{v}</button>}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
        {matrix.rows.length > 10 && (
          <div className="pt-2">
            <Expander open={openRows} onToggle={() => setOpenRows(o => !o)}
              more={`显示全部 ${matrix.rows.length} 项能力表述`} less="只显示前 10 项" name="ach-matrix-rows"/>
          </div>
        )}
      </div>

      <p className="m-0 sm:hidden text-[11.5px] text-pewter leading-relaxed">
        窄屏先显示前 {phoneCols} 种状态列；点上方任意状态胶囊可查看该状态的全部成果。
      </p>
      <p className="m-0 text-[11.5px] text-pewter leading-relaxed">
        口径：行是「能力判断」原文分组（含「未填写能力判断」），列是 Blood 的 status 字段，每个成果恰好落入一格（合计 {list.length} 条，不重复也不遗漏）。颜色深浅代表格内数量；点非零格或状态胶囊下钻，下方卡片仍提供完整证据回看与修订。{openRows ? "" : matrix.rows.length > 10 ? "（当前仅显示前 10 行，格内合计小于总数；可展开全部查看。）" : ""}
      </p>

      {drill && drillItems.length > 0 && (
        <DrillBox title={drillTitle} items={drillItems} onClose={() => setDrill(null)} select={select} onEdit={onEdit}/>
      )}
    </Section>
  )
}

export function AchievementDashboard({ list, select, onEdit }: {
  list: AchievementView[]
  select: (key: string) => void
  onEdit: (a: AchievementView) => void
}) {
  if (!list.length) return null
  return (
    <div className="flex flex-col gap-5 min-w-0" data-ach-dashboard>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start min-w-0">
        <CapabilityPanel list={list} select={select} onEdit={onEdit}/>
        <EvidencePanel list={list} select={select} onEdit={onEdit}/>
      </div>
      <AchievementMatrixPanel list={list} select={select} onEdit={onEdit}/>
    </div>
  )
}

export function AchievementsPage({book, all, select, onNew, onEdit, initial}: {
  book: Snapshot
  all: Record<string, SnapshotRecord>
  select: (key: string) => void
  onNew: (sourceKey: string | null) => void
  onEdit: (a: AchievementView) => void
  initial?: string | null
}) {
  const list = book.achievements ?? []
  const focusedInitial = useRef<string | null>(null)
  useEffect(() => {
    if (!initial || focusedInitial.current === initial || !book.achievements?.some(a => a.key === initial)) return
    focusedInitial.current = initial
    const id = requestAnimationFrame(() => {
      const el = document.getElementById(`ach-${initial}`)
      if (!el) return
      el.scrollIntoView({block: "start", behavior: "auto"})
      el.setAttribute("tabindex", "-1")
      el.focus({preventScroll: true})
    })
    return () => cancelAnimationFrame(id)
  }, [book, initial])
  const expLatest = (book.latest || []).map(k => all[k]).filter(r => r && r.kind === "经历").sort((a, b) => (Date.parse(b.created) || 0) - (Date.parse(a.created) || 0)).slice(0, 6)
  return <>
    <PageHeader icon={BriefcaseBusiness} title="经历成果与证据" subtitle="从已有经历手工整理个人行动与结果 · 本地离线 · 无 AI、无导出" actions={<>
      <Capsule color={okColor}>成果 {list.length}</Capsule>
      <button className="action primary ml-2" onClick={() => onNew(null)}><Plus size={17}/>从经历整理成果</button>
    </>}/>

    <Section name="ach-legend" accent="var(--hand)">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs leading-6">
        <div>
          <div className="flex items-center gap-2 mb-1"><Capsule color="var(--hand)">本人填写</Capsule></div>
          <p className="m-0 text-ash">个人行动、结果、量化依据由你填写，是成果草稿的唯一组成来源；系统不代写数字。</p>
        </div>
        <div>
          <div className="flex items-center gap-2 mb-1"><Capsule color={okColor}>原文证据</Capsule></div>
          <p className="m-0 text-ash">按「编号.版本」精确关联经历原文，可逐字点回核对；有新版时保留旧链接并标待复核。</p>
        </div>
        <div>
          <div className="flex items-center gap-2 mb-1"><Capsule color="var(--series-5)">推断与追问</Capsule></div>
          <p className="m-0 text-ash">能力判断属于推断，单独标注确认状态；待补问题由 Blood 按实际缺口生成。</p>
        </div>
      </div>
    </Section>

    <AchievementDashboard list={list} select={select} onEdit={onEdit}/>

    {expLatest.length > 0 && <Section name="ach-quick" accent="var(--series-6)">
      <SectionHead icon={BookOpen} accent="var(--series-6)" title="选一段经历开始整理" meta={`最新 ${expLatest.length} 段`}/>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {expLatest.map(r => <button key={r.key} type="button" className="row" onClick={() => onNew(r.key)}>
          <span className="flex items-center gap-2 text-xs text-ash">
            <Dot color="var(--series-6)"/>{r.key}
            {r.when && <span className="truncate">· 发生：{r.when}</span>}
            <span className="ml-auto flex items-center gap-1 text-glow">整理<ArrowRight size={12}/></span>
          </span>
          <span className="block truncate text-sm mt-1">{r.body.trim().split("\n")[0]}</span>
        </button>)}
      </div>
    </Section>}

    {list.length === 0
      ? <Section name="ach-empty" accent="var(--series-2)">
          <SectionHead icon={Sparkles} accent="var(--series-2)" title="还没有整理成果"/>
          <p className="m-0 text-sm text-ash leading-7">
            点右上角「从经历整理成果」，或在上方选一段经历，也可以在「经历」详情页点「整理为成果」。普通旧记录不受影响，无需补填新字段。
          </p>
          <ol className="m-0 pl-5 text-xs text-ash leading-6 space-y-1 list-decimal">
            <li>先在「经历」页写清当时的真实做法与结果（可用「发生时间」填自由文字，如「2024 年秋」）。</li>
            <li>整理成果时勾选精确版本原文，本人填写行动、结果与量化依据；没有数字就写定性结果，系统不会代编。</li>
            <li>保存后 Blood 自动核对证据与数字并生成待补问题；能力分布、证据完整度与成果矩阵会在有成果后出现在上方。</li>
          </ol>
        </Section>
      : <div className="space-y-5">
          {list.map(a => <AchievementCard key={a.key} a={a} all={all} select={select} onEdit={onEdit}/>)}
        </div>}
  </>
}

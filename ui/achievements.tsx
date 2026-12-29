import {useEffect, useRef, useState} from "react"
import {ArrowRight, BookOpen, BriefcaseBusiness, FilePenLine, History, ListChecks, Plus, Sparkles, SquarePen, X} from "lucide-react"
import {PageHeader} from "./pulse/chrome"
import {Capsule, Dot, Section, SectionHead} from "./pulse/marks"
import {bridge, type AchievementView, type Snapshot, type SnapshotRecord} from "./bridge"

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
  return <Section name={`achievement-${a.key}`} accent={accent}>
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

export function AchievementsPage({book, all, select, onNew, onEdit}: {
  book: Snapshot
  all: Record<string, SnapshotRecord>
  select: (key: string) => void
  onNew: (sourceKey: string | null) => void
  onEdit: (a: AchievementView) => void
}) {
  const list = book.achievements ?? []
  const expLatest = (book.latest || []).map(k => all[k]).filter(r => r && r.kind === "经历").slice(0, 6)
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

    {expLatest.length > 0 && <Section name="ach-quick" accent="var(--series-6)">
      <SectionHead icon={BookOpen} accent="var(--series-6)" title="选一段经历开始整理" meta={`最新 ${expLatest.length} 段`}/>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {expLatest.map(r => <button key={r.key} type="button" className="row" onClick={() => onNew(r.key)}>
          <span className="flex items-center gap-2 text-xs text-ash">
            <Dot color="var(--series-6)"/>{r.key}
            {r.when && <span>· {r.when}</span>}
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
        </Section>
      : <div className="space-y-5">
          {list.map(a => <AchievementCard key={a.key} a={a} all={all} select={select} onEdit={onEdit}/>)}
        </div>}
  </>
}
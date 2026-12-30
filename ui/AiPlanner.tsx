// AI planner: previewed, explicitly confirmed one-step suggestions over the desktop bridge.
// Only the text the user confirms is sent; nothing is written until the user adopts the editable draft.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { ArrowLeft, ArrowRight, KeyRound, RotateCcw, Settings, ShieldCheck, Sparkles, Square, Trash2, Wifi, X } from "lucide-react"
import { bridge, type AiChatParams, type AiConfig, type SaveValues } from "./bridge"
import { Section, SectionHead } from "./pulse/marks"
import type { TodaySave } from "./todayActions"
import { validateActionValues } from "./todayModel"
import {
  AI_TEST_PROMPT, buildAdoptedAction, buildChatEndpoint, buildSuggestionPrompt, normalizeAiBaseUrl, parseAiSuggestion,
  resolveAiConfigureKey, suggestionPromptError, validateAiSettings, type AiSuggestion,
} from "./aiModel"

type Step = "input" | "preview" | "streaming" | "result" | "error" | "saved" | "settings"
type TestState = {status: "idle" | "running" | "ok" | "error"; text: string; message: string}
const IDLE_TEST: TestState = {status: "idle", text: "", message: ""}
const DIRECTIONS = ["投简历", "恢复跑步", "读完一本书"]
const QUIET_BUTTON = "action !min-h-[34px] !border-transparent !bg-transparent !px-2 text-pewter"

export function AiPlanner({text, sourceKey, save, onSaved}: {
  text: string
  sourceKey?: string
  save: TodaySave
  onSaved: () => void
}) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<Step>("input")
  const [returnStep, setReturnStep] = useState<Step>("preview")
  const [draftText, setDraftText] = useState(text)
  const [originKey, setOriginKey] = useState<string | undefined>(sourceKey)
  const [config, setConfig] = useState<AiConfig | null>(null)
  const [configLoaded, setConfigLoaded] = useState(false)
  const [configError, setConfigError] = useState("")
  const [streamText, setStreamText] = useState("")
  const [streamError, setStreamError] = useState("")
  const [stopped, setStopped] = useState(false)
  const [suggestion, setSuggestion] = useState<AiSuggestion | null>(null)
  const [focus, setFocus] = useState("")
  const [next, setNext] = useState("")
  const [saveError, setSaveError] = useState("")
  const [saving, setSaving] = useState(false)
  const [savedKey, setSavedKey] = useState<string | null>(null)
  const [inputError, setInputError] = useState("")
  const [baseUrlDraft, setBaseUrlDraft] = useState("")
  const [modelDraft, setModelDraft] = useState("")
  const [keyDraft, setKeyDraft] = useState("")
  const [explicitNoKey, setExplicitNoKey] = useState(false)
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [settingsError, setSettingsError] = useState("")
  const [settingsNotice, setSettingsNotice] = useState("")
  const [test, setTest] = useState<TestState>(IDLE_TEST)

  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const runRef = useRef(0)
  const chatIdRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const archiveRef = useRef(save)
  const archiveEpochRef = useRef(0)
  const savingRef = useRef(false)
  const justSavedRef = useRef(false)
  const configSeqRef = useRef(0)
  const confirmedRef = useRef<AiChatParams | null>(null)
  const propsRef = useRef({text, sourceKey})
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    else if (!open && el.open) el.close()
  }, [open])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      runRef.current += 1
      archiveEpochRef.current += 1
      configSeqRef.current += 1
      const id = chatIdRef.current
      chatIdRef.current = null
      if (id) void bridge.aiCancel(id).catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (propsRef.current.text === text && propsRef.current.sourceKey === sourceKey) return
    propsRef.current = {text, sourceKey}
    setDraftText(text)
    setOriginKey(sourceKey)
  }, [text, sourceKey])

  const stopInFlight = useCallback(() => {
    runRef.current += 1
    const id = chatIdRef.current
    chatIdRef.current = null
    if (id) void bridge.aiCancel(id).catch(() => {})
  }, [])

  const resetAfterArchiveSwitch = useCallback(() => {
    archiveEpochRef.current += 1
    configSeqRef.current += 1
    stopInFlight()
    confirmedRef.current = null
    justSavedRef.current = false
    savingRef.current = false
    setOpen(false)
    setStep("input")
    setDraftText(propsRef.current.text)
    setOriginKey(propsRef.current.sourceKey)
    setStreamText(""); setStreamError(""); setStopped(false)
    setSuggestion(null); setFocus(""); setNext(""); setSaveError(""); setSavedKey(null); setSaving(false)
    setConfig(null); setConfigLoaded(false); setConfigError("")
    setBaseUrlDraft(""); setModelDraft(""); setKeyDraft(""); setExplicitNoKey(false)
    setSettingsBusy(false); setSettingsError(""); setSettingsNotice(""); setTest(IDLE_TEST); setInputError("")
  }, [stopInFlight])

  // main.tsx 的 saveToday 在档案未切换时保持同一引用；引用变化即视为换档，阻断旧档的迟到响应。
  useEffect(() => {
    if (archiveRef.current === save) return
    archiveRef.current = save
    if (savingRef.current || justSavedRef.current) return
    resetAfterArchiveSwitch()
  }, [save, resetAfterArchiveSwitch])

  const loadConfig = useCallback(async () => {
    const seq = ++configSeqRef.current
    setConfigError("")
    try {
      const res = await bridge.aiConfig()
      if (seq !== configSeqRef.current || !mountedRef.current) return
      if ("error" in res) { setConfig(null); setConfigLoaded(true); setConfigError(res.error); return }
      setConfig(res); setConfigLoaded(true)
      setBaseUrlDraft(res.baseUrl); setModelDraft(res.model); setKeyDraft(""); setExplicitNoKey(false)
    } catch (error) {
      if (seq !== configSeqRef.current || !mountedRef.current) return
      setConfig(null); setConfigLoaded(true)
      setConfigError(error instanceof Error && error.message ? error.message : "未能读取 AI 配置，请重试。")
    }
  }, [])

  function resetFlow() {
    confirmedRef.current = null
    justSavedRef.current = false
    setStreamText(""); setStreamError(""); setStopped(false)
    setSuggestion(null); setFocus(""); setNext(""); setSaveError(""); setSavedKey(null)
    setSettingsError(""); setSettingsNotice(""); setTest(IDLE_TEST); setInputError("")
  }

  function openStart() {
    resetFlow()
    setOpen(true)
    setStep(draftText.trim() ? "preview" : "input")
    void loadConfig()
  }

  function openSettings() {
    resetFlow()
    setReturnStep(draftText.trim() ? "preview" : "input")
    setOpen(true)
    setStep("settings")
    void loadConfig()
  }

  function enterSettings() {
    if (test.status === "running") stopInFlight()
    setReturnStep(step === "preview" || step === "input" || step === "error" ? step : (draftText.trim() ? "preview" : "input"))
    setTest(IDLE_TEST); setSettingsError(""); setSettingsNotice("")
    setStep("settings")
    void loadConfig()
  }

  function leaveSettings() {
    if (test.status === "running") stopInFlight()
    setTest(IDLE_TEST); setSettingsError(""); setSettingsNotice("")
    setStep(returnStep || (draftText.trim() ? "preview" : "input"))
  }

  function closeDialog() {
    if (savingRef.current) return
    if (step === "streaming" || test.status === "running") stopInFlight()
    confirmedRef.current = null
    justSavedRef.current = false
    setOpen(false)
    setStreamText(""); setStreamError(""); setStopped(false)
    setSuggestion(null); setSaveError(""); setSavedKey(null)
    setTest(IDLE_TEST); setSettingsError(""); setSettingsNotice(""); setInputError("")
  }

  function goInput() {
    if (step === "streaming" || test.status === "running") stopInFlight()
    confirmedRef.current = null
    setStreamText(""); setStreamError(""); setStopped(false); setSaveError(""); setInputError("")
    setStep("input")
  }

  function submitInput(e: FormEvent) {
    e.preventDefault()
    const invalid = suggestionPromptError(draftText)
    if (invalid) { setInputError(invalid); return }
    setInputError(""); confirmedRef.current = null
    setStep("preview")
  }

  function pickDirection(value: string) {
    setDraftText(value); setInputError(""); confirmedRef.current = null
    setStep("preview")
  }

  async function runSuggestion(payload: AiChatParams) {
    stopInFlight()
    const run = runRef.current
    confirmedRef.current = payload
    setStreamText(""); setStreamError(""); setStopped(false); setSaveError("")
    setStep("streaming")
    try {
      const res = await bridge.aiChat(payload, {
        onId: id => { if (runRef.current === run) chatIdRef.current = id },
        onText: value => { if (runRef.current === run && mountedRef.current) setStreamText(value) },
      })
      if (runRef.current !== run || !mountedRef.current) return
      chatIdRef.current = null
      if ("cancelled" in res) { setStopped(true); setStep("error"); return }
      if ("error" in res) { setStreamError(res.error); setStep("error"); return }
      const parsed = parseAiSuggestion(res.content)
      if ("error" in parsed) { setStreamError(parsed.error); setStep("error"); return }
      setSuggestion(parsed.suggestion); setFocus(parsed.suggestion.focus); setNext(parsed.suggestion.next)
      setStep("result")
    } catch (error) {
      if (runRef.current !== run || !mountedRef.current) return
      chatIdRef.current = null
      setStreamError(error instanceof Error && error.message ? error.message : "AI 请求失败，请重试。")
      setStep("error")
    }
  }

  function confirmSend() {
    if (!config || !config.baseUrl || !config.model) return
    const invalid = suggestionPromptError(draftText)
    if (invalid) { setInputError(invalid); setStep("input"); return }
    const payload: AiChatParams = {baseUrl: config.baseUrl, model: config.model, prompt: buildSuggestionPrompt(draftText), confirmed: true}
    void runSuggestion(payload)
  }

  function retry() {
    const payload = confirmedRef.current
    if (!payload || !config || payload.baseUrl !== config.baseUrl || payload.model !== config.model) { setStep("preview"); return }
    void runSuggestion(payload)
  }

  function stopStreaming() {
    stopInFlight()
    setStopped(true); setStreamError("")
    setStep("error")
  }

  async function submitSettings(e: FormEvent) {
    e.preventDefault()
    if (settingsBusy) return
    const valid = validateAiSettings(baseUrlDraft, modelDraft)
    if ("error" in valid) { setSettingsError(valid.error); setSettingsNotice(""); return }
    const key = resolveAiConfigureKey({saved: config, baseUrl: valid.baseUrl, model: valid.model, keyDraft, explicitNoKey})
    if ("error" in key) { setSettingsError(key.error); setSettingsNotice(""); return }
    const epoch = archiveEpochRef.current
    const hadKey = !!config?.hasKey
    if (test.status === "running") stopInFlight()
    setTest(IDLE_TEST); setSettingsBusy(true); setSettingsError(""); setSettingsNotice("")
    try {
      const res = await bridge.aiConfigure(valid.baseUrl, valid.model, key.apiKey)
      if (epoch !== archiveEpochRef.current || !mountedRef.current) return
      if ("error" in res) { setSettingsError(res.error); return }
      setConfig(res); setConfigLoaded(true); setConfigError("")
      setBaseUrlDraft(res.baseUrl); setModelDraft(res.model); setKeyDraft(""); setExplicitNoKey(false)
      confirmedRef.current = null; setStreamText(""); setStreamError(""); setStopped(false); setSuggestion(null)
      if (draftText.trim()) setReturnStep("preview")
      const cleared = hadKey && key.apiKey === "" && !res.hasKey
      setSettingsNotice(cleared ? "已保存配置，并清除了已保存的密钥。" : res.hasKey ? "已保存配置，密钥已遮挡保存。" : "已保存配置（未保存密钥）。")
    } catch (error) {
      if (epoch !== archiveEpochRef.current || !mountedRef.current) return
      setSettingsError(error instanceof Error && error.message ? error.message : "无法确认配置保存结果，请重试。")
    } finally {
      if (epoch === archiveEpochRef.current && mountedRef.current) setSettingsBusy(false)
    }
  }

  async function clearSavedKey() {
    if (!config || !config.hasKey || settingsBusy || test.status === "running") return
    const epoch = archiveEpochRef.current
    setSettingsBusy(true); setSettingsError(""); setSettingsNotice("")
    try {
      const res = await bridge.aiConfigure(config.baseUrl, config.model, "")
      if (epoch !== archiveEpochRef.current || !mountedRef.current) return
      if ("error" in res) { setSettingsError(res.error); return }
      setConfig(res); setConfigLoaded(true); setConfigError("")
      setBaseUrlDraft(res.baseUrl); setModelDraft(res.model); setKeyDraft(""); setExplicitNoKey(false)
      confirmedRef.current = null; setSuggestion(null)
      if (draftText.trim()) setReturnStep("preview")
      setSettingsNotice(res.hasKey ? "已保存配置，密钥仍处于保存状态。" : "已清除已保存的密钥。")
    } catch (error) {
      if (epoch !== archiveEpochRef.current || !mountedRef.current) return
      setSettingsError(error instanceof Error && error.message ? error.message : "无法确认清除结果，请重试。")
    } finally {
      if (epoch === archiveEpochRef.current && mountedRef.current) setSettingsBusy(false)
    }
  }

  function stopTest() {
    stopInFlight()
    setTest(IDLE_TEST)
  }

  async function startTest() {
    if (!config || !config.baseUrl || !config.model || test.status === "running" || settingsBusy) return
    stopInFlight()
    const run = runRef.current
    setSettingsError(""); setSettingsNotice("")
    setTest({status: "running", text: "", message: ""})
    const payload: AiChatParams = {baseUrl: config.baseUrl, model: config.model, prompt: AI_TEST_PROMPT, confirmed: true}
    try {
      const res = await bridge.aiChat(payload, {
        onId: id => { if (runRef.current === run) chatIdRef.current = id },
        onText: value => { if (runRef.current === run && mountedRef.current) setTest(prev => prev.status === "running" ? {...prev, text: value} : prev) },
      })
      if (runRef.current !== run || !mountedRef.current) return
      chatIdRef.current = null
      if ("cancelled" in res) { setTest(IDLE_TEST); return }
      if ("error" in res) { setTest({status: "error", text: "", message: res.error}); return }
      const reply = res.content.replace(/\s+/g, " ").trim()
      setTest({status: "ok", text: "", message: reply ? `连接成功，模型回复：${reply.length > 80 ? reply.slice(0, 79) + "…" : reply}` : "连接成功。"})
    } catch (error) {
      if (runRef.current !== run || !mountedRef.current) return
      chatIdRef.current = null
      setTest({status: "error", text: "", message: error instanceof Error && error.message ? error.message : "连接测试失败，请检查配置后重试。"})
    }
  }

  async function adopt(e: FormEvent) {
    e.preventDefault()
    if (savingRef.current) return
    const invalid = validateActionValues({focus, next, status: "进行中"})
    if (invalid) { setSaveError(invalid); return }
    let values: SaveValues
    try { values = buildAdoptedAction({focus, next}, originKey) }
    catch (error) { setSaveError(error instanceof Error && error.message ? error.message : "内容校验失败，请检查后重试。"); return }
    const epoch = archiveEpochRef.current
    savingRef.current = true
    setSaving(true); setSaveError("")
    try {
      const res = await save(values, null)
      if (epoch !== archiveEpochRef.current || !mountedRef.current) return
      if (!res.ok) {
        if (archiveRef.current !== save) { resetAfterArchiveSwitch(); return }
        setSaveError(res.error || "保存失败，请重试。"); return
      }
      justSavedRef.current = true
      setSavedKey(res.key ?? null)
      setStep("saved")
      onSavedRef.current()
    } catch {
      if (epoch !== archiveEpochRef.current || !mountedRef.current) return
      setSaveError("无法确认保存结果，请保留内容并检查档案。")
    } finally {
      if (epoch === archiveEpochRef.current && mountedRef.current) {
        savingRef.current = false
        setSaving(false)
      }
    }
  }

  const closeButton = (
    <button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭 AI 弹层" onClick={closeDialog} disabled={saving}>
      <X size={18} aria-hidden />
    </button>
  )

  function renderInput() {
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={Sparkles} accent="var(--series-5)" title="想推进什么？" actions={closeButton} />
        <form onSubmit={submitInput} className="flex flex-col gap-3 min-w-0">
          <label className="text-sm text-bone">想推进的事
            <input autoFocus value={draftText} onChange={e => { setDraftText(e.target.value); if (inputError) setInputError("") }}
              placeholder="比如，想换一份工作" className="mt-1 block w-full" autoComplete="off" />
          </label>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[11px] text-pewter">没有头绪？选一个方向：</span>
            {DIRECTIONS.map(d => (
              <button key={d} type="button" className="action !min-h-[32px] !px-2.5 !py-1 text-xs" onClick={() => pickDirection(d)}>{d}</button>
            ))}
          </div>
          {inputError && <p role="alert" className="m-0 text-xs text-flare break-words">{inputError}</p>}
          <p className="m-0 text-[11px] text-pewter leading-snug">只会发送你在这里确认的文字；不会读取全库、档案路径或历史。</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={QUIET_BUTTON} onClick={enterSettings}><Settings size={14} aria-hidden /> AI 设置</button>
            <button type="submit" className="action primary">下一步：预览 <ArrowRight size={14} aria-hidden /></button>
          </div>
        </form>
      </div>
    )
  }

  function renderPreview() {
    const prompt = buildSuggestionPrompt(draftText)
    const error = suggestionPromptError(draftText)
    const ready = !!config && !!config.baseUrl && !!config.model
    const endpoint = ready ? buildChatEndpoint(config!.baseUrl) : ""
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={ShieldCheck} accent="var(--series-5)" title="发送前确认" actions={closeButton} />
        <p className="m-0 text-xs text-ash leading-snug">确认后才会发起请求。以下是将发送给 AI 的完整内容：</p>
        <pre data-ai-prompt className="m-0 rounded-md border border-[color:var(--line-2)] bg-[var(--surface-1)] p-3 text-xs leading-relaxed text-bone whitespace-pre-wrap break-words max-h-[220px] overflow-auto">{prompt}</pre>
        <dl className="m-0 grid grid-cols-1 gap-1 text-xs min-w-0">
          <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-pewter shrink-0">目标地址</dt><dd className="m-0 font-mono break-all text-bone">{endpoint || "—"}</dd></div>
          <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-pewter shrink-0">模型</dt><dd className="m-0 font-mono break-all text-bone">{config?.model || "—"}</dd></div>
          <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-pewter shrink-0">密钥</dt><dd className="m-0 text-bone">{ready ? (config!.hasKey ? "已保存（已遮挡，不会显示）" : "未保存（无密钥请求）") : "—"}</dd></div>
        </dl>
        {configError && <p role="alert" className="m-0 text-xs text-flare break-words">{configError}</p>}
        {!configLoaded && !configError && <p className="m-0 text-xs text-ash">正在读取 AI 配置…</p>}
        {configLoaded && !configError && !ready && (
          <div className="rounded-md border border-[color:var(--line-2)] p-2.5 flex flex-wrap items-center gap-2">
            <p className="m-0 text-xs text-warn flex-1 min-w-[160px]">还没有配置 AI 服务（接口地址与模型）。</p>
            <button type="button" className="action !min-h-[32px]" onClick={enterSettings}>打开 AI 设置</button>
          </div>
        )}
        {error && <p role="alert" className="m-0 text-xs text-flare break-words">{error}</p>}
        <p className="m-0 text-[11px] text-pewter leading-snug">只发送以上内容；不读取全库、档案路径或历史。{originKey ? ` 采纳时会保留来源记录 ${originKey}。` : ""}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={QUIET_BUTTON} onClick={enterSettings}><Settings size={14} aria-hidden /> AI 设置</button>
          <button type="button" className="action" onClick={goInput}>返回修改</button>
          <button type="button" className="action primary" onClick={confirmSend} disabled={!ready || !!error}>确认发送</button>
        </div>
      </div>
    )
  }

  function renderStreaming() {
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={Sparkles} accent="var(--series-5)" title="正在生成建议" actions={closeButton} />
        <p role="status" aria-live="polite" className="m-0 text-xs text-ash">AI 正在返回内容，完成后会校验结构；你可以随时停止。</p>
        <pre aria-label="AI 正在返回的内容" className="m-0 rounded-md border border-[color:var(--line-2)] bg-[var(--surface-1)] p-3 text-xs leading-relaxed text-bone whitespace-pre-wrap break-words max-h-[220px] overflow-auto min-h-[64px]">{streamText || "…"}</pre>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="action" onClick={stopStreaming}><Square size={13} aria-hidden /> 停止</button>
        </div>
      </div>
    )
  }

  function renderError() {
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={Sparkles} accent="var(--flare)" title={stopped ? "已停止" : "这次没有成功"} actions={closeButton} />
        <p role="alert" className="m-0 text-sm text-flare break-words">{stopped ? "已停止生成，没有写入任何内容；你的输入仍然保留。" : (streamError || "AI 请求失败，请重试。")}</p>
        <p className="m-0 text-[11px] text-pewter leading-snug">失败或停止都不会写入档案，也不会丢掉你填写的输入。</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className={QUIET_BUTTON} onClick={enterSettings}><Settings size={14} aria-hidden /> AI 设置</button>
          <button type="button" className="action" onClick={goInput}>返回修改</button>
          <button type="button" className="action primary" onClick={retry}><RotateCcw size={14} aria-hidden /> 重试</button>
        </div>
      </div>
    )
  }

  function renderResult() {
    const extras: Array<{label: string; value: string}> = suggestion ? [
      {label: "目标", value: suggestion.goal}, {label: "项目", value: suggestion.project}, {label: "里程碑", value: suggestion.milestone},
    ].filter(item => item.value) : []
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={Sparkles} accent="var(--series-5)" title="AI 建议草稿 · 请核对后采纳" actions={closeButton} />
        <form onSubmit={adopt} className="flex flex-col gap-3 min-w-0">
          <label className="text-sm text-bone">今日重点
            <input autoFocus value={focus} onChange={e => { setFocus(e.target.value); if (saveError) setSaveError("") }} disabled={saving} className="mt-1 block w-full" />
          </label>
          <label className="text-sm text-bone">下一步行动
            <input value={next} onChange={e => { setNext(e.target.value); if (saveError) setSaveError("") }} disabled={saving} className="mt-1 block w-full" />
          </label>
          <details className="rounded-md border border-[color:var(--line-2)] p-2.5 min-w-0">
            <summary className="cursor-pointer select-none text-xs font-semibold text-ash hover:text-halo">展开目标 / 项目 / 里程碑建议草稿（仅参考，不会写入）</summary>
            {extras.length === 0 ? (
              <p className="m-0 mt-2 text-xs text-ash">本次没有额外的目标、项目或里程碑建议。</p>
            ) : (
              <dl className="m-0 mt-2 flex flex-col gap-1.5 text-xs min-w-0">
                {extras.map(item => (
                  <div key={item.label} className="flex flex-col gap-0.5 min-w-0">
                    <dt className="text-pewter">{item.label}草稿</dt>
                    <dd className="m-0 text-bone break-words">{item.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <p className="m-0 mt-2 text-[11px] text-pewter leading-snug">这些只是建议草稿，本期不会写入档案，也不会保存成完整计划。</p>
          </details>
          {saveError && <p role="alert" className="m-0 text-xs text-flare break-words">{saveError}</p>}
          <p className="m-0 text-[11px] text-pewter leading-snug">
            采纳后只会写入一条今日行动（状态：进行中）；AI 建议仅供参考，你可以直接修改上面的重点与下一步。
            {originKey ? <> 将保留来源记录 <span className="font-mono">{originKey}</span>。</> : null}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="action" onClick={goInput} disabled={saving}>返回修改</button>
            <button type="submit" className="action primary" disabled={saving}>{saving ? "写入中…" : "采纳并加入今日"}</button>
          </div>
        </form>
      </div>
    )
  }

  function renderSaved() {
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={ShieldCheck} accent="var(--series-3)" title="已加入今日行动" actions={closeButton} />
        <p role="status" className="m-0 text-sm text-bone break-words">已写入一条今日行动：{focus}</p>
        {savedKey && <p className="m-0 text-xs text-ash">记录版本 <span className="font-mono text-halo">{savedKey}</span></p>}
        <p className="m-0 text-[11px] text-pewter leading-snug">只写入了这一条行动；目标、项目、里程碑建议没有写入档案。</p>
        <div className="flex justify-end"><button type="button" className="action primary" onClick={closeDialog}>完成</button></div>
      </div>
    )
  }

  function renderSettings() {
    const valid = validateAiSettings(baseUrlDraft, modelDraft)
    const endpointPreview = valid.ok ? buildChatEndpoint(valid.baseUrl) : ""
    const normalizedDraft = normalizeAiBaseUrl(baseUrlDraft)
    const addressChanged = !!config && normalizedDraft !== "" && config.baseUrl !== normalizedDraft
    const testRunning = test.status === "running"
    const canTest = !!config && !!config.baseUrl && !!config.model && !settingsBusy && !testRunning
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={Settings} accent="var(--series-5)" title="AI 设置" actions={
          <div className="flex items-center gap-2">
            <button type="button" className="action !min-h-[34px]" onClick={leaveSettings} disabled={settingsBusy}><ArrowLeft size={14} aria-hidden /> 返回</button>
            {closeButton}
          </div>
        } />
        {!configLoaded && !configError && <p className="m-0 text-xs text-ash">正在读取 AI 配置…</p>}
        {configError && <p role="alert" className="m-0 text-xs text-flare break-words">{configError}</p>}
        <form onSubmit={submitSettings} className="flex flex-col gap-3 min-w-0">
          <label className="text-sm text-bone">接口地址（含 /v1 等前缀）
            <input value={baseUrlDraft} onChange={e => { setBaseUrlDraft(e.target.value); setExplicitNoKey(false) }} disabled={settingsBusy}
              placeholder="https://api.example.com/v1" className="mt-1 block w-full font-mono" autoComplete="off" spellCheck={false} />
          </label>
          <label className="text-sm text-bone">模型
            <input value={modelDraft} onChange={e => setModelDraft(e.target.value)} disabled={settingsBusy}
              placeholder="例如：gpt-4o-mini" className="mt-1 block w-full font-mono" autoComplete="off" spellCheck={false} />
          </label>
          {endpointPreview && <p className="m-0 text-[11px] text-pewter leading-snug break-all">实际请求地址：<span className="font-mono">{endpointPreview}</span></p>}
          <div className="flex flex-col gap-2 rounded-md border border-[color:var(--line-2)] p-2.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-bone"><KeyRound size={14} aria-hidden /> API 密钥</span>
              <span className="text-[11px] text-pewter">{config?.hasKey ? "已保存密钥（已遮挡，界面不会回显）" : "未保存密钥"}</span>
            </div>
            <label className="text-xs text-ash">{config?.hasKey ? "输入新密钥可替换；留空表示沿用已保存的密钥" : "输入密钥（可留空表示无密钥）"}
              <input type="password" value={keyDraft} onChange={e => setKeyDraft(e.target.value)} disabled={settingsBusy || explicitNoKey}
                placeholder={config?.hasKey ? "已保存（已遮挡）" : "未配置"} className="mt-1 block w-full" autoComplete="new-password" name="ai-api-key" />
            </label>
            {addressChanged && (
              <label className="flex items-center gap-2 text-xs text-ash">
                <input type="checkbox" checked={explicitNoKey} disabled={settingsBusy} onChange={e => setExplicitNoKey(e.target.checked)} />
                {config?.baseUrl ? "接口地址已变更，此地址不使用密钥" : "此地址不使用密钥"}
              </label>
            )}
            {config?.hasKey && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="action !min-h-[32px]" onClick={clearSavedKey} disabled={settingsBusy || testRunning}><Trash2 size={14} aria-hidden /> 清除已保存密钥</button>
              </div>
            )}
          </div>
          {settingsError && <p role="alert" className="m-0 text-xs text-flare break-words">{settingsError}</p>}
          {settingsNotice && <p role="status" className="m-0 text-xs text-glow break-words">{settingsNotice}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {testRunning ? (
              <button type="button" className="action" onClick={stopTest}><Square size={13} aria-hidden /> 停止测试</button>
            ) : (
              <button type="button" className="action" onClick={startTest} disabled={!canTest}><Wifi size={14} aria-hidden /> 测试连接</button>
            )}
            <button type="submit" className="action primary" disabled={settingsBusy}>{settingsBusy ? "保存中…" : "保存配置"}</button>
          </div>
        </form>
        <div className="rounded-md border border-[color:var(--line-2)] p-2.5 min-w-0 flex flex-col gap-1.5">
          <p className="m-0 text-[11px] text-pewter leading-snug">连接测试会调用已保存的配置，只发送固定语句：「{AI_TEST_PROMPT}」，不会发送你的输入。</p>
          {testRunning && (
            <>
              <p role="status" aria-live="polite" className="m-0 text-xs text-ash">正在测试连接…</p>
              {test.text && <pre className="m-0 text-xs text-bone whitespace-pre-wrap break-words max-h-[80px] overflow-auto">{test.text}</pre>}
            </>
          )}
          {test.status === "ok" && <p role="status" className="m-0 text-xs text-glow break-words">{test.message}</p>}
          {test.status === "error" && <p role="alert" className="m-0 text-xs text-flare break-words">{test.message}</p>}
        </div>
        <p className="m-0 text-[11px] text-pewter leading-snug">配置与密钥保存在 Windows 凭据管理器，不随档案移动；界面只显示是否已保存密钥。</p>
      </div>
    )
  }

  return (
    <Section name="ai-planner" accent="var(--series-5)">
      <SectionHead title="AI 帮我想第一步" icon={Sparkles} accent="var(--series-5)" meta="先预览，再确认" />
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <button type="button" className="action primary" onClick={openStart} aria-haspopup="dialog">
          <Sparkles size={15} aria-hidden /> AI 帮我想第一步
        </button>
        <button type="button" className={QUIET_BUTTON} onClick={openSettings} aria-haspopup="dialog">
          <Settings size={14} aria-hidden /> AI 设置
        </button>
      </div>
      <p className="m-0 text-[11px] text-pewter leading-snug">只发送你在弹层里确认的那句话与固定指令，不读取全库、档案路径或历史；采纳后只写入一条今日行动。</p>
      {open && (
        <dialog ref={dialogRef} className="glass-raised rounded-xl w-[640px] p-4 sm:p-6" aria-label="AI 帮我想第一步"
          onCancel={e => { e.preventDefault(); closeDialog() }}>
          {step === "input" && renderInput()}
          {step === "preview" && renderPreview()}
          {step === "streaming" && renderStreaming()}
          {step === "error" && renderError()}
          {step === "result" && renderResult()}
          {step === "saved" && renderSaved()}
          {step === "settings" && renderSettings()}
        </dialog>
      )}
    </Section>
  )
}

// AI planner: previewed, explicitly confirmed one-step suggestions over the desktop bridge.
// Only the text the user confirms is sent; nothing is written until the user adopts the editable draft.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react"
import { ArrowLeft, ArrowRight, KeyRound, RotateCcw, Settings, ShieldCheck, Sparkles, Square, Trash2, Wifi, X } from "lucide-react"
import { bridge, type AiChatParams, type AiConfig, type SaveValues } from "./bridge"
import type { PlanSaveItemInput, Snapshot, SnapshotRecord } from "./bridge"
import { SectionHead } from "./pulse/marks"
import type { TodaySave } from "./todayActions"
import { validateActionValues } from "./todayModel"
import { PlanReviewPanel } from "./planReviewPanel"
import {
  batchActionSavedKey, buildPendingRetryItems, buildPlanBatchItems, buildRetryReviewBatchItems, batchProgressSummary,
  canEditBatchItem, createReviewItemsFromSuggestion, executePlanBatchAttempt, generatePlanUid,
  hasPendingNewReviewItems, isBatchInteractionLocked, reconcileBatchWithSnapshot,
  syncProgressWithReviewModes, syncReviewActionDraft, updateReviewItem,
  type BatchItemProgress, type PlanReviewItem, type ReviewSlot,
} from "./planReview"
import { isQuickPlanPathLocked, type PlanBatchFn, type PlanRefreshFn } from "./planViewModel"
import {
  AI_TEST_PROMPT, aiConfigReady, aiSettingsDirty, buildAdoptedAction, buildChatEndpoint, buildSuggestionPrompt, normalizeAiBaseUrl,
  parseAiSuggestion, resolveAiConfigureKey, sourceKeyForText, suggestionPromptError, validateAiSettings, type AiSuggestion,
} from "./aiModel"

type Step = "input" | "preview" | "streaming" | "result" | "error" | "saved" | "settings"
type TestState = {status: "idle" | "running" | "ok" | "error"; text: string; message: string}
const IDLE_TEST: TestState = {status: "idle", text: "", message: ""}
const DIRECTIONS = ["投简历", "恢复跑步", "读完一本书"]
const QUIET_BUTTON = "action !min-h-[34px] !border-transparent !bg-transparent !px-2 text-pewter"

export function AiPlanner({text, sourceKey, save, onSaved, triggerLabel = "AI 帮我想第一步", defaultFullPlan = false, book, rows = [], all = {}, planBatch, refreshArchive, onOpenPlan, onPlanLockChange, onOpenKey}: {
  text: string
  sourceKey?: string
  save: TodaySave
  onSaved: () => void
  triggerLabel?: string
  defaultFullPlan?: boolean
  book?: Snapshot | null
  rows?: SnapshotRecord[]
  all?: Record<string, SnapshotRecord>
  planBatch?: PlanBatchFn
  refreshArchive?: PlanRefreshFn
  onOpenPlan?: () => void
  onPlanLockChange?: (locked: boolean) => void
  onOpenKey?: (key: string) => void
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
  const [reviewItems, setReviewItems] = useState<PlanReviewItem[]>([])
  const [reviewOpen, setReviewOpen] = useState(defaultFullPlan)
  const [reviewStep, setReviewStep] = useState<"edit" | "confirm" | "result">("edit")
  const [batchItems, setBatchItems] = useState<PlanSaveItemInput[]>([])
  const [batchProgress, setBatchProgress] = useState<BatchItemProgress[]>([])
  const [confirmedChecked, setConfirmedChecked] = useState(false)
  const [planError, setPlanError] = useState("")
  const [planNotice, setPlanNotice] = useState("")
  const [planSaving, setPlanSaving] = useState(false)
  const [batchAttempted, setBatchAttempted] = useState(false)
  const configReady = aiConfigReady(config, configLoaded, configError)
  const formDirty = aiSettingsDirty(config, baseUrlDraft, modelDraft, keyDraft, explicitNoKey)

  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const runRef = useRef(0)
  const chatIdRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const savingRef = useRef(false)
  const planSavingRef = useRef(false)
  const batchProgressRef = useRef<BatchItemProgress[]>([])
  const batchItemsRef = useRef<PlanSaveItemInput[]>([])
  const batchIdRef = useRef("")
  const batchAttemptedRef = useRef(false)
  const batchOriginRef = useRef<string | undefined>(undefined)
  const actionCleanedRef = useRef(false)
  const onPlanLockChangeRef = useRef(onPlanLockChange)
  onPlanLockChangeRef.current = onPlanLockChange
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
      configSeqRef.current += 1
      const id = chatIdRef.current
      chatIdRef.current = null
      if (id) void bridge.aiCancel(id).catch(() => {})
      onPlanLockChangeRef.current?.(false)
    }
  }, [])

  useEffect(() => {
    onPlanLockChangeRef.current?.(isBatchInteractionLocked(batchProgress, planSaving) || saving)
  }, [batchProgress, planSaving, saving])

  useEffect(() => {
    if (propsRef.current.text === text && propsRef.current.sourceKey === sourceKey) return
    propsRef.current = {text, sourceKey}
    if (batchAttemptedRef.current || isBatchInteractionLocked(batchProgressRef.current, false)) return
    setDraftText(text)
    setOriginKey(sourceKey)
  }, [text, sourceKey])

  const stopInFlight = useCallback(() => {
    runRef.current += 1
    const id = chatIdRef.current
    chatIdRef.current = null
    if (id) void bridge.aiCancel(id).catch(() => {})
  }, [])

  const loadConfig = useCallback(async () => {
    const seq = ++configSeqRef.current
    setConfig(null)
    setConfigLoaded(false)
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

  function resetBatchSessionState() {
    batchAttemptedRef.current = false; setBatchAttempted(false)
    batchOriginRef.current = undefined; actionCleanedRef.current = false
    batchProgressRef.current = []; setBatchProgress([])
    batchItemsRef.current = []; setBatchItems([])
    setReviewItems([]); setReviewStep("edit"); setReviewOpen(defaultFullPlan)
    setConfirmedChecked(false); setPlanError(""); setPlanNotice("")
  }

  function markBatchAttemptedOnce() {
    if (!batchAttemptedRef.current) {
      batchAttemptedRef.current = true
      setBatchAttempted(true)
      batchOriginRef.current = originKey
    } else if (!batchOriginRef.current) {
      batchOriginRef.current = originKey
    }
  }

  function resetFlow() {
    confirmedRef.current = null
    setStreamText(""); setStreamError(""); setStopped(false)
    setSuggestion(null); setFocus(""); setNext(""); setSaveError(""); setSavedKey(null)
    setSettingsError(""); setSettingsNotice(""); setTest(IDLE_TEST); setInputError("")
    setKeyDraft(""); setExplicitNoKey(false)
    resetBatchSessionState()
    batchIdRef.current = ""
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

  function closeDialog(): boolean {
    if (savingRef.current || planSavingRef.current || isBatchInteractionLocked(batchProgressRef.current, false)) return false
    if (batchAttemptedRef.current && hasPendingNewReviewItems(reviewItems, batchProgressRef.current)) {
      return discardPlanDraft()
    }
    if (step === "streaming" || test.status === "running") stopInFlight()
    confirmedRef.current = null
    setOpen(false)
    onPlanLockChangeRef.current?.(false)
    setStreamText(""); setStreamError(""); setStopped(false)
    setSuggestion(null); setSaveError(""); setSavedKey(null)
    setTest(IDLE_TEST); setSettingsError(""); setSettingsNotice(""); setInputError("")
    setKeyDraft(""); setExplicitNoKey(false)
    resetBatchSessionState()
    return true
  }

  function goInput() {
    if (planSavingRef.current || reviewStep === "confirm" || batchAttemptedRef.current || isBatchInteractionLocked(batchProgressRef.current, false)) return
    if (step === "streaming" || test.status === "running") stopInFlight()
    resetBatchSessionState()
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

  function changeDraft(value: string) {
    setDraftText(value)
    if (inputError) setInputError("")
    setOriginKey(prev => sourceKeyForText(prev, value, propsRef.current.text))
  }

  function pickDirection(value: string) {
    setDraftText(value); setOriginKey(undefined); setInputError(""); confirmedRef.current = null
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
      setReviewItems(createReviewItemsFromSuggestion(parsed.suggestion))
      setReviewOpen(defaultFullPlan || Boolean(parsed.suggestion.goal || parsed.suggestion.project || parsed.suggestion.milestone))
      resetBatchSessionState()
      setReviewOpen(defaultFullPlan || Boolean(parsed.suggestion.goal || parsed.suggestion.project || parsed.suggestion.milestone))
      batchIdRef.current = "b-" + generatePlanUid()
      setStep("result")
    } catch (error) {
      if (runRef.current !== run || !mountedRef.current) return
      chatIdRef.current = null
      setStreamError(error instanceof Error && error.message ? error.message : "AI 请求失败，请重试。")
      setStep("error")
    }
  }

  function confirmSend() {
    if (!configReady || !config) return
    const invalid = suggestionPromptError(draftText)
    if (invalid) { setInputError(invalid); setStep("input"); return }
    const payload: AiChatParams = {baseUrl: config.baseUrl, model: config.model, prompt: buildSuggestionPrompt(draftText), confirmed: true}
    void runSuggestion(payload)
  }

  function retry() {
    const payload = confirmedRef.current
    if (!configReady || !config || !payload || payload.baseUrl !== config.baseUrl || payload.model !== config.model) { setStep("preview"); return }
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
    const hadKey = !!config?.hasKey
    if (test.status === "running") stopInFlight()
    setTest(IDLE_TEST); setSettingsBusy(true); setSettingsError(""); setSettingsNotice("")
    try {
      const res = await bridge.aiConfigure(valid.baseUrl, valid.model, key.apiKey)
      if (!mountedRef.current) return
      if ("error" in res) { setSettingsError(res.error); return }
      setConfig(res); setConfigLoaded(true); setConfigError("")
      setBaseUrlDraft(res.baseUrl); setModelDraft(res.model); setKeyDraft(""); setExplicitNoKey(false)
      confirmedRef.current = null; setStreamText(""); setStreamError(""); setStopped(false); setSuggestion(null)
      if (draftText.trim()) setReturnStep("preview")
      const cleared = hadKey && key.apiKey === "" && !res.hasKey
      setSettingsNotice(cleared ? "已保存配置，并清除了已保存的密钥。" : res.hasKey ? "已保存配置，密钥已遮挡保存。" : "已保存配置（未保存密钥）。")
    } catch (error) {
      if (!mountedRef.current) return
      setSettingsError(error instanceof Error && error.message ? error.message : "无法确认配置保存结果，请重试。")
    } finally {
      if (mountedRef.current) setSettingsBusy(false)
    }
  }

  async function clearSavedKey() {
    if (!config || !config.hasKey || settingsBusy || test.status === "running") return
    setSettingsBusy(true); setSettingsError(""); setSettingsNotice("")
    try {
      const res = await bridge.aiConfigure(config.baseUrl, config.model, "")
      if (!mountedRef.current) return
      if ("error" in res) { setSettingsError(res.error); return }
      setConfig(res); setConfigLoaded(true); setConfigError("")
      setBaseUrlDraft(res.baseUrl); setModelDraft(res.model); setKeyDraft(""); setExplicitNoKey(false)
      confirmedRef.current = null; setSuggestion(null)
      if (draftText.trim()) setReturnStep("preview")
      setSettingsNotice(res.hasKey ? "已保存配置，密钥仍处于保存状态。" : "已清除已保存的密钥。")
    } catch (error) {
      if (!mountedRef.current) return
      setSettingsError(error instanceof Error && error.message ? error.message : "无法确认清除结果，请重试。")
    } finally {
      if (mountedRef.current) setSettingsBusy(false)
    }
  }

  function stopTest() {
    stopInFlight()
    setTest(IDLE_TEST)
  }

  async function startTest() {
    if (!configReady || !config || formDirty || test.status === "running" || settingsBusy) return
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
    if (savingRef.current || planSavingRef.current || reviewStep === "confirm" || batchAttemptedRef.current || isBatchInteractionLocked(batchProgressRef.current, false)) return
    const invalid = validateActionValues({focus, next, status: "进行中"})
    if (invalid) { setSaveError(invalid); return }
    let values: SaveValues
    try { values = buildAdoptedAction({focus, next}, originKey) }
    catch (error) { setSaveError(error instanceof Error && error.message ? error.message : "内容校验失败，请检查后重试。"); return }
    savingRef.current = true
    setSaving(true); setSaveError("")
    try {
      const res = await save(values, null)
      if (!mountedRef.current) return
      if (!res.ok) { setSaveError(res.error || "保存失败，请重试。"); return }
      setSavedKey(res.key ?? null)
      setStep("saved")
      onSavedRef.current()
    } catch {
      if (!mountedRef.current) return
      setSaveError("无法确认保存结果，请保留内容并检查档案。")
    } finally {
      if (mountedRef.current) {
        savingRef.current = false
        setSaving(false)
      }
    }
  }

  const canPlanReview = Boolean(planBatch && refreshArchive && book)
  const allForReview = (): Record<string, SnapshotRecord> => {
    if (all && Object.keys(all).length) return all
    const out: Record<string, SnapshotRecord> = {}
    for (const r of book?.records || rows || []) if (r) out[r.key] = r
    return out
  }

  function changeQuickActionFocus(value: string) {
    if (isQuickPlanPathLocked({saving: savingRef.current, planSaving: planSavingRef.current, reviewStep, batchAttempted: batchAttemptedRef.current})) return
    setFocus(value)
    setReviewItems(prev => updateReviewItem(prev, "action", {title: value}))
    if (saveError) setSaveError("")
  }

  function changeQuickActionNext(value: string) {
    if (isQuickPlanPathLocked({saving: savingRef.current, planSaving: planSavingRef.current, reviewStep, batchAttempted: batchAttemptedRef.current})) return
    setNext(value)
    setReviewItems(prev => updateReviewItem(prev, "action", {step: value}))
    if (saveError) setSaveError("")
  }

  function changePlanReviewItem(slot: ReviewSlot, patch: Partial<PlanReviewItem>) {
    if (planSavingRef.current || isBatchInteractionLocked(batchProgressRef.current, false)) return
    const curP = batchProgressRef.current.find(p => p.itemId === slot)
    if (curP && !canEditBatchItem(curP)) return
    const nextReview = updateReviewItem(reviewItems, slot, patch)
    if (slot === "action") {
      const act = nextReview.find(r => r.slot === "action")
      if (act) { setFocus(act.title); setNext(act.step) }
    }
    setReviewItems(nextReview)
    const nextProg = syncProgressWithReviewModes(nextReview, batchProgressRef.current)
    if (nextProg.length !== batchProgressRef.current.length) {
      batchProgressRef.current = nextProg
      setBatchProgress(nextProg)
    }
    if (planError) setPlanError("")
  }

  function maybeClearComposerForSavedAction(prog: BatchItemProgress[]) {
    const key = batchActionSavedKey(prog)
    if (key && !actionCleanedRef.current) {
      actionCleanedRef.current = true
      onSavedRef.current()
    }
  }

  async function runPlanBatchItems(itemsToSend: PlanSaveItemInput[]) {
    if (!planBatch || planSavingRef.current || itemsToSend.length === 0) return
    markBatchAttemptedOnce()
    if (!batchIdRef.current) batchIdRef.current = "b-" + generatePlanUid()
    planSavingRef.current = true
    setPlanSaving(true); setPlanError(""); setPlanNotice("")
    try {
      const outcome = await executePlanBatchAttempt({
        progress: batchProgressRef.current, items: itemsToSend, batchId: batchIdRef.current,
        send: req => planBatch(req),
      })
      if (!mountedRef.current) return
      const nextProg = syncProgressWithReviewModes(reviewItems, outcome.progress)
      batchProgressRef.current = nextProg
      setBatchProgress(nextProg)
      setReviewStep("result"); setReviewOpen(true); setConfirmedChecked(false)
      if (outcome.uncertain) {
        setPlanError(""); setPlanNotice("")
      } else if (outcome.rejected) {
        const msg = "error" in outcome.result ? outcome.result.error : "整批未写入。"
        setPlanError(`本次整批未写入：${msg}。已成功写入的旧项不受影响，可修改后重新预览确认。`)
      } else {
        // 只有核对一致的已提交结果确认行动写入成功才按原规则清理今日输入；只清理一次，失败项草稿与来源保留
        maybeClearComposerForSavedAction(nextProg)
        const s = batchProgressSummary(nextProg)
        const pendingNow = nextProg.filter(p => p.phase !== "saved").length
        setPlanNotice(pendingNow === 0
          ? "所选规划批次已确认写入（下方为真实精确版本键）。"
          : `批次行动${batchActionSavedKey(nextProg) ? "已确认写入并已按规则清理今日输入" : "尚未写入（今日输入保留）"}；已写入 ${s.saved} 项，未写入 ${nextProg.filter(p => p.phase === "failed").length} 项，失败项草稿与来源保留，可修改后重走预览确认。`)
      }
    } finally {
      planSavingRef.current = false
      if (mountedRef.current) setPlanSaving(false)
    }
  }

  function buildNextReviewPayload(): { ok: true; items: PlanSaveItemInput[] } | { ok: false; error: string } {
    const allMap = allForReview()
    const synced = syncReviewActionDraft(reviewItems, focus, next)
    const isRetry = batchAttemptedRef.current || batchProgressRef.current.length > 0
    const effectiveOrigin = isRetry ? batchOriginRef.current : originKey
    const completed = new Map(batchProgressRef.current.filter(p => p.phase === "saved").map(p => [p.itemId, p.key]))
    const built = isRetry
      ? buildRetryReviewBatchItems(synced, completed, allMap, effectiveOrigin)
      : buildPlanBatchItems(synced, allMap, effectiveOrigin)
    return "error" in built ? { ok: false, error: built.error } : built
  }

  function goPlanConfirm() {
    if (!canPlanReview || planSavingRef.current || isBatchInteractionLocked(batchProgressRef.current, false)) return
    if (!batchAttemptedRef.current) batchOriginRef.current = originKey
    const built = buildNextReviewPayload()
    if ("error" in built) { setPlanError(built.error); return }
    batchItemsRef.current = built.items
    setBatchItems(built.items)
    setConfirmedChecked(false); setPlanError(""); setPlanNotice("")
    setReviewStep("confirm"); setReviewOpen(true)
  }

  function confirmPlanSave() {
    if (!confirmedChecked || reviewStep !== "confirm" || planSavingRef.current || !batchItemsRef.current.length) return
    void runPlanBatchItems(batchItemsRef.current)
  }

  function retryPlanEdited() {
    if (!canPlanReview || planSavingRef.current || isBatchInteractionLocked(batchProgressRef.current, false)) return
    const cleaned = syncProgressWithReviewModes(reviewItems, batchProgressRef.current)
    batchProgressRef.current = cleaned
    setBatchProgress(cleaned)
    if (!hasPendingNewReviewItems(reviewItems, cleaned)) {
      setPlanError(""); setReviewStep("result")
      setPlanNotice("剩余未写入条目已全部改为跳过或关联已有：没有待写入的新建条目，未执行写盘；已写入版本与今日未采纳草稿保持不变。")
      return
    }
    if (!batchOriginRef.current) batchOriginRef.current = originKey
    const built = buildNextReviewPayload()
    if ("error" in built) { setPlanError(built.error); return }
    batchItemsRef.current = built.items
    setBatchItems(built.items)
    setConfirmedChecked(false); setPlanError(""); setPlanNotice("")
    setReviewStep("confirm"); setReviewOpen(true)
  }

  function retryPlanOriginal() {
    if (planSavingRef.current) return
    markBatchAttemptedOnce()
    const items = buildPendingRetryItems(batchItemsRef.current, batchProgressRef.current)
    if (items.length === 0) return
    void runPlanBatchItems(items)
  }

  async function refreshReconcilePlan() {
    if (!refreshArchive || planSavingRef.current) return
    planSavingRef.current = true
    setPlanSaving(true); setPlanError(""); setPlanNotice("正在从磁盘只读核对档案…")
    try {
      const snap = await refreshArchive()
      if (!mountedRef.current) return
      if ("error" in snap) { setPlanNotice(""); setPlanError(`只读核对未完成（未应用结果）：${snap.error}`); return }
      const nextProg = syncProgressWithReviewModes(reviewItems, reconcileBatchWithSnapshot(batchProgressRef.current, batchItemsRef.current, snap.records))
      batchProgressRef.current = nextProg
      setBatchProgress(nextProg)
      setPlanError("")
      setReviewStep("result"); setReviewOpen(true)
      maybeClearComposerForSavedAction(nextProg)
      const s = batchProgressSummary(nextProg)
      const pendingNow = nextProg.filter(p => p.phase !== "saved").length
      setPlanNotice(pendingNow === 0
        ? "已从磁盘只读核对到当前批次无剩余待写入项。"
        : `已只读刷新档案：已确认 ${s.saved} 项，待写入/处理 ${pendingNow} 项（核对不写任何文件）。`)
    } finally {
      planSavingRef.current = false
      if (mountedRef.current) setPlanSaving(false)
    }
  }

  function discardPlanDraft(): boolean {
    if (planSavingRef.current) return false
    if (!window.confirm("放弃剩余未写入的规划草稿并关闭弹层？已写入档案的版本会保留（不会删除）；放弃不会删除任何文件。确定放弃吗？")) return false
    resetBatchSessionState()
    onPlanLockChangeRef.current?.(false); setOpen(false); setStep("input"); setSuggestion(null)
    return true
  }
  const closeButton = (
    <button type="button" className="action !p-2 !min-h-[34px]" aria-label="关闭 AI 弹层" onClick={() => { closeDialog() }} disabled={saving || planSaving || isBatchInteractionLocked(batchProgress, false)}>
      <X size={18} aria-hidden />
    </button>
  )

  function renderInput() {
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={Sparkles} accent="var(--series-5)" title="想推进什么？" actions={closeButton} />
        <form onSubmit={submitInput} className="flex flex-col gap-3 min-w-0">
          <label className="text-sm text-bone">想推进的事
            <input autoFocus value={draftText} onChange={e => changeDraft(e.target.value)}
              placeholder="比如，想换一份工作" className="mt-1 block w-full" autoComplete="off" />
          </label>
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="text-[11px] text-pewter">没有头绪？选一个方向：</span>
            {DIRECTIONS.map(d => (
              <button key={d} type="button" className="action !min-h-[32px] !px-2.5 !py-1 text-xs" onClick={() => pickDirection(d)}>{d}</button>
            ))}
          </div>
          {inputError && <p role="alert" className="m-0 text-xs text-flare break-words">{inputError}</p>}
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
    const endpoint = configReady ? buildChatEndpoint(config!.baseUrl) : ""
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={ShieldCheck} accent="var(--series-5)" title="发送前确认" actions={closeButton} />
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-xs text-pewter">将发送这句话</span>
          <p data-ai-user-text className="m-0 rounded-md border border-[color:var(--line-2)] bg-[var(--surface-1)] p-3 text-[15px] leading-relaxed text-halo whitespace-pre-wrap break-words">{draftText.trim()}</p>
        </div>
        <dl className="m-0 grid grid-cols-1 gap-1.5 text-sm min-w-0">
          <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-pewter shrink-0">目标地址</dt><dd className="m-0 font-mono break-all text-bone">{endpoint || "—"}</dd></div>
          <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-pewter shrink-0">模型</dt><dd className="m-0 font-mono break-all text-bone">{configReady ? config!.model : "—"}</dd></div>
          <div className="flex flex-wrap gap-x-2 min-w-0"><dt className="text-pewter shrink-0">密钥</dt><dd className="m-0 text-bone">{configReady ? (config!.hasKey ? "已保存（已遮挡，不会显示）" : "未保存（无密钥请求）") : "—"}</dd></div>
        </dl>
        {configError && <p role="alert" className="m-0 text-xs text-flare break-words">{configError}</p>}
        {!configLoaded && !configError && <p className="m-0 text-xs text-ash">正在读取 AI 配置…</p>}
        {configLoaded && !configError && !configReady && (
          <div className="rounded-md border border-[color:var(--line-2)] p-2.5 flex flex-wrap items-center gap-2">
            <p className="m-0 text-xs text-warn flex-1 min-w-[160px]">还没有配置 AI 服务（接口地址与模型）。</p>
            <button type="button" className="action !min-h-[32px]" onClick={enterSettings}>打开 AI 设置</button>
          </div>
        )}
        {error && <p role="alert" className="m-0 text-xs text-flare break-words">{error}</p>}
        <details className="rounded-md border border-[color:var(--line-2)] p-2.5 min-w-0">
          <summary className="cursor-pointer select-none text-xs font-semibold text-ash hover:text-halo">查看固定指令与完整提示词</summary>
          <pre data-ai-prompt className="m-0 mt-2 text-xs leading-relaxed text-bone whitespace-pre-wrap break-words max-h-[200px] overflow-auto">{prompt}</pre>
        </details>
        <p className="m-0 text-[11px] text-pewter leading-snug">只发送以上这句话和固定指令，不读取全库、档案路径或历史；确认后才会发送。{originKey ? ` 采纳时保留来源记录 ${originKey}。` : ""}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="action" onClick={goInput}>返回修改</button>
          <button type="button" className="action primary" onClick={confirmSend} disabled={!configReady || !!error}>确认发送</button>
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
        <p role="alert" className="m-0 text-sm text-flare break-words">{stopped ? "已停止生成，没有写入任何内容；你的输入仍然保留。" : `${streamError || "AI 请求失败，请重试。"} 没有写入任何内容，你的输入仍然保留。`}</p>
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
    const reviewLocked = planSaving || isBatchInteractionLocked(batchProgress, false)
    const quickLocked = isQuickPlanPathLocked({saving, planSaving, reviewStep, batchAttempted}) || reviewLocked
    return (
      <div className="flex flex-col gap-3 min-w-0">
        <SectionHead icon={Sparkles} accent="var(--series-5)" title="AI 建议草稿 · 请核对后采纳" actions={closeButton} />
        <form onSubmit={adopt} className="flex flex-col gap-3 min-w-0">
          <label className="text-sm text-bone">今日重点
            <input autoFocus value={focus} onChange={e => changeQuickActionFocus(e.target.value)} disabled={quickLocked} className="mt-1 block w-full" />
          </label>
          <label className="text-sm text-bone">下一步行动
            <input value={next} onChange={e => changeQuickActionNext(e.target.value)} disabled={quickLocked} className="mt-1 block w-full" />
          </label>
          {!canPlanReview && extras.length > 0 && (
            <details className="rounded-md border border-[color:var(--line-2)] p-2.5 min-w-0">
              <summary className="cursor-pointer select-none text-xs font-semibold text-ash hover:text-halo">展开目标 / 项目 / 里程碑建议草稿（仅参考，不会写入）</summary>
              <dl className="m-0 mt-2 flex flex-col gap-1.5 text-xs min-w-0">
                {extras.map(item => (
                  <div key={item.label} className="flex flex-col gap-0.5 min-w-0">
                    <dt className="text-pewter">{item.label}草稿</dt>
                    <dd className="m-0 text-bone break-words">{item.value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          )}
          {saveError && <p role="alert" className="m-0 text-xs text-flare break-words">{saveError}</p>}
          <p className="m-0 text-[11px] text-pewter leading-snug" data-quick-path-lock={quickLocked ? "1" : "0"}>
            {quickLocked && batchAttempted
              ? "已提交过完整规划批次（或进入写回确认），为避免同一草稿重复新增行动已锁定顶部快捷写入；如需另一条今日行动，请完成核对关闭后手工添加。"
              : "快捷路径与下方行动草稿共用同一份重点/下一步，只写这一条「进行中」今日行动。"}
            {originKey ? <> 来源引用 <span className="font-mono">{originKey}</span>。</> : null}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="action" onClick={goInput} disabled={saving || reviewLocked || reviewStep === "confirm" || batchAttempted}>返回修改</button>
            <button type="submit" className="action primary" disabled={quickLocked}>{saving ? "写入中…" : "采纳并加入今日"}</button>
          </div>
        </form>
        {canPlanReview && (
          <div className="flex flex-col gap-3 min-w-0 pt-1 border-t border-[color:var(--line-1)]">
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 min-w-0">
              <span className="text-xs text-ash min-w-[200px] flex-1">完整规划审阅：逐项修改、选用（新建）、关联已有目标/项目/里程碑或跳过，写盘前单独确认。</span>
              <button type="button" className="action !min-h-[32px] text-xs" disabled={reviewLocked || planSaving}
                aria-expanded={reviewOpen} onClick={() => setReviewOpen(v => !v)} data-plan-toggle-review>
                {reviewOpen ? "收起完整规划审阅" : "展开完整规划审阅"}
              </button>
            </div>
            {reviewOpen && planBatch && refreshArchive && (
              <PlanReviewPanel
                bookFolder={book?.folder || ""}
                all={allForReview()}
                rows={rows || []}
                originKey={originKey}
                step={reviewStep}
                reviewItems={reviewItems}
                batchItems={batchItems}
                progress={batchProgress}
                batchAttempted={batchAttempted}
                saving={planSaving}
                confirmedChecked={confirmedChecked}
                error={planError}
                notice={planNotice}
                onUpdate={changePlanReviewItem}
                onGoConfirm={goPlanConfirm}
                onBackEdit={() => { if (!planSavingRef.current) { setReviewStep(batchAttemptedRef.current ? "result" : "edit"); setPlanError(""); setConfirmedChecked(false) } }}
                onToggleConfirm={setConfirmedChecked}
                onConfirmSave={confirmPlanSave}
                onRetryEdited={retryPlanEdited}
                onRefreshReconcile={() => { void refreshReconcilePlan() }}
                onRetryOriginal={retryPlanOriginal}
                onDiscardDraft={discardPlanDraft}
                onOpenKey={key => { if (!reviewLocked && closeDialog()) { onPlanLockChangeRef.current?.(false); onOpenKey?.(key) } }}
                onClose={() => { closeDialog() }}
                onOpenPlan={onOpenPlan ? () => { if (!reviewLocked && closeDialog()) { onPlanLockChangeRef.current?.(false); onOpenPlan() } } : undefined}
              />
            )}
          </div>
        )}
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
    const canTest = configReady && !formDirty && !settingsBusy && !testRunning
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
            <input value={baseUrlDraft} onChange={e => { setBaseUrlDraft(e.target.value); setKeyDraft(""); setExplicitNoKey(false) }} disabled={settingsBusy}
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
          {formDirty && <p className="m-0 text-[11px] text-warn">配置有未保存修改，保存后才能测试连接。</p>}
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
    <>
      <button type="button" className="action primary" data-ai-planner onClick={openStart} aria-haspopup="dialog">
        <Sparkles size={15} aria-hidden /> {triggerLabel}
      </button>
      <button type="button" className={QUIET_BUTTON} data-ai-settings onClick={openSettings} aria-haspopup="dialog" aria-label="AI 设置">
        <Settings size={14} aria-hidden /> AI 设置
      </button>
      {open && (
        <dialog ref={dialogRef} className="glass-raised rounded-xl w-[780px] max-w-[94vw] max-h-[88vh] overflow-y-auto p-4 sm:p-6" aria-label="AI 规划与今日建议"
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
    </>
  )
}

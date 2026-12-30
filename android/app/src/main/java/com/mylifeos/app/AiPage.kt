package com.mylifeos.app

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.text.method.PasswordTransformationMethod
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

internal class AiSaveGuard {
    var saving: Boolean = false
        private set
    var uncertain: Boolean = false
        private set
    private var attempted = false

    fun beginSubmit(): Boolean {
        if (saving) return false
        saving = true
        uncertain = false
        attempted = true
        return true
    }

    /** 壳层 saveBusyListener 回调；返回是否需要重绘。 */
    fun onBusyChanged(savingNow: Boolean): Boolean {
        if (savingNow) {
            if (saving) return false
            saving = true
            return true
        }
        if (!saving) return false
        saving = false
        uncertain = attempted
        attempted = false
        return true
    }

    fun onSubmitThrew() {
        saving = false
        uncertain = true
        attempted = false
    }

    fun reset() {
        saving = false
        uncertain = false
        attempted = false
    }
}

fun showAi(host: MainActivity) {
    if (host.isFinishing || host.isDestroyed) return
    val controller = AiPageController(host)
    try {
        host.showPage("AI 今日行动", controller.view)
        controller.bindHostListener()
    } catch (e: Exception) {
        controller.dispose()
        throw e
    }
}

internal class AiPageController(private val host: MainActivity) {
    private enum class Screen { MAIN, SETTINGS }
    private enum class Step { INPUT, PREVIEW, LOADING, EDIT, CONFIRM }

    private sealed class ConfigState {
        object Loading : ConfigState()
        object Missing : ConfigState()
        class Ready(val config: AiConfig) : ConfigState()
        class Failed(val message: String) : ConfigState()
    }

    private class ButtonSpec(
        val label: String,
        val primary: Boolean,
        val enabled: Boolean,
        val onClick: () -> Unit,
    )

    private val context: Context = host
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "mylifeos-ai").apply { isDaemon = true }
    }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val configStore = AiConfigStore(host.applicationContext)
    private val httpClient = AiHttpClient()
    private val saveGuard = AiSaveGuard()
    private val saveBusyListener: (Boolean) -> Unit = { saving -> onSaveBusyChanged(saving) }

    val view: LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(AiUi.BG)
        setPadding(AiUi.dp(context, 18), AiUi.dp(context, 12), AiUi.dp(context, 18), AiUi.dp(context, 28))
        setAccessibilityPaneTitle("AI 今日行动")
        layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
    }

    private var disposed = false
    private var screen = Screen.MAIN
    private var step = Step.INPUT
    private var configState: ConfigState = ConfigState.Loading
    private var configSaving = false

    private var draftText = ""
    private var inputError = ""
    private var notice = ""
    private var previewError = ""
    private var promptExpanded = false
    private var suggestionFocus = ""
    private var suggestionNext = ""
    private var editError = ""
    private var confirmDraft: Draft? = null

    private var settingsBaseUrl = ""
    private var settingsModel = ""
    private var settingsKey = ""
    private var settingsNoKey = false
    private var settingsError = ""

    private var requestGeneration = 0
    private var activeCall: AiHttpCall? = null

    init {
        view.addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
            override fun onViewAttachedToWindow(v: View) {}
            override fun onViewDetachedFromWindow(v: View) { dispose() }
        })
        render()
        loadConfig()
    }

    fun bindHostListener() {
        if (!disposed) host.saveBusyListener = saveBusyListener
    }

    private fun onSaveBusyChanged(saving: Boolean) {
        if (disposed) return
        val apply = {
            if (!disposed && saveGuard.onBusyChanged(saving) && screen == Screen.MAIN && step == Step.CONFIRM) {
                render()
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            apply()
        } else {
            mainHandler.post { if (!disposed) apply() }
        }
    }

    fun dispose() {
        if (disposed) return
        disposed = true
        if (host.saveBusyListener === saveBusyListener) host.saveBusyListener = null
        requestGeneration++
        activeCall?.cancel()
        activeCall = null
        mainHandler.removeCallbacksAndMessages(null)
        executor.shutdownNow()
    }

    private fun runBackground(task: () -> Unit): Boolean {
        if (disposed) return false
        return try {
            executor.execute { if (!disposed) task() }
            true
        } catch (_: RejectedExecutionException) {
            false
        }
    }

    private fun postToMain(block: () -> Unit) {
        mainHandler.post { if (!disposed && !host.isFinishing && !host.isDestroyed) block() }
    }

    private fun messageOf(error: Throwable, fallback: String): String {
        if (error is AiException) {
            val message = error.message
            if (!message.isNullOrBlank()) return message
        }
        return fallback
    }

    private fun loadConfig() {
        runBackground {
            val loaded: ConfigState = try {
                val config = configStore.load()
                if (config == null) ConfigState.Missing else ConfigState.Ready(config)
            } catch (e: Exception) {
                ConfigState.Failed(messageOf(e, "AI 配置读取失败，请重新保存配置。"))
            }
            postToMain {
                configState = loaded
                if (screen == Screen.MAIN && (step == Step.INPUT || step == Step.PREVIEW)) render()
            }
        }
    }

    private fun render() {
        if (disposed) return
        view.removeAllViews()
        when (screen) {
            Screen.SETTINGS -> renderSettings()
            Screen.MAIN -> when (step) {
                Step.INPUT -> renderInput()
                Step.PREVIEW -> renderPreview()
                Step.LOADING -> renderLoading()
                Step.EDIT -> renderEdit()
                Step.CONFIRM -> renderConfirm()
            }
        }
    }

    private fun openSettings() {
        if (configState is ConfigState.Loading || configSaving) return
        val saved = (configState as? ConfigState.Ready)?.config
        settingsBaseUrl = saved?.baseUrl ?: ""
        settingsModel = saved?.model ?: ""
        settingsKey = ""
        settingsNoKey = saved != null && !saved.hasKey
        settingsError = ""
        screen = Screen.SETTINGS
        render()
    }

    private fun saveSettings() {
        if (configSaving) return
        val saved = (configState as? ConfigState.Ready)?.config
        val resolved = try {
            AiConfigRules.resolve(saved, settingsBaseUrl, settingsModel, settingsKey, settingsNoKey)
        } catch (e: AiException) {
            settingsError = messageOf(e, "请检查 AI 设置。")
            render()
            return
        }
        settingsError = ""
        settingsKey = ""
        configSaving = true
        render()
        runBackground {
            var savedConfig: AiConfig? = null
            var failure: String? = null
            try {
                savedConfig = configStore.save(resolved)
            } catch (e: Exception) {
                failure = messageOf(e, "AI 配置保存失败，请重试。")
            }
            postToMain {
                configSaving = false
                val stored = savedConfig
                if (stored != null) {
                    configState = ConfigState.Ready(stored)
                    screen = Screen.MAIN
                    step = Step.INPUT
                    inputError = ""
                    previewError = ""
                    notice = "AI 配置已保存。"
                } else {
                    settingsError = failure ?: "AI 配置保存失败，请重试。"
                }
                render()
            }
        }
    }

    private fun goPreview() {
        try {
            AiPrompt.validateInput(draftText)
        } catch (e: AiException) {
            inputError = messageOf(e, "请先填写想推进的事。")
            render()
            return
        }
        inputError = ""
        notice = ""
        previewError = ""
        promptExpanded = false
        step = Step.PREVIEW
        render()
    }

    private fun startRequest() {
        val config = (configState as? ConfigState.Ready)?.config
        if (config == null) {
            previewError = "还没有可用的 AI 配置，请先打开 AI 设置。"
            render()
            return
        }
        val prompt = try {
            AiPrompt.validateInput(draftText)
        } catch (e: AiException) {
            previewError = messageOf(e, "请先填写想推进的事。")
            render()
            return
        }
        activeCall?.cancel()
        val token = ++requestGeneration
        val call = AiHttpCall()
        activeCall = call
        previewError = ""
        notice = ""
        step = Step.LOADING
        render()
        runBackground {
            val result = runCatching { httpClient.postChat(config, prompt, call) }
            postToMain {
                if (token != requestGeneration) return@postToMain
                activeCall = null
                result.fold(
                    onSuccess = { content ->
                        try {
                            val suggestion = AiPrompt.parseSuggestion(content)
                            suggestionFocus = suggestion.focus
                            suggestionNext = suggestion.next
                            editError = ""
                            step = Step.EDIT
                        } catch (e: AiException) {
                            previewError = messageOf(e, "AI 返回的内容无法识别，请重试。")
                            step = Step.PREVIEW
                        }
                        render()
                    },
                    onFailure = { error ->
                        if (error is AiCancelledException || call.isCancelled) {
                            previewError = ""
                            notice = "已取消等待 AI 回复，未写入任何内容。"
                        } else {
                            previewError = messageOf(error, "AI 请求失败，请重试。")
                        }
                        step = Step.PREVIEW
                        render()
                    },
                )
            }
        }
    }

    private fun cancelRequest() {
        requestGeneration++
        activeCall?.cancel()
        activeCall = null
        previewError = ""
        notice = "已取消等待 AI 回复，未写入任何内容。"
        step = Step.PREVIEW
        render()
    }

    private fun goConfirm() {
        if (saveGuard.saving) {
            editError = "正在保存，请稍候。"
            render()
            return
        }
        try {
            suggestionFocus = AiActionFormat.cleanField("今日重点", suggestionFocus, false)
            suggestionNext = AiActionFormat.cleanField("下一步行动", suggestionNext, false)
            confirmDraft = AiActionFormat.buildDraft(suggestionFocus, suggestionNext)
        } catch (e: AiException) {
            editError = messageOf(e, "请检查今日重点和下一步行动。")
            render()
            return
        }
        editError = ""
        saveGuard.reset()
        step = Step.CONFIRM
        render()
    }

    private fun confirmSave() {
        val draft = confirmDraft ?: return
        if (!saveGuard.beginSubmit()) return
        render()
        try {
            host.saveDraft(draft)
        } catch (_: Exception) {
            saveGuard.onSubmitThrew()
            render()
        }
    }

    private fun renderInput() {
        addHeading("想推进什么？")
        addParagraph("写下一句话，AI 帮你整理成一条可编辑的今日行动草稿。确认前不会发送，也不会写入档案。", 14f, AiUi.MUTED, bottom = 14)

        val label = addParagraph("想推进的事", 14f, AiUi.TEXT, bold = true, bottom = 6)
        val edit = makeEditText(draftText, "比如，想换一份工作", multiline = true).apply {
            id = View.generateViewId()
            addTextChangedListener(onTextChanged { draftText = it })
        }
        label.labelFor = edit.id
        view.addView(edit, verticalParams(bottomDp = 10))

        renderConfigStatus()
        if (inputError.isNotEmpty()) addStatus(inputError, AiUi.DANGER)
        if (notice.isNotEmpty()) addStatus(notice, AiUi.ACCENT)

        val loading = configState is ConfigState.Loading
        addActionRow(
            ButtonSpec("AI 设置", false, !loading && !configSaving) { openSettings() },
            ButtonSpec("下一步：预览", true, !loading) { goPreview() },
        )
    }

    private fun renderPreview() {
        addHeading("发送前确认")
        addParagraph("请核对将发送给 AI 服务的内容。只有点击「确认发送」后才会发出请求。", 14f, AiUi.MUTED, bottom = 12)

        addParagraph("将发送这句话", 13f, AiUi.MUTED, bold = true, bottom = 6)
        addCard { card ->
            val body = TextView(context).apply {
                text = draftText.trim()
                setTextColor(AiUi.TEXT)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
                setTextIsSelectable(true)
                setLineSpacing(AiUi.dp(context, 3).toFloat(), 1.2f)
            }
            card.addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        addCard { card ->
            val state = configState
            val endpoint = (state as? ConfigState.Ready)?.let {
                runCatching { AiUrl.buildChatEndpoint(it.config.baseUrl) }.getOrDefault("—")
            } ?: "—"
            addDetail(card, "目标地址", endpoint, first = true)
            addDetail(card, "模型", (state as? ConfigState.Ready)?.config?.model ?: "—")
            val keyStatus = when {
                state !is ConfigState.Ready -> "—"
                state.config.hasKey -> "已保存（已遮挡，不会显示）"
                else -> "未保存（无密钥请求）"
            }
            addDetail(card, "密钥", keyStatus)
        }

        when (val state = configState) {
            ConfigState.Loading -> addParagraph("正在读取 AI 配置…", 13f, AiUi.MUTED, bottom = 8)
            ConfigState.Missing -> addParagraph("还没有配置 AI 服务（接口地址与模型），请先打开 AI 设置。", 13f, AiUi.WARN, bottom = 8)
            is ConfigState.Failed -> addStatus(state.message, AiUi.DANGER)
            is ConfigState.Ready -> {}
        }

        val prompt = try {
            AiPrompt.buildSuggestionPrompt(draftText)
        } catch (_: Exception) {
            ""
        }
        addWideButton(if (promptExpanded) "收起完整提示词" else "查看完整提示词", primary = false, enabled = true) {
            promptExpanded = !promptExpanded
            render()
        }
        if (promptExpanded) {
            addCard { card ->
                val body = TextView(context).apply {
                    text = prompt
                    setTextColor(AiUi.TEXT)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                    typeface = Typeface.MONOSPACE
                    setTextIsSelectable(true)
                    setLineSpacing(AiUi.dp(context, 3).toFloat(), 1.2f)
                }
                card.addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            }
        }

        addParagraph("只发送以上这句话和固定指令，不读取全库、档案路径或历史；确认后才会发送。", 12f, AiUi.MUTED, top = 4, bottom = 6)
        if (previewError.isNotEmpty()) addStatus(previewError, AiUi.DANGER)
        if (notice.isNotEmpty()) addStatus(notice, AiUi.ACCENT)

        if (configState is ConfigState.Missing || configState is ConfigState.Failed) {
            addWideButton("打开 AI 设置", primary = false, enabled = true) { openSettings() }
        }
        addActionRow(
            ButtonSpec("返回修改", false, true) {
                previewError = ""
                step = Step.INPUT
                render()
            },
            ButtonSpec("确认发送", true, configState is ConfigState.Ready) { startRequest() },
        )
    }

    private fun renderLoading() {
        addHeading("正在请求 AI 建议…")
        addParagraph("已按预览内容发送请求，请稍候。也可以随时取消，取消后不会写入任何内容。", 14f, AiUi.MUTED, bottom = 12)
        addCard { card ->
            val config = (configState as? ConfigState.Ready)?.config
            val endpoint = config?.let { runCatching { AiUrl.buildChatEndpoint(it.baseUrl) }.getOrDefault("—") } ?: "—"
            addDetail(card, "目标地址", endpoint, first = true)
            addDetail(card, "模型", config?.model ?: "—")
        }
        addParagraph("不会读取或上传任何档案记录。", 12f, AiUi.MUTED, top = 2, bottom = 8)
        addActionRow(ButtonSpec("取消请求", false, true) { cancelRequest() })
    }

    private fun renderEdit() {
        addHeading("AI 建议草稿 · 请核对后采纳")
        addParagraph("下面是 AI 根据你刚才那句话生成的建议。可以直接修改；确认前不会写入档案。", 14f, AiUi.MUTED, bottom = 12)

        val focusLabel = addParagraph("今日重点", 14f, AiUi.TEXT, bold = true, bottom = 6)
        val focusEdit = makeEditText(suggestionFocus, "今天想推进的重点").apply {
            id = View.generateViewId()
            addTextChangedListener(onTextChanged { suggestionFocus = it })
        }
        focusLabel.labelFor = focusEdit.id
        view.addView(focusEdit, verticalParams(bottomDp = 12))

        val nextLabel = addParagraph("下一步行动", 14f, AiUi.TEXT, bold = true, bottom = 6)
        val nextEdit = makeEditText(suggestionNext, "今天可以立刻开始的具体行动").apply {
            id = View.generateViewId()
            addTextChangedListener(onTextChanged { suggestionNext = it })
        }
        nextLabel.labelFor = nextEdit.id
        view.addView(nextEdit, verticalParams(bottomDp = 10))

        addParagraph("只会写入一条状态为「进行中」的今日行动，不关联其他记录，不修改原文与历史版本。", 12f, AiUi.MUTED, bottom = 6)
        if (editError.isNotEmpty()) addStatus(editError, AiUi.DANGER)

        addActionRow(
            ButtonSpec("返回修改", false, true) {
                editError = ""
                step = Step.INPUT
                render()
            },
            ButtonSpec("保存今日行动…", true, true) { goConfirm() },
        )
    }

    private fun renderConfirm() {
        addHeading("保存前确认")
        addParagraph("请核对即将写入档案的今日行动。确认后只新增这一条版本，原文与历史版本保持不变。", 14f, AiUi.MUTED, bottom = 12)

        addCard { card ->
            val body = TextView(context).apply {
                text = confirmDraft?.body ?: ""
                setTextColor(AiUi.TEXT)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                setTextIsSelectable(true)
                setLineSpacing(AiUi.dp(context, 4).toFloat(), 1.25f)
            }
            card.addView(body, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        addCard { card ->
            addDetail(card, "记录类型", "项目", first = true)
            addDetail(card, "行动状态", "进行中")
            addDetail(card, "发生时间", "留空")
            addDetail(card, "关联记录", "无")
        }

        addParagraph("写入后可在主页查看这条今日行动。AI 不会自动选取或关联其他档案记录。", 12f, AiUi.MUTED, top = 2, bottom = 6)
        if (saveGuard.uncertain) {
            addStatus("保存未确认成功，草稿已保留。请先返回主页刷新档案，核实是否已新增这条今日行动，再决定是否重试。", AiUi.WARN)
        }
        if (saveGuard.saving) addStatus("正在保存，请稍候…", AiUi.ACCENT)

        val saving = saveGuard.saving
        addActionRow(
            ButtonSpec("返回修改", false, !saving) {
                if (!saveGuard.saving) {
                    saveGuard.reset()
                    step = Step.EDIT
                    render()
                }
            },
            ButtonSpec(if (saving) "正在保存…" else "确认写入档案", true, !saving) { confirmSave() },
        )
    }

    private fun renderSettings() {
        addHeading("AI 设置")
        addParagraph("仅在本人确认发送时访问你填写的 HTTPS 地址；不读取档案，不自动发送。配置使用 Android Keystore 加密保存，地址变更后需要重新填写密钥。", 13f, AiUi.MUTED, bottom = 12)

        val urlLabel = addParagraph("接口地址（仅 HTTPS）", 14f, AiUi.TEXT, bold = true, bottom = 6)
        val urlEdit = makeEditText(settingsBaseUrl, "https://api.example.com/v1").apply {
            id = View.generateViewId()
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            setSingleLine(true)
            addTextChangedListener(onTextChanged { settingsBaseUrl = it })
        }
        urlLabel.labelFor = urlEdit.id
        view.addView(urlEdit, verticalParams(bottomDp = 12))

        val modelLabel = addParagraph("模型名称", 14f, AiUi.TEXT, bold = true, bottom = 6)
        val modelEdit = makeEditText(settingsModel, "例如 gpt-4o-mini").apply {
            id = View.generateViewId()
            setSingleLine(true)
            addTextChangedListener(onTextChanged { settingsModel = it })
        }
        modelLabel.labelFor = modelEdit.id
        view.addView(modelEdit, verticalParams(bottomDp = 12))

        val savedHasKey = (configState as? ConfigState.Ready)?.config?.hasKey == true
        val keyHint = if (savedHasKey) "已保存（已遮挡）；同一地址可留空沿用" else "此地址不使用密钥，或填写密钥"
        val keyLabel = addParagraph("密钥（可留空）", 14f, AiUi.TEXT, bold = true, bottom = 6)
        val keyEdit = makeEditText(settingsKey, keyHint, password = true).apply {
            id = View.generateViewId()
            isEnabled = !settingsNoKey
            alpha = if (settingsNoKey) 0.45f else 1f
            addTextChangedListener(onTextChanged { settingsKey = it })
        }
        keyLabel.labelFor = keyEdit.id
        view.addView(keyEdit, verticalParams(bottomDp = 8))

        val noKey = CheckBox(context).apply {
            text = "此地址不使用密钥"
            setTextColor(AiUi.TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            minimumHeight = AiUi.dp(context, 48)
            buttonTintList = ColorStateList.valueOf(AiUi.ACCENT)
            isChecked = settingsNoKey
            setOnCheckedChangeListener { _, checked ->
                settingsNoKey = checked
                settingsKey = ""
                keyEdit.setText("")
                keyEdit.isEnabled = !checked
                keyEdit.alpha = if (checked) 0.45f else 1f
            }
        }
        view.addView(noKey, verticalParams(bottomDp = 8))

        if (configSaving) addStatus("正在加密保存设置…", AiUi.ACCENT)
        if (settingsError.isNotEmpty()) addStatus(settingsError, AiUi.DANGER)

        addActionRow(
            ButtonSpec("取消", false, !configSaving) {
                settingsError = ""
                settingsKey = ""
                screen = Screen.MAIN
                render()
            },
            ButtonSpec(if (configSaving) "保存中…" else "保存设置", true, !configSaving) { saveSettings() },
        )
    }

    private fun renderConfigStatus() {
        when (val state = configState) {
            ConfigState.Loading -> addParagraph("正在读取 AI 配置…", 13f, AiUi.MUTED, bottom = 8)
            ConfigState.Missing -> addParagraph("还没有配置 AI 服务（接口地址与模型）。请先打开 AI 设置。", 13f, AiUi.WARN, bottom = 8)
            is ConfigState.Ready -> addParagraph("AI 服务：${state.config.model} · ${state.config.baseUrl}", 13f, AiUi.MUTED, bottom = 8)
            is ConfigState.Failed -> addStatus(state.message, AiUi.DANGER)
        }
    }

    private fun addHeading(text: String) {
        val heading = addParagraph(text, 21f, AiUi.TEXT, bold = true, bottom = 10)
        heading.setAccessibilityHeading(true)
    }

    private fun addParagraph(
        text: String,
        sizeSp: Float,
        color: Int,
        bold: Boolean = false,
        top: Int = 0,
        bottom: Int = 8,
    ): TextView {
        val tv = TextView(context).apply {
            this.text = text
            setTextColor(color)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            setLineSpacing(AiUi.dp(context, 3).toFloat(), 1.2f)
        }
        view.addView(tv, verticalParams(topDp = top, bottomDp = bottom))
        return tv
    }

    private fun addStatus(text: String, color: Int) {
        val tv = TextView(context).apply {
            this.text = text
            setTextColor(color)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setLineSpacing(AiUi.dp(context, 3).toFloat(), 1.2f)
            accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        }
        view.addView(tv, verticalParams(topDp = 4, bottomDp = 6))
    }

    private fun addCard(build: (LinearLayout) -> Unit) {
        val card = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            background = AiUi.rounded(context, AiUi.CARD, AiUi.LINE, 14)
            setPadding(AiUi.dp(context, 14), AiUi.dp(context, 12), AiUi.dp(context, 14), AiUi.dp(context, 12))
        }
        view.addView(card, verticalParams(topDp = 8, bottomDp = 10))
        build(card)
    }

    private fun addDetail(card: LinearLayout, label: String, value: String, first: Boolean = false) {
        val labelView = TextView(context).apply {
            text = label
            setTextColor(AiUi.MUTED)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        }
        card.addView(labelView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = if (first) 0 else AiUi.dp(context, 8)
        })
        val valueView = TextView(context).apply {
            text = value
            setTextColor(AiUi.TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTextIsSelectable(true)
        }
        card.addView(valueView, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = AiUi.dp(context, 2)
        })
    }

    private fun addActionRow(vararg specs: ButtonSpec) {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.END
        }
        specs.forEachIndexed { index, spec ->
            val button = makeButton(spec, primary = spec.primary)
            val params = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            if (index > 0) params.leftMargin = AiUi.dp(context, 10)
            row.addView(button, params)
        }
        view.addView(row, verticalParams(topDp = 12, bottomDp = 4))
    }

    private fun addWideButton(label: String, primary: Boolean, enabled: Boolean, onClick: () -> Unit) {
        val button = makeButton(ButtonSpec(label, primary, enabled, onClick), primary = primary)
        view.addView(button, verticalParams(topDp = 6, bottomDp = 4))
    }

    private fun makeButton(spec: ButtonSpec, primary: Boolean): Button =
        Button(context).apply {
            text = spec.label
            setAllCaps(false)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            minimumHeight = AiUi.dp(context, 48)
            setPadding(AiUi.dp(context, 12), AiUi.dp(context, 10), AiUi.dp(context, 12), AiUi.dp(context, 10))
            backgroundTintList = ColorStateList.valueOf(if (primary) AiUi.ACCENT else AiUi.CARD)
            setTextColor(if (primary) AiUi.ON_ACCENT else AiUi.TEXT)
            if (primary) typeface = Typeface.DEFAULT_BOLD
            isEnabled = spec.enabled
            alpha = if (spec.enabled) 1f else 0.45f
            setOnClickListener { spec.onClick() }
        }

    private fun makeEditText(
        value: String,
        hintText: String,
        password: Boolean = false,
        multiline: Boolean = false,
    ): EditText {
        return EditText(context).apply {
            setText(value)
            hint = hintText
            setHintTextColor(AiUi.MUTED)
            setTextColor(AiUi.TEXT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f)
            background = AiUi.rounded(context, AiUi.INPUT_BG, AiUi.LINE, 12)
            setPadding(AiUi.dp(context, 14), AiUi.dp(context, 12), AiUi.dp(context, 14), AiUi.dp(context, 12))
            minimumHeight = AiUi.dp(context, 48)
            setLineSpacing(AiUi.dp(context, 3).toFloat(), 1.15f)
            highlightColor = AiUi.ACCENT_HIGHLIGHT
            isSaveEnabled = !password
            when {
                password -> {
                    setSingleLine(true)
                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                    transformationMethod = PasswordTransformationMethod.getInstance()
                    imeOptions = EditorInfo.IME_ACTION_DONE
                    setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO)
                }
                multiline -> {
                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                    setMinLines(3)
                    setMaxLines(7)
                    gravity = Gravity.TOP or Gravity.START
                }
                else -> {
                    inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
                    imeOptions = EditorInfo.IME_ACTION_DONE
                    setMaxLines(4)
                    gravity = Gravity.TOP or Gravity.START
                    filters = arrayOf(InputFilter { source, _, _, _, _, _ ->
                        source.toString().replace('\n', ' ').replace('\r', ' ')
                    })
                }
            }
        }
    }

    private fun onTextChanged(onChanged: (String) -> Unit): TextWatcher = object : TextWatcher {
        override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
        override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
        override fun afterTextChanged(s: Editable?) {
            onChanged(s?.toString() ?: "")
        }
    }

    private fun verticalParams(
        topDp: Int = 0,
        bottomDp: Int = 0,
        width: Int = ViewGroup.LayoutParams.MATCH_PARENT,
        height: Int = ViewGroup.LayoutParams.WRAP_CONTENT,
    ): LinearLayout.LayoutParams = LinearLayout.LayoutParams(width, height).apply {
        topMargin = AiUi.dp(context, topDp)
        bottomMargin = AiUi.dp(context, bottomDp)
    }
}

private object AiUi {
    val BG: Int = 0xFF10151D.toInt()
    val CARD: Int = 0xFF1B2634.toInt()
    val INPUT_BG: Int = 0xFF121B26.toInt()
    val LINE: Int = 0xFF344458.toInt()
    val ACCENT: Int = 0xFF64E0BC.toInt()
    val ON_ACCENT: Int = 0xFF10382E.toInt()
    val TEXT: Int = 0xFFF2F6FA.toInt()
    val MUTED: Int = 0xFFC0CBD8.toInt()
    val WARN: Int = 0xFFF6C76B.toInt()
    val DANGER: Int = 0xFFFF9696.toInt()
    val ACCENT_HIGHLIGHT: Int = 0x3364E0BC

    fun dp(context: Context, value: Int): Int =
        (value * context.resources.displayMetrics.density + 0.5f).toInt()

    fun rounded(context: Context, fill: Int, stroke: Int, radiusDp: Int): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(fill)
            cornerRadius = dp(context, radiusDp).toFloat()
            setStroke(dp(context, 1), stroke)
        }
}

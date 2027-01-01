package com.mylifeos.app

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.InputType
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.TextUtils
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

internal object ShellTheme {
    val BG: Int = 0xFF10151D.toInt()
    val SURFACE: Int = 0xFF18202B.toInt()
    val SURFACE_ALT: Int = 0xFF1E2836.toInt()
    val BORDER: Int = 0xFF2B394B.toInt()
    val ACCENT: Int = 0xFF64E0BC.toInt()
    val ACCENT_BG: Int = 0xFF12382F.toInt()
    val ACCENT_TEXT: Int = 0xFF0C1F19.toInt()
    val TEXT: Int = 0xFFF2F5F8.toInt()
    val DIM: Int = 0xFFA9B6C7.toInt()
    val WARN: Int = 0xFFFFC75A.toInt()
    val WARN_BG: Int = 0xFF3A2E14.toInt()
    val DANGER: Int = 0xFFFF8B9A.toInt()
    val DANGER_BG: Int = 0xFF3D1F28.toInt()

    private val kindColors: Map<String, Int> = mapOf(
        "经历" to 0xFF4ED6EA.toInt(),
        "人物" to 0xFFB9A0FF.toInt(),
        "项目" to 0xFF8CB8FF.toInt(),
        "求职" to 0xFFFFC75A.toInt(),
        "判断" to 0xFFFF8BD0.toInt(),
        "目标" to 0xFF5BE3A4.toInt(),
        "决策" to 0xFFFF9E45.toInt(),
    )

    fun kindColor(kind: String): Int = kindColors[kind] ?: ACCENT

    fun badgeColor(label: String): Int = when (label) {
        "已确认" -> ACCENT
        "待确认", "待复核", "关联有新版" -> WARN
        "已撤回" -> DIM
        "引用缺失" -> DANGER
        else -> ACCENT
    }
}

internal object ShellUi {
    fun dp(context: Context, value: Int): Int = (value * context.resources.displayMetrics.density).roundToInt()

    fun column(context: Context): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
    }

    fun row(context: Context): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.HORIZONTAL
        gravity = Gravity.CENTER_VERTICAL
    }

    fun params(
        width: Int = ViewGroup.LayoutParams.MATCH_PARENT,
        height: Int = ViewGroup.LayoutParams.WRAP_CONTENT,
        start: Int = 0,
        top: Int = 0,
        end: Int = 0,
        bottom: Int = 0,
    ): LinearLayout.LayoutParams = LinearLayout.LayoutParams(width, height).apply {
        setMargins(start, top, end, bottom)
    }

    fun spacer(context: Context, heightDp: Int): View = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(context, heightDp))
    }

    fun rounded(context: Context, color: Int, radiusDp: Float, strokeColor: Int? = null, strokeDp: Int = 1): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(color)
            cornerRadius = radiusDp * context.resources.displayMetrics.density
            if (strokeColor != null) setStroke(dp(context, strokeDp).coerceAtLeast(1), strokeColor)
        }

    fun applyBg(view: View, color: Int, radiusDp: Float = 14f, strokeColor: Int? = null, ripple: Boolean = false) {
        val shape = rounded(view.context, color, radiusDp, strokeColor)
        view.background = if (ripple) {
            RippleDrawable(
                ColorStateList.valueOf(0x33FFFFFF),
                shape,
                rounded(view.context, 0xFFFFFFFF.toInt(), radiusDp),
            )
        } else {
            shape
        }
    }

    fun text(
        context: Context,
        value: CharSequence,
        sizeSp: Float = 15f,
        color: Int = ShellTheme.TEXT,
        bold: Boolean = false,
    ): TextView = TextView(context).apply {
        text = value
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        setTextColor(color)
        if (bold) setTypeface(typeface, Typeface.BOLD)
        includeFontPadding = false
        setLineSpacing(0f, 1.25f)
    }

    fun styledSpannable(parts: List<Pair<String, Int>>, bold: Boolean = false): SpannableStringBuilder {
        val builder = SpannableStringBuilder()
        parts.forEachIndexed { index, (label, color) ->
            if (index > 0) builder.append("  ·  ")
            val start = builder.length
            builder.append(label)
            builder.setSpan(ForegroundColorSpan(color), start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            if (bold) builder.setSpan(StyleSpan(Typeface.BOLD), start, builder.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        return builder
    }

    fun styledLine(
        context: Context,
        parts: List<Pair<String, Int>>,
        sizeSp: Float = 13f,
        bold: Boolean = false,
    ): TextView {
        return text(context, styledSpannable(parts, bold), sizeSp, ShellTheme.DIM)
    }

    fun badge(context: Context, label: String, color: Int): TextView = TextView(context).apply {
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
        setTextColor(color)
        setTypeface(typeface, Typeface.BOLD)
        includeFontPadding = false
        background = rounded(context, (color and 0x00FFFFFF) or 0x33000000, 8f)
        setPadding(dp(context, 8), dp(context, 4), dp(context, 8), dp(context, 4))
    }

    fun button(
        context: Context,
        label: String,
        primary: Boolean = false,
        danger: Boolean = false,
        onClick: (() -> Unit)? = null,
    ): Button = Button(context).apply {
        isAllCaps = false
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        setTypeface(typeface, Typeface.BOLD)
        minHeight = dp(context, 48)
        minimumHeight = dp(context, 48)
        minWidth = 0
        minimumWidth = 0
        setPadding(dp(context, 16), dp(context, 10), dp(context, 16), dp(context, 10))
        gravity = Gravity.CENTER
        stateListAnimator = null
        when {
            primary -> {
                setTextColor(ShellTheme.ACCENT_TEXT)
                applyBg(this, ShellTheme.ACCENT, 14f, ripple = true)
            }
            danger -> {
                setTextColor(ShellTheme.DANGER)
                applyBg(this, ShellTheme.DANGER_BG, 14f, ShellTheme.DANGER, ripple = true)
            }
            else -> {
                setTextColor(ShellTheme.TEXT)
                applyBg(this, ShellTheme.SURFACE_ALT, 14f, ShellTheme.BORDER, ripple = true)
            }
        }
        isClickable = true
        isFocusable = true
        if (onClick != null) setOnClickListener { onClick() }
    }

    fun textButton(context: Context, label: String, color: Int = ShellTheme.ACCENT, onClick: () -> Unit): Button = Button(context).apply {
        isAllCaps = false
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(color)
        minHeight = dp(context, 48)
        minimumHeight = dp(context, 48)
        minWidth = 0
        minimumWidth = 0
        setPadding(dp(context, 10), dp(context, 8), dp(context, 10), dp(context, 8))
        gravity = Gravity.CENTER
        stateListAnimator = null
        background = RippleDrawable(
            ColorStateList.valueOf(0x33FFFFFF),
            rounded(context, 0x00000000, 10f),
            rounded(context, 0xFFFFFFFF.toInt(), 10f),
        )
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
    }

    fun chip(context: Context, label: String, selected: Boolean, onClick: () -> Unit): Button = Button(context).apply {
        isAllCaps = false
        text = label
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        setTypeface(typeface, if (selected) Typeface.BOLD else Typeface.NORMAL)
        setTextColor(if (selected) ShellTheme.ACCENT_TEXT else ShellTheme.TEXT)
        minHeight = dp(context, 48)
        minimumHeight = dp(context, 48)
        minWidth = 0
        minimumWidth = 0
        setPadding(dp(context, 14), dp(context, 8), dp(context, 14), dp(context, 8))
        stateListAnimator = null
        applyBg(
            this,
            if (selected) ShellTheme.ACCENT else ShellTheme.SURFACE_ALT,
            22f,
            if (selected) null else ShellTheme.BORDER,
            ripple = true,
        )
        isSelected = selected
        contentDescription = if (selected) "$label（已选中）" else label
        isClickable = true
        isFocusable = true
        setOnClickListener { onClick() }
    }

    fun card(
        context: Context,
        paddingDp: Int = 16,
        radiusDp: Float = 16f,
        color: Int = ShellTheme.SURFACE,
        strokeColor: Int? = ShellTheme.BORDER,
    ): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(context, paddingDp), dp(context, paddingDp), dp(context, paddingDp), dp(context, paddingDp))
        applyBg(this, color, radiusDp, strokeColor)
    }

    fun clickableCard(
        context: Context,
        paddingDp: Int = 16,
        radiusDp: Float = 16f,
        color: Int = ShellTheme.SURFACE,
        strokeColor: Int? = ShellTheme.BORDER,
        onClick: () -> Unit,
    ): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(context, paddingDp), dp(context, paddingDp), dp(context, paddingDp), dp(context, paddingDp))
        isClickable = true
        isFocusable = true
        applyBg(this, color, radiusDp, strokeColor, ripple = true)
        setOnClickListener { onClick() }
    }

    fun editText(
        context: Context,
        value: String,
        hint: String,
        multiline: Boolean = false,
        inputType: Int = if (multiline) {
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        } else {
            InputType.TYPE_CLASS_TEXT
        },
        sizeSp: Float = 16f,
    ): EditText = EditText(context).apply {
        setText(value)
        setHint(hint)
        setHintTextColor(ShellTheme.DIM)
        setTextColor(ShellTheme.TEXT)
        setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
        this.inputType = inputType
        setPadding(dp(context, 14), dp(context, 12), dp(context, 14), dp(context, 12))
        minHeight = dp(context, 48)
        if (multiline) {
            minLines = 5
            gravity = Gravity.TOP or Gravity.START
            setSingleLine(false)
            isVerticalScrollBarEnabled = true
        } else {
            setSingleLine(true)
            maxLines = 1
        }
        if (value.isNotEmpty()) setSelection(value.length)
        includeFontPadding = false
        setLineSpacing(0f, 1.25f)
        background = rounded(context, ShellTheme.SURFACE, 12f, ShellTheme.BORDER)
        setOnFocusChangeListener { view, hasFocus ->
            view.background = rounded(context, ShellTheme.SURFACE, 12f, if (hasFocus) ShellTheme.ACCENT else ShellTheme.BORDER)
        }
    }

    fun pageScaffold(
        context: Context,
        title: String,
        content: View,
        showBack: Boolean,
        backLabel: String = "‹ 返回主页",
        onBack: (() -> Unit)? = null,
        rightAction: Pair<String, () -> Unit>? = null,
        showBar: Boolean = true,
    ): View {
        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ShellTheme.BG)
        }
        if (showBar) {
        val bar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(context, 10), dp(context, 6), dp(context, 10), dp(context, 6))
        }
        if (showBack) {
            val back = textButton(context, backLabel, ShellTheme.ACCENT) { onBack?.invoke() }
            back.contentDescription = backLabel.replace("‹ ", "")
            bar.addView(back)
        }
        val titleView = text(context, title, 19f, ShellTheme.TEXT, bold = true).apply {
            maxLines = 2
            ellipsize = TextUtils.TruncateAt.END
            setPadding(dp(context, 4), 0, dp(context, 4), 0)
            isAccessibilityHeading = true
        }
        bar.addView(titleView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        if (rightAction != null) {
            bar.addView(textButton(context, rightAction.first, ShellTheme.ACCENT) { rightAction.second() })
        }
        root.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        val scroll = ScrollView(context).apply {
            isFillViewport = true
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            isVerticalScrollBarEnabled = false
        }
        val wrapper = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(context, 16), dp(context, 4), dp(context, 16), dp(context, 24))
        }
        if (!showBar) wrapper.gravity = Gravity.CENTER
        wrapper.addView(content, params(if (showBar) ViewGroup.LayoutParams.MATCH_PARENT else ViewGroup.LayoutParams.WRAP_CONTENT))
        scroll.addView(wrapper, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(scroll, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        applyShellInsets(root)
        return root
    }

    @Suppress("DEPRECATION")
    fun applyShellInsets(root: View) {
        if (Build.VERSION.SDK_INT < 30) return
        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val ime = insets.getInsets(WindowInsets.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
                insets
            }
        } else {
            root.setOnApplyWindowInsetsListener { view, insets ->
                view.setPadding(
                    insets.systemWindowInsetLeft,
                    insets.systemWindowInsetTop,
                    insets.systemWindowInsetRight,
                    insets.systemWindowInsetBottom,
                )
                insets
            }
        }
        root.requestApplyInsets()
    }
}

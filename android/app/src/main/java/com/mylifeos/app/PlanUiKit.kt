package com.mylifeos.app

import android.app.AlertDialog
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

object PlanUiKit {
    val BG: Int = Color.parseColor("#10151D")
    val SURFACE: Int = Color.parseColor("#16202C")
    val CARD: Int = Color.parseColor("#1B2634")
    val CARD_ALT: Int = Color.parseColor("#223042")
    val MINT: Int = Color.parseColor("#64E0BC")
    val TEXT: Int = Color.parseColor("#F2F6FA")
    val MUTED: Int = Color.parseColor("#C0CBD8")
    val WARN: Int = Color.parseColor("#F6C76B")
    val DANGER: Int = Color.parseColor("#FF9696")
    val LINE: Int = Color.parseColor("#344458")
    val INPUT_BG: Int = Color.parseColor("#121B26")

    fun dp(context: Context, value: Int): Int =
        (value * context.resources.displayMetrics.density + 0.5f).toInt()

    fun rounded(color: Int, radiusDp: Int, context: Context, strokeColor: Int? = null, strokeDp: Int = 1): GradientDrawable =
        GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            setColor(color)
            cornerRadius = dp(context, radiusDp).toFloat()
            if (strokeColor != null) setStroke(dp(context, strokeDp), strokeColor)
        }

    fun screen(context: Context): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundColor(BG)
        setPadding(dp(context, 4), dp(context, 8), dp(context, 4), dp(context, 24))
        clipToPadding = false
    }

    fun add(container: ViewGroup, view: View, topDp: Int = 0, bottomDp: Int = 10, startDp: Int = 0, endDp: Int = 0): View {
        val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        val context = container.context
        params.setMargins(dp(context, startDp), dp(context, topDp), dp(context, endDp), dp(context, bottomDp))
        container.addView(view, params)
        return view
    }

    fun card(context: Context, accent: Int? = null): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(CARD, 16, context, accent ?: LINE, 1)
        val p = dp(context, 15)
        setPadding(p, dp(context, 14), p, dp(context, 14))
    }

    fun section(context: Context, title: String, subtitle: String = ""): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        val heading = text(context, title, 20f, TEXT, true)
        heading.isAccessibilityHeading = true
        add(this, heading, topDp = 14, bottomDp = if (subtitle.isNotEmpty()) 4 else 10)
        if (subtitle.isNotEmpty()) add(this, text(context, subtitle, 14f, MUTED), bottomDp = 10)
    }

    fun text(context: Context, value: String, sizeSp: Float = 15f, color: Int = TEXT, bold: Boolean = false, selectable: Boolean = false): TextView =
        TextView(context).apply {
            text = value
            textSize = sizeSp
            setTextColor(color)
            typeface = if (bold) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            setLineSpacing(0f, 1.12f)
            setTextIsSelectable(selectable)
            gravity = android.view.Gravity.START
        }

    fun titleText(context: Context, value: String, sizeSp: Float = 18f): TextView =
        text(context, value, sizeSp, TEXT, true).apply { isAccessibilityHeading = true }

    fun statusColor(status: String): Int = when (status) {
        "已完成", "已核对", "已支持", "已确认", "原文当前版" -> MINT
        "已归档", "普通" -> MUTED
        "待复核", "待确认", "待核实", "数字待核", "待补充", "格式无效" -> WARN
        else -> MINT
    }

    fun pill(context: Context, label: String, color: Int = statusColor(label)): TextView = text(context, label, 13f, color, true).apply {
        background = rounded(Color.argb(40, Color.red(color), Color.green(color), Color.blue(color)), 20, context, color)
        setPadding(dp(context, 10), dp(context, 4), dp(context, 10), dp(context, 4))
        contentDescription = "状态：$label"
    }

    fun info(context: Context, message: String, color: Int = MUTED): TextView = text(context, message, 14f, TEXT).apply {
        background = rounded(CARD_ALT, 12, context, color)
        setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
    }

    fun errorBanner(context: Context): TextView = text(context, "", 15f, DANGER, true).apply {
        visibility = View.GONE
        isFocusable = true
        isFocusableInTouchMode = true
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
    }

    fun showError(banner: TextView, message: String?) {
        if (message.isNullOrBlank()) {
            banner.text = ""
            banner.visibility = View.GONE
        } else {
            banner.text = message
            banner.visibility = View.VISIBLE
            banner.post { if (banner.visibility == View.VISIBLE) banner.requestFocus() }
        }
    }

    fun button(context: Context, label: String, primary: Boolean = false, onClick: () -> Unit): Button =
        Button(context).apply {
            text = label
            textSize = 14f
            isAllCaps = false
            setTextColor(if (primary) Color.rgb(16, 21, 29) else TEXT)
            typeface = if (primary) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
            minHeight = dp(context, 48)
            minimumHeight = dp(context, 48)
            setPadding(dp(context, 14), dp(context, 9), dp(context, 14), dp(context, 9))
            background = rounded(
                if (primary) MINT else CARD_ALT,
                12,
                context,
                if (primary) MINT else LINE,
            )
            contentDescription = label
            setOnClickListener { onClick() }
        }

    fun buttonGrid(context: Context, buttons: List<Pair<String, () -> Unit>>): LinearLayout {
        val root = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        var index = 0
        while (index < buttons.size) {
            val row = LinearLayout(context).apply { orientation = LinearLayout.HORIZONTAL }
            val first = buttons[index]
            val lp1 = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            lp1.setMargins(0, dp(context, 3), dp(context, 5), dp(context, 3))
            row.addView(button(context, first.first, primary = index == 0, onClick = first.second), lp1)
            if (index + 1 < buttons.size) {
                val second = buttons[index + 1]
                val lp2 = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
                lp2.setMargins(dp(context, 5), dp(context, 3), 0, dp(context, 3))
                row.addView(button(context, second.first, primary = false, onClick = second.second), lp2)
            } else {
                val filler = View(context)
                row.addView(filler, LinearLayout.LayoutParams(0, 1, 1f))
            }
            add(root, row, bottomDp = 2)
            index += 2
        }
        return root
    }

    fun labeledInput(
        container: ViewGroup,
        label: String,
        initial: String = "",
        hint: String = "",
        multiline: Boolean = false,
        inputType: Int = InputType.TYPE_CLASS_TEXT,
    ): EditText {
        val context = container.context
        add(container, text(context, label, 14f, MINT, true), topDp = 8, bottomDp = 5)
        val edit = EditText(context).apply {
            setText(initial)
            this.hint = hint
            textSize = 16f
            setTextColor(TEXT)
            setHintTextColor(Color.parseColor("#A8B5C5"))
            background = rounded(INPUT_BG, 10, context, LINE)
            backgroundTintList = null
            setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
            contentDescription = label
            this.inputType = if (multiline) {
                InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            } else {
                inputType
            }
            if (multiline) {
                minHeight = dp(context, 96)
                minimumHeight = dp(context, 96)
                gravity = android.view.Gravity.TOP or android.view.Gravity.START
                setHorizontallyScrolling(false)
            } else {
                minHeight = dp(context, 50)
                minimumHeight = dp(context, 50)
                setSingleLine(true)
            }
        }
        add(container, edit, bottomDp = 10)
        return edit
    }

    fun checkbox(context: Context, label: String, checked: Boolean = false, onChange: ((Boolean) -> Unit)? = null): CheckBox =
        CheckBox(context).apply {
            text = label
            textSize = 15f
            setTextColor(TEXT)
            buttonTintList = ColorStateList.valueOf(MINT)
            minHeight = dp(context, 48)
            minimumHeight = dp(context, 48)
            isChecked = checked
            setPadding(dp(context, 4), dp(context, 4), dp(context, 4), dp(context, 4))
            if (onChange != null) setOnCheckedChangeListener { _, value -> onChange(value) }
        }

    fun choiceDialog(context: Context, title: String, labels: List<String>, onSelect: (Int) -> Unit) {
        if (labels.isEmpty()) {
            toast(context, "暂无可选项。")
            return
        }
        AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle(title)
            .setItems(labels.toTypedArray()) { dialog, which ->
                dialog.dismiss()
                onSelect(which)
            }
            .setNegativeButton("取消", null)
            .show()
    }

    fun multiChoiceDialog(context: Context, title: String, labels: List<String>, initialChecked: BooleanArray, onConfirm: (Set<Int>) -> Unit) {
        val checked = initialChecked.clone()
        AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle(title)
            .setMultiChoiceItems(labels.toTypedArray(), checked) { _, which, isChecked ->
                checked[which] = isChecked
            }
            .setPositiveButton("确定") { _, _ ->
                val selected = checked.indices.filter { checked[it] }.toSet()
                onConfirm(selected)
            }
            .setNegativeButton("取消", null)
            .show()
    }

    fun confirmDialog(context: Context, title: String, message: String, confirmLabel: String = "确认", onConfirm: () -> Unit) {
        AlertDialog.Builder(context, android.R.style.Theme_Material_Dialog_Alert)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton(confirmLabel) { _, _ -> onConfirm() }
            .setNegativeButton("取消", null)
            .show()
    }

    fun toast(context: Context, message: String) {
        Toast.makeText(context, message, Toast.LENGTH_LONG).show()
    }

    fun short(value: String, maxChars: Int = 64): String {
        val clean = value.replace(Regex("\\s+"), " ").trim()
        return if (clean.length <= maxChars) clean else clean.take((maxChars - 1).coerceAtLeast(1)) + "…"
    }
}

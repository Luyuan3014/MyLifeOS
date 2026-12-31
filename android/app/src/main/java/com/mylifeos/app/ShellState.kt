package com.mylifeos.app

import android.os.Bundle

internal object ShellStateCodec {
    private const val KEY_TYPE = "shell_screen_type"
    private const val KEY_QUERY = "shell_home_query"
    private const val KEY_KIND = "shell_home_kind"
    private const val KEY_KEY = "shell_record_key"
    private const val KEY_UID = "shell_record_uid"
    private const val KEY_RETURN = "shell_return_key"
    private const val KEY_BODY = "shell_editor_body"
    private const val KEY_WHEN = "shell_editor_when"
    private const val KEY_STATE = "shell_editor_state"
    private const val KEY_LINKS = "shell_editor_links"
    private const val KEY_BASE = "shell_editor_base"

    fun save(out: Bundle, screen: ShellScreen) {
        when (screen) {
            ShellScreen.Picker -> out.putString(KEY_TYPE, "picker")
            is ShellScreen.Home -> {
                out.putString(KEY_TYPE, "home")
                out.putString(KEY_QUERY, screen.query)
                out.putString(KEY_KIND, screen.kind)
            }
            is ShellScreen.Detail -> {
                out.putString(KEY_TYPE, "detail")
                out.putString(KEY_KEY, screen.key)
            }
            is ShellScreen.History -> {
                out.putString(KEY_TYPE, "history")
                out.putString(KEY_UID, screen.uid)
                out.putString(KEY_RETURN, screen.returnKey)
            }
            is ShellScreen.Editor -> {
                out.putString(KEY_TYPE, "editor")
                out.putString(KEY_KIND, screen.kind)
                out.putString(KEY_BODY, screen.body)
                out.putString(KEY_WHEN, screen.whenText)
                out.putString(KEY_STATE, screen.state)
                out.putStringArrayList(KEY_LINKS, ArrayList(screen.links))
                out.putString(KEY_BASE, screen.baseKey)
                out.putString(KEY_RETURN, screen.returnKey)
            }
            ShellScreen.FormatDoc -> out.putString(KEY_TYPE, "format")
        }
    }

    fun restore(bundle: Bundle): ShellScreen? = when (bundle.getString(KEY_TYPE)) {
        "picker" -> ShellScreen.Picker
        "home" -> ShellScreen.Home(
            query = bundle.getString(KEY_QUERY).orEmpty(),
            kind = bundle.getString(KEY_KIND)?.takeIf { it == ShellModel.FILTER_ALL || it in ShellModel.KINDS }
                ?: ShellModel.FILTER_ALL,
        )
        "detail" -> bundle.getString(KEY_KEY)?.let { ShellScreen.Detail(it) }
        "history" -> bundle.getString(KEY_UID)?.let { ShellScreen.History(it, bundle.getString(KEY_RETURN)) }
        "editor" -> bundle.getString(KEY_KIND)?.let { kind ->
            ShellScreen.Editor(
                kind = kind,
                body = bundle.getString(KEY_BODY).orEmpty(),
                whenText = bundle.getString(KEY_WHEN).orEmpty(),
                state = bundle.getString(KEY_STATE).orEmpty(),
                links = bundle.getStringArrayList(KEY_LINKS)?.toList().orEmpty(),
                baseKey = bundle.getString(KEY_BASE),
                returnKey = bundle.getString(KEY_RETURN),
            )
        }
        "format" -> ShellScreen.FormatDoc
        else -> null
    }
}

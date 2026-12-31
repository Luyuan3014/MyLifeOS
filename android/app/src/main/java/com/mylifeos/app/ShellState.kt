package com.mylifeos.app

import android.os.Bundle

internal object ShellStateCodec {
    internal interface StateBag {
        fun putString(key: String, value: String?)
        fun putStringList(key: String, value: ArrayList<String>?)
        fun getString(key: String): String?
        fun getStringList(key: String): List<String>?
    }

    private class BundleBag(private val bundle: Bundle) : StateBag {
        override fun putString(key: String, value: String?) = bundle.putString(key, value)
        override fun putStringList(key: String, value: ArrayList<String>?) = bundle.putStringArrayList(key, value)
        override fun getString(key: String): String? = bundle.getString(key)
        override fun getStringList(key: String): List<String>? = bundle.getStringArrayList(key)
    }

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
    private const val KEY_URI = "shell_vault_uri"

    fun save(out: Bundle, screen: ShellScreen) {
        saveTo(BundleBag(out), screen)
    }

    fun restore(bundle: Bundle): ShellScreen? = restoreFrom(BundleBag(bundle))

    internal fun redactForEncrypted(screen: ShellScreen): ShellScreen = when (screen) {
        is ShellScreen.Editor -> ShellScreen.Home()
        is ShellScreen.Home -> ShellScreen.Home("", screen.kind)
        else -> screen
    }

    internal fun saveTo(bag: StateBag, screen: ShellScreen) {
        when (screen) {
            ShellScreen.Picker -> bag.putString(KEY_TYPE, "picker")
            is ShellScreen.Home -> {
                bag.putString(KEY_TYPE, "home")
                bag.putString(KEY_QUERY, screen.query)
                bag.putString(KEY_KIND, screen.kind)
            }
            is ShellScreen.Detail -> {
                bag.putString(KEY_TYPE, "detail")
                bag.putString(KEY_KEY, screen.key)
            }
            is ShellScreen.History -> {
                bag.putString(KEY_TYPE, "history")
                bag.putString(KEY_UID, screen.uid)
                bag.putString(KEY_RETURN, screen.returnKey)
            }
            is ShellScreen.Editor -> {
                bag.putString(KEY_TYPE, "editor")
                bag.putString(KEY_KIND, screen.kind)
                bag.putString(KEY_BODY, screen.body)
                bag.putString(KEY_WHEN, screen.whenText)
                bag.putString(KEY_STATE, screen.state)
                bag.putStringList(KEY_LINKS, ArrayList(screen.links))
                bag.putString(KEY_BASE, screen.baseKey)
                bag.putString(KEY_RETURN, screen.returnKey)
            }
            ShellScreen.FormatDoc -> bag.putString(KEY_TYPE, "format")
            is ShellScreen.VaultUnlock -> {
                bag.putString(KEY_TYPE, "vault_unlock")
                bag.putString(KEY_URI, screen.uriString)
            }
            is ShellScreen.CreateVaultPassword -> bag.putString(KEY_TYPE, "picker")
            ShellScreen.VaultRecoveryKey -> bag.putString(KEY_TYPE, "picker")
        }
    }

    internal fun restoreFrom(bag: StateBag): ShellScreen? = when (bag.getString(KEY_TYPE)) {
        "picker" -> ShellScreen.Picker
        "home" -> ShellScreen.Home(
            query = bag.getString(KEY_QUERY).orEmpty(),
            kind = bag.getString(KEY_KIND)?.takeIf { it == ShellModel.FILTER_ALL || it in ShellModel.KINDS }
                ?: ShellModel.FILTER_ALL,
        )
        "detail" -> bag.getString(KEY_KEY)?.let { ShellScreen.Detail(it) }
        "history" -> bag.getString(KEY_UID)?.let { ShellScreen.History(it, bag.getString(KEY_RETURN)) }
        "editor" -> bag.getString(KEY_KIND)?.let { kind ->
            ShellScreen.Editor(
                kind = kind,
                body = bag.getString(KEY_BODY).orEmpty(),
                whenText = bag.getString(KEY_WHEN).orEmpty(),
                state = bag.getString(KEY_STATE).orEmpty(),
                links = bag.getStringList(KEY_LINKS)?.toList().orEmpty(),
                baseKey = bag.getString(KEY_BASE),
                returnKey = bag.getString(KEY_RETURN),
            )
        }
        "format" -> ShellScreen.FormatDoc
        "vault_unlock" -> bag.getString(KEY_URI)?.let { ShellScreen.VaultUnlock(it) }
        else -> null
    }
}

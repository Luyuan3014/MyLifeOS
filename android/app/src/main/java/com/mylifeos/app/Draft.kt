package com.mylifeos.app

data class Draft(
    val kind: String,
    val body: String,
    val whenText: String = "",
    val state: String = "",
    val links: List<String> = emptyList(),
    val baseKey: String? = null,
)

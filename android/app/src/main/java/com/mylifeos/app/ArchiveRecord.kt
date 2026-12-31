package com.mylifeos.app

data class ArchiveRecord(
    val uid: String,
    val version: Long,
    val kind: String,
    val created: String,
    val whenText: String,
    val state: String,
    val links: List<String>,
    val body: String,
) {
    val key: String get() = "$uid.$version"
}

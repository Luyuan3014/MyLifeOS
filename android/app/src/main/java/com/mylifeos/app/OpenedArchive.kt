package com.mylifeos.app

interface OpenedArchive {
    val isEncrypted: Boolean
    fun open(create: Boolean = false): List<ArchiveRecord>
    fun save(draft: Draft): List<ArchiveRecord>
}

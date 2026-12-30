package com.mylifeos.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AiPageTest {
    @Test
    fun saveGuardLocksWhileSavingAndUnlocksAsUncertainAfterFailure() {
        val guard = AiSaveGuard()
        assertFalse(guard.saving)
        assertFalse(guard.uncertain)

        assertTrue(guard.beginSubmit())
        assertTrue(guard.saving)
        assertFalse(guard.uncertain)
        assertFalse("保存中再次点击不应重复提交", guard.beginSubmit())
        assertFalse("壳层重复回调保存中不触发重绘", guard.onBusyChanged(true))

        assertTrue(guard.onBusyChanged(false))
        assertFalse(guard.saving)
        assertTrue(guard.uncertain)

        assertTrue("失败解锁后允许重新确认提交", guard.beginSubmit())
        assertTrue(guard.saving)
        assertFalse(guard.uncertain)
    }

    @Test
    fun externalBusyChangesDoNotMarkOwnDraftUncertain() {
        val guard = AiSaveGuard()
        assertTrue(guard.onBusyChanged(true))
        assertTrue(guard.saving)
        assertTrue(guard.onBusyChanged(false))
        assertFalse(guard.saving)
        assertFalse(guard.uncertain)
        assertFalse(guard.onBusyChanged(false))
    }

    @Test
    fun submitThrowAndResetClearUncertainState() {
        val guard = AiSaveGuard()
        assertTrue(guard.beginSubmit())
        guard.onSubmitThrew()
        assertFalse(guard.saving)
        assertTrue(guard.uncertain)
        assertFalse(guard.onBusyChanged(false))

        guard.reset()
        assertFalse(guard.saving)
        assertFalse(guard.uncertain)
        assertTrue(guard.beginSubmit())
    }
}

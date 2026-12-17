package moe.sable.client

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UploadKeepAliveTest {
  @Test
  fun percentStaysWithinBoundsForAnyByteCounts() {
    assertEquals(0, uploadPercent(5, 0))
    assertEquals(50, uploadPercent(512, 1024))
    assertEquals(100, uploadPercent(2048, 1024))
    assertEquals(99, uploadPercent(999_999, 1_000_000))
  }

  @Test
  fun updatesAreAdmittedOncePerSecondAndOnlyWhenTheShownPercentChanges() {
    var now = 0L
    val throttle = UpdateThrottle { now }

    assertTrue(throttle.admit(10))
    now = 500
    assertFalse(throttle.admit(20))
    now = 1000
    assertFalse(throttle.admit(10))
    assertTrue(throttle.admit(20))
    throttle.reset()
    assertTrue(throttle.admit(20))
  }
}

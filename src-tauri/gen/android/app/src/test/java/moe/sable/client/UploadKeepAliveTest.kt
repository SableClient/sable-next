package moe.sable.client

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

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

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24, 34])
class UploadKeepAliveServiceTest {
  @Test
  fun anUploadThatEndsBeforeTheServiceStartsStopsItOnlyOnceItIsInTheForeground() {
    val app = RuntimeEnvironment.getApplication()
    UploadKeepAlive.attach(app)
    UploadKeepAlive.report(1, 100)
    assertNotNull(shadowOf(app).nextStartedService)

    UploadKeepAlive.report(0, 0)
    assertNull(shadowOf(app).nextStoppedService)

    val service = Robolectric.buildService(UploadKeepAliveService::class.java).create()
    assertNotNull(shadowOf(service.get()).lastForegroundNotification)
    assertTrue(shadowOf(service.get()).isStoppedBySelf)
    service.destroy()
  }
}

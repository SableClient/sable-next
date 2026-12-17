package moe.sable.client

import android.app.ApplicationExitInfo
import org.junit.Assert.assertEquals
import org.junit.Test

class ProcessExitsTest {
  private fun exit(reason: Int, timestamp: Long) =
    ProcessExit(reason, 0, 100, 0, 0, timestamp, null)

  @Test
  fun skipsExitsTheUserCausedAndOnesAlreadySeen() {
    val exits = listOf(
      exit(ApplicationExitInfo.REASON_LOW_MEMORY, 30),
      exit(ApplicationExitInfo.REASON_USER_REQUESTED, 25),
      exit(ApplicationExitInfo.REASON_EXIT_SELF, 20),
      exit(ApplicationExitInfo.REASON_CRASH_NATIVE, 10),
    )

    assertEquals(listOf("low_memory"), unseenExits(exits, 10).map { it.reasonName })
  }

  @Test
  fun namesTheReasonsWorthFiltering() {
    assertEquals("anr", exit(ApplicationExitInfo.REASON_ANR, 1).reasonName)
    assertEquals("excessive_resource_usage", exit(ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE, 1).reasonName)
    assertEquals("reason_99", exit(99, 1).reasonName)
  }
}

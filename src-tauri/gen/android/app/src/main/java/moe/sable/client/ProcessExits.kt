package moe.sable.client

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.core.content.edit

private const val PREFS = "process_exits"
private const val LAST_SEEN = "last_seen"

class ProcessExit(
  val reason: Int,
  val status: Int,
  val importance: Int,
  val pssKb: Long,
  val rssKb: Long,
  val timestamp: Long,
  val description: String?,
) {
  val reasonName: String
    get() = when (reason) {
      ApplicationExitInfo.REASON_ANR -> "anr"
      ApplicationExitInfo.REASON_CRASH_NATIVE -> "crash_native"
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "excessive_resource_usage"
      ApplicationExitInfo.REASON_FREEZER -> "freezer"
      ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory"
      ApplicationExitInfo.REASON_OTHER -> "other"
      ApplicationExitInfo.REASON_SIGNALED -> "signaled"
      else -> "reason_$reason"
    }

  // Java crashes reach Sentry on their own and user exits are no fault.
  val reportable: Boolean
    get() = reason in REPORTED

  @RequiresApi(Build.VERSION_CODES.R)
  constructor(info: ApplicationExitInfo) : this(
    info.reason,
    info.status,
    info.importance,
    info.pss,
    info.rss,
    info.timestamp,
    info.description,
  )

  private companion object {
    val REPORTED = setOf(
      ApplicationExitInfo.REASON_ANR,
      ApplicationExitInfo.REASON_CRASH_NATIVE,
      ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE,
      ApplicationExitInfo.REASON_FREEZER,
      ApplicationExitInfo.REASON_LOW_MEMORY,
      ApplicationExitInfo.REASON_OTHER,
      ApplicationExitInfo.REASON_SIGNALED,
    )
  }
}

internal fun unseenExits(exits: List<ProcessExit>, lastSeen: Long): List<ProcessExit> =
  exits.filter { it.timestamp > lastSeen && it.reportable }

object ProcessExits {
  fun reportUnseen(context: Context, enabled: Boolean) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return
    val manager = context.getSystemService(ActivityManager::class.java)
    val exits = manager.getHistoricalProcessExitReasons(context.packageName, 0, 0).map(::ProcessExit)
    val newest = exits.maxOfOrNull { it.timestamp } ?: return
    val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val lastSeen = prefs.getLong(LAST_SEEN, 0)
    if (newest <= lastSeen) return
    // Advanced even when reporting is off, so opting in later does not send old exits.
    prefs.edit { putLong(LAST_SEEN, newest) }
    if (enabled) unseenExits(exits, lastSeen).forEach(NativeSentry::captureExit)
  }
}

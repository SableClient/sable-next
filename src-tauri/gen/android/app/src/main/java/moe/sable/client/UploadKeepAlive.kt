package moe.sable.client

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

private const val TAG = "SableUploads"
private const val CHANNEL_ID = "uploads"
private const val NOTIFICATION_ID = 0x5ab1e
private const val MIN_UPDATE_INTERVAL_MS = 1000L

internal fun uploadPercent(loaded: Long, total: Long): Int =
  if (total <= 0) 0 else (loaded.coerceIn(0, total) * 100.0 / total).toInt()

internal class UpdateThrottle(private val clock: () -> Long = SystemClock::elapsedRealtime) {
  private var shownAt: Long? = null
  private var shownPercent = -1

  fun reset() {
    shownAt = null
    shownPercent = -1
  }

  fun admit(percent: Int): Boolean {
    val now = clock()
    val last = shownAt
    if (percent == shownPercent || (last != null && now - last < MIN_UPDATE_INTERVAL_MS)) return false
    shownAt = now
    shownPercent = percent
    return true
  }
}

object UploadKeepAlive {
  private val throttle = UpdateThrottle()
  private var context: Context? = null
  private var running = false
  private var foreground = false
  private var stopping = false
  private var percent = 0

  @Synchronized
  fun attach(context: Context) {
    this.context = context.applicationContext
  }

  @Synchronized
  fun report(loaded: Long, total: Long) {
    val context = context ?: return
    if (total <= 0) {
      throttle.reset()
      percent = 0
      stopping = running && !foreground
      if (foreground) context.stopService(Intent(context, UploadKeepAliveService::class.java))
      return
    }
    stopping = false
    val next = uploadPercent(loaded, total)
    if (!throttle.admit(next)) return
    percent = next
    if (running) {
      context.getSystemService(NotificationManager::class.java)
        .notify(NOTIFICATION_ID, notification(context))
      return
    }
    try {
      ContextCompat.startForegroundService(context, Intent(context, UploadKeepAliveService::class.java))
      running = true
    } catch (error: IllegalStateException) {
      // A start from the background is refused on Android 12 and later.
      Log.w(TAG, "Uploads run without a foreground service", error)
    }
  }

  @Synchronized
  internal fun started(service: Service) {
    ServiceCompat.startForeground(
      service,
      NOTIFICATION_ID,
      notification(service),
      ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
    )
    foreground = true
    if (stopping) service.stopSelf()
  }

  @Synchronized
  internal fun stopped() {
    running = false
    foreground = false
    stopping = false
  }

  private fun notification(context: Context): Notification {
    NotificationManagerCompat.from(context).createNotificationChannel(
      NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_LOW)
        .setName(context.getString(R.string.uploads_channel_name))
        .build()
    )
    val open = PendingIntent.getActivity(
      context,
      0,
      Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )
    return NotificationCompat.Builder(context, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.stat_sys_upload)
      .setContentTitle(context.getString(R.string.uploads_notification_title))
      .setProgress(100, percent, false)
      .setContentIntent(open)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .build()
  }
}

class UploadKeepAliveService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    UploadKeepAlive.started(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_NOT_STICKY

  // Android 15 caps dataSync services and kills one that outlasts the timeout.
  override fun onTimeout(startId: Int, fgsType: Int) = stopSelf()

  override fun onDestroy() {
    UploadKeepAlive.stopped()
    super.onDestroy()
  }
}

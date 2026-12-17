package moe.sable.client

import android.content.Context
import android.util.Log
import io.sentry.Sentry
import io.sentry.SentryLevel
import io.sentry.android.core.SentryAndroid

object NativeSentry {
  fun apply(context: Context, enabled: Boolean) {
    runCatching {
      if (!enabled) {
        Sentry.close()
        return@runCatching
      }
      if (Sentry.isEnabled() || BuildConfig.SENTRY_DSN.isBlank()) return@runCatching
      SentryAndroid.init(context.applicationContext) { options ->
        options.dsn = BuildConfig.SENTRY_DSN
        options.environment = BuildConfig.SENTRY_ENVIRONMENT.ifBlank { null }
        options.release = BuildConfig.SENTRY_RELEASE.ifBlank { null }
        options.isSendDefaultPii = false
      }
    }.onFailure { error ->
      Log.e("SableSentry", "Sentry setup failed", error)
    }
  }

  fun captureExit(exit: ProcessExit) {
    Sentry.captureMessage("Android ended the previous process: ${exit.reasonName}", SentryLevel.WARNING) { scope ->
      scope.setTag("exit.reason", exit.reasonName)
      scope.setExtra("exit.status", exit.status.toString())
      scope.setExtra("exit.importance", exit.importance.toString())
      scope.setExtra("exit.pss_kb", exit.pssKb.toString())
      scope.setExtra("exit.rss_kb", exit.rssKb.toString())
      scope.setExtra("exit.timestamp", exit.timestamp.toString())
      exit.description?.let { scope.setExtra("exit.description", it) }
    }
  }
}

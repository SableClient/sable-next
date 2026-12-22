package moe.sable.client

import android.Manifest
import android.content.ContentUris
import android.content.Intent
import android.content.pm.PackageManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.res.Configuration
import android.location.Geocoder
import android.net.Uri
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.text.format.DateFormat
import android.util.Log
import android.util.Base64
import android.webkit.WebView
import android.webkit.JavascriptInterface
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.Keep
import androidx.core.content.ContextCompat
import androidx.core.content.IntentCompat
import androidx.core.content.FileProvider
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.text.util.LocalePreferences
import androidx.core.text.util.LocalePreferences.FirstDayOfWeek
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.Calendar
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import moe.sable.push.CallAnswer
import moe.sable.push.ConversationShortcuts
import moe.sable.push.Secrets
import java.lang.ref.WeakReference
import org.json.JSONArray
import org.json.JSONObject
import androidx.core.content.edit
import androidx.core.net.toUri
import androidx.core.graphics.drawable.toDrawable

internal fun launchedFromHome(intent: Intent): Boolean =
  intent.action == Intent.ACTION_MAIN &&
    intent.hasCategory(Intent.CATEGORY_LAUNCHER) &&
    intent.extras?.isEmpty != false &&
    intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0

class MainActivity : TauriActivity() {
  private external fun nativeInitSystemBars()
  private external fun nativeSentryConsent(enabled: Boolean)
  private external fun nativeNetworkChanged(available: Boolean, unmetered: Boolean)
  private external fun nativeHangUpCalls()
  private external fun nativeProxyRelay(filesDir: String): String?
  private var networkCallback: ConnectivityManager.NetworkCallback? = null
  private var systemMovesTaskToBack = false
  private var fullscreenClient: FullscreenChromeClient? = null
  private var mainWebView: WebView? = null
  private val authBrowser = AuthBrowser(this)
  private var mediaAccessAsked: CompletableFuture<Unit>? = null
  private val mediaAccessRequest =
    registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
      mediaAccessAsked?.complete(Unit)
      mediaAccessAsked = null
    }
  private val fullscreenBackCallback = object : OnBackPressedCallback(false) {
    override fun handleOnBackPressed() {
      fullscreenClient?.exitFullscreen()
    }
  }

  // The page owns back, so the default handler must not stack its own goBack on top.
  override val handleBackNavigation = false

  private val webBackCallback = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      mainWebView?.evaluateJavascript(
        "(typeof window.__sableAndroidBack === 'function' && window.__sableAndroidBack() === true)"
      ) { consumed ->
        if (consumed != "true") moveTaskToBack(true)
      }
    }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // Before Tauri starts the core, which reads saved logins.
    Secrets.install(this)
    nativeProxyRelay(filesDir.absolutePath)?.let(::routeWebViewThrough)
    val reporting = getSharedPreferences("sentry", MODE_PRIVATE).getBoolean("enabled", false)
    NativeSentry.apply(this, reporting)
    ProcessExits.reportUnseen(this, reporting)
    UploadKeepAlive.attach(this)
    systemMovesTaskToBack = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && launchedFromHome(intent)
    enableEdgeToEdge()
    val heldAnswer = intent.takeIf { CallAnswer.waitsForUnlock(this, it) }
    if (heldAnswer != null) setIntent(Intent(Intent.ACTION_MAIN))
    super.onCreate(savedInstanceState)
    // Until the webview loads, the core would otherwise drop what it reports.
    runCatching { nativeSentryConsent(reporting) }
    
    instance = this
    onBackPressedDispatcher.addCallback(this, fullscreenBackCallback)
    runCatching { nativeInitSystemBars() }.onFailure {
      Log.e("Sable", "Could not initialize the native Activity bridge", it)
    }
    
    AppLifecycle.start()
    startNetworkMonitor()
    stageShareIntent(intent)
    heldAnswer?.let { CallAnswer.answerAfterUnlock(this, it, ::deliverIntent) }
  }

  private fun routeWebViewThrough(proxy: String?) {
    if (!WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE)) {
      if (proxy != null) Log.e("Sable", "This WebView cannot use a proxy, its requests connect directly")
      return
    }
    val controller = ProxyController.getInstance()
    if (proxy == null) {
      controller.clearProxyOverride(mainExecutor) {}
    } else {
      controller.setProxyOverride(ProxyConfig.Builder().addProxyRule(proxy).build(), mainExecutor) {}
    }
  }

  private fun unmetered(capabilities: NetworkCapabilities) =
    capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
      capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED) &&
      !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)

  @Volatile private var defaultNetwork: Network? = null

  private fun reportActiveNetwork() {
    val connectivity = getSystemService(ConnectivityManager::class.java)
    val network = connectivity.activeNetwork
    val capabilities = network?.let(connectivity::getNetworkCapabilities)
    if (network != null) defaultNetwork = network
    nativeNetworkChanged(network != null, capabilities != null && unmetered(capabilities))
  }

  // A callback missed while the process was frozen would leave sync waiting for a network that is back.
  override fun onResume() {
    super.onResume()
    runCatching { reportActiveNetwork() }
  }

  private fun startNetworkMonitor() {
    val connectivity = getSystemService(ConnectivityManager::class.java)
    
    val callback = object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        if (instance !== this@MainActivity) return
        defaultNetwork = network
        nativeNetworkChanged(available = true, unmetered = false)
      }

      override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
        if (instance !== this@MainActivity) return
        if (network != defaultNetwork) return
        nativeNetworkChanged(true, unmetered(capabilities))
      }

      override fun onLost(network: Network) {
        if (instance !== this@MainActivity) return
        if (network != defaultNetwork) return
        defaultNetwork = null
        nativeNetworkChanged(available = false, unmetered = false)
      }
    }
    
    runCatching {
      reportActiveNetwork()
      // On the main thread where it can be, so a report from onResume never lands after a newer callback.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        connectivity.registerDefaultNetworkCallback(callback, Handler(Looper.getMainLooper()))
      } else {
        connectivity.registerDefaultNetworkCallback(callback)
      }
      networkCallback = callback
    }.onFailure { error ->
      Log.w("SableNetwork", "Could not monitor network cost", error)
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    mainWebView = webView
    // The page plays its own long-press feedback; the WebView's would be a second buzz.
    webView.isHapticFeedbackEnabled = false
    webView.addJavascriptInterface(SystemTheme(), "__sableAndroidSystemTheme")
    webView.addJavascriptInterface(SystemTimeFormat(), "__sableAndroidTimeFormat")
    webView.addJavascriptInterface(BackGesture(), "__sableAndroidBackGesture")
    onBackPressedDispatcher.addCallback(this, webBackCallback)
    if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.O) return
    webView.post {
      val inner = webView.webChromeClient ?: return@post
      val client = FullscreenChromeClient(inner, ::setFullscreenVideo)
      webView.webChromeClient = client
      fullscreenClient = client
    }
  }

  /** A disabled callback lets the system play back-to-home, which only moves the task from Android 12. */
  @Keep
  private inner class BackGesture {
    @JavascriptInterface
    fun setHandled(handled: Boolean) {
      runOnUiThread {
        webBackCallback.isEnabled = handled || !systemMovesTaskToBack
      }
    }
  }

  @Keep
  private inner class SystemTheme {
    @JavascriptInterface
    fun isDarkMode(): Boolean =
      resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
  }

  @Keep
  private inner class SystemTimeFormat {
    @JavascriptInterface
    fun is24HourFormat(): Boolean = DateFormat.is24HourFormat(this@MainActivity)

    /** 0 is Sunday. LocalePreferences sees the Android 14 regional override that Calendar ignores. */
    @JavascriptInterface
    fun firstDayOfWeek(): Int {
      val days = listOf(
        FirstDayOfWeek.SUNDAY, FirstDayOfWeek.MONDAY, FirstDayOfWeek.TUESDAY, FirstDayOfWeek.WEDNESDAY,
        FirstDayOfWeek.THURSDAY, FirstDayOfWeek.FRIDAY, FirstDayOfWeek.SATURDAY
      )
      val day = days.indexOf(LocalePreferences.getFirstDayOfWeek())
      return if (day >= 0) day else Calendar.getInstance().firstDayOfWeek - Calendar.SUNDAY
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    mainWebView?.evaluateJavascript(
      "window.dispatchEvent(new Event('sable:system-theme-changed'))",
      null
    )
  }

  private fun setFullscreenVideo(active: Boolean) {
    val controller = WindowCompat.getInsetsController(window, window.decorView)
    
    if (active) {
      controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
      controller.hide(WindowInsetsCompat.Type.systemBars())
    } else {
      controller.show(WindowInsetsCompat.Type.systemBars())
    }
    
    fullscreenBackCallback.isEnabled = active
  }

  override fun onNewIntent(intent: Intent) {
    if (CallAnswer.waitsForUnlock(this, intent)) {
      CallAnswer.answerAfterUnlock(this, intent, ::deliverIntent)
      return
    }
    deliverIntent(intent)
  }

  private fun deliverIntent(intent: Intent) {
    setIntent(intent)
    super.onNewIntent(intent)
    stageShareIntent(intent)
  }

  private fun stageShareIntent(intent: Intent?) {
    val action = intent?.action ?: return
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return

    val batchId = "${System.currentTimeMillis()}-${UUID.randomUUID()}"
    val stagingRoot = File(dataDir, "share_staging")
    stagingRoot.deleteRecursively()
    val batchDir = File(stagingRoot, batchId)
    batchDir.mkdirs()
    val items = JSONArray()

    when (action) {
      Intent.ACTION_SEND -> {
        when (intent.type) {
          "text/plain" -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let { addTextItem(items, it) }
          else -> {
            IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
              ?.let { stageFile(it, 0, batchDir, items) }
            intent.getStringExtra(Intent.EXTRA_TEXT)?.let { addTextItem(items, it) }
          }
        }
      }
      Intent.ACTION_SEND_MULTIPLE -> {
        IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
          ?.forEachIndexed { i, uri -> stageFile(uri, i, batchDir, items) }
      }
    }

    if (items.length() == 0) {
      batchDir.deleteRecursively()
      return
    }
    
    File(batchDir, "share.json").writeText(
      JSONObject().apply {
        put("version", 1)
        put("items", items)
        intent.getStringExtra(ShortcutManagerCompat.EXTRA_SHORTCUT_ID)
          ?.takeIf(::isPublishedShortcut)
          ?.let(ConversationShortcuts::parse)
          ?.let { (userId, roomId) -> put("target", JSONObject().put("userId", userId).put("roomId", roomId)) }
      }.toString()
    )
    val inbox = File(dataDir, "share_inbox").apply { mkdirs() }
    if (!batchDir.renameTo(File(inbox, batchId))) {
      Log.w("ShareTarget", "could not publish share batch $batchId")
      batchDir.deleteRecursively()
      return
    }
    mainWebView?.evaluateJavascript("window.dispatchEvent(new Event('sable:share-received'))", null)
  }

  /** Any app can send this activity a shortcut id, so only trust the ones published here. */
  private fun isPublishedShortcut(id: String): Boolean = runCatching {
    ShortcutManagerCompat.getShortcuts(
      this,
      ShortcutManagerCompat.FLAG_MATCH_DYNAMIC or ShortcutManagerCompat.FLAG_MATCH_CACHED,
    ).any { it.id == id }
  }.getOrDefault(false)

  private fun addTextItem(items: JSONArray, text: String) {
    items.put(JSONObject().apply {
      put("kind", if (text.startsWith("http://") || text.startsWith("https://")) "url" else "text")
      put("text", text)
    })
  }

  private fun stageFile(uri: Uri, index: Int, batchDir: File, items: JSONArray) {
    val resolver = contentResolver
    try {
      var displayName = "shared-$index"
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) {
          val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
          if (i >= 0) c.getString(i)?.let { displayName = it }
        }
      }
      
      val sanitized = displayName
        .replace("/", "_").replace("\\", "_").replace("\u0000", "")
        .take(120)
        .let { if (it.isEmpty() || it == "." || it == "..") "shared" else it }

      val fileName = "$index-$sanitized"
      val input = resolver.openInputStream(uri)
      if (input == null) {
        Log.w("ShareTarget", "provider returned no stream for $uri")
        return
      }
      
      input.use { FileOutputStream(File(batchDir, fileName)).use { output -> it.copyTo(output) } }
      items.put(JSONObject().apply {
        put("kind", "file")
        put("fileName", fileName)
        put("mime", resolver.getType(uri) ?: "application/octet-stream")
      })
    } catch (e: Exception) {
      Log.w("ShareTarget", "stage failed: ${e.message}")
    }
  }

  private fun mediaPermissions(): Array<String> = when {
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> arrayOf(
      Manifest.permission.READ_MEDIA_IMAGES,
      Manifest.permission.READ_MEDIA_VIDEO,
      Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
    )
    Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU -> arrayOf(
      Manifest.permission.READ_MEDIA_IMAGES,
      Manifest.permission.READ_MEDIA_VIDEO,
    )
    else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
  }

  // Partial access counts: asking again would reopen the system's photo selection every time.
  private fun readsMedia(): Boolean = mediaPermissions().any {
    ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
  }

  // A refusal reads as unasked: Android only reports what is granted.
  private fun mediaAccess(): String {
    val granted = { permission: String ->
      ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
    }
    return when {
      !readsMedia() -> "unasked"
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
        !granted(Manifest.permission.READ_MEDIA_IMAGES) &&
        !granted(Manifest.permission.READ_MEDIA_VIDEO) -> "limited"
      else -> "granted"
    }
  }

  private fun recentMedia(limit: Int): JSONArray {
    val items = JSONArray()
    val timed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
    val columns = listOfNotNull(
      MediaStore.Files.FileColumns._ID,
      MediaStore.Files.FileColumns.MEDIA_TYPE,
      MediaStore.Files.FileColumns.DISPLAY_NAME,
      if (timed) MediaStore.Files.FileColumns.DURATION else null,
    ).toTypedArray()
    val visual = "${MediaStore.Files.FileColumns.MEDIA_TYPE} IN " +
      "(${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}, ${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO})"
    contentResolver.query(
      MediaStore.Files.getContentUri("external"),
      columns,
      visual,
      null,
      "${MediaStore.Files.FileColumns.DATE_ADDED} DESC",
    )?.use { cursor ->
      while (items.length() < limit && cursor.moveToNext()) {
        val video = cursor.getInt(1) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO
        val collection =
          if (video) MediaStore.Video.Media.EXTERNAL_CONTENT_URI
          else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
        items.put(JSONObject().apply {
          put("id", ContentUris.withAppendedId(collection, cursor.getLong(0)).toString())
          put("kind", if (video) "video" else "image")
          put("name", cursor.getString(2) ?: "")
          put("duration", if (timed) cursor.getLong(3) / 1000.0 else 0.0)
        })
      }
    }
    return items
  }

  override fun onDestroy() {
    mainWebView = null
    authBrowser.close()
    
    networkCallback?.let {
      runCatching {
        getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it)
      }
    }
    
    networkCallback = null
    if (instance === this) {
      instance = null
      nativeNetworkChanged(available = true, unmetered = false)
    }

    // The call plugin drops the media session with the activity, which would leave our room membership behind.
    if (!isChangingConfigurations) nativeHangUpCalls()
    super.onDestroy()
  }

  // functions here aren't unused as they're used by the rust backend
  companion object {
    @Volatile private var instanceRef: WeakReference<MainActivity>? = null
    private var instance: MainActivity?
      get() = instanceRef?.get()
      set(value) {
        instanceRef = value?.let(::WeakReference)
      }
    private var hiddenBarsDepth = 0
    private var shownBarsBehavior: Int? = null

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun openAuthUrlNative(id: String, url: String, sheet: Boolean): Boolean {
      val activity = checkNotNull(instance) { "Activity is unavailable" }
      val result = CompletableFuture<Boolean>()
      
      activity.runOnUiThread {
        runCatching {
          activity.authBrowser.open(id, url.toUri(), sheet) { opened ->
            opened.fold(result::complete) { result.completeExceptionally(it) }
          }
        }.onFailure { result.completeExceptionally(it) }
      }
      return result.get(10, TimeUnit.SECONDS)
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun closeAuthWindowNative(id: String) {
      val activity = instance ?: return
      
      activity.runOnUiThread { activity.authBrowser.dismiss(id) }
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun hapticFeedbackNative(strong: Boolean) {
      val activity = instance ?: return
      
      activity.runOnUiThread {
        activity.window.decorView.performHapticFeedback(
          if (strong) android.view.HapticFeedbackConstants.LONG_PRESS
          else android.view.HapticFeedbackConstants.CLOCK_TICK
        )
      }
    }

    // The bars stay transparent under edge-to-edge and the webview paints them,
    // so only the icon contrast is left. setStatusBarColor is a no-op from API 35.
    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setStatusBarLightNative(light: Boolean) {
      val activity = instance ?: return
      
      activity.runOnUiThread {
        val window = activity.window
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = light
      }
    }

    // The inset host pads the webview's parent to the keyboard's final height as
    // soon as the IME animation starts, and that band shows the window
    // background, which follows the system theme rather than the app's.
    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setWindowBackgroundNative(color: Int) {
      val activity = instance ?: return
      
      activity.runOnUiThread {
        activity.window.setBackgroundDrawable(color.toDrawable())
      }
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun copyImageToClipboardNative(image: String) {
      val activity = checkNotNull(instance) { "Activity is unavailable" }
      val directory = File(activity.cacheDir, "clipboard").apply { mkdirs() }
      val file = File(directory, "image.png")
      
      try {
        file.writeBytes(Base64.decode(image, Base64.NO_WRAP))
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
        val copy = FutureTask {
          activity.getSystemService(ClipboardManager::class.java).setPrimaryClip(
            ClipData.newUri(activity.contentResolver, "Image", uri)
          )
        }
        
        activity.runOnUiThread(copy)
        copy.get()
      } catch (error: Exception) {
        file.delete()
        throw error
      }
    }

    @Keep
    @JvmStatic
    @Suppress("unused", "DEPRECATION")
    fun reverseGeocodeNative(latitude: Double, longitude: Double): String? {
      val activity = checkNotNull(instance) { "Activity is unavailable" }
      if (!Geocoder.isPresent()) return null
      val address = try {
        Geocoder(activity.applicationContext).getFromLocation(latitude, longitude, 1)?.firstOrNull()
      } catch (error: IOException) {
        Log.w("SableGeocode", "the system geocoder failed", error)
        null
      }
      return address?.getAddressLine(0)?.takeIf { it.isNotBlank() }
    }

    @Keep
    @JvmStatic
    @Suppress("unused", "DEPRECATION")
    fun searchPlacesNative(query: String): String {
      val activity = checkNotNull(instance) { "Activity is unavailable" }
      val places = JSONArray()
      if (!Geocoder.isPresent()) return places.toString()
      val found = try {
        Geocoder(activity.applicationContext).getFromLocationName(query, 5).orEmpty()
      } catch (error: IOException) {
        Log.w("SableGeocode", "the system geocoder failed", error)
        emptyList()
      }
      for (address in found) {
        if (!address.hasLatitude() || !address.hasLongitude()) continue
        val label = address.getAddressLine(0)?.takeIf { it.isNotBlank() } ?: continue
        places.put(
          JSONObject()
            .put("label", label)
            .put("latitude", address.latitude)
            .put("longitude", address.longitude),
        )
      }
      return places.toString()
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun recentMediaNative(limit: Int, request: Boolean): String {
      val activity = checkNotNull(instance) { "Activity is unavailable" }
      // With only some photos allowed, asking again reopens the system's selection.
      if (request && activity.mediaAccess() != "granted") {
        val asked = CompletableFuture<Unit>()
        activity.runOnUiThread {
          runCatching {
            activity.mediaAccessAsked?.complete(Unit)
            activity.mediaAccessAsked = asked
            activity.mediaAccessRequest.launch(activity.mediaPermissions())
          }.onFailure { asked.completeExceptionally(it) }
        }
        asked.get(2, TimeUnit.MINUTES)
      }
      val items = if (activity.readsMedia()) activity.recentMedia(limit) else JSONArray()
      return JSONObject().put("access", activity.mediaAccess()).put("items", items).toString()
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setNavigationBarLightNative(light: Boolean) {
      val activity = instance ?: return
      
      activity.runOnUiThread {
        val window = activity.window
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightNavigationBars = light
      }
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setSystemBarsHiddenNative(hidden: Boolean) {
      val activity = instance ?: return
      activity.runOnUiThread {
        val window = activity.window
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        
        if (hidden) {
          hiddenBarsDepth += 1
          if (hiddenBarsDepth > 1) return@runOnUiThread
          shownBarsBehavior = controller.systemBarsBehavior
          controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
          
          controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
          hiddenBarsDepth = maxOf(0, hiddenBarsDepth - 1)
          if (hiddenBarsDepth > 0) return@runOnUiThread
          controller.show(WindowInsetsCompat.Type.systemBars())
          
          shownBarsBehavior?.let { controller.systemBarsBehavior = it }
          shownBarsBehavior = null
        }
      }
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setWebViewProxyNative(proxy: String?) {
      val activity = instance ?: return
      activity.runOnUiThread { activity.routeWebViewThrough(proxy) }
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun reportUploadsNative(loaded: Long, total: Long) = UploadKeepAlive.report(loaded, total)

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setKeepScreenOnNative(on: Boolean) {
      val activity = instance ?: return
      activity.runOnUiThread {
        if (on) {
          activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
          activity.window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
      }
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setSecureWindowNative(secure: Boolean) {
      val activity = instance ?: return
      activity.runOnUiThread {
        if (secure) {
          activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        } else {
          activity.window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
        }
      }
    }

    @Keep
    @JvmStatic
    @Suppress("unused")
    fun setSentryEnabledNative(enabled: Boolean) {
      val activity = instance ?: return
      
      activity.runOnUiThread {
        activity.getSharedPreferences("sentry", MODE_PRIVATE).edit {
          putBoolean(
            "enabled",
            enabled
          )
        }
        NativeSentry.apply(activity, enabled)
      }
    }
  }
}

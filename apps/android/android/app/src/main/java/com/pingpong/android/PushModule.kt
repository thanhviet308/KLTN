package com.pingpong.android

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import java.net.URL
import java.util.concurrent.atomic.AtomicReference

internal object PushAlerts {
  const val MESSAGE = "pp_messages"
  const val CALL = "pp_incoming"
  @Volatile var visible = false
  val pending = AtomicReference<Bundle?>(null)
  fun settings(ctx: Context) = ctx.getSharedPreferences("push", Context.MODE_PRIVATE)
  fun manager(ctx: Context) = ctx.getSystemService(NotificationManager::class.java)
  fun cancel(ctx: Context, id: String) {
    manager(ctx).cancel(id, 1)
    IncomingCallActivity.dismiss(id)
  }

  fun fullScreenAllowed(ctx: Context) =
    Build.VERSION.SDK_INT < 34 || manager(ctx).canUseFullScreenIntent()

  fun channels(ctx: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val messages = NotificationChannel(MESSAGE, "Tin nhắn", NotificationManager.IMPORTANCE_HIGH)
    val calls = NotificationChannel(CALL, "Cuộc gọi đến", NotificationManager.IMPORTANCE_HIGH)
    calls.enableVibration(true)
    calls.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
      AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
    manager(ctx).createNotificationChannels(listOf(messages, calls))
  }
}

class PushModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "PingPongPush"

  @ReactMethod
  fun visibleBubble(promise: Promise) = promise.resolve(ChatBubbles.expanded)

  @ReactMethod
  fun bubbleEnabled(user: String, chat: String, promise: Promise) {
    promise.resolve(ChatBubbles.enabled(ctx, user, chat))
  }

  @ReactMethod
  fun setBubble(user: String, chat: String, group: String, enabled: Boolean, promise: Promise) {
    try {
      ChatBubbles.set(ctx, user, chat, group, enabled)
      promise.resolve(PushAlerts.manager(ctx).areNotificationsEnabled())
    } catch (e: Exception) {
      promise.reject("BUBBLE_UNAVAILABLE", "Chưa thể thay đổi bong bóng chat")
    }
  }

  @ReactMethod
  fun openBubbleSettings(promise: Promise) {
    val activity = ctx.currentActivity
    if (activity == null || Build.VERSION.SDK_INT < 30) return promise.resolve(false)
    val action = if (PushAlerts.manager(ctx).areNotificationsEnabled())
      Settings.ACTION_APP_NOTIFICATION_BUBBLE_SETTINGS else Settings.ACTION_APP_NOTIFICATION_SETTINGS
    val settings = Intent(action).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
    promise.resolve(runCatching { activity.startActivity(settings) }.isSuccess)
  }

  @ReactMethod
  fun closeBubble(chat: String) {
    ctx.runOnUiQueueThread {
      val screen = ctx.currentActivity as? BubbleActivity
      if (screen?.intent?.getStringExtra("conversationId") == chat) screen.finish()
    }
  }

  @ReactMethod
  fun canShowFullScreen(promise: Promise) = promise.resolve(PushAlerts.fullScreenAllowed(ctx))

  @ReactMethod
  fun openFullScreenSettings(promise: Promise) {
    val activity = ctx.currentActivity
    if (activity == null || Build.VERSION.SDK_INT < 34) {
      promise.resolve(false)
      return
    }
    val intent = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${ctx.packageName}"))
    promise.resolve(runCatching { activity.startActivity(intent) }.isSuccess)
  }

  @ReactMethod
  fun bind(user: String, promise: Promise) {
    val prefs = PushAlerts.settings(ctx)
    if (prefs.getString("user", "") != user) {
      ChatBubbles.clear(ctx)
      for (notice in PushAlerts.manager(ctx).activeNotifications) {
        if (notice.tag != null) PushAlerts.cancel(ctx, notice.tag)
      }
      prefs.edit().clear().putString("user", user).apply()
    }
    if (user.isEmpty() || FirebaseApp.getApps(ctx).isEmpty()) {
      promise.resolve(null)
      return
    }
    PushAlerts.channels(ctx)
    FirebaseMessaging.getInstance().token
      .addOnSuccessListener { promise.resolve(it) }
      .addOnFailureListener { promise.reject("FCM_UNAVAILABLE", "Không lấy được mã thiết bị") }
  }

  @ReactMethod
  fun takeAction(promise: Promise) {
    promise.resolve(PushAlerts.pending.getAndSet(null)?.let { Arguments.fromBundle(it) })
  }

  @ReactMethod
  fun cancel(id: String) = PushAlerts.cancel(ctx, id)
}

// Only the app's immutable notification intents may enqueue an answer/reject action.
class PushActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (savedInstanceState == null) {
      PushAlerts.pending.set(intent.extras)
      intent.getStringExtra("tag")?.let { PushAlerts.cancel(this, it) }
      startActivity(Intent(this, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
      })
    }
    finish()
  }
}

class PingPongMessagingService : FirebaseMessagingService() {
  override fun onNewToken(token: String) {
    // Registration uses the current authenticated JS session, never stored bearer credentials.
    (application as? MainApplication)?.reactHost?.currentReactContext
      ?.emitDeviceEvent("PingPongTokenChanged", null)
  }

  override fun onMessageReceived(message: RemoteMessage) {
    val data = message.data
    val recipient = data["recipient"] ?: return
    val prefs = PushAlerts.settings(this)
    if (prefs.getString("user", null) != recipient) return
    val id = data["id"] ?: return
    val conversation = data["conversationId"] ?: return
    val kind = data["kind"]
    val now = System.currentTimeMillis()
    if (kind == "dismiss") {
      prefs.edit().putLong("closed:$id", now).apply()
      PushAlerts.cancel(this, id)
      return
    }
    if (kind != "call" && kind != "message") return
    val deadline = data["expiresAt"]?.let { runCatching {
      java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US).apply {
        timeZone = java.util.TimeZone.getTimeZone("UTC")
      }.parse(it)?.time
    }.getOrNull() } ?: return
    if (deadline <= now || PushAlerts.visible ||
      (kind == "message" && ChatBubbles.expanded == conversation)) return
    val incoming = kind == "call"
    if (incoming) {
      if (prefs.contains("closed:$id")) return
      val edit = prefs.edit()
      prefs.all.forEach { (k,v) -> if (k.startsWith("closed:") && v is Long && now - v > 120000) edit.remove(k) }
      edit.apply()
    }
    PushAlerts.channels(this)
    val tag = if (incoming) id else conversation
    fun action(name: String): PendingIntent {
      val screen = name == "screen"
      val intent = Intent(this, if (screen) IncomingCallActivity::class.java else PushActivity::class.java).apply {
        this.data = Uri.parse("pingpong-internal://notification/$id/$name")
        putExtra("action", name)
        putExtra("id", id)
        putExtra("tag", tag)
        putExtra("recipient", recipient)
        putExtra("conversationId", conversation)
        if (screen) {
          putExtra("deadline", deadline)
          putExtra("video", data["video"] == "1")
          putExtra("title", data["title"]?.take(100))
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
      }
      return PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val title = data["title"]?.takeIf { it.isNotBlank() } ?: "PingPong"
    val builder = NotificationCompat.Builder(this, if (incoming) PushAlerts.CALL else PushAlerts.MESSAGE)
      .setSmallIcon(R.drawable.ic_notification)
      .setContentTitle(title)
      .setContentText(data["body"])
      .setContentIntent(action(if (incoming) "open" else "message"))
      .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
      .setAutoCancel(true)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setOnlyAlertOnce(incoming)
    if (incoming) {
      val person = Person.Builder().setName(title).setImportant(true)
      val avatar = data["avatar"] ?: ""
      if (avatar.matches(Regex("/users/avatars/[a-fA-F0-9-]{36}"))) {
        runCatching {
          val connection = URL("https://pingpongapi.id.vn/api/v1$avatar").openConnection() as java.net.HttpURLConnection
          connection.connectTimeout = 850
          connection.readTimeout = 850
          connection.instanceFollowRedirects = false
          connection.inputStream.use { BitmapFactory.decodeStream(it) }?.let {
            val icon = android.graphics.Bitmap.createScaledBitmap(it, 144, 144, true)
            person.setIcon(IconCompat.createWithBitmap(icon))
            builder.setLargeIcon(icon)
          }
        }
      }
      val remaining = deadline - System.currentTimeMillis()
      if (remaining <= 0 || PushAlerts.visible || prefs.getString("user", null) != recipient) return
      val useFullScreen = PushAlerts.fullScreenAllowed(this)
      builder.setCategory(NotificationCompat.CATEGORY_CALL)
        .setOngoing(true).setTimeoutAfter(remaining)
        .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE))
      if (useFullScreen) {
        builder
          .setStyle(NotificationCompat.CallStyle.forIncomingCall(person.build(), action("reject"), action("answer")).setIsVideo(data["video"] == "1"))
          .setFullScreenIntent(action("screen"), true)
      } else {
        // Android 14+ rejects CallStyle notifications posted outside a foreground service without fullScreenIntent.
        builder
          .addAction(0, "Từ chối", action("reject"))
          .addAction(0, "Trả lời", action("answer"))
      }
      if (Build.VERSION.SDK_INT < 26) android.os.Handler(mainLooper).postDelayed({PushAlerts.cancel(this, id)},remaining)
    } else {
      builder.setCategory(NotificationCompat.CATEGORY_MESSAGE).setDefaults(NotificationCompat.DEFAULT_ALL)
      if (Build.VERSION.SDK_INT >= 30 && ChatBubbles.enabled(this, recipient, conversation)) {
        ChatBubbles.post(this, builder, data, deadline)
        return
      }
    }
    fun post(b: NotificationCompat.Builder) {
      val notice = b.build()
      if (incoming) notice.flags = notice.flags or android.app.Notification.FLAG_INSISTENT
      PushAlerts.manager(this).notify(tag, 1, notice)
    }
    try {
      post(builder)
    } catch (_: IllegalArgumentException) {
      if (incoming) {
        builder.setStyle(null).clearActions()
          .addAction(0, "Từ chối", action("reject"))
          .addAction(0, "Trả lời", action("answer"))
        runCatching { post(builder) }
      }
    } catch (_: SecurityException) { /* Permission revoked. */ }
  }
}

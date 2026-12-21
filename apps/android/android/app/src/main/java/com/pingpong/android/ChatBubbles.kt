package com.pingpong.android

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import java.net.HttpURLConnection
import java.net.URL

internal object ChatBubbles {
  private const val PREFIX = "bubble:"
  private val uuid = Regex("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
  @Volatile var expanded: String? = null

  fun enabled(ctx: Context, user: String, chat: String): Boolean {
    val prefs = PushAlerts.settings(ctx)
    return Build.VERSION.SDK_INT >= 30 && uuid.matches(user) && uuid.matches(chat) &&
      prefs.getString("user", null) == user && prefs.contains(PREFIX + chat)
  }

  fun set(ctx: Context, user: String, chat: String, label: String, value: Boolean) {
    val prefs = PushAlerts.settings(ctx)
    require(Build.VERSION.SDK_INT >= 30 && uuid.matches(user) && uuid.matches(chat) &&
      prefs.getString("user", null) == user)
    if (value) {
      prefs.edit().putString(PREFIX + chat, label.take(100)).apply()
    } else {
      prefs.edit().remove(PREFIX + chat).apply()
      remove(ctx, listOf(chat))
    }
  }

  fun clear(ctx: Context) {
    val chats = PushAlerts.settings(ctx).all.keys.filter { it.startsWith(PREFIX) }
      .map { it.removePrefix(PREFIX) }
    remove(ctx, chats)
  }

  private fun remove(ctx: Context, chats: List<String>) {
    if (Build.VERSION.SDK_INT < 30 || chats.isEmpty()) return
    chats.forEach { PushAlerts.cancel(ctx, it) }
    val shortcuts = ctx.getSystemService(ShortcutManager::class.java)
    val ids = chats.map { PREFIX + it }
    runCatching { shortcuts.removeDynamicShortcuts(ids) }
    runCatching { shortcuts.removeLongLivedShortcuts(ids) }
  }

  // FCM invokes this on a worker thread. Keep the avatar optional and bound the download.
  private fun portrait(path: String?, label: String): Bitmap {
    if (path != null && path.startsWith("/users/avatars/") &&
      uuid.matches(path.removePrefix("/users/avatars/").lowercase())) {
      runCatching {
        val connection = URL("https://pingpongapi.id.vn/api/v1$path").openConnection() as HttpURLConnection
        try {
          connection.connectTimeout = 650
          connection.readTimeout = 650
          connection.instanceFollowRedirects = false
          if (connection.responseCode == 200) {
            val options = BitmapFactory.Options().apply { inSampleSize = 2 }
            connection.inputStream.use { BitmapFactory.decodeStream(it, null, options) }?.let {
              return Bitmap.createScaledBitmap(it, 144, 144, true)
            }
          }
        } finally {
          connection.disconnect()
        }
      }
    }
    return Bitmap.createBitmap(144, 144, Bitmap.Config.ARGB_8888).also {
      val canvas = Canvas(it)
      canvas.drawColor(Color.rgb(28, 103, 87))
      val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textSize = 62f
        isFakeBoldText = true
        textAlign = Paint.Align.CENTER
      }
      val initial = label.substring(0, label.offsetByCodePoints(0, 1)).uppercase()
      canvas.drawText(initial, 72f, 72f - (paint.ascent() + paint.descent()) / 2, paint)
    }
  }

  @RequiresApi(30)
  fun post(ctx: Context, builder: NotificationCompat.Builder, data: Map<String, String>, deadline: Long) {
    val user = data.getValue("recipient")
    val chat = data.getValue("conversationId")
    runCatching { decorate(ctx, builder, data) }
    if (PushAlerts.settings(ctx).getString("user", null) != user || PushAlerts.visible ||
      expanded == chat || System.currentTimeMillis() >= deadline) return
    val manager = PushAlerts.manager(ctx)
    try {
      manager.notify(chat, 1, builder.build())
    } catch (_: IllegalArgumentException) {
      // A removed or rate-limited shortcut must not prevent a normal message notification.
      builder.setBubbleMetadata(null).setShortcutId(null)
      runCatching { manager.notify(chat, 1, builder.build()) }
    } catch (_: SecurityException) { /* Permission revoked. */ }
  }

  @RequiresApi(30)
  private fun decorate(ctx: Context, builder: NotificationCompat.Builder, data: Map<String, String>) {
    val user = data.getValue("recipient")
    val chat = data.getValue("conversationId")
    val sender = data["title"]?.trim()?.takeIf { it.isNotEmpty() } ?: "PingPong"
    val group = PushAlerts.settings(ctx).getString(PREFIX + chat, null)?.takeIf { it.isNotBlank() }
    val label = group ?: sender
    val bitmap = portrait(if (group == null) data["avatar"] else null, label)
    val shortcutId = PREFIX + chat
    val intent = Intent(ctx, BubbleActivity::class.java).apply {
      action = Intent.ACTION_VIEW
      this.data = Uri.parse("pingpong-internal://chat/$chat")
      putExtra("recipient", user)
      putExtra("conversationId", chat)
    }
    val shortcut = ShortcutInfo.Builder(ctx, shortcutId)
      .setShortLabel(label)
      .setIcon(Icon.createWithAdaptiveBitmap(bitmap))
      .setIntent(intent)
      .setLongLived(true)
      .setPerson(android.app.Person.Builder().setName(label).setKey(chat).build())
      .build()
    val person = Person.Builder().setName(sender).apply {
      if (group == null) setIcon(IconCompat.createWithBitmap(bitmap))
    }.build()
    val style = NotificationCompat.MessagingStyle(Person.Builder().setName("Bạn").build())
      .setGroupConversation(group != null)
      .addMessage(data["body"] ?: "Bạn có tin nhắn mới", System.currentTimeMillis(), person)
    if (group != null) style.setConversationTitle(group)
    if (!enabled(ctx, user, chat)) return
    ctx.getSystemService(ShortcutManager::class.java).pushDynamicShortcut(shortcut)
    builder.setShortcutId(shortcutId).setStyle(style).setLargeIcon(bitmap)
      .setBubbleMetadata(NotificationCompat.BubbleMetadata.Builder(shortcutId)
        .setDesiredHeight(560).build())
  }
}

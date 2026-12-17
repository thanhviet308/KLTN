package com.pingpong.android

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class CallForegroundService : Service() {

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopForegroundSafe()
      stopSelf()
      return START_NOT_STICKY
    }

    val title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: DEFAULT_TITLE
    val hasVideo = intent?.getBooleanExtra(EXTRA_HAS_VIDEO, false) ?: false

    ensureNotificationChannel()
    val notification = buildNotification(title, hasVideo)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      val serviceType = resolveForegroundServiceType(this, hasVideo)
      if (serviceType == 0) {
        stopSelf()
        return START_NOT_STICKY
      }
      try {
        startForeground(NOTIFICATION_ID, notification, serviceType)
      } catch (_: SecurityException) {
        stopSelf()
        return START_NOT_STICKY
      } catch (_: IllegalStateException) {
        stopSelf()
        return START_NOT_STICKY
      }
    } else {
      try {
        startForeground(NOTIFICATION_ID, notification)
      } catch (_: SecurityException) {
        stopSelf()
        return START_NOT_STICKY
      } catch (_: IllegalStateException) {
        stopSelf()
        return START_NOT_STICKY
      }
    }

    return START_NOT_STICKY
  }

  override fun onDestroy() {
    stopForegroundSafe()
    super.onDestroy()
  }

  private fun stopForegroundSafe() {
    try {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } catch (_: Exception) {
      // Service may not be in foreground state during teardown.
    }
  }

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      CHANNEL_NAME,
      NotificationManager.IMPORTANCE_LOW,
    ).apply {
      setSound(null, null)
      enableVibration(false)
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }

  private fun buildNotification(title: String, hasVideo: Boolean): Notification {
    val openAppIntent = Intent(this, MainActivity::class.java).apply {
      flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
    }
    val contentIntent = PendingIntent.getActivity(
      this,
      0,
      openAppIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val contentText = if (hasVideo) {
      "Cuộc gọi video đang hoạt động"
    } else {
      "Cuộc gọi thoại đang hoạt động"
    }

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
    }

    val smallIcon = applicationInfo.icon.takeIf { it != 0 } ?: R.mipmap.ic_launcher

    return builder
      .setContentTitle(title)
      .setContentText(contentText)
      .setSmallIcon(smallIcon)
      .setOngoing(true)
      .setCategory(Notification.CATEGORY_CALL)
      .setContentIntent(contentIntent)
      .build()
  }

  companion object {
    const val CHANNEL_ID = "pingpong_active_call"
    const val CHANNEL_NAME = "Cuộc gọi đang diễn ra"
    const val DEFAULT_TITLE = "Cuộc gọi đang diễn ra"
    const val NOTIFICATION_ID = 41021

    const val ACTION_START = "com.pingpong.android.action.START_CALL_SERVICE"
    const val ACTION_STOP = "com.pingpong.android.action.STOP_CALL_SERVICE"
    const val EXTRA_TITLE = "title"
    const val EXTRA_HAS_VIDEO = "hasVideo"

    private fun resolveForegroundServiceType(context: Context, hasVideo: Boolean): Int {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return 0
      var serviceType = 0
      if (
        context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) ==
          PackageManager.PERMISSION_GRANTED
      ) {
        serviceType = serviceType or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
      }
      if (
        hasVideo &&
        context.checkSelfPermission(Manifest.permission.CAMERA) ==
          PackageManager.PERMISSION_GRANTED
      ) {
        serviceType = serviceType or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
      }
      return serviceType
    }

    fun start(context: Context, title: String, hasVideo: Boolean) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        if (resolveForegroundServiceType(context, hasVideo) == 0) {
          return
        }
      }
      val intent = Intent(context, CallForegroundService::class.java).apply {
        action = ACTION_START
        putExtra(EXTRA_TITLE, title)
        putExtra(EXTRA_HAS_VIDEO, hasVideo)
      }
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      } catch (_: SecurityException) {
        // Ignore when OS denies foreground start (e.g., revoked runtime permission).
      } catch (_: IllegalStateException) {
        // Ignore ForegroundServiceStartNotAllowedException when backgrounded.
      }
    }

    fun stop(context: Context) {
      try {
        context.stopService(Intent(context, CallForegroundService::class.java))
      } catch (_: Exception) {
        // Safe no-op if service is not running.
      }
    }
  }
}

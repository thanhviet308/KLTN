package com.pingpong.android

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.WindowManager
import android.widget.ImageView
import android.widget.TextView
import java.lang.ref.WeakReference

/** The lock screen only hosts this call. MainActivity stays behind the keyguard. */
class IncomingCallActivity : Activity() {
  companion object {
    private val main = Handler(Looper.getMainLooper())
    private var current = WeakReference<IncomingCallActivity>(null)

    fun dismiss(id: String) {
      main.post { current.get()?.takeIf { it.callId.equals(id, true) }?.finish() }
    }
  }

  private val callId get() = intent.getStringExtra("id")
  private val expire = Runnable { finish() }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT < 27) {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
        WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE or WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    setContentView(R.layout.incoming_call)
    current = WeakReference(this)
  }

  override fun onNewIntent(next: Intent) {
    super.onNewIntent(next)
    setIntent(next)
    render()
  }

  override fun onStart() {
    super.onStart()
    render()
  }

  private fun valid(): Boolean {
    val prefs = PushAlerts.settings(this)
    return callId != null && intent.getLongExtra("deadline", 0) > System.currentTimeMillis() &&
      prefs.getString("user", null) == intent.getStringExtra("recipient") &&
      !prefs.contains("closed:$callId")
  }

  private fun render() {
    main.removeCallbacks(expire)
    val notice = PushAlerts.manager(this).activeNotifications.firstOrNull {
      it.id == 1 && it.tag == callId
    }
    if (!valid() || notice == null) return finish()
    main.postDelayed(expire, intent.getLongExtra("deadline", 0) - System.currentTimeMillis())

    val locked = getSystemService(KeyguardManager::class.java).isDeviceLocked
    val hideIdentity = locked && runCatching {
      Settings.Secure.getInt(contentResolver, "lock_screen_allow_private_notifications", 0) == 0
    }.getOrDefault(true)
    val name = if (hideIdentity) null else intent.getStringExtra("title")?.takeIf { it.isNotBlank() }
    findViewById<TextView>(R.id.caller).text = name ?: "PingPong"
    findViewById<TextView>(R.id.call_kind).text =
      if (intent.getBooleanExtra("video", false)) "Cuộc gọi video đến" else "Cuộc gọi thoại đến"
    findViewById<TextView>(R.id.initial).text = name?.take(1)?.uppercase() ?: "P"
    findViewById<ImageView>(R.id.portrait).apply {
      background = GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(Color.TRANSPARENT)
      }
      clipToOutline = true
      setImageIcon(if (hideIdentity) null else notice.notification.getLargeIcon())
    }
    fun button(id: Int, color: String, action: String) {
      findViewById<ImageView>(id).apply {
        background = GradientDrawable().apply {
          shape = GradientDrawable.OVAL
          setColor(Color.parseColor(color))
        }
        setOnClickListener {
          if (isFinishing) return@setOnClickListener
          if (valid()) {
            startActivity(Intent(this@IncomingCallActivity, PushActivity::class.java).apply {
              putExtras(this@IncomingCallActivity.intent)
              putExtra("action", action)
            })
          }
          finish()
        }
      }
    }
    button(R.id.reject, "#D43449", "reject")
    button(R.id.answer, "#07855B", "answer")
  }

  override fun onDestroy() {
    main.removeCallbacks(expire)
    if (current.get() === this) current.clear()
    super.onDestroy()
  }
}

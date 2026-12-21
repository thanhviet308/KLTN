package com.pingpong.android

import android.content.SharedPreferences
import android.os.Bundle
import android.view.WindowManager
import com.facebook.react.ReactActivity
import com.facebook.react.ReactActivityDelegate
import com.facebook.react.defaults.DefaultReactActivityDelegate

class BubbleActivity : ReactActivity(), SharedPreferences.OnSharedPreferenceChangeListener {
  private val user get() = intent.getStringExtra("recipient").orEmpty()
  private val chat get() = intent.getStringExtra("conversationId").orEmpty()

  override fun getMainComponentName() = "PingPongBubble"
  override fun createReactActivityDelegate(): ReactActivityDelegate =
    object : DefaultReactActivityDelegate(this, mainComponentName) {
      override fun getLaunchOptions() = Bundle().apply {
        putString("recipient", user)
        putString("conversationId", chat)
      }
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    PushAlerts.settings(this).registerOnSharedPreferenceChangeListener(this)
    if (!ChatBubbles.enabled(this, user, chat)) finish()
  }

  override fun onSharedPreferenceChanged(prefs: SharedPreferences?, key: String?) {
    if (!ChatBubbles.enabled(this, user, chat)) finish()
  }

  override fun onResume() {
    super.onResume()
    if (!ChatBubbles.enabled(this, user, chat)) return finish()
    visibleChat(chat)
  }

  override fun onPause() {
    if (ChatBubbles.expanded == chat) visibleChat(null)
    super.onPause()
  }

  private fun visibleChat(id: String?) {
    ChatBubbles.expanded = id
    (application as MainApplication).reactHost.currentReactContext
      ?.emitDeviceEvent("PingPongVisibleBubble", id)
  }

  override fun onDestroy() {
    PushAlerts.settings(this).unregisterOnSharedPreferenceChangeListener(this)
    super.onDestroy()
  }
}

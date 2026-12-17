package com.pingpong.android

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class AudioRouteModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var previousMode: Int? = null
  private var active = false
  private var hasAudioFocus = false
  private var focusRequest: Any? = null
  private val focusChangeListener = AudioManager.OnAudioFocusChangeListener { }

  override fun getName(): String = "AudioRouteModule"

  private fun audioManager(): AudioManager =
    reactApplicationContext.getSystemService(Context.AUDIO_SERVICE) as AudioManager

  @Synchronized
  @ReactMethod
  fun start(output: String, promise: Promise) {
    try {
      val manager = audioManager()
      if (!active) {
        previousMode = manager.mode
        active = true
      }
      requestCallAudioFocus(manager)
      manager.mode = AudioManager.MODE_IN_COMMUNICATION
      applyOutput(manager, output)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("AUDIO_ROUTE_START_FAILED", error)
    }
  }

  @Synchronized
  @ReactMethod
  fun selectOutput(output: String, promise: Promise) {
    try {
      val manager = audioManager()
      applyOutput(manager, output)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("AUDIO_ROUTE_SELECT_FAILED", error)
    }
  }

  @ReactMethod
  fun startCallService(title: String, hasVideo: Boolean, promise: Promise) {
    try {
      CallForegroundService.start(reactApplicationContext, title, hasVideo)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("CALL_SERVICE_START_FAILED", error)
    }
  }

  @ReactMethod
  fun stopCallService(promise: Promise) {
    try {
      CallForegroundService.stop(reactApplicationContext)
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("CALL_SERVICE_STOP_FAILED", error)
    }
  }

  @ReactMethod
  fun stop(promise: Promise) {
    try {
      stopInternal()
      promise.resolve(null)
    } catch (error: Exception) {
      promise.reject("AUDIO_ROUTE_STOP_FAILED", error)
    }
  }

  override fun invalidate() {
    try {
      stopInternal()
    } catch (_: Exception) {
      // Ignore cleanup errors when ReactContext is tearing down.
    }
    super.invalidate()
  }

  @Synchronized
  private fun stopInternal() {
    CallForegroundService.stop(reactApplicationContext)
    if (!active && !hasAudioFocus && focusRequest == null) {
      return
    }
    val manager = audioManager()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      manager.clearCommunicationDevice()
    }
    @Suppress("DEPRECATION")
    manager.isSpeakerphoneOn = false
    abandonCallAudioFocus(manager)
    manager.mode = previousMode ?: AudioManager.MODE_NORMAL
    previousMode = null
    active = false
  }

  private fun requestCallAudioFocus(manager: AudioManager) {
    if (hasAudioFocus) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attrs)
        .setAcceptsDelayedFocusGain(false)
        .setOnAudioFocusChangeListener(focusChangeListener)
        .build()
      val result = manager.requestAudioFocus(request)
      if (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
        focusRequest = request
        hasAudioFocus = true
      }
      return
    }
    @Suppress("DEPRECATION")
    val result = manager.requestAudioFocus(
      focusChangeListener,
      AudioManager.STREAM_VOICE_CALL,
      AudioManager.AUDIOFOCUS_GAIN_TRANSIENT,
    )
    if (result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
      hasAudioFocus = true
    }
  }

  private fun abandonCallAudioFocus(manager: AudioManager) {
    if (!hasAudioFocus && focusRequest == null) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      (focusRequest as? AudioFocusRequest)?.let {
        manager.abandonAudioFocusRequest(it)
      }
      focusRequest = null
    } else {
      @Suppress("DEPRECATION")
      manager.abandonAudioFocus(focusChangeListener)
    }
    hasAudioFocus = false
  }

  private fun applyOutput(manager: AudioManager, output: String) {
    val useSpeaker = output == "speaker"
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val devices = manager.availableCommunicationDevices
      if (useSpeaker) {
        val speaker = devices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        if (speaker != null) {
          manager.setCommunicationDevice(speaker)
          return
        }
        @Suppress("DEPRECATION")
        manager.isSpeakerphoneOn = true
        return
      }

      // Prefer connected external headsets before built-in earpiece.
      val preferredTypes = listOf(
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        AudioDeviceInfo.TYPE_BLE_HEADSET,
        AudioDeviceInfo.TYPE_HEARING_AID,
        AudioDeviceInfo.TYPE_WIRED_HEADSET,
        AudioDeviceInfo.TYPE_USB_HEADSET,
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE,
      )
      val preferred = preferredTypes.firstNotNullOfOrNull { type ->
        devices.firstOrNull { it.type == type }
      }
      if (preferred != null) {
        manager.setCommunicationDevice(preferred)
        return
      }

      // Tablets without earpiece/headset: clear speaker communication lock cleanly.
      manager.clearCommunicationDevice()
      @Suppress("DEPRECATION")
      manager.isSpeakerphoneOn = false
      return
    }

    @Suppress("DEPRECATION")
    if (useSpeaker) {
      manager.isSpeakerphoneOn = true
    } else {
      // Preserve active Bluetooth SCO routing on API 24-30 instead of hijacking it.
      manager.isSpeakerphoneOn = false
    }
  }
}

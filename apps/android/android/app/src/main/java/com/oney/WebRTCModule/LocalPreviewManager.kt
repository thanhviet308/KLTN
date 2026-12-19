// WebRTC exposes its stream lookup and executor only inside this package.
package com.oney.WebRTCModule

import android.graphics.SurfaceTexture
import android.util.Log
import android.view.TextureView
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import livekit.org.webrtc.EglBase
import livekit.org.webrtc.EglRenderer
import livekit.org.webrtc.GlRectDrawer
import livekit.org.webrtc.VideoTrack

class LocalPreviewManager : SimpleViewManager<LocalPreview>() {
  override fun getName() = "PingPongLocalPreview"

  override fun createViewInstance(context: ThemedReactContext) = LocalPreview(context)

  @ReactProp(name = "streamURL")
  fun setStream(view: LocalPreview, url: String?) = view.bind(url)

  @ReactProp(name = "mirror")
  fun setMirror(view: LocalPreview, mirror: Boolean) {
    view.mirror = mirror
  }

  override fun onDropViewInstance(view: LocalPreview) {
    view.release()
    super.onDropViewInstance(view)
  }
}

// A TextureView is composited inside the React parent, so the rounded clip
// also applies over another participant's full-screen SurfaceView.
class LocalPreview(private val reactContext: ThemedReactContext) :
  TextureView(reactContext), TextureView.SurfaceTextureListener {
  private var streamUrl: String? = null
  private var renderer: EglRenderer? = null
  var mirror = false
    set(value) {
      field = value
      renderer?.setMirror(value)
    }

  // Accessed only on WebRTC's single-thread executor.
  private var track: VideoTrack? = null

  init {
    surfaceTextureListener = this
  }

  fun bind(url: String?) {
    if (streamUrl == url) return
    streamUrl = url
    renderer?.let { connect(it, url) }
  }

  private fun connect(sink: EglRenderer, url: String?) {
    val module = reactContext.getNativeModule(WebRTCModule::class.java)
    ThreadUtils.runOnExecutor {
      disconnect(sink)
      if (url == null) return@runOnExecutor
      try {
        val video = module?.getStreamForReactTag(url)?.videoTracks?.firstOrNull()
        video?.addSink(sink)
        track = video
      } catch (e: IllegalStateException) {
        Log.w("LocalPreview", "Video track was released before attachment", e)
      }
    }
  }

  private fun disconnect(sink: EglRenderer) {
    try {
      track?.removeSink(sink)
    } catch (_: IllegalStateException) {
      // The call may have already disposed the track.
    } finally {
      track = null
    }
  }

  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
    val sink = EglRenderer("LocalPreview")
    sink.init(EglUtils.getRootEglBaseContext(), EglBase.CONFIG_PLAIN, GlRectDrawer())
    sink.setMirror(mirror)
    sink.setLayoutAspectRatio(width.toFloat() / height)
    sink.createEglSurface(surface)
    renderer = sink
    connect(sink, streamUrl)
  }

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {
    if (height > 0) renderer?.setLayoutAspectRatio(width.toFloat() / height)
  }

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
    release()
    return true
  }

  fun release() {
    val sink = renderer ?: return
    renderer = null
    ThreadUtils.runOnExecutor { disconnect(sink) }
    sink.release()
  }
}

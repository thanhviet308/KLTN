package com.pingpong.android

import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.facebook.react.modules.network.OkHttpClientProvider

class MainApplication : Application(), ReactApplication {

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList =
        PackageList(this).packages.apply {
          add(AudioRoutePackage())
        },
    )
  }

  override fun onCreate() {
    super.onCreate()
    // Share one disk cache between React Native and blob-util's download client.
    val httpClient = OkHttpClientProvider.createClientBuilder(this, 50 * 1024 * 1024).build()
    OkHttpClientProvider.setOkHttpClientFactory { httpClient }
    loadReactNative(this)
  }
}

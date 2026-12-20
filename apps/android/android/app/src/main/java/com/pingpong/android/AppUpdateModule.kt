package com.pingpong.android

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.File

class AppUpdateModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "AppUpdate"

  override fun getConstants(): Map<String, Any> = mapOf(
    "versionCode" to BuildConfig.VERSION_CODE,
    "versionName" to BuildConfig.VERSION_NAME,
  )

  // GET_SIGNATURES works on API 24+ and is sufficient for our single, fixed signing key.
  @Suppress("DEPRECATION")
  @ReactMethod
  fun install(versionCode: Int, promise: Promise) {
    val context = reactApplicationContext
    val manager = context.packageManager
    try {
      val apk = File(context.cacheDir, "pingpong-update.apk")
      val candidate = requireNotNull(manager.getPackageArchiveInfo(apk.path, PackageManager.GET_SIGNATURES))
      val installed = manager.getPackageInfo(context.packageName, PackageManager.GET_SIGNATURES)
      require(candidate.packageName == context.packageName && candidate.versionCode == versionCode)
      require(versionCode > installed.versionCode)
      val signer = requireNotNull(installed.signatures?.singleOrNull())
      require(candidate.signatures?.singleOrNull() == signer)

      val needsPermission = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
        !manager.canRequestPackageInstalls()
      val intent = if (needsPermission) {
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
      } else {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.provider", apk)
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      promise.resolve(if (needsPermission) "permission" else "installer")
    } catch (error: Exception) {
      promise.reject("UPDATE_INSTALL_FAILED", error)
    }
  }
}

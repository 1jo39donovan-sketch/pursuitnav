// BlueRoute on Android Auto: a navigation app. Only Google's Android Auto
// (and its Desktop Head Unit, through it) may connect, except in a debug build.
package com.blueroute.car

import android.content.Intent
import android.content.pm.ApplicationInfo
import androidx.car.app.CarAppService
import androidx.car.app.Screen
import androidx.car.app.Session
import androidx.car.app.validation.HostValidator

class BlueRouteCarAppService : CarAppService() {
  override fun createHostValidator(): HostValidator =
    if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) {
      HostValidator.ALLOW_ALL_HOSTS_VALIDATOR
    } else {
      HostValidator.Builder(applicationContext)
        .addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample)
        .build()
    }

  override fun onCreateSession(): Session = BlueRouteSession()
}

class BlueRouteSession : Session() {
  override fun onCreateScreen(intent: Intent): Screen = NavScreen(carContext)
}

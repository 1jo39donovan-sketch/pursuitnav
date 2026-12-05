// The app's side of the car screen: the app sends the car-screen model as
// JSON whenever it changes, and hears when an EMER is acknowledged on the car.
package com.blueroute.car

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BlueRouteCarModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BlueRouteCar")
    Events("onAcknowledge")

    OnCreate {
      CarState.onAcknowledge = { id -> sendEvent("onAcknowledge", mapOf("id" to id)) }
    }

    OnDestroy {
      CarState.onAcknowledge = null
    }

    Function("setScreen") { json: String -> CarState.update(json) }

    Function("isConnected") { CarState.connected }
  }
}

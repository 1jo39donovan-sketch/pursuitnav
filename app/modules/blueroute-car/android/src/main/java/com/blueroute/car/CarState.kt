// The car screen's state, as the phone app last sent it (app/src/car/carScreen.ts),
// shared by the Expo module (from the app) and the car screens (to the car).
// Opsvale engineering.
package com.blueroute.car

import android.os.Handler
import android.os.Looper
import org.json.JSONObject

object CarState {
  @Volatile
  var screen: JSONObject = JSONObject()
    private set

  /** Told on the main thread whenever the screen changes. */
  val listeners = mutableSetOf<() -> Unit>()

  /** "Acknowledge" pressed on the car for an EMER: the module tells the app. */
  @Volatile
  var onAcknowledge: ((String) -> Unit)? = null

  @Volatile
  var connected = false

  private val main = Handler(Looper.getMainLooper())

  fun update(json: String) {
    val next =
      try {
        JSONObject(json)
      } catch (e: Exception) {
        return
      }
    main.post {
      screen = next
      for (l in listeners.toList()) l()
    }
  }

  fun acknowledge(id: String) {
    onAcknowledge?.invoke(id)
  }
}

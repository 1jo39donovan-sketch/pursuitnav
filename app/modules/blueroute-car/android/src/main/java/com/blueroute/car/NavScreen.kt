// The car's one screen: the turn card, arrival and the map, as the phone
// shows them; an EMER as a car alert with Acknowledge. Everything else (search,
// team set-up, Account) stays on the phone. Built only from the Car App
// Library's navigation template, as Google's review requires.
package com.blueroute.car

import androidx.car.app.AppManager
import androidx.car.app.CarContext
import androidx.car.app.Screen
import androidx.car.app.model.Action
import androidx.car.app.model.ActionStrip
import androidx.car.app.model.Alert
import androidx.car.app.model.AlertCallback
import androidx.car.app.model.CarColor
import androidx.car.app.model.CarIcon
import androidx.car.app.model.CarText
import androidx.car.app.model.DateTimeWithZone
import androidx.car.app.model.Distance
import androidx.car.app.model.Template
import androidx.car.app.navigation.NavigationManager
import androidx.car.app.navigation.NavigationManagerCallback
import androidx.car.app.navigation.model.Maneuver
import androidx.car.app.navigation.model.MessageInfo
import androidx.car.app.navigation.model.NavigationTemplate
import androidx.car.app.navigation.model.RoutingInfo
import androidx.car.app.navigation.model.Step
import androidx.car.app.navigation.model.TravelEstimate
import androidx.car.app.versioning.CarAppApiLevels
import androidx.core.graphics.drawable.IconCompat
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import org.json.JSONObject
import java.util.TimeZone

class NavScreen(carContext: CarContext) : Screen(carContext), DefaultLifecycleObserver {
  private val map = MapSurface(carContext)
  private var navigating = false
  private var alertShownFor: String? = null
  private val onChange: () -> Unit = {
    invalidate()
    map.draw(CarState.screen)
    syncNavigation()
    syncAlert()
  }

  init {
    lifecycle.addObserver(this)
  }

  override fun onCreate(owner: LifecycleOwner) {
    CarState.connected = true
    CarState.listeners.add(onChange)
    carContext.getCarService(AppManager::class.java).setSurfaceCallback(map)
    carContext
      .getCarService(NavigationManager::class.java)
      .setNavigationManagerCallback(
        object : NavigationManagerCallback {
          // The car asked to stop (another navigation app started): the phone keeps its route.
          override fun onStopNavigation() {
            navigating = false
          }
        },
      )
    onChange()
  }

  override fun onDestroy(owner: LifecycleOwner) {
    CarState.listeners.remove(onChange)
    CarState.connected = false
    if (navigating) carContext.getCarService(NavigationManager::class.java).navigationEnded()
    navigating = false
  }

  /** The car's own turn display (cluster, head-up) knows when BlueRoute is navigating. */
  private fun syncNavigation() {
    val nav = CarState.screen.optString("mode") == "navigating"
    if (nav == navigating) return
    val manager = carContext.getCarService(NavigationManager::class.java)
    if (nav) manager.navigationStarted() else manager.navigationEnded()
    navigating = nav
  }

  /** An EMER: a car alert with Acknowledge (car API level 5), once per EMER. */
  private fun syncAlert() {
    val emer = CarState.screen.optJSONObject("emer") ?: return
    val id = emer.optString("id")
    if (id.isEmpty() || id == alertShownFor) return
    if (carContext.carAppApiLevel < CarAppApiLevels.LEVEL_5) return
    alertShownFor = id
    val alert =
      Alert.Builder(id.hashCode(), CarText.create(emer.optString("title")), ALERT_MS)
        .apply { emer.optString("place").takeIf { it.isNotEmpty() && it != "null" }?.let { setSubtitle(CarText.create(it)) } }
        .addAction(acknowledge(id))
        .setCallback(
          object : AlertCallback {
            override fun onCancel(reason: Int) {}

            override fun onDismiss() {}
          },
        )
        .build()
    carContext.getCarService(AppManager::class.java).showAlert(alert)
  }

  private fun acknowledge(id: String): Action =
    Action.Builder()
      .setTitle("Acknowledge")
      .setBackgroundColor(CarColor.RED)
      .setOnClickListener { CarState.acknowledge(id) }
      .build()

  override fun onGetTemplate(): Template {
    val s = CarState.screen
    val strip = ActionStrip.Builder()
    val emer = s.optJSONObject("emer")
    if (emer != null) {
      strip.addAction(acknowledge(emer.optString("id")))
    } else {
      // The route's badge, as on the phone ("BLUE LIGHT · 3" or "STANDARD").
      strip.addAction(Action.Builder().setTitle(s.optString("badge", "BlueRoute")).setOnClickListener {}.build())
    }
    val template = NavigationTemplate.Builder().setActionStrip(strip.build())
    when (s.optString("mode")) {
      "navigating" -> {
        val step = s.optJSONObject("step")
        if (step != null) {
          val routing = RoutingInfo.Builder().setCurrentStep(step(step), distance(step.optDouble("distanceM")))
          s.optJSONObject("then")?.let { routing.setNextStep(step(it)) }
          template.setNavigationInfo(routing.build())
        }
        if (s.has("arriveAt") && !s.isNull("arriveAt")) {
          template.setDestinationTravelEstimate(
            TravelEstimate.Builder(
              distance(s.optDouble("remainingM")),
              DateTimeWithZone.create(s.optLong("arriveAt"), TimeZone.getDefault()),
            )
              .setRemainingTimeSeconds(s.optLong("remainingS"))
              .build(),
          )
        }
      }
      "arrived" ->
        template.setNavigationInfo(
          MessageInfo.Builder("Arrived").setText(s.optJSONObject("step")?.optString("instruction") ?: "").build(),
        )
      else -> template.setNavigationInfo(MessageInfo.Builder("BlueRoute").setText("Start a route on your phone").build())
    }
    return template.build()
  }

  private fun step(j: JSONObject): Step {
    val m = j.optJSONObject("maneuver") ?: JSONObject()
    val builder = Step.Builder(j.optString("instruction"))
    builder.setManeuver(maneuver(m))
    j.optString("road").takeIf { it.isNotEmpty() && it != "null" }?.let { builder.setRoad(it) }
    return builder.build()
  }

  private fun maneuver(m: JSONObject): Maneuver {
    val type = maneuverType(m.optString("android", "TYPE_UNKNOWN"))
    val builder = Maneuver.Builder(type).setIcon(icon(m))
    val exit = m.optInt("exit", 0)
    if (type == Maneuver.TYPE_ROUNDABOUT_ENTER_AND_EXIT_CW && exit > 0) builder.setRoundaboutExitNumber(exit)
    return builder.build()
  }

  private fun icon(m: JSONObject): CarIcon {
    val side = m.optString("side")
    val res =
      when (m.optString("kind")) {
        "turn", "sharp", "slight", "keep", "ramp", "exit", "merge" -> if (side == "left") R.drawable.car_turn_left else R.drawable.car_turn_right
        "u-turn" -> R.drawable.car_u_turn
        "roundabout", "roundabout-exit" -> R.drawable.car_roundabout
        "destination" -> R.drawable.car_destination
        else -> R.drawable.car_straight
      }
    return CarIcon.Builder(IconCompat.createWithResource(carContext, res)).build()
  }

  companion object {
    /** How long an EMER alert stays up unless acknowledged; the template's button stays until then. */
    const val ALERT_MS = 30_000L

    /** A Maneuver type by its name in the Car App Library (carScreen.ts androidManeuverType). */
    fun maneuverType(name: String): Int =
      try {
        Maneuver::class.java.getField(name).getInt(null)
      } catch (e: Exception) {
        Maneuver.TYPE_UNKNOWN
      }

    /** UK units, as the phone says them: yards to a fifth of a mile, then miles. */
    fun distance(metres: Double): Distance {
      val miles = metres / 1609.344
      return if (miles < 0.2) Distance.create(Math.round(metres * 1.0936 / 10.0) * 10.0, Distance.UNIT_YARDS)
      else Distance.create(miles, Distance.UNIT_MILES_P1)
    }
  }
}

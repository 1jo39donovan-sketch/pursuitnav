package com.blueroute.heartbeat

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * A steady tick for a locked phone. React Native stops JavaScript's timers
 * while the app is off screen, and with no GPS nothing else came along to end
 * a request that had hung, so an EMER could stay unsent. Android's own timer
 * keeps going while the location service keeps the app running.
 */
class HeartbeatModule : Module() {
  private val handler = Handler(Looper.getMainLooper())

  // Main thread only.
  private var everyMs = 0L
  private var awake: PowerManager.WakeLock? = null

  private val beat = object : Runnable {
    override fun run() {
      if (everyMs <= 0) return
      sendEvent("beat")
      handler.postDelayed(this, everyMs)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("Heartbeat")
    Events("beat")

    Function("start") { ms: Int ->
      handler.post {
        handler.removeCallbacks(beat)
        everyMs = ms.toLong()
        handler.postDelayed(beat, everyMs)
      }
      Unit
    }

    Function("stop") {
      handler.post { stopBeating() }
      Unit
    }

    // Keeps the processor from dozing for up to `ms` (0: lets it again).
    Function("stayAwake") { ms: Int ->
      handler.post { stayAwake(ms.toLong()) }
      Unit
    }

    OnDestroy {
      handler.post {
        stopBeating()
        stayAwake(0)
      }
    }
  }

  private fun stopBeating() {
    everyMs = 0
    handler.removeCallbacks(beat)
  }

  private fun stayAwake(ms: Long) {
    if (ms <= 0) {
      awake?.let { if (it.isHeld) it.release() }
      return
    }
    val lock = awake ?: run {
      val power = appContext.reactContext?.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
      power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "blueroute:waiting").also {
        it.setReferenceCounted(false)
        awake = it
      }
    }
    // It ends by itself, whatever happens to the app's code.
    lock.acquire(minOf(ms, MAX_AWAKE_MS))
  }

  private companion object {
    const val MAX_AWAKE_MS = 5 * 60_000L
  }
}

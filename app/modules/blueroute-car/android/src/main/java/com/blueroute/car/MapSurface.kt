// The car's map: the route ahead, the vehicle and any blue-light restrictions,
// drawn on the car's navigation surface. North up, about 1.5 km across.
// A first version: the MapLibre map with roads and names comes next
// (docs/ANDROID_AUTO.md, step 3).
package com.blueroute.car

import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.view.Surface
import androidx.car.app.CarContext
import androidx.car.app.SurfaceCallback
import androidx.car.app.SurfaceContainer
import org.json.JSONObject
import kotlin.math.cos
import kotlin.math.min

class MapSurface(private val carContext: CarContext) : SurfaceCallback {
  private var surface: Surface? = null
  private var width = 0
  private var height = 0
  private var visible: Rect? = null

  override fun onSurfaceAvailable(container: SurfaceContainer) {
    surface = container.surface
    width = container.width
    height = container.height
    draw(CarState.screen)
  }

  override fun onSurfaceDestroyed(container: SurfaceContainer) {
    surface = null
  }

  override fun onVisibleAreaChanged(visibleArea: Rect) {
    visible = visibleArea
    draw(CarState.screen)
  }

  fun draw(s: JSONObject) {
    val target = surface ?: return
    if (!target.isValid) return
    val canvas =
      try {
        target.lockCanvas(null)
      } catch (e: Exception) {
        return
      }
    try {
      val night = carContext.isDarkMode
      canvas.drawColor(if (night) Color.rgb(12, 18, 32) else Color.rgb(240, 240, 236))
      val area = visible ?: Rect(0, 0, width, height)
      val cx = area.exactCenterX()
      val cy = area.exactCenterY()
      val pos = s.optJSONObject("position")
      if (pos != null) {
        val lat0 = pos.optDouble("lat")
        val lng0 = pos.optDouble("lng")
        val pxPerM = min(area.width(), area.height()) / 1500.0
        val cosLat = cos(Math.toRadians(lat0))
        fun x(lng: Double) = (cx + (lng - lng0) * 111_320.0 * cosLat * pxPerM).toFloat()
        fun y(lat: Double) = (cy - (lat - lat0) * 111_320.0 * pxPerM).toFloat()
        val line = s.optJSONArray("line")
        if (line != null && line.length() > 1) {
          val path = Path()
          for (i in 0 until line.length()) {
            val p = line.getJSONObject(i)
            if (i == 0) path.moveTo(x(p.optDouble("lng")), y(p.optDouble("lat"))) else path.lineTo(x(p.optDouble("lng")), y(p.optDouble("lat")))
          }
          val blueLight = s.optBoolean("blueLight")
          val routePaint =
            Paint(Paint.ANTI_ALIAS_FLAG).apply {
              style = Paint.Style.STROKE
              strokeWidth = 14f
              strokeCap = Paint.Cap.ROUND
              strokeJoin = Paint.Join.ROUND
              color = if (blueLight) Color.rgb(217, 119, 6) else Color.rgb(47, 125, 246)
            }
          canvas.drawPath(path, routePaint)
        }
        // Restrictions a blue-light route uses: red "R", as on the phone's map.
        val restrictions = s.optJSONArray("restrictions")
        val red = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(198, 40, 40) }
        val white = Paint(Paint.ANTI_ALIAS_FLAG).apply {
          color = Color.WHITE
          textSize = 22f
          textAlign = Paint.Align.CENTER
          isFakeBoldText = true
        }
        if (restrictions != null) {
          for (i in 0 until restrictions.length()) {
            val r = restrictions.getJSONObject(i)
            val rx = x(r.optDouble("lng"))
            val ry = y(r.optDouble("lat"))
            canvas.drawCircle(rx, ry, 16f, red)
            canvas.drawText("R", rx, ry + 8f, white)
          }
        }
        // The vehicle.
        canvas.drawCircle(cx, cy, 15f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE })
        canvas.drawCircle(cx, cy, 11f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.rgb(47, 125, 246) })
      }
    } finally {
      target.unlockCanvasAndPost(canvas)
    }
  }
}

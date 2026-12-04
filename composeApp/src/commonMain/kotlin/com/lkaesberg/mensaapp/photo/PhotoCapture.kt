package com.lkaesberg.mensaapp.photo

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import kotlin.math.min
import kotlin.math.sqrt

/** Whether this platform can take a photo for upload. Android only: web and iOS hide the camera button. */
expect val photoCaptureSupported: Boolean

/**
 * Full-screen capture step of the photo upload: the live camera with
 * [ShotGuide] over it. Hands back a square JPEG (long edge ≤ [CAPTURE_MAX_EDGE]).
 */
@Composable
expect fun PhotoCapture(
    onCaptured: (ByteArray) -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier = Modifier,
)

/** The upload is shrunk on the phone already; the server re-encodes to 800 px. */
const val CAPTURE_MAX_EDGE = 1024
const val CAPTURE_JPEG_QUALITY = 85

/** sin(12°): within this much sideways gravity the phone counts as flat. */
private const val LEVEL_TOLERANCE = 0.2f

/** [tilt] is the downhill direction across the screen in g (x right, y down); see [ShotGuide]. */
fun isLevel(tilt: Offset?): Boolean =
    tilt != null && sqrt(tilt.x * tilt.x + tilt.y * tilt.y) < LEVEL_TOLERANCE

private val LevelGreen = Color(0xFF7BD389)

/**
 * How to frame a meal photo. The square is the photo, the dashed circle is
 * where the plate goes, and the level in the middle shows how flat the phone
 * is held: straight from above gets the whole tray in and every upload looks
 * alike. The bubble drifts to the side that is too high and turns green once
 * it sits in the ring.
 *
 * @param tilt the part of gravity lying in the screen plane, in g — the
 *             downhill direction, x towards the right edge and y towards the
 *             bottom edge. Zero when the phone is flat. Null when the device
 *             has no motion sensor; then only the frame is drawn.
 */
@Composable
fun ShotGuide(tilt: Offset?, modifier: Modifier = Modifier) {
    val level = isLevel(tilt)
    Canvas(modifier) {
        val side = min(size.width, size.height)
        val origin = Offset((size.width - side) / 2f, (size.height - side) / 2f)
        val center = Offset(size.width / 2f, size.height / 2f)
        val lineColor = if (level) LevelGreen else Color.White
        val stroke = 3.dp.toPx()

        // Corner brackets of the photo.
        val arm = side * 0.09f
        val inset = 12.dp.toPx()
        val l = origin.x + inset
        val t = origin.y + inset
        val r = origin.x + side - inset
        val b = origin.y + side - inset
        listOf(
            Triple(Offset(l, t), Offset(l + arm, t), Offset(l, t + arm)),
            Triple(Offset(r, t), Offset(r - arm, t), Offset(r, t + arm)),
            Triple(Offset(l, b), Offset(l + arm, b), Offset(l, b - arm)),
            Triple(Offset(r, b), Offset(r - arm, b), Offset(r, b - arm)),
        ).forEach { (corner, h, v) ->
            drawLine(lineColor, corner, h, strokeWidth = stroke, cap = StrokeCap.Round)
            drawLine(lineColor, corner, v, strokeWidth = stroke, cap = StrokeCap.Round)
        }

        // Where the plate goes.
        val plateRadius = side * 0.36f
        drawCircle(
            color = lineColor.copy(alpha = 0.85f),
            radius = plateRadius,
            center = center,
            style = Stroke(
                width = 2.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(14.dp.toPx(), 10.dp.toPx())),
            ),
        )

        if (tilt == null) return@Canvas
        // Level: a fixed ring and a bubble that floats towards the high side.
        val ringRadius = 20.dp.toPx()
        val bubbleRadius = 9.dp.toPx()
        val travel = plateRadius - bubbleRadius
        // Uphill, i.e. against the tilt. 0.7 g sideways (≈ 45°) puts it at the plate rim.
        var offset = -tilt * (travel / 0.7f)
        val distance = offset.getDistance()
        if (distance > travel) offset *= travel / distance
        drawCircle(lineColor, radius = ringRadius, center = center, style = Stroke(2.dp.toPx()))
        drawCircle(
            color = if (level) LevelGreen else Color.White.copy(alpha = 0.9f),
            radius = bubbleRadius,
            center = center + offset,
        )
    }
}

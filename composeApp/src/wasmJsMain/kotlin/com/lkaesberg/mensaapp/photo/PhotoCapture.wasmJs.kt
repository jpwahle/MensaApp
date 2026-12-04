package com.lkaesberg.mensaapp.photo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier

// Photos are taken in the Android app only; the web build hides the camera
// button and keeps ratings.
actual val photoCaptureSupported: Boolean = false

@Composable
actual fun PhotoCapture(
    onCaptured: (ByteArray) -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier,
) {
    LaunchedEffect(Unit) { onCancel() }
}

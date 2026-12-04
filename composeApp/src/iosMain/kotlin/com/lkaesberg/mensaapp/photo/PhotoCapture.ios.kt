package com.lkaesberg.mensaapp.photo

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier

// The iOS app isn't released; the camera button stays hidden there until it
// gets an AVFoundation capture screen.
actual val photoCaptureSupported: Boolean = false

@Composable
actual fun PhotoCapture(
    onCaptured: (ByteArray) -> Unit,
    onCancel: () -> Unit,
    modifier: Modifier,
) {
    LaunchedEffect(Unit) { onCancel() }
}

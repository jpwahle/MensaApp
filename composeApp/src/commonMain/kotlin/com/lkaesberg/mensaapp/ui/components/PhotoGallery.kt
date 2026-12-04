package com.lkaesberg.mensaapp.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import com.lkaesberg.mensaapp.Meal
import com.lkaesberg.mensaapp.ui.MensaTheme

/** One picture in a dish's gallery: a guest photo ([path] in storage, for reporting), or the generated image. */
data class GalleryImage(val url: String, val path: String? = null) {
    val byGuests: Boolean get() = path != null
}

/** Guest photos, newest first, then the generated image. Never empty: falls back to the default plate. */
fun mealGallery(meal: Meal?): List<GalleryImage> {
    val guests = meal?.photoPaths.orEmpty().map { GalleryImage(storageUrl(it), path = it) }
    val ai = aiImageUrl(meal)?.let { GalleryImage(it) }
    return (guests + listOfNotNull(ai)).ifEmpty { listOf(GalleryImage(plateUrl(meal))) }
}

/** Same for a side dish or dessert: its guest photos, then its generated photo. */
fun sideGallery(name: String, guestPaths: List<String>): List<GalleryImage> =
    guestPaths.map { GalleryImage(storageUrl(it), path = it) } + GalleryImage(sideAiImageUrl(name))

/**
 * The pictures of a dish, swipeable when there is more than one. Pair with
 * [PageDots] for where you are; the caller owns [pagerState] so it can label
 * the current picture.
 */
@Composable
fun PhotoGallery(
    images: List<GalleryImage>,
    pagerState: PagerState,
    modifier: Modifier = Modifier,
) {
    val palette = MensaTheme.palette
    Box(modifier.background(palette.moss)) {
        if (images.size == 1) {
            RemoteImage(images.first().url, Modifier.fillMaxSize())
        } else {
            HorizontalPager(
                state = pagerState,
                key = { images.getOrNull(it)?.url ?: it },
                modifier = Modifier.fillMaxSize(),
            ) { page ->
                images.getOrNull(page)?.let { RemoteImage(it.url, Modifier.fillMaxSize()) }
            }
        }
    }
}

/** Small dots for a gallery; nothing for a single picture. */
@Composable
fun PageDots(count: Int, current: Int, modifier: Modifier = Modifier, color: Color = MensaTheme.palette.ink) {
    if (count < 2) return
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        repeat(count) { i ->
            Box(
                Modifier
                    .size(if (i == current) 7.dp else 6.dp)
                    .clip(CircleShape)
                    .background(if (i == current) color else color.copy(alpha = 0.3f)),
            )
        }
    }
}

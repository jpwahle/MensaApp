package com.lkaesberg.mensaapp.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Restaurant
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.lkaesberg.mensaapp.AiImagery
import com.lkaesberg.mensaapp.Meal
import com.lkaesberg.mensaapp.SupabaseConfig
import com.lkaesberg.mensaapp.data.MenuStructure
import com.lkaesberg.mensaapp.ui.MensaTheme
import io.kamel.image.KamelImage
import io.kamel.image.asyncPainterResource

/**
 * Async-loaded meal photo, square-cropped with rounded corners.
 * Falls back to a tinted placeholder while loading, on error, and on the
 * China storefront where the AI-generated photos aren't shown (AiImagery).
 */
@Composable
fun Plate(
    meal: Meal?,
    size: Dp,
    radius: Dp = 12.dp,
    modifier: Modifier = Modifier,
) {
    val palette = MensaTheme.palette
    val url = remember(meal?.id, meal?.photoPaths, meal?.imagePath, meal?.imagePathGeneric) {
        plateUrl(meal)
    }
    Box(
        modifier = modifier
            .size(size)
            .clip(RoundedCornerShape(radius))
            .background(palette.moss)
            .border(1.dp, Color.Black.copy(alpha = 0.04f), RoundedCornerShape(radius))
    ) {
        // AI-generated photos stay off on the China storefront (AiImagery).
        if (AiImagery.allowed) {
            KamelImage(
                resource = asyncPainterResource(data = url),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Crop,
                onLoading = { PlatePlaceholder(palette.moss, palette.forest, modifier = Modifier.fillMaxSize()) },
                onFailure = { PlatePlaceholder(palette.moss, palette.forest, missing = true, modifier = Modifier.fillMaxSize()) },
            )
        } else {
            PlatePlaceholder(palette.moss, palette.forest, modifier = Modifier.fillMaxSize())
        }
    }
}

/** Variant where the plate fills its parent, used for full-bleed hero images. */
@Composable
fun PlateFill(
    meal: Meal?,
    radius: Dp = 0.dp,
    modifier: Modifier = Modifier,
) {
    val palette = MensaTheme.palette
    val url = remember(meal?.id, meal?.photoPaths, meal?.imagePath, meal?.imagePathGeneric) {
        plateUrl(meal)
    }
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(radius))
            .background(palette.moss)
    ) {
        // AI-generated photos stay off on the China storefront (AiImagery).
        if (AiImagery.allowed) {
            KamelImage(
                resource = asyncPainterResource(data = url),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Crop,
                onLoading = { PlatePlaceholder(palette.moss, palette.forest, modifier = Modifier.fillMaxSize()) },
                onFailure = { PlatePlaceholder(palette.moss, palette.forest, missing = true, modifier = Modifier.fillMaxSize()) },
            )
        } else {
            PlatePlaceholder(palette.moss, palette.forest, modifier = Modifier.fillMaxSize())
        }
    }
}

/**
 * Photo of a single side dish, by name: the newest guest photo ([guestPath])
 * if there is one, else the generated one (smooth-endpoint writes one per side
 * to mensa-food/sides/). Same placeholder as [Plate] until it exists.
 */
@Composable
fun SidePhoto(
    name: String,
    modifier: Modifier = Modifier,
    radius: Dp = 12.dp,
    guestPath: String? = null,
) {
    val palette = MensaTheme.palette
    val url = remember(name, guestPath) { guestPath?.let(::storageUrl) ?: sideAiImageUrl(name) }
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(radius))
            .background(palette.moss)
    ) {
        // AI-generated photos stay off on the China storefront (AiImagery).
        if (AiImagery.allowed) {
            KamelImage(
                resource = asyncPainterResource(data = url),
                contentDescription = null,
                modifier = Modifier.fillMaxSize(),
                contentScale = ContentScale.Crop,
                onLoading = { PlatePlaceholder(palette.moss, palette.forest, modifier = Modifier.fillMaxSize()) },
                onFailure = { PlatePlaceholder(palette.moss, palette.forest, missing = true, modifier = Modifier.fillMaxSize()) },
            )
        } else {
            PlatePlaceholder(palette.moss, palette.forest, modifier = Modifier.fillMaxSize())
        }
    }
}

/**
 * The tile behind a picture: plain while it loads, with a fork and knife when
 * there is no picture (a side whose image isn't generated yet), so it doesn't
 * read as an empty box.
 */
@Composable
private fun PlatePlaceholder(
    bg: Color,
    accent: Color,
    modifier: Modifier = Modifier,
    missing: Boolean = false,
) {
    BoxWithConstraints(modifier = modifier.background(bg), contentAlignment = Alignment.Center) {
        if (missing) {
            Icon(
                imageVector = Icons.Outlined.Restaurant,
                contentDescription = null,
                tint = accent.copy(alpha = 0.5f),
                modifier = Modifier.size((minOf(maxWidth, maxHeight) * 0.4f).coerceIn(12.dp, 64.dp)),
            )
        }
    }
}

/** Public URL of a file in the mensa-food bucket. */
internal fun storageUrl(path: String): String =
    "${SupabaseConfig.SUPABASE_URL}/storage/v1/object/public/mensa-food/$path"

/** The dish's own or generated image, or null when it has none yet. */
internal fun aiImageUrl(meal: Meal?): String? {
    val img = meal?.imagePath?.replace(".png", ".jpg")
    val generic = meal?.imagePathGeneric?.replace(".png", ".jpg")
    return (img ?: generic)?.let(::storageUrl)
}

internal fun sideAiImageUrl(name: String): String = storageUrl(MenuStructure.sideImagePath(name))

/** The newest guest photo first, then the dish's own image, then the generated one. */
internal fun plateUrl(meal: Meal?): String =
    meal?.photoPaths?.firstOrNull()?.let(::storageUrl) ?: aiImageUrl(meal) ?: storageUrl("mensa.png")

/** The plate placeholder on its own, for a picture that isn't shown. */
@Composable
internal fun PlatePlaceholderTile(modifier: Modifier = Modifier) {
    val palette = MensaTheme.palette
    PlatePlaceholder(palette.moss, palette.forest, modifier = modifier)
}

/** Async image with the plate placeholder while loading or missing. */
@Composable
internal fun RemoteImage(url: String, modifier: Modifier = Modifier) {
    val palette = MensaTheme.palette
    KamelImage(
        resource = asyncPainterResource(data = url),
        contentDescription = null,
        modifier = modifier,
        contentScale = ContentScale.Crop,
        onLoading = { PlatePlaceholder(palette.moss, palette.forest, modifier = Modifier.fillMaxSize()) },
        onFailure = { PlatePlaceholder(palette.moss, palette.forest, missing = true, modifier = Modifier.fillMaxSize()) },
    )
}

package com.lkaesberg.mensaapp

import com.lkaesberg.mensaapp.data.MenuStructure
import com.lkaesberg.mensaapp.ui.components.GalleryImage
import com.lkaesberg.mensaapp.ui.components.mealGallery
import com.lkaesberg.mensaapp.ui.components.plateUrl
import com.lkaesberg.mensaapp.ui.components.sideGallery
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ShownRatingTest {
    private fun meal(
        upstream: Float? = null,
        ownAvg: Float? = null,
        ownCount: Int = 0,
        photoPaths: List<String> = emptyList(),
    ) = Meal(
        id = "m",
        title = "Hähnchencurry",
        fullText = "Hähnchencurry",
        ratingAvg = upstream,
        communityRatingAvg = ownAvg,
        communityRatingCount = ownCount,
        photoPaths = photoPaths,
        imagePathGeneric = "generic/haehnchencurry.jpg",
    )

    @Test
    fun ownRatingsWinOverTheUpstreamOnes() {
        assertEquals(ShownRating(3.5f, 4), meal(upstream = 4.6f, ownAvg = 3.5f, ownCount = 4).shownRating())
    }

    @Test
    fun upstreamRatingIsShownOnlyWithoutOwnRatings() {
        assertEquals(ShownRating(4.6f, null), meal(upstream = 4.6f).shownRating())
        // A stale average with no ratings behind it doesn't count.
        assertEquals(ShownRating(4.6f, null), meal(upstream = 4.6f, ownAvg = 2f, ownCount = 0).shownRating())
    }

    @Test
    fun noRatingsAtAll() {
        assertNull(meal().shownRating())
        assertNull(meal(upstream = 0f).shownRating())
    }

    @Test
    fun newestGuestPhotoIsTheThumbnail() {
        assertTrue(plateUrl(meal(photoPaths = listOf("community/m/b.jpg", "community/m/a.jpg"))).endsWith("/mensa-food/community/m/b.jpg"))
        assertTrue(plateUrl(meal()).endsWith("/mensa-food/generic/haehnchencurry.jpg"))
    }

    @Test
    fun galleryShowsGuestPhotosThenTheGeneratedImage() {
        val gallery = mealGallery(meal(photoPaths = listOf("community/m/b.jpg", "community/m/a.jpg")), aiAllowed = true)
        assertEquals(listOf(true, true, false), gallery.map { it.byGuests })
        assertTrue(gallery[0].url.endsWith("/community/m/b.jpg"))
        assertTrue(gallery[2].url.endsWith("/generic/haehnchencurry.jpg"))
        // Without guest photos it's just the generated image.
        assertEquals(1, mealGallery(meal(), aiAllowed = true).size)
        // Nothing at all still shows the default plate.
        assertEquals(1, mealGallery(null, aiAllowed = true).size)
    }

    @Test
    fun sideGalleryEndsWithItsGeneratedPhoto() {
        val gallery = sideGallery("Senf-Kartoffeln", listOf("community/sides/senf_kartoffeln/x.jpg"), aiAllowed = true)
        assertEquals(listOf(true, false), gallery.map { it.byGuests })
        assertTrue(gallery[1].url.endsWith("/mensa-food/sides/senf_kartoffeln.jpg"))
        assertEquals("senf_kartoffeln", MenuStructure.sideKey(" Senf-Kartoffeln "))
    }

    @Test
    fun galleriesLeaveOutGeneratedImagesWhereTheyAreNotAllowed() {
        // China storefront (AiImagery): guest photos only, the placeholder tile when there are none.
        val gallery = mealGallery(meal(photoPaths = listOf("community/m/b.jpg")), aiAllowed = false)
        assertEquals(listOf(true), gallery.map { it.byGuests })
        assertEquals(listOf(GalleryImage.Placeholder), mealGallery(meal(), aiAllowed = false))
        assertEquals(listOf(GalleryImage.Placeholder), mealGallery(null, aiAllowed = false))
        assertTrue(mealGallery(meal(), aiAllowed = false).none { "mensa-food/generic" in it.url })
        val sides = sideGallery("Senf-Kartoffeln", listOf("community/sides/senf_kartoffeln/x.jpg"), aiAllowed = false)
        assertEquals(listOf(true), sides.map { it.byGuests })
        assertEquals(listOf(GalleryImage.Placeholder), sideGallery("Senf-Kartoffeln", emptyList(), aiAllowed = false))
    }
}

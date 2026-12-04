package com.lkaesberg.mensaapp.community

import com.lkaesberg.mensaapp.SideDish
import com.lkaesberg.mensaapp.SupabaseConfig
import com.russhwolf.settings.Settings
import io.github.jan.supabase.postgrest.Postgrest
import io.ktor.client.HttpClient
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpStatusCode
import io.ktor.http.content.ByteArrayContent
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.uuid.ExperimentalUuidApi
import kotlin.uuid.Uuid

/**
 * Guest photos and ratings. There is no sign-in: each install keeps a random
 * id ([deviceId]) that dedupes its ratings and rate-limits its uploads.
 */
class CommunityRepository(
    private val postgrest: Postgrest,
    val deviceId: String,
) {
    /** The dish's new average and count after rating, or null on failure. */
    suspend fun rate(mealId: String, stars: Int): RatingAggregate? = try {
        postgrest.rpc(
            "rate_meal",
            buildJsonObject {
                put("p_meal_id", mealId)
                put("p_device_id", deviceId)
                put("p_stars", stars)
            },
        ).decodeList<RatingAggregate>().firstOrNull()
    } catch (e: Throwable) {
        println("Error rating meal $mealId: ${e.message}")
        null
    }

    /**
     * Reports a guest photo (report_photo). True when it's down for everyone,
     * false when it's still up for others, null when the report didn't go through.
     */
    suspend fun reportPhoto(path: String, reason: String): Boolean? = try {
        postgrest.rpc(
            "report_photo",
            buildJsonObject {
                put("p_path", path)
                put("p_device_id", deviceId)
                put("p_reason", reason)
            },
        ).decodeAs<Boolean>()
    } catch (e: Throwable) {
        println("Error reporting photo $path: ${e.message}")
        null
    }

    /** Guest photos of these sides and desserts (by [com.lkaesberg.mensaapp.data.MenuStructure.sideKey]), newest first. */
    suspend fun sidePhotos(keys: Collection<String>): Map<String, List<String>> = try {
        // Keys are [a-z0-9_] slugs, so the in-filter needs no quoting; chunked to keep URLs short.
        keys.distinct().chunked(80).flatMap { chunk ->
            postgrest["side_dishes"].select {
                filter { isIn("key", chunk) }
            }.decodeList<SideDish>()
        }.filter { it.photoPaths.isNotEmpty() }.associate { it.key to it.photoPaths }
    } catch (e: Throwable) {
        println("Error fetching side photos: ${e.message}")
        emptyMap()
    }

    /** A photo of a dish (its meal_dates row tells the server which serving it was). */
    suspend fun uploadMealPhoto(mealId: String, mealDateId: String, jpeg: ByteArray): UploadResult =
        upload(mapOf("meal_id" to mealId, "meal_date_id" to mealDateId), jpeg)

    /** A photo of a side dish or dessert, by its German name as on the menu. */
    suspend fun uploadSidePhoto(name: String, jpeg: ByteArray): UploadResult =
        upload(mapOf("side" to name), jpeg)

    /**
     * Sends a JPEG to the meal-photo-upload edge function, which checks it
     * (OpenAI Decisions) and publishes it if it passes.
     */
    private suspend fun upload(subject: Map<String, String>, jpeg: ByteArray): UploadResult = try {
        val response = http.post("${SupabaseConfig.SUPABASE_URL}/functions/v1/meal-photo-upload") {
            subject.forEach { (k, v) -> parameter(k, v) }
            parameter("device_id", deviceId)
            header(HttpHeaders.Authorization, "Bearer ${SupabaseConfig.SUPABASE_ANON_KEY}")
            header("apikey", SupabaseConfig.SUPABASE_ANON_KEY)
            setBody(ByteArrayContent(jpeg, ContentType.Image.JPEG))
        }
        val body = runCatching { json.decodeFromString<UploadResponse>(response.bodyAsText()) }.getOrNull()
        when {
            response.status == HttpStatusCode.TooManyRequests -> UploadResult.RateLimited
            body?.status == "approved" && body.photoPath != null -> UploadResult.Approved(body.photoPath)
            body?.status == "rejected" -> UploadResult.Rejected(body.reason ?: "unsure")
            else -> {
                println("Photo upload failed: HTTP ${response.status.value} ${body?.error}")
                UploadResult.Failed
            }
        }
    } catch (e: Throwable) {
        println("Photo upload failed: ${e.message}")
        UploadResult.Failed
    }

    private companion object {
        val json = Json { ignoreUnknownKeys = true }
        // Engine comes from the platform dependency (OkHttp / Darwin / JS).
        val http by lazy { HttpClient() }
    }
}

@Serializable
data class RatingAggregate(
    @SerialName("community_rating_avg") val average: Float? = null,
    @SerialName("community_rating_count") val count: Int = 0,
)

@Serializable
private data class UploadResponse(
    val status: String,
    val reason: String? = null,
    @SerialName("photo_path") val photoPath: String? = null,
    val error: String? = null,
)

sealed interface UploadResult {
    data class Approved(val photoPath: String) : UploadResult
    /** [reason] is the server's code: not_food, unsure, people, … (see Strings.photoRejected). */
    data class Rejected(val reason: String) : UploadResult
    data object RateLimited : UploadResult
    data object Failed : UploadResult
}

/** This install's random id, created on first use. Not tied to the person or the device hardware. */
@OptIn(ExperimentalUuidApi::class)
fun deviceIdFrom(settings: Settings): String {
    settings.getStringOrNull(DEVICE_ID_KEY)?.takeIf { it.length == 36 }?.let { return it }
    val id = Uuid.random().toString()
    settings.putString(DEVICE_ID_KEY, id)
    return id
}

private const val DEVICE_ID_KEY = "device_id"

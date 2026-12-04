package com.lkaesberg.mensaapp.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.lkaesberg.mensaapp.i18n.LocalStrings
import com.lkaesberg.mensaapp.ui.MensaTheme

/** The privacy policy (docs/impressum.html, published with the web app). Play wants it linked in the app. */
const val PRIVACY_POLICY_URL = "https://mensa.larskaesberg.de/impressum.html"

/** "Datenschutzerklärung ↗": opens the privacy policy in the browser, at [anchor] if given. */
@Composable
fun PrivacyPolicyLink(modifier: Modifier = Modifier, anchor: String? = null) {
    val palette = MensaTheme.palette
    val uriHandler = LocalUriHandler.current
    Row(
        modifier = modifier
            .clip(RoundedCornerShape(8.dp))
            .clickable { runCatching { uriHandler.openUri(PRIVACY_POLICY_URL + anchor?.let { "#$it" }.orEmpty()) } }
            .padding(vertical = 6.dp, horizontal = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Text(LocalStrings.current.privacyPolicy, color = palette.forest, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        Icon(Icons.AutoMirrored.Filled.OpenInNew, contentDescription = null, tint = palette.forest, modifier = Modifier.size(14.dp))
    }
}

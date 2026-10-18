package com.vaultspec.pass.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.vaultspec.pass.R

val Accent = Color(0xFF0A84FF)

private val Inter = FontFamily(
    Font(R.font.inter_regular, FontWeight.Normal), Font(R.font.inter_medium, FontWeight.Medium),
    Font(R.font.inter_semibold, FontWeight.SemiBold), Font(R.font.inter_bold, FontWeight.Bold),
)

private fun style(size: Int, weight: FontWeight, line: Int = (size * 1.3).toInt()) =
    TextStyle(fontFamily = Inter, fontSize = size.sp, fontWeight = weight, lineHeight = line.sp)

private val PassTypography = Typography(
    displaySmall = style(34, FontWeight.Bold), headlineMedium = style(28, FontWeight.Bold),
    headlineSmall = style(24, FontWeight.Bold), titleLarge = style(20, FontWeight.SemiBold),
    titleMedium = style(17, FontWeight.SemiBold), bodyLarge = style(17, FontWeight.Normal),
    bodyMedium = style(15, FontWeight.Normal), bodySmall = style(13, FontWeight.Normal),
    labelLarge = style(17, FontWeight.SemiBold), labelMedium = style(13, FontWeight.SemiBold),
)

@Composable
fun PassTheme(content: @Composable () -> Unit) {
    val dark = isSystemInDarkTheme()
    val colors = if (dark) {
        darkColorScheme(primary = Accent, onPrimary = Color.White, background = Color(0xFF070B1E), surface = Color(0xFF0E1530),
                        onBackground = Color.White, onSurface = Color.White, onSurfaceVariant = Color(0xFFA3AACB),
                        surfaceVariant = Color(0x33FFFFFF), outline = Color(0x33FFFFFF), error = Color(0xFFFF453A))
    } else {
        lightColorScheme(primary = Color(0xFF007AFF), onPrimary = Color.White, background = Color(0xFFEFF3FF), surface = Color.White,
                         onBackground = Color(0xFF0B1020), onSurface = Color(0xFF0B1020), onSurfaceVariant = Color(0xFF5B6280),
                         surfaceVariant = Color(0x99FFFFFF), outline = Color(0x1F000000), error = Color(0xFFFF3B30))
    }
    MaterialTheme(colorScheme = colors, typography = PassTypography, content = content)
}

/** Deep blue gradient with soft colour blooms, the same mood as the iOS app. */
@Composable
fun Backdrop(modifier: Modifier = Modifier, content: @Composable BoxScope.() -> Unit = {}) {
    val dark = isSystemInDarkTheme()
    Box(
        modifier.fillMaxSize().background(
            if (dark) Brush.verticalGradient(listOf(Color(0xFF0A1035), Color(0xFF0B3AA8), Color(0xFF120C3A)))
            else Brush.verticalGradient(listOf(Color(0xFFE3EBFF), Color(0xFFB9CFFF), Color(0xFFE9E1FF)))
        )
    ) {
        Canvas(Modifier.fillMaxSize()) {
            drawCircle(Brush.radialGradient(listOf(Color(0x664C6FFF), Color.Transparent), center = Offset(size.width * 0.8f, size.height * 0.2f),
                                            radius = size.width * 0.9f), radius = size.width * 0.9f, center = Offset(size.width * 0.8f, size.height * 0.2f))
            drawCircle(Brush.radialGradient(listOf(Color(0x557B3FE4), Color.Transparent), center = Offset(size.width * 0.1f, size.height * 0.85f),
                                            radius = size.width), radius = size.width, center = Offset(size.width * 0.1f, size.height * 0.85f))
        }
        CompositionLocalProvider(LocalContentColor provides MaterialTheme.colorScheme.onBackground) { content() }
    }
}

/** A frosted card: translucent fill with a hairline edge. */
fun Modifier.glass(radius: Dp = 22.dp, selected: Boolean = false): Modifier = composedGlass(radius, selected)

private fun Modifier.composedGlass(radius: Dp, selected: Boolean) = this
    .clip(RoundedCornerShape(radius))
    .background(if (selected) Accent.copy(alpha = 0.35f) else Color.White.copy(alpha = 0.10f))
    .border(1.dp, Color.White.copy(alpha = if (selected) 0.45f else 0.16f), RoundedCornerShape(radius))

/** The VaultSpec mark: twelve rounded bars. */
@Composable
fun LogoMark(size: Dp, color: Color = Color.White) {
    val bars = listOf(21 to 34, 27 to 42, 33 to 52, 39 to 62, 45 to 72, 51 to 78, 57 to 78, 63 to 72, 69 to 62, 75 to 52, 81 to 42, 87 to 34)
    Canvas(Modifier.size(size)) {
        val s = this.size.minDimension / 84f
        val ox = (this.size.width - 84 * s) / 2 - 12 * s
        val oy = (this.size.height - 88 * s) / 2 - 10 * s
        for ((cx, h) in bars) {
            drawRoundRect(color, topLeft = Offset(ox + (cx - 2) * s, oy + (54 - h / 2f) * s), size = Size(4 * s, h * s),
                          cornerRadius = CornerRadius(2 * s))
        }
    }
}

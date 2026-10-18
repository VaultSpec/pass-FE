package com.vaultspec.pass.ui

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material.icons.rounded.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.security.SecureRandom
import kotlin.math.abs
import kotlin.math.ln

/** A labelled field on a frosted card. */
@Composable
fun PassField(
    value: String, onValueChange: (String) -> Unit, label: String, modifier: Modifier = Modifier,
    icon: ImageVector? = null, secret: Boolean = false, keyboard: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Next, onDone: () -> Unit = {}, singleLine: Boolean = true, monospace: Boolean = false,
) {
    var reveal by remember { mutableStateOf(false) }
    OutlinedTextField(
        value = value, onValueChange = onValueChange, label = { Text(label) },
        leadingIcon = icon?.let { { Icon(it, null) } },
        trailingIcon = if (secret) {
            { IconButton(onClick = { reveal = !reveal }) { Icon(if (reveal) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, if (reveal) "Hide" else "Show") } }
        } else null,
        visualTransformation = if (secret && !reveal) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else keyboard, imeAction = imeAction,
                                          autoCorrectEnabled = false),
        keyboardActions = KeyboardActions(onDone = { onDone() }, onGo = { onDone() }),
        singleLine = singleLine,
        textStyle = if (monospace) MaterialTheme.typography.bodyLarge.copy(fontFamily = androidx.compose.ui.text.font.FontFamily.Monospace)
                    else MaterialTheme.typography.bodyLarge,
        shape = RoundedCornerShape(20.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedContainerColor = Color.White.copy(alpha = 0.10f), unfocusedContainerColor = Color.White.copy(alpha = 0.08f),
            unfocusedBorderColor = Color.White.copy(alpha = 0.16f), focusedBorderColor = Accent,
        ),
        modifier = modifier.fillMaxWidth(),
    )
}

@Composable
fun PrimaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, working: Boolean = false,
                  workingText: String? = null, enabled: Boolean = true) {
    Button(
        onClick = onClick, enabled = enabled && !working, shape = RoundedCornerShape(26.dp),
        colors = ButtonDefaults.buttonColors(containerColor = Accent, disabledContainerColor = Color.White.copy(alpha = 0.12f)),
        modifier = modifier.fillMaxWidth().height(56.dp),
    ) {
        if (working) {
            CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp)
            Box(Modifier.width(10.dp))
        }
        Text(if (working) workingText ?: text else text, style = MaterialTheme.typography.labelLarge, color = Color.White)
    }
}

@Composable
fun SecondaryButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Button(
        onClick = onClick, shape = RoundedCornerShape(26.dp),
        colors = ButtonDefaults.buttonColors(containerColor = Color.White.copy(alpha = 0.12f), contentColor = MaterialTheme.colorScheme.onBackground),
        modifier = modifier.fillMaxWidth().height(56.dp),
    ) { Text(text, style = MaterialTheme.typography.labelLarge) }
}

@Composable
fun ErrorText(message: String?) {
    if (message == null) return
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Icon(Icons.Rounded.Warning, null, tint = MaterialTheme.colorScheme.error, modifier = Modifier.size(18.dp))
        Text(message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
    }
}

/** Rounded tile with the item's initial, coloured consistently from its name. */
@Composable
fun Monogram(name: String, size: androidx.compose.ui.unit.Dp = 42.dp) {
    // Same hash as the iOS app (64-bit, wrapping, over Unicode code points), so items match across devices
    var hash = 5381L
    name.lowercase().codePoints().forEach { hash = hash * 33 + it }
    val hue = (abs(hash) % 360).toFloat()
    Box(
        Modifier.size(size).background(
            Brush.linearGradient(listOf(Color.hsv(hue, 0.62f, 0.95f), Color.hsv(hue, 0.78f, 0.72f))), RoundedCornerShape(size * 0.3f)
        ),
        contentAlignment = Alignment.Center,
    ) {
        Text(name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = (size.value * 0.46f).sp)
    }
}

enum class Strength(val label: String, val color: Color) {
    WEAK("Weak", Color(0xFFFF453A)), FAIR("Fair", Color(0xFFFF9F0A)), GOOD("Good", Color(0xFFFFD60A)), STRONG("Strong", Color(0xFF30D158));

    companion object {
        fun of(password: String): Strength {
            var pool = 0
            if (password.any { it.isLowerCase() }) pool += 26
            if (password.any { it.isUpperCase() }) pool += 26
            if (password.any { it.isDigit() }) pool += 10
            if (password.any { !it.isLetterOrDigit() }) pool += 32
            val bits = password.length * ln(maxOf(pool, 1).toDouble()) / ln(2.0)
            return when { bits < 45 -> WEAK; bits < 60 -> FAIR; bits < 80 -> GOOD; else -> STRONG }
        }
    }
}

@Composable
fun StrengthMeter(password: String) {
    val strength = Strength.of(password)
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        repeat(4) { i ->
            Box(Modifier.weight(1f).height(5.dp).background(
                if (password.isNotEmpty() && i <= strength.ordinal) strength.color else Color.White.copy(alpha = 0.18f), RoundedCornerShape(3.dp)))
        }
        Text(if (password.isEmpty()) "" else strength.label, color = strength.color, style = MaterialTheme.typography.labelMedium,
             modifier = Modifier.width(52.dp).padding(start = 4.dp))
    }
}

/** Random passwords from the system CSPRNG, with at least one character of each chosen kind. */
data class PasswordGenerator(val length: Int = 20, val uppercase: Boolean = true, val digits: Boolean = true,
                             val symbols: Boolean = true, val avoidAmbiguous: Boolean = true) {
    private fun sets(): List<String> {
        val ambiguous = "0O1lI|"
        return listOfNotNull(
            "abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ".takeIf { uppercase },
            "0123456789".takeIf { digits }, "!@#$%^&*()-_=+[]{};:,.?/".takeIf { symbols },
        ).map { set -> if (avoidAmbiguous) set.filter { it !in ambiguous } else set }
    }

    fun generate(): String {
        val random = SecureRandom()
        val sets = sets()
        val all = sets.joinToString("")
        val chars = sets.map { it[random.nextInt(it.length)] }.toMutableList()
        while (chars.size < maxOf(length, sets.size)) chars.add(all[random.nextInt(all.length)])
        chars.shuffle(random)
        return chars.joinToString("")
    }

    val entropy: Int get() = (length * ln(sets().joinToString("").length.toDouble()) / ln(2.0)).toInt()
}

/** Copies to the clipboard, marked sensitive so it's hidden from previews, and clears it after 60 seconds. */
fun copySensitive(context: Context, scope: CoroutineScope, label: String, text: String) {
    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
    val clip = ClipData.newPlainText(label, text).apply {
        description.extras = PersistableBundle().apply {
            putBoolean(if (Build.VERSION.SDK_INT >= 33) android.content.ClipDescription.EXTRA_IS_SENSITIVE else "android.content.extra.IS_SENSITIVE", true)
        }
    }
    clipboard.setPrimaryClip(clip)
    scope.launch {
        delay(60_000)
        if (clipboard.primaryClip?.getItemAt(0)?.text == text) {
            if (Build.VERSION.SDK_INT >= 28) clipboard.clearPrimaryClip() else clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
        }
    }
}

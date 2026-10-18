package com.vaultspec.pass.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.fragment.app.FragmentActivity
import com.vaultspec.pass.BuildConfig
import com.vaultspec.pass.data.PassStore
import kotlinx.coroutines.launch

private val autoLockChoices = listOf(0 to "Now", 60 to "1 min", 300 to "5 min", 900 to "15 min", 3600 to "1 hour")

@Composable
fun SettingsScreen(store: PassStore, onBack: () -> Unit) {
    var page by remember { mutableStateOf("main") }
    when (page) {
        "password" -> { ChangePasswordScreen(store) { page = "main" }; return }
        "delete" -> { DeleteAccountScreen(store) { page = "main" }; return }
    }
    val activity = LocalContext.current as FragmentActivity
    val scope = rememberCoroutineScope()
    val vaults by store.vaults.collectAsState()
    val items by store.items.collectAsState()
    var biometrics by remember { mutableStateOf(store.biometricsEnabled) }
    var autoLock by remember { mutableIntStateOf(store.autoLockSeconds) }
    var confirmSignOut by remember { mutableStateOf(false) }
    BackHandler(onBack = onBack)

    FormPage {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Settings", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.weight(1f))
            TextButton(onClick = onBack) { Text("Done") }
        }
        Section("Account") {
            Text(store.email, style = MaterialTheme.typography.bodyLarge)
            Text("Key fingerprint", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(store.fingerprint, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall)
        }
        Section("Security") {
            if (canUseBiometrics(activity)) {
                Toggle("Unlock with fingerprint or face", biometrics) { on ->
                    if (on) {
                        authenticate(activity, store.biometricEnrolCipher(), "Turn on biometric unlock") { cipher ->
                            store.enableBiometrics(cipher); biometrics = true
                        }
                    } else { store.disableBiometrics(); biometrics = false }
                }
            }
            Text("Lock after", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Row(Modifier.fillMaxWidth()) {
                autoLockChoices.forEach { (seconds, label) ->
                    FilterChip(selected = autoLock == seconds, onClick = { autoLock = seconds; store.autoLockSeconds = seconds },
                               label = { Text(label) }, modifier = Modifier.padding(end = 6.dp))
                }
            }
            Action("Change Password", Icons.Outlined.Key) { page = "password" }
            Action("Lock Now", Icons.Outlined.Lock) { store.lock() }
        }
        Section("Vault") {
            Text("${vaults.size} vault${if (vaults.size == 1) "" else "s"} · ${items.size} item${if (items.size == 1) "" else "s"}")
            Text("Items are encrypted with AES-256-GCM on this device. Vault keys are protected with X-Wing (ML-KEM-768 + X25519), so data stays safe against future quantum computers.",
                 style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Section("About") { Text("Version ${BuildConfig.VERSION_NAME}") }
        SecondaryButton("Sign Out", { confirmSignOut = true })
        TextButton(onClick = { page = "delete" }) { Text("Delete Account", color = MaterialTheme.colorScheme.error) }
    }
    if (confirmSignOut) {
        ConfirmDialog("Sign out of VaultSpec Pass?", "Everything is removed from this device. Your vault stays in your account.", "Sign Out",
                      onConfirm = { scope.launch { store.signOut() } }, onDismiss = { confirmSignOut = false })
    }
}

@Composable
private fun Section(title: String, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Text(title, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
             modifier = Modifier.padding(start = 6.dp, bottom = 6.dp))
        Column(Modifier.fillMaxWidth().glass(22.dp).padding(16.dp)) { content() }
    }
}

@Composable
private fun Action(label: String, icon: androidx.compose.ui.graphics.vector.ImageVector, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = Accent); Spacer(Modifier.width(12.dp)); Text(label, color = Accent)
    }
}

@Composable
private fun ChangePasswordScreen(store: PassStore, onBack: () -> Unit) {
    var current by remember { mutableStateOf("") }
    var new by remember { mutableStateOf("") }
    var confirmation by remember { mutableStateOf("") }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    FormPage {
        Text("Change Password", style = MaterialTheme.typography.headlineMedium)
        PassField(current, { current = it }, "Current password", secret = true)
        PassField(new, { new = it }, "New password", secret = true)
        PassField(confirmation, { confirmation = it }, "Confirm new password", secret = true, imeAction = ImeAction.Done)
        StrengthMeter(new)
        Text("Your vault isn't re-encrypted; only the key that opens it changes. Other devices are signed out.",
             style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        ErrorText(error)
        PrimaryButton("Save", {
            working = true; error = null
            scope.launch { runCatching { store.changePassword(current, new, confirmation) }.onSuccess { onBack() }.onFailure { error = it.message }; working = false }
        }, working = working, enabled = current.isNotEmpty() && new.isNotEmpty())
        TextButton(onClick = onBack) { Text("Cancel") }
    }
}

@Composable
private fun DeleteAccountScreen(store: PassStore, onBack: () -> Unit) {
    var password by remember { mutableStateOf("") }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    FormPage {
        Text("Delete Account", style = MaterialTheme.typography.headlineMedium)
        Text("Deletes your account, every vault you own and everything in them. People you shared with lose access. This can't be undone.",
             style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
        PassField(password, { password = it }, "Password", secret = true, imeAction = ImeAction.Done)
        ErrorText(error)
        PrimaryButton("Delete Account", {
            working = true; error = null
            scope.launch { runCatching { store.deleteAccount(password) }.onFailure { error = it.message }; working = false }
        }, working = working, enabled = password.isNotEmpty())
        TextButton(onClick = onBack) { Text("Cancel") }
    }
}

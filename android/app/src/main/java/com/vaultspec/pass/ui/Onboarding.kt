package com.vaultspec.pass.ui

import android.content.Intent
import androidx.activity.compose.BackHandler
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Email
import androidx.compose.material.icons.outlined.Fingerprint
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MarkEmailUnread
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material.icons.outlined.Support
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.vaultspec.pass.data.PassStore
import kotlinx.coroutines.launch
import javax.crypto.Cipher

/** Centred, scrollable column with a readable maximum width. */
@Composable
fun FormPage(content: @Composable () -> Unit) {
    Backdrop {
        Column(
            Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
        ) {
            Column(Modifier.widthIn(max = 480.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally,
                   verticalArrangement = Arrangement.spacedBy(18.dp)) { content() }
        }
    }
}

@Composable
private fun Heading(title: String, subtitle: String? = null, icon: @Composable () -> Unit = {}) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        icon()
        Text(title, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
        subtitle?.let {
            Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        }
    }
}

@Composable
fun WelcomeScreen(onCreate: () -> Unit, onSignIn: () -> Unit) = FormPage {
    LogoMark(96.dp, MaterialTheme.colorScheme.onBackground)
    Heading("VaultSpec Pass", "Every password, end-to-end encrypted with post-quantum keys. Only you can open your vault.")
    Spacer(Modifier.height(8.dp))
    PrimaryButton("Create Account", onCreate)
    SecondaryButton("Sign In", onSignIn)
}

@Composable
fun SignUpScreen(store: PassStore, onBack: () -> Unit) {
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var confirmation by remember { mutableStateOf("") }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    val submit = {
        if (!working && email.isNotBlank() && password.isNotEmpty()) {
            working = true; error = null
            scope.launch {
                runCatching { store.beginSignUp(email, password, confirmation) }.onFailure { error = it.message }
                working = false
            }
        }
    }
    FormPage {
        Heading("Create Your Account", "Your password encrypts your vault on this device. VaultSpec never sees it and can't reset it.")
        PassField(email, { email = it }, "Email", icon = Icons.Outlined.Email, keyboard = KeyboardType.Email)
        PassField(password, { password = it }, "Password", icon = Icons.Outlined.Key, secret = true)
        PassField(confirmation, { confirmation = it }, "Confirm password", icon = Icons.Outlined.Shield, secret = true,
                  imeAction = ImeAction.Go, onDone = { submit() })
        StrengthMeter(password)
        Text("At least ${PassStore.MIN_PASSWORD} characters. A few unrelated words make a strong, memorable password.",
             style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        ErrorText(error)
        PrimaryButton("Continue", { submit() }, working = working, workingText = "Creating your keys…",
                      enabled = email.isNotBlank() && password.isNotEmpty())
    }
}

/** Shown once, before the account exists: the only way back in if the password is forgotten. */
@Composable
fun RecoveryKitScreen(store: PassStore) {
    val key = store.pendingRecoveryKey ?: ""
    var saved by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler { store.cancelSignUp() }
    FormPage {
        Heading("Save Your Recovery Key",
                "If you forget your password, this key and access to ${store.email} are the only way back in. VaultSpec can't recover your vault for you.") {
            Icon(Icons.Outlined.Support, null, tint = Accent, modifier = Modifier.size(44.dp))
        }
        Text(key, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center,
             modifier = Modifier.fillMaxWidth().glass(24.dp).padding(20.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            TextButton(onClick = { copySensitive(context, scope, "Recovery key", key) }) { Text("Copy") }
            TextButton(onClick = {
                val send = Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_TEXT, "VaultSpec Pass recovery key for ${store.email}\n$key")
                context.startActivity(Intent.createChooser(send, "Save recovery key"))
            }) { Text("Save or Print") }
        }
        Row(Modifier.fillMaxWidth().glass(20.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("I've stored my recovery key somewhere safe, away from this device.", Modifier.weight(1f),
                 style = MaterialTheme.typography.bodyMedium)
            Switch(saved, { saved = it })
        }
        ErrorText(error)
        PrimaryButton("Create Account", {
            working = true; error = null
            scope.launch { runCatching { store.finishSignUp() }.onFailure { error = it.message }; working = false }
        }, working = working, enabled = saved)
        TextButton(onClick = { store.cancelSignUp() }) { Text("Cancel", color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
fun VerifyEmailScreen(store: PassStore, email: String) {
    var code by remember { mutableStateOf("") }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    fun submit(value: String) {
        if (value.length != 6 || working) return
        working = true; error = null
        scope.launch { runCatching { store.verify(value) }.onFailure { error = it.message; code = "" }; working = false }
    }
    BackHandler { store.cancelSignUp() }
    FormPage {
        Heading("Check Your Email", "Enter the 6-digit code we sent to $email.") {
            Icon(Icons.Outlined.MarkEmailUnread, null, tint = Accent, modifier = Modifier.size(44.dp))
        }
        PassField(code, { value ->
            code = value.filter(Char::isDigit).take(6)
            if (code.length == 6) submit(code)
        }, "6-digit code", keyboard = KeyboardType.NumberPassword, imeAction = ImeAction.Done, onDone = { submit(code) },
                  monospace = true, modifier = Modifier.focusRequester(focus))
        ErrorText(error)
        notice?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
        PrimaryButton("Verify", { submit(code) }, working = working, enabled = code.length == 6)
        Row {
            TextButton(onClick = {
                scope.launch { runCatching { store.resendCode() }.onSuccess { notice = "A new code is on its way." }.onFailure { error = it.message } }
            }) { Text("Send a New Code") }
            TextButton(onClick = { store.cancelSignUp() }) { Text("Cancel", color = MaterialTheme.colorScheme.onSurfaceVariant) }
        }
    }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
}

@Composable
fun SignInScreen(store: PassStore, onBack: () -> Unit) {
    var email by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    val submit = {
        if (!working && email.isNotBlank() && password.isNotEmpty()) {
            working = true; error = null
            scope.launch { runCatching { store.signIn(email, password) }.onFailure { error = it.message }; working = false }
        }
    }
    FormPage {
        LogoMark(64.dp, MaterialTheme.colorScheme.onBackground)
        Heading("Sign In")
        PassField(email, { email = it }, "Email", icon = Icons.Outlined.Email, keyboard = KeyboardType.Email)
        PassField(password, { password = it }, "Password", icon = Icons.Outlined.Key, secret = true, imeAction = ImeAction.Go,
                  onDone = { submit() })
        ErrorText(error)
        PrimaryButton("Sign In", { submit() }, working = working, workingText = "Unlocking…",
                      enabled = email.isNotBlank() && password.isNotEmpty())
    }
}

@Composable
fun LockScreen(store: PassStore) {
    var password by remember { mutableStateOf("") }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmSignOut by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val activity = LocalContext.current as FragmentActivity
    val unlock = {
        if (!working && password.isNotEmpty()) {
            working = true; error = null
            scope.launch {
                runCatching { store.unlock(password) }.onFailure { error = it.message; password = "" }
                working = false
            }
        }
    }
    val biometric = {
        store.biometricUnlockCipher()?.let { cipher ->
            authenticate(activity, cipher, "Unlock VaultSpec Pass") { ok -> scope.launch { runCatching { store.unlockWithBiometrics(ok) } } }
        }
    }
    FormPage {
        LogoMark(88.dp, MaterialTheme.colorScheme.onBackground)
        Heading("VaultSpec Pass", store.email)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PassField(password, { password = it }, "Password", icon = Icons.Outlined.Lock, secret = true, imeAction = ImeAction.Go,
                      onDone = { unlock() }, modifier = Modifier.weight(1f))
            if (store.biometricsEnabled) {
                FilledTonalIconButton(onClick = { biometric() }, modifier = Modifier.size(56.dp)) {
                    Icon(Icons.Outlined.Fingerprint, "Unlock with fingerprint or face")
                }
            }
        }
        ErrorText(error)
        PrimaryButton("Unlock", { unlock() }, working = working, workingText = "Unlocking…", enabled = password.isNotEmpty())
        TextButton(onClick = { confirmSignOut = true }) { Text("Not you? Sign out", color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
    if (confirmSignOut) {
        ConfirmDialog("Sign out of VaultSpec Pass?", "Your vault stays in your account. You'll need your password to sign in again.",
                      "Sign Out", onConfirm = { scope.launch { store.signOut() } }, onDismiss = { confirmSignOut = false })
    }
    LaunchedEffect(Unit) { if (store.biometricsEnabled) biometric() }
}

fun canUseBiometrics(activity: FragmentActivity) =
    BiometricManager.from(activity).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

/** Shows the system prompt; on success the Keystore-backed cipher is unlocked for one operation. */
fun authenticate(activity: FragmentActivity, cipher: Cipher, title: String, onSuccess: (Cipher) -> Unit) {
    val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), object : BiometricPrompt.AuthenticationCallback() {
        override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            result.cryptoObject?.cipher?.let(onSuccess)
        }
    })
    val info = BiometricPrompt.PromptInfo.Builder().setTitle(title).setNegativeButtonText("Use Password")
        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG).build()
    prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
}

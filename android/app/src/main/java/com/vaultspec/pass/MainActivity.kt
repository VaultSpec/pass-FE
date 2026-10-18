package com.vaultspec.pass

import android.app.Application
import android.os.Bundle
import android.os.SystemClock
import android.view.WindowManager
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import androidx.lifecycle.lifecycleScope
import com.vaultspec.pass.data.PassStore
import com.vaultspec.pass.ui.LockScreen
import com.vaultspec.pass.ui.PassTheme
import com.vaultspec.pass.ui.RecoveryKitScreen
import com.vaultspec.pass.ui.SignInScreen
import com.vaultspec.pass.ui.SignUpScreen
import com.vaultspec.pass.ui.VaultHome
import com.vaultspec.pass.ui.VerifyEmailScreen
import com.vaultspec.pass.ui.WelcomeScreen
import kotlinx.coroutines.launch

class PassApplication : Application() {
    val store by lazy { PassStore(this) }
}

class MainActivity : FragmentActivity() {
    private val store get() = (application as PassApplication).store
    private var backgroundedAt = 0L

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        // No screenshots, screen recording or recents thumbnail of the vault (debug builds can opt out for testing)
        if (!(BuildConfig.DEBUG && intent.getBooleanExtra("debug_allow_screenshots", false))) {
            window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        }

        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStop(owner: LifecycleOwner) {
                backgroundedAt = SystemClock.elapsedRealtime()
                if (store.autoLockSeconds == 0) store.lock()
            }

            override fun onStart(owner: LifecycleOwner) {
                if (backgroundedAt > 0 && SystemClock.elapsedRealtime() - backgroundedAt >= store.autoLockSeconds * 1000L) store.lock()
                backgroundedAt = 0
                lifecycleScope.launch { store.sync() }
            }
        })

        setContent {
            PassTheme {
                val phase by store.phase.collectAsState()
                var onboarding by rememberSaveable { mutableStateOf("welcome") }
                when (val p = phase) {
                    PassStore.Phase.Welcome -> when (onboarding) {
                        "signup" -> SignUpScreen(store) { onboarding = "welcome" }
                        "signin" -> SignInScreen(store) { onboarding = "welcome" }
                        else -> WelcomeScreen(onCreate = { onboarding = "signup" }, onSignIn = { onboarding = "signin" })
                    }
                    PassStore.Phase.RecoveryKit -> RecoveryKitScreen(store)
                    is PassStore.Phase.VerifyEmail -> VerifyEmailScreen(store, p.email)
                    PassStore.Phase.Locked -> { onboarding = "welcome"; LockScreen(store) }
                    PassStore.Phase.Unlocked -> VaultHome(store)
                }
            }
        }
    }
}

package com.vaultspec.pass.ui

import android.content.Intent
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.Notes
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Casino
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Public
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.Sync
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material.icons.rounded.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.vaultspec.pass.data.Item
import com.vaultspec.pass.data.ItemPayload
import com.vaultspec.pass.data.OneTimeCode
import com.vaultspec.pass.data.PassStore
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class Filter(val label: String) { ALL("All"), LOGINS("Logins"), NOTES("Notes"), FAVORITES("Favorites") }

/** Everything shown while unlocked. Wide screens show the list and the selected item side by side. */
@Composable
fun VaultHome(store: PassStore) {
    val items by store.items.collectAsState()
    var selectedId by remember { mutableStateOf<String?>(null) }
    var editing by remember { mutableStateOf<Pair<Item?, ItemPayload.Kind>?>(null) }
    var showSettings by remember { mutableStateOf(false) }
    var showGenerator by remember { mutableStateOf(false) }
    val selected = items.firstOrNull { it.id == selectedId }

    when {
        editing != null -> ItemEditScreen(store, editing!!.first, editing!!.second, onDone = { saved ->
            saved?.let { selectedId = it.id }; editing = null
        })
        showSettings -> SettingsScreen(store, onBack = { showSettings = false })
        showGenerator -> GeneratorScreen(onBack = { showGenerator = false }, onUse = null)
        else -> BoxWithConstraints(Modifier.fillMaxSize()) {
            val wide = maxWidth >= 840.dp
            val list = @Composable { modifier: Modifier ->
                ItemList(store, items, selectedId, modifier, onSelect = { selectedId = it.id },
                         onNew = { editing = null to it }, onSettings = { showSettings = true }, onGenerator = { showGenerator = true })
            }
            if (wide) {
                Backdrop {
                    Row(Modifier.fillMaxSize()) {
                        list(Modifier.width(380.dp).fillMaxHeight())
                        Box(Modifier.weight(1f).fillMaxHeight()) {
                            if (selected != null) ItemDetail(store, selected, wide = true, onBack = { selectedId = null },
                                                             onEdit = { editing = selected to selected.payload.kind })
                            else Text("Choose an item to see its details.", color = MaterialTheme.colorScheme.onSurfaceVariant,
                                      modifier = Modifier.align(Alignment.Center))
                        }
                    }
                }
            } else if (selected != null) {
                ItemDetail(store, selected, wide = false, onBack = { selectedId = null }, onEdit = { editing = selected to selected.payload.kind })
            } else {
                Backdrop { list(Modifier.fillMaxSize()) }
            }
        }
    }
}

@Composable
private fun ItemList(store: PassStore, items: List<Item>, selectedId: String?, modifier: Modifier, onSelect: (Item) -> Unit,
                     onNew: (ItemPayload.Kind) -> Unit, onSettings: () -> Unit, onGenerator: () -> Unit) {
    var search by remember { mutableStateOf("") }
    var filter by remember { mutableStateOf(Filter.ALL) }
    var menu by remember { mutableStateOf(false) }
    var newMenu by remember { mutableStateOf(false) }
    val syncError by store.syncError.collectAsState()
    val syncing by store.syncing.collectAsState()
    val scope = rememberCoroutineScope()
    val visible = items.filter { item ->
        val p = item.payload
        val inFilter = when (filter) {
            Filter.ALL -> true; Filter.LOGINS -> p.kind == ItemPayload.Kind.LOGIN
            Filter.NOTES -> p.kind == ItemPayload.Kind.NOTE; Filter.FAVORITES -> p.favorite
        }
        inFilter && (search.isBlank() || p.displayTitle.contains(search, true) || p.username.contains(search, true) ||
            p.urls.any { it.contains(search, true) })
    }

    Box(modifier.windowInsetsPadding(WindowInsets.safeDrawing)) {
        Column(Modifier.fillMaxSize()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("VaultSpec Pass", style = MaterialTheme.typography.headlineMedium, modifier = Modifier.weight(1f))
                if (syncing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                IconButton(onClick = onGenerator) { Icon(Icons.Outlined.Casino, "Password generator") }
                Box {
                    IconButton(onClick = { menu = true }) { Icon(Icons.Outlined.MoreVert, "More") }
                    DropdownMenu(menu, { menu = false }) {
                        DropdownMenuItem({ Text("Settings") }, { menu = false; onSettings() }, leadingIcon = { Icon(Icons.Outlined.Settings, null) })
                        DropdownMenuItem({ Text("Sync Now") }, { menu = false; scope.launch { store.sync() } }, leadingIcon = { Icon(Icons.Outlined.Sync, null) })
                        DropdownMenuItem({ Text("Lock") }, { menu = false; store.lock() }, leadingIcon = { Icon(Icons.Outlined.Lock, null) })
                    }
                }
            }
            PassField(search, { search = it }, "Search", icon = Icons.Outlined.Search, imeAction = ImeAction.Search,
                      modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(Filter.entries) { f ->
                    FilterChip(selected = filter == f, onClick = { filter = f }, label = { Text(f.label) },
                               colors = FilterChipDefaults.filterChipColors(selectedContainerColor = Accent, selectedLabelColor = Color.White))
                }
            }
            syncError?.let { Text(it, color = Color(0xFFFF9F0A), style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp)) }
            if (visible.isEmpty()) {
                Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                    Icon(if (search.isBlank()) Icons.Outlined.Key else Icons.Outlined.Search, null, tint = Accent, modifier = Modifier.size(44.dp))
                    Spacer(Modifier.height(12.dp))
                    Text(if (search.isBlank()) "Nothing Here Yet" else "No Matches", style = MaterialTheme.typography.titleLarge)
                    Text(if (search.isBlank()) "Add a login or secure note. It's encrypted before it leaves this device." else "Try a different search.",
                         style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
                }
            } else {
                LazyColumn(contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 96.dp),
                           verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(visible, key = { it.id }) { item -> ItemRow(item, item.id == selectedId) { onSelect(item) } }
                }
            }
        }
        Box(Modifier.align(Alignment.BottomEnd).padding(20.dp)) {
            ExtendedFloatingActionButton(onClick = { newMenu = true }, containerColor = Accent, contentColor = Color.White,
                                         icon = { Icon(Icons.Outlined.Add, null) }, text = { Text("New") })
            DropdownMenu(newMenu, { newMenu = false }) {
                DropdownMenuItem({ Text("Login") }, { newMenu = false; onNew(ItemPayload.Kind.LOGIN) }, leadingIcon = { Icon(Icons.Outlined.Key, null) })
                DropdownMenuItem({ Text("Secure Note") }, { newMenu = false; onNew(ItemPayload.Kind.NOTE) },
                                 leadingIcon = { Icon(Icons.AutoMirrored.Outlined.Notes, null) })
            }
        }
    }
}

@Composable
private fun ItemRow(item: Item, selected: Boolean, onClick: () -> Unit) {
    val p = item.payload
    Row(Modifier.fillMaxWidth().glass(20.dp, selected).clickable(onClick = onClick).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        if (p.kind == ItemPayload.Kind.NOTE) {
            Box(Modifier.size(42.dp).background(Color(0xFFFFC53D), RoundedCornerShape(13.dp)), contentAlignment = Alignment.Center) {
                Icon(Icons.AutoMirrored.Outlined.Notes, null, tint = Color.White)
            }
        } else Monogram(p.displayTitle)
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(p.displayTitle, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (p.favorite) Icon(Icons.Rounded.Star, null, tint = Color(0xFFFFD60A), modifier = Modifier.padding(start = 6.dp).size(14.dp))
            }
            if (p.subtitle.isNotBlank()) Text(p.subtitle, style = MaterialTheme.typography.bodyMedium, maxLines = 1,
                                              overflow = TextOverflow.Ellipsis, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun ItemDetail(store: PassStore, item: Item, wide: Boolean, onBack: () -> Unit, onEdit: () -> Unit) {
    val p = item.payload
    val vaults by store.vaults.collectAsState()
    val vault = vaults.firstOrNull { it.id == item.vaultId }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var revealed by remember(item.id) { mutableStateOf(false) }
    var toast by remember { mutableStateOf<String?>(null) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (true) { now = System.currentTimeMillis(); delay(1000) } }
    if (!wide) BackHandler(onBack = onBack)
    val copy = { label: String, value: String -> copySensitive(context, scope, label, value); toast = "$label copied" }
    LaunchedEffect(toast) { if (toast != null) { delay(1600); toast = null } }

    val body = @Composable {
        Box(Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
                   horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    if (!wide) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
                    Spacer(Modifier.weight(1f))
                    if (vault?.canEdit == true) TextButton(onClick = onEdit) { Text("Edit") }
                }
                Column(Modifier.widthIn(max = 640.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (p.kind == ItemPayload.Kind.NOTE) {
                        Box(Modifier.size(72.dp).background(Color(0xFFFFC53D), RoundedCornerShape(22.dp)), contentAlignment = Alignment.Center) {
                            Icon(Icons.AutoMirrored.Outlined.Notes, null, tint = Color.White, modifier = Modifier.size(32.dp))
                        }
                    } else Monogram(p.displayTitle, 72.dp)
                    Text(p.displayTitle, style = MaterialTheme.typography.headlineMedium, textAlign = TextAlign.Center)
                    vault?.let { Text(it.name, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    if (p.username.isNotBlank()) Field("Username", p.username, Icons.Outlined.Person, onCopy = { copy("Username", p.username) })
                    if (p.password.isNotBlank()) Field("Password", if (revealed) p.password else "•".repeat(12), Icons.Outlined.Key,
                                                       monospace = revealed, onCopy = { copy("Password", p.password) }) {
                        IconButton(onClick = { revealed = !revealed }) {
                            Icon(if (revealed) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility, if (revealed) "Hide" else "Show")
                        }
                    }
                    OneTimeCode.parse(p.totp)?.let { code ->
                        val current = code.code(now)
                        Field("One-Time Code", OneTimeCode.formatted(current), Icons.Outlined.Schedule, monospace = true,
                              onCopy = { copy("Code", current) }) {
                            Text("${code.secondsRemaining(now)}s", style = MaterialTheme.typography.labelMedium,
                                 color = if (code.secondsRemaining(now) <= 5) Color(0xFFFF453A) else Accent)
                        }
                    }
                    p.urls.forEach { url ->
                        Field("Website", url, Icons.Outlined.Public, onCopy = { copy("Website", url) }) {
                            IconButton(onClick = {
                                runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(if ("://" in url) url else "https://$url"))) }
                            }) { Icon(Icons.Outlined.OpenInNew, "Open") }
                        }
                    }
                    if (p.notes.isNotBlank()) {
                        Column(Modifier.fillMaxWidth().glass().padding(18.dp)) {
                            Text("Notes", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(p.notes, style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
            toast?.let {
                Text(it, color = Color.White, modifier = Modifier.align(Alignment.BottomCenter).padding(32.dp)
                    .background(Color.Black.copy(alpha = 0.75f), CircleShape).padding(horizontal = 18.dp, vertical = 10.dp))
            }
        }
    }
    if (wide) body() else Backdrop { body() }
}

@Composable
private fun Field(label: String, value: String, icon: ImageVector, monospace: Boolean = false, onCopy: () -> Unit,
                  accessory: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().glass().padding(start = 16.dp, end = 4.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Column(Modifier.weight(1f)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(value, style = MaterialTheme.typography.bodyLarge, fontFamily = if (monospace) FontFamily.Monospace else null, maxLines = 2)
        }
        accessory()
        IconButton(onClick = onCopy) { Icon(Icons.Outlined.ContentCopy, "Copy $label") }
    }
}

@Composable
private fun ItemEditScreen(store: PassStore, item: Item?, kind: ItemPayload.Kind, onDone: (Item?) -> Unit) {
    val base = item?.payload ?: ItemPayload.new(kind)
    val vaults by store.vaults.collectAsState()
    var title by remember { mutableStateOf(base.title) }
    var username by remember { mutableStateOf(base.username) }
    var password by remember { mutableStateOf(base.password) }
    var urls by remember { mutableStateOf(base.urls.joinToString("\n")) }
    var totp by remember { mutableStateOf(base.totp) }
    var notes by remember { mutableStateOf(base.notes) }
    var favorite by remember { mutableStateOf(base.favorite) }
    var vaultId by remember { mutableStateOf(item?.vaultId ?: vaults.firstOrNull { it.canEdit }?.id ?: "") }
    var generating by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmDelete by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val titleFocus = remember { FocusRequester() }
    BackHandler { onDone(null) }
    LaunchedEffect(Unit) { if (item == null) runCatching { titleFocus.requestFocus() } }

    if (generating) { GeneratorScreen(onBack = { generating = false }, onUse = { password = it; generating = false }); return }

    FormPage {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = { onDone(null) }) { Text("Cancel") }
            Text(if (item == null) (if (kind == ItemPayload.Kind.LOGIN) "New Login" else "New Secure Note") else "Edit",
                 style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            TextButton(enabled = !working && (title.isNotBlank() || urls.isNotBlank()), onClick = {
                working = true; error = null
                scope.launch {
                    runCatching {
                        store.save(base.with(title, username, password, urls.lines(), totp, notes, favorite), item, vaultId)
                    }.onSuccess { onDone(it) }.onFailure { error = it.message }
                    working = false
                }
            }) { Text("Save") }
        }
        PassField(title, { title = it }, if (kind == ItemPayload.Kind.LOGIN) "Title (e.g. GitHub)" else "Title",
                  modifier = Modifier.focusRequester(titleFocus))
        if (kind == ItemPayload.Kind.LOGIN) {
            PassField(username, { username = it }, "Username or email", icon = Icons.Outlined.Person, keyboard = KeyboardType.Email)
            PassField(password, { password = it }, "Password", icon = Icons.Outlined.Key, secret = true)
            if (password.isNotEmpty()) StrengthMeter(password)
            TextButton(onClick = { generating = true }) { Icon(Icons.Outlined.Casino, null); Text("  Generate Password") }
            PassField(urls, { urls = it }, "Websites (one per line)", icon = Icons.Outlined.Public, keyboard = KeyboardType.Uri,
                      singleLine = false)
            PassField(totp, { totp = it }, "One-time code setup key or otpauth:// link", icon = Icons.Outlined.Schedule, monospace = true)
            if (totp.isNotBlank() && OneTimeCode.parse(totp) == null) ErrorText("That isn't a valid setup key.")
        }
        PassField(notes, { notes = it }, "Notes", singleLine = false, imeAction = ImeAction.Default)
        Row(Modifier.fillMaxWidth().glass(20.dp).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Outlined.Star, null); Text("  Favorite", Modifier.weight(1f)); Switch(favorite, { favorite = it })
        }
        if (item == null && vaults.count { it.canEdit } > 1) {
            Text("Save in", style = MaterialTheme.typography.labelMedium, modifier = Modifier.fillMaxWidth())
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(vaults.filter { it.canEdit }) { v ->
                    FilterChip(selected = v.id == vaultId, onClick = { vaultId = v.id }, label = { Text(v.name) })
                }
            }
        }
        ErrorText(error)
        if (item != null) TextButton(onClick = { confirmDelete = true }) {
            Icon(Icons.Outlined.Delete, null, tint = MaterialTheme.colorScheme.error)
            Text("  Delete Item", color = MaterialTheme.colorScheme.error)
        }
    }
    if (confirmDelete && item != null) {
        ConfirmDialog("Delete ${base.displayTitle}?", "It's removed from every device that can see this vault.", "Delete",
                      onConfirm = { scope.launch { runCatching { store.delete(item) }.onSuccess { onDone(null) }.onFailure { error = it.message } } },
                      onDismiss = { confirmDelete = false })
    }
}

@Composable
fun GeneratorScreen(onBack: () -> Unit, onUse: ((String) -> Unit)?) {
    var config by remember { mutableStateOf(PasswordGenerator()) }
    var password by remember { mutableStateOf(config.generate()) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    BackHandler(onBack = onBack)
    LaunchedEffect(config) { password = config.generate() }
    FormPage {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = onBack) { Text("Close") }
            Text("Generator", style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center, modifier = Modifier.weight(1f))
            if (onUse != null) TextButton(onClick = { onUse(password) }) { Text("Use") } else Spacer(Modifier.width(64.dp))
        }
        Text(password, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center,
             modifier = Modifier.fillMaxWidth().glass(24.dp).padding(22.dp))
        StrengthMeter(password)
        Text("${config.entropy} bits of entropy", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            SecondaryButton("Regenerate", { password = config.generate() }, Modifier.weight(1f))
            SecondaryButton("Copy", { copySensitive(context, scope, "Password", password) }, Modifier.weight(1f))
        }
        Column(Modifier.fillMaxWidth().glass(22.dp).padding(16.dp)) {
            Text("Length ${config.length}", style = MaterialTheme.typography.bodyLarge)
            Slider(config.length.toFloat(), { config = config.copy(length = it.toInt()) }, valueRange = 8f..64f)
            Toggle("Uppercase", config.uppercase) { config = config.copy(uppercase = it) }
            Toggle("Numbers", config.digits) { config = config.copy(digits = it) }
            Toggle("Symbols", config.symbols) { config = config.copy(symbols = it) }
            Toggle("Avoid look-alikes (0 O 1 l I)", config.avoidAmbiguous) { config = config.copy(avoidAmbiguous = it) }
        }
    }
}

@Composable
fun Toggle(label: String, value: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
        Switch(value, onChange)
    }
}

@Composable
fun ConfirmDialog(title: String, message: String, action: String, onConfirm: () -> Unit, onDismiss: () -> Unit) {
    AlertDialog(onDismissRequest = onDismiss, title = { Text(title) }, text = { Text(message) },
                confirmButton = { TextButton(onClick = { onDismiss(); onConfirm() }) { Text(action, color = MaterialTheme.colorScheme.error) } },
                dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } })
}

# kotlinx.serialization: keep generated serializers
-keepattributes *Annotation*, InnerClasses
-keepclassmembers class com.vaultspec.pass.** {
    *** Companion;
    kotlinx.serialization.KSerializer serializer(...);
}
-keepclasseswithmembers class com.vaultspec.pass.** { kotlinx.serialization.KSerializer serializer(...); }
# BouncyCastle looks up some providers reflectively
-keep class org.bouncycastle.crypto.** { *; }
-dontwarn org.bouncycastle.**

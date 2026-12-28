# Quota Pay local Android release safety

## 1. Configure the production process

Run these commands from the original repository root in PowerShell. Use a clean, trusted process with a JDK 17+ and Android SDK build-tools installed. Set `ANDROID_HOME` to your SDK and use your trusted `JAVA_HOME`. Ensure no local EAS worker flags, Gradle signing overrides or custom Java tracing are set. Never put passwords in command arguments or public Expo variables.

```powershell
$env:EXPO_PUBLIC_AI_PROXY_URL = 'https://api.quotapay.me'
$env:EXPO_PUBLIC_BYPASS_AUTH = 'false'
$env:EXPO_PUBLIC_DISABLE_AUTH = 'false'
$env:EXPO_PUBLIC_ENABLE_LOCAL_OCR = 'false'
node scripts/check-release.mjs
```

Stop on a nonzero exit. The local gate uses Expo production dotenv parsing with process values taking precedence. A local check cannot inspect remote EAS values. Review the selected remote environment privately before any authorized update. Non-development OCR accepts only the approved origin even when the configuration is wrong. Local testing requires a development bundle, `EXPO_PUBLIC_ENABLE_LOCAL_OCR=true` and an explicit local `EXPO_PUBLIC_AI_PROXY_URL`. Prefer HTTPS. Device transport policy or browser security may block HTTP.

## 2. Establish the upload identity independently

In Play Console select the correct application (`me.quotapay.app`). In its app integrity/signing information locate **Upload key certificate**. Copy its SHA-256, with or without colon separators. Do not use the app signing certificate, assetlinks fingerprint, SHA-1, historical candidates or the output of the candidate key as the authority. See [Android app signing](https://developer.android.com/studio/publish/app-signing).

```powershell
$env:QUOTA_UPLOAD_SHA256 = Read-Host 'Play upload certificate SHA-256'
git check-ignore -v android/key.properties credentials.json
```

Keep this non-public process variable independent of the signing properties. The release guard does not set it or infer it from the candidate. Verify your existing alias against the Console separately using `keytool -list -v` with a privately selected keystore and alias, entering the password at the interactive prompt. Stop on mismatch. Do not rotate or regenerate credentials to satisfy the check.

## 3. Preserve the owner configuration

Back up your existing keystore and properties securely outside generated directories. Restore the intended ignored `android/key.properties` privately only if needed. The following illustrates property names with placeholders. Do not paste it over an existing file. Use forward slashes on Windows, or escape backslashes for Java Properties. Relative paths resolve from `android/app`. Do not add quotes around property values.

```properties
storeFile=C:/PRIVATE-PATH/UPLOAD-STORE.jks
keyAlias=SELECTED_ALIAS
storePassword=STORE_PASSWORD_PLACEHOLDER
keyPassword=KEY_PASSWORD_PLACEHOLDER
```

Keep the file access-restricted. Neither `credentials.json` nor the first discovered keystore is used by this local guard. Do not run destructive clean prebuilds on a directory holding owner files. The Expo plugin reinstalls Gradle safeguards during generation and cannot protect files removed externally. Ensure the generated `android/app/build.gradle` contains `verifyQuotaReleaseSigning` and `Quota Pay upload guard v2`. Resolve old or customized templates before building. Use the supported release tasks without task exclusions.

```powershell
node scripts/android-release.mjs preflight
```

A successful preflight validates configuration, alias, certificate, validity and private key access. It does not create an artifact or certify a release. Stop on failure. Do not pass passwords with Gradle project arguments, Java system properties, shell flags or log them in CI.

## 4. Verify before distribution

For a separately authorized future build, the local Gradle release tasks perform preflight and the aggregate `assembleRelease` and `bundleRelease` tasks check the resulting files. Intermediate output is unapproved. Verify the exact artifact and use the guarded promotion command, never an ad hoc file copy. Substitute actual paths. Stop after any failure.

```powershell
node scripts/android-release.mjs verify "PATH/TO/RELEASE.apk"
node scripts/android-release.mjs verify "PATH/TO/RELEASE.aab"
node scripts/android-release.mjs promote "PATH/TO/RELEASE.apk" "dist/APPROVED.apk"
node scripts/android-release.mjs promote "PATH/TO/RELEASE.aab" "dist/APPROVED.aab"
```

The guard requires the independently established upload SHA-256 for both formats. It does not validate package identity, version availability or release approval. Check those separately. A Play-delivered APK may have a different signer. Do not use this upload gate to verify a store-delivered package. Keep artifact destinations private and trusted. Verified promotion can replace an existing destination. Arbitrary external copying is outside this guard.

## 5. Cloud boundary

The Gradle path distinguishes an Expo-hosted Android worker with build ID, cloud runner metadata and no local properties from the local runner. See [Expo environment variables](https://docs.expo.dev/eas/environment-variables/usage/). Cloud workers retain managed signing and the existing non-debug guard. Worker metadata is an operational convention, not authentication of a hostile machine. Do not spoof it. Local promotion always requires the independent SHA-256.

The existing GitHub APK workflow invokes the rename command before its certificate step. It needs the independent upload fingerprint passed to that step before use. The existing production AAB workflow downloads directly and needs a separate full bundle check before publication. No workflow or remote settings were changed here. The app-link certificate and upload certificate may differ. Do not use the current workflow to distribute until reviewed.

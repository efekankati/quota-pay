const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withProjectBuildGradle,
} = require('expo/config-plugins');

const COMPILE_ANDROID_SDK = '37';
const TARGET_ANDROID_SDK = '36';

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <debug-overrides>
        <trust-anchors>
            <certificates src="user" />
        </trust-anchors>
    </debug-overrides>
</network-security-config>
`;

const SIGNING_CONFIG = `signingConfigs {
        release {
            def propsFile = rootProject.file("key.properties")
            if (propsFile.isFile()) {
                def props = new Properties()
                propsFile.withInputStream { props.load(it) }
                if (props.storeFile?.trim()) storeFile file(props.storeFile)
                storePassword props.storePassword
                keyAlias props.keyAlias
                keyPassword props.keyPassword
            }
        }`;

// EAS populates signingConfigs.release after prebuild. Check the effective
// signing configuration only for artifact tasks, including direct packaging.
const RELEASE_SIGNING_CHECK = `
def releaseType = android.buildTypes.release
def debugStore = android.signingConfigs.debug.storeFile
def signingCheck = tasks.register("verifyQuotaReleaseSigning") {
    doLast {
        def config = releaseType.signingConfig
        if (!config || config.name == "debug" || !config.storeFile?.isFile() ||
            config.storeFile.canonicalFile == debugStore?.canonicalFile ||
            config.keyAlias?.equalsIgnoreCase("androiddebugkey") ||
            !config.storePassword?.trim() || !config.keyAlias?.trim() || !config.keyPassword?.trim()) {
            throw new GradleException("Release signing requires a non-debug upload keystore and complete credentials via EAS or android/key.properties.")
        }
    }
}
tasks.configureEach {
    if (name in ["validateSigningRelease", "packageRelease", "packageReleaseBundle",
                 "signReleaseBundle", "assembleRelease", "bundleRelease"]) {
        dependsOn(signingCheck)
    }
}
`;

/**
 * Configures Android build properties during Expo Continuous Native Generation (CNG / prebuild):
 * 1. Pins `compileSdkVersion` to 37 (required by Expo SDK 58 AAR metadata) and
 *    `targetSdkVersion` to 36 (Android 16, Google Play target requirement).
 * 2. Ensures uncompressed `.so` native library packaging (`useLegacyPackaging = false`)
 *    for Google Play's 16 KB memory page size compliance.
 * 3. Sets `base.archivesName.set("quota-pay")` inside `defaultConfig`.
 */
function withAndroidModifiers(config) {
  config = withGradleProperties(config, (modConfig) => {
    const props = modConfig.modResults;
    const upsert = (key, value) => {
      const existing = props.find((item) => item.type === 'property' && item.key === key);
      if (existing) {
        existing.value = value;
      } else {
        props.push({ type: 'property', key, value });
      }
    };
    upsert('android.compileSdkVersion', COMPILE_ANDROID_SDK);
    upsert('android.targetSdkVersion', TARGET_ANDROID_SDK);
    return modConfig;
  });

  config = withProjectBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    contents = contents.replace(
      /compileSdkVersion\s*=\s*Integer\.parseInt\([^)]+\)|\bcompileSdkVersion\s*=\s*\d+/g,
      `compileSdkVersion = ${COMPILE_ANDROID_SDK}`
    );
    contents = contents.replace(
      /targetSdkVersion\s*=\s*Integer\.parseInt\([^)]+\)|\btargetSdkVersion\s*=\s*\d+/g,
      `targetSdkVersion = ${TARGET_ANDROID_SDK}`
    );
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  config = withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('CMAKE_OBJECT_PATH_MAX')) {
      // Ask CMake to shorten long codegen object paths before Ninja creates them.
      contents = contents.replace(/(defaultConfig\s*\{)/, `$1
        if (System.getProperty('os.name').toLowerCase(java.util.Locale.ROOT).contains('windows')) {
            externalNativeBuild {
                cmake {
                    arguments "-DCMAKE_OBJECT_PATH_MAX=240"
                }
            }
        }`);
    }
    if (!contents.includes('archivesName')) {
      contents = contents.replace(
        /(defaultConfig\s*\{[^\n]*\n)/,
        '$1        base.archivesName.set("quota-pay")\n'
      );
    }
    if (!contents.includes('useLegacyPackaging')) {
      contents = contents.replace(
        /(android\s*\{[^\n]*\n)/,
        '$1    packaging {\n        jniLibs {\n            useLegacyPackaging = false\n        }\n    }\n'
      );
    }
    if (!contents.includes('buildStagingDirectory')) {
      contents = contents.replace(
        /(android\s*\{[^\n]*\n)/,
        `$1    if (System.getProperty('os.name').toLowerCase(java.util.Locale.ROOT).contains('windows')) {\n        externalNativeBuild {\n            cmake {\n                buildStagingDirectory new File(projectDir.toPath().root.toFile(), "c/" + Integer.toHexString(projectDir.canonicalPath.toLowerCase(java.util.Locale.ROOT).hashCode()))\n            }\n        }\n    }\n`
      );
    }
    // Windows uses a per-project hashed staging directory under <drive>:/c/<hash> plus
    // CMAKE_OBJECT_PATH_MAX=240 to avoid both MAX_PATH failures and shared-staging collisions.
    if (!contents.includes('verifyQuotaReleaseSigning')) {
      const releaseSigning = /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?signingConfig\s+)signingConfigs\.debug\b/;
      if (!releaseSigning.test(contents) || !/signingConfigs\s*\{/.test(contents)) {
        throw new Error('Unrecognized Android signing template. Run a clean prebuild and review release signing.');
      }
      contents = contents.replace(releaseSigning, '$1signingConfigs.release');
      contents = contents.replace(/signingConfigs\s*\{/, SIGNING_CONFIG);
      contents += RELEASE_SIGNING_CHECK;
    }
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    // Expo's main template includes the React Native developer overlay.
    // Debug and debugOptimized declare it separately in their own manifests.
    manifest['uses-permission'] = (manifest['uses-permission'] || []).filter(
      (permission) => permission.$?.['android:name'] !== 'android.permission.SYSTEM_ALERT_WINDOW'
    );
    const app = manifest.application && manifest.application[0];
    if (!app) {
      return modConfig;
    }

    // Security hardening: disable cloud/device backups and enforce HTTPS-only system CA trust
    app.$ = app.$ || {};
    app.$['android:allowBackup'] = 'false';
    app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    const existingToolsReplace = String(app.$['tools:replace'] || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!existingToolsReplace.includes('android:allowBackup')) {
      existingToolsReplace.push('android:allowBackup');
    }
    app.$['tools:replace'] = existingToolsReplace.join(',');

    if (!Array.isArray(app['meta-data'])) {
      app['meta-data'] = [];
    }

    const upsertMeta = (name, value) => {
      const existing = app['meta-data'].find((m) => m?.$?.['android:name'] === name);
      if (existing) {
        existing.$['android:value'] = value;
      } else {
        app['meta-data'].push({
          $: {
            'android:name': name,
            'android:value': value,
          },
        });
      }
    };

    const configuredChannel =
      process.env.EXPO_OTA_CHANNEL ||
      (config.updates &&
        config.updates.requestHeaders &&
        config.updates.requestHeaders['expo-channel-name']) ||
      'production';

    upsertMeta('expo.modules.updates.ENABLED', 'true');
    if (config.updates && config.updates.url) {
      upsertMeta('expo.modules.updates.EXPO_UPDATE_URL', config.updates.url);
    }
    upsertMeta('expo.modules.updates.EXPO_RUNTIME_VERSION', '@string/expo_runtime_version');
    upsertMeta('expo.modules.updates.EXPO_UPDATES_CHECK_ON_LAUNCH', 'ALWAYS');
    upsertMeta('expo.modules.updates.EXPO_UPDATES_LAUNCH_WAIT_MS', '0');
    upsertMeta(
      'expo.modules.updates.UPDATES_CONFIGURATION_REQUEST_HEADERS_KEY',
      JSON.stringify({ 'expo-channel-name': configuredChannel })
    );

    return modConfig;
  });

  config = withDangerousMod(config, [
    'android',
    (modConfig) => {
      const xmlDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, 'network_security_config.xml'),
        NETWORK_SECURITY_CONFIG_XML,
        'utf8'
      );
      return modConfig;
    },
  ]);

  return config;
}

module.exports = withAndroidModifiers;

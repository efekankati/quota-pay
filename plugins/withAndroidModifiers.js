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
    if (!contents.includes('keystorePropertiesFile')) {
      const loaderBlock = [
        'def keystoreProperties = new Properties()',
        'def keystorePropertiesFile = rootProject.file("key.properties")',
        'if (keystorePropertiesFile.exists()) {',
        '    keystorePropertiesFile.withInputStream { keystoreProperties.load(it) }',
        '}',
        '',
        'android {',
      ].join('\n');
      contents = contents.replace(/\nandroid\s*\{/, `\n${loaderBlock}`);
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
    if (!contents.includes('keystoreProperties.getProperty(\'storeFile\')')) {
      contents = contents.replace(
        /(signingConfigs\s*\{\s*\n\s*debug\s*\{[\s\S]*?\n\s*\})/,
        `$1\n        release {\n            if (keystorePropertiesFile.exists()) {\n                storeFile file(keystoreProperties.getProperty('storeFile'))\n                storePassword keystoreProperties.getProperty('storePassword')\n                keyAlias keystoreProperties.getProperty('keyAlias')\n                keyPassword keystoreProperties.getProperty('keyPassword')\n            }\n        }`
      );
      contents = contents.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?signingConfig\s+)signingConfigs\.debug/,
        '$1(keystorePropertiesFile.exists() ? signingConfigs.release : signingConfigs.debug)'
      );
    }
    if (!contents.includes('buildStagingDirectory')) {
      contents = contents.replace(
        /(android\s*\{[^\n]*\n)/,
        `$1    if (System.getProperty('os.name').toLowerCase().contains('windows')) {\n        externalNativeBuild {\n            cmake {\n                buildStagingDirectory file("C:/c")\n            }\n        }\n    }\n`
      );
    }
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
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

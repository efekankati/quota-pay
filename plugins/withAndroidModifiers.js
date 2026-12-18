const {
  withAppBuildGradle,
  withGradleProperties,
  withProjectBuildGradle,
} = require('expo/config-plugins');

const COMPILE_ANDROID_SDK = '37';
const TARGET_ANDROID_SDK = '36';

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
    modConfig.modResults.contents = contents;
    return modConfig;
  });

  return config;
}

module.exports = withAndroidModifiers;

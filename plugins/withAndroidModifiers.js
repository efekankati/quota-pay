const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * Ensures local/CI Gradle release builds output `quota-pay-release.apk`
 * by setting `base.archivesName.set("quota-pay")` inside `defaultConfig`
 * during Expo Continuous Native Generation (CNG / prebuild).
 */
function withAndroidModifiers(config) {
  return withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('archivesName')) {
      contents = contents.replace(
        /(defaultConfig\s*\{[^\n]*\n)/,
        '$1        base.archivesName.set("quota-pay")\n'
      );
      modConfig.modResults.contents = contents;
    }
    return modConfig;
  });
}

module.exports = withAndroidModifiers;

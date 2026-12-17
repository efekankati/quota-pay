import { Alert, Platform } from 'react-native';
import * as Application from 'expo-application';
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';

interface RemoteAppVersion {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  notes?: string;
}

const VERSION_CHECK_URL = 'https://quotapay.me/app-version.json';
const APK_FILENAME = 'quota-pay.apk';

async function downloadAndInstallApk(apkUrl: string): Promise<void> {
  try {
    if (!FileSystem.cacheDirectory) {
      console.warn('[apkUpdater] Cache directory is unavailable.');
      return;
    }

    const localUri = `${FileSystem.cacheDirectory}${APK_FILENAME}`;
    const downloadResumable = FileSystem.createDownloadResumable(apkUrl, localUri);
    const result = await downloadResumable.downloadAsync();

    if (!result?.uri) {
      console.warn('[apkUpdater] APK download did not return a file URI.');
      return;
    }

    const contentUri = await FileSystem.getContentUriAsync(result.uri);

    await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
      data: contentUri,
      type: 'application/vnd.android.package-archive',
      flags: 1 | 268435456, // FLAG_GRANT_READ_URI_PERMISSION | FLAG_ACTIVITY_NEW_TASK
    });
  } catch (error) {
    console.warn('[apkUpdater] Failed to download or launch APK installer:', error);
  }
}

export async function checkForApkUpdate(): Promise<void> {
  if (Platform.OS !== 'android' || __DEV__) {
    return;
  }

  // Skip self-update APK check when running inside Expo Go
  if (Application.applicationId === 'host.exp.exponent') {
    return;
  }

  try {
    const response = await fetch(`${VERSION_CHECK_URL}?t=${Date.now()}`);
    if (!response.ok) {
      return;
    }

    const contentType = response.headers.get('content-type') || '';
    const rawText = await response.text();
    if (!contentType.includes('application/json') && !rawText.trim().startsWith('{')) {
      return;
    }

    const remote = JSON.parse(rawText) as RemoteAppVersion;
    if (
      typeof remote?.versionCode !== 'number' ||
      typeof remote?.versionName !== 'string' ||
      typeof remote?.apkUrl !== 'string'
    ) {
      console.warn('[apkUpdater] Invalid remote version payload.');
      return;
    }

    const currentVersionCode = Number(Application.nativeBuildVersion ?? 0);
    if (remote.versionCode > currentVersionCode) {
      Alert.alert(
        `Update Available (v${remote.versionName})`,
        remote.notes ?? 'A new version of Quota Pay is ready to install.',
        [
          { text: 'Later', style: 'cancel' },
          {
            text: 'Download & Install',
            onPress: () => {
              void downloadAndInstallApk(remote.apkUrl);
            },
          },
        ]
      );
    }
  } catch (error) {
    console.warn('[apkUpdater] Update check failed:', error);
  }
}

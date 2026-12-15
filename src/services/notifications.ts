import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { getSupabaseClient } from './supabase/supabaseClient';

export const PAYMENT_REMINDERS_CHANNEL_ID = 'payment-reminders';
export const FALLBACK_EAS_PROJECT_ID = '7f79dd2e-07c2-4a1e-8453-e57ed5a42fab';

export interface NotificationRouteData {
  url?: string;
  route?: string;
  billId?: string;
  claimId?: string;
}

function getNotificationsModule(): typeof import('expo-notifications') | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-notifications');
  } catch {
    return null;
  }
}

function getDeviceModule(): typeof import('expo-device') | null {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-device');
  } catch {
    return null;
  }
}

function resolveEasProjectId(): string {
  return (
    (Constants?.expoConfig?.extra as any)?.eas?.projectId ||
    (Constants as any)?.easConfig?.projectId ||
    FALLBACK_EAS_PROJECT_ID
  );
}

let isHandlerConfigured = false;

/**
 * Configures foreground notification presentation so active users see
 * alerts/banners, play sound, and update app badge counts.
 */
export function configureNotificationHandler(): void {
  if (isHandlerConfigured || Platform.OS === 'web') return;
  const Notifications = getNotificationsModule();
  if (!Notifications?.setNotificationHandler) return;

  try {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
      }),
    });
    isHandlerConfigured = true;
  } catch (err) {
    console.warn('[Notifications] Failed to configure handler:', err);
  }
}

/**
 * Ensures the Android notification channel for daily payment reminders exists.
 */
export async function ensureAndroidNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const Notifications = getNotificationsModule();
  if (!Notifications?.setNotificationChannelAsync) return;

  try {
    await Notifications.setNotificationChannelAsync(PAYMENT_REMINDERS_CHANNEL_ID, {
      name: 'Payment Reminders',
      description: 'Daily reminders for unsettled bill shares on Quota Pay',
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 250, 150, 250],
      lightColor: '#FF5A1F',
      enableVibrate: true,
      showBadge: true,
    });
  } catch (err) {
    console.warn('[Notifications] Failed to create Android channel:', err);
  }
}

/**
 * Requests notification permissions on physical devices, fetches the Expo Push Token,
 * and upserts `(user_id, expo_push_token, platform, updated_at)` into Supabase `user_push_tokens`.
 */
export async function registerForPaymentReminderNotifications(
  userId: string
): Promise<string | null> {
  if (Platform.OS === 'web' || !userId) return null;

  const Notifications = getNotificationsModule();
  const Device = getDeviceModule();
  if (!Notifications || !Device) return null;

  configureNotificationHandler();
  await ensureAndroidNotificationChannel();

  if (!Device.isDevice) {
    console.log('[Notifications] Physical device required for Expo Push Tokens; skipping registration.');
    return null;
  }

  try {
    const existingPerm = await Notifications.getPermissionsAsync();
    let finalStatus = existingPerm.status;

    if (finalStatus !== 'granted') {
      const requested = await Notifications.requestPermissionsAsync();
      finalStatus = requested.status;
    }

    if (finalStatus !== 'granted') {
      console.log('[Notifications] Permission not granted:', finalStatus);
      return null;
    }

    const projectId = resolveEasProjectId();
    let expoPushToken: string | null = null;
    try {
      const tokenRes = await Notifications.getExpoPushTokenAsync({ projectId });
      expoPushToken = tokenRes?.data ?? null;
    } catch (tokenErr: unknown) {
      const msg = tokenErr instanceof Error ? tokenErr.message : String(tokenErr);
      if (msg.includes('FirebaseApp') || msg.includes('FCM') || msg.includes('Default FirebaseApp')) {
        console.warn('[Notifications] Firebase/FCM not configured on Android; skipping push token registration.');
      } else {
        console.warn('[Notifications] getExpoPushTokenAsync failed:', msg);
      }
      return null;
    }
    if (!expoPushToken) return null;

    const supabase = getSupabaseClient();
    if (supabase) {
      const { error } = await supabase.from('user_push_tokens').upsert(
        {
          user_id: userId,
          expo_push_token: expoPushToken,
          platform: Platform.OS,
          reminders_enabled: true,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,expo_push_token' }
      );
      if (error) {
        console.warn('[Notifications] Failed to upsert push token in Supabase:', error.message);
      }
    }

    return expoPushToken;
  } catch (err) {
    console.warn('[Notifications] Push registration failed:', err);
    return null;
  }
}

/**
 * Updates the user's `reminders_enabled` opt-in/out preference in Supabase `user_push_tokens`.
 */
export async function syncPaymentReminderPreference(
  userId: string | undefined,
  enabled: boolean
): Promise<void> {
  if (!userId) return;
  if (enabled) {
    await registerForPaymentReminderNotifications(userId);
    return;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return;

  try {
    const { error } = await supabase
      .from('user_push_tokens')
      .update({
        reminders_enabled: false,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', userId);
    if (error) {
      console.warn('[Notifications] Failed to mute reminders in Supabase:', error.message);
    }
  } catch (err) {
    console.warn('[Notifications] Error updating reminder preference:', err);
  }
}

/**
 * Builds a QuotaPay deep link URL (`/bill` or `/pay`) from notification payload data.
 */
export function extractNotificationTargetUrl(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const payload = data as NotificationRouteData;

  if (typeof payload.url === 'string' && payload.url.trim().length > 0) {
    return payload.url.trim();
  }

  if (payload.billId) {
    const params = new URLSearchParams({ bill: payload.billId });
    if (payload.claimId) {
      params.set('claim', payload.claimId);
      return `https://quotapay.me/pay?${params.toString()}`;
    }
    const route = payload.route === 'pay' ? 'pay' : 'bill';
    return `https://quotapay.me/${route}?${params.toString()}`;
  }

  if (payload.route === 'pay' || payload.route === 'bill') {
    return `https://quotapay.me/${payload.route}`;
  }

  return null;
}

/**
 * Subscribes to notification taps (cold start + foreground/background) and invokes
 * `onDeepLink` with the target `/bill` or `/pay` URL.
 */
export function subscribeToNotificationResponses(
  onDeepLink: (url: string) => void
): () => void {
  if (Platform.OS === 'web') return () => {};
  const Notifications = getNotificationsModule();
  if (!Notifications) return () => {};

  let isMounted = true;

  Notifications.getLastNotificationResponseAsync?.()
    .then((response) => {
      if (!isMounted || !response) return;
      const targetUrl = extractNotificationTargetUrl(
        response.notification?.request?.content?.data
      );
      if (targetUrl) {
        onDeepLink(targetUrl);
      }
    })
    .catch(() => {});

  const subscription = Notifications.addNotificationResponseReceivedListener?.((response) => {
    const targetUrl = extractNotificationTargetUrl(
      response?.notification?.request?.content?.data
    );
    if (targetUrl) {
      onDeepLink(targetUrl);
    }
  });

  return () => {
    isMounted = false;
    subscription?.remove?.();
  };
}

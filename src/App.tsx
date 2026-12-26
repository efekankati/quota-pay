import { useEffect, useState, useRef, useCallback } from 'react';
import { StyleSheet, View, Animated, Platform, Easing, AppState, Appearance, useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useThemeStore, syncWebScrollbarVars } from './store/useThemeStore';
import { useAuthStore, isWebAuthConfirmPath } from './store/useAuthStore';
import { useBillStore } from './store/useBillStore';
import { useNotificationStore } from './store/useNotificationStore';
import { usePaymentStore } from './store/usePaymentStore';
import { useSettingsStore } from './store/useSettingsStore';
import { setActiveStorageUserId } from './services/storage/persistentStorage';
import { AccountSyncService } from './services/sync/AccountSyncService';
import { OtaUpdateService } from './services/updates/OtaUpdateService';
import {
  configureNotificationHandler,
  registerForPaymentReminderNotifications,
} from './services/notifications';
import { RootNavigator } from './navigation/RootNavigator';
import { CustomAlertModal } from './components/common/CustomAlertModal';
import { OtaUpdateModal } from './components/common/OtaUpdateModal';
import { OpeningSplashScreen } from './components/common/OpeningSplashScreen';
import { ChristmasSnowOverlay } from './components/common/ChristmasSnowOverlay';
import { IosPwaInstallBanner } from './components/common/IosPwaInstallBanner';
import { checkForApkUpdate } from './utils/apkUpdater';

const LEGAL_DIRECT_PATHS = ['/privacy', '/terms', '/cookies', '/refunds', '/legal', '/contact'];

function getSafeExpoUpdates() {
  if (Platform.OS === 'web') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const core = require('expo-modules-core');
    if (typeof core?.requireOptionalNativeModule === 'function') {
      const nativeMod = core.requireOptionalNativeModule('ExpoUpdates');
      if (!nativeMod) return null;
    }
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-updates') as typeof import('expo-updates');
  } catch {
    return null;
  }
}

export default function App() {
  const { mode, colors } = useThemeStore();
  const { isAuthenticated, user } = useAuthStore();
  const { paymentRemindersEnabled } = useSettingsStore();
  const systemColorScheme = useColorScheme();
  const pathname = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location?.pathname || '' : '';
  const isDirectWebEntry =
    Platform.OS === 'web';

  const [isSplashVisible, setIsSplashVisible] = useState(!isDirectWebEntry);
  const [isOtaModalVisible, setIsOtaModalVisible] = useState(false);
  const [isDownloadingOta, setIsDownloadingOta] = useState(false);
  const isCheckingOtaRef = useRef(false);
  const hasDismissedOtaRef = useRef(false);
  const isOtaModalVisibleRef = useRef(false);
  isOtaModalVisibleRef.current = isOtaModalVisible;

  // Home dashboard spatial depth scale (0.96 -> 1.0 during reveal phase)
  const contentScale = useRef(new Animated.Value(isDirectWebEntry ? 1.0 : 0.96)).current;
  const revealAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    useThemeStore.getState().syncSystemColorScheme(systemColorScheme);
  }, [systemColorScheme]);

  // Enforce strict cross-account store & storage isolation whenever active user changes
  useEffect(() => {
    const isOnUnconfirmedWebRoute =
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      isWebAuthConfirmPath(window.location?.pathname) &&
      !/[?&]confirmed=(?:1|true)(?:&|$)/i.test(window.location?.search || '');
    if (isOnUnconfirmedWebRoute) {
      return;
    }

    const activeUserId = isAuthenticated && user?.id ? user.id : null;
    if (!activeUserId) {
      useBillStore.getState().resetStore();
      useNotificationStore.getState().resetStore();
      usePaymentStore.getState().resetStore();
      setActiveStorageUserId(null);
      return;
    }

    if (useNotificationStore.getState().ownerUserId !== activeUserId) {
      useNotificationStore.getState().hydrateForUser(activeUserId);
    }

    if (useBillStore.getState().ownerUserId !== activeUserId) {
      void useBillStore
        .getState()
        .hydrateForUser(activeUserId)
        .then(() => {
          if (useAuthStore.getState().user?.id === activeUserId &&
              useBillStore.getState().ownerUserId === activeUserId) {
            return AccountSyncService.syncAllFromCloud();
          }
        });
    } else {
      void AccountSyncService.syncAllFromCloud();
    }

    const unsubscribeRealtime = AccountSyncService.subscribeToAccountRealtime(
      activeUserId,
      user?.email
    );

    return () => {
      unsubscribeRealtime();
    };
  }, [isAuthenticated, user?.id, user?.email]);

  useEffect(() => {
    useThemeStore.getState().setAuthPaletteUnlocked(isAuthenticated);
  }, [isAuthenticated]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.style.colorScheme = mode;
    document.documentElement.style.backgroundColor = colors.background;
    document.documentElement.style.setProperty('--qp-focus-ring', colors.accent);
    document.documentElement.style.setProperty('--qp-bg', colors.background);
    syncWebScrollbarVars(colors.accent, colors.background, mode);
    document.body.style.backgroundColor = colors.background;
    const rootEl = document.getElementById('root');
    if (rootEl) {
      rootEl.style.backgroundColor = colors.background;
    }
    if (!document.getElementById('quotapay-web-theme-css')) {
      const style = document.createElement('style');
      style.id = 'quotapay-web-theme-css';
      style.textContent = `
        html, body, #root {
          background-color: var(--qp-bg, var(--initial-bg));
          overscroll-behavior-y: contain;
        }
        html, body {
          overflow-x: clip;
        }
        body {
          font-family: "Inter", system-ui, -apple-system, sans-serif;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }
        [role="button"], button, a {
          transition: transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.18s ease;
        }
        [role="button"], button {
          white-space: nowrap;
        }
        [role="button"]:hover, button:hover {
          transform: translateY(-1px);
        }
        [role="button"]:active, button:active {
          transform: translateY(0) scale(0.985);
        }
        a:focus-visible,
        button:focus-visible,
        input:focus-visible,
        textarea:focus-visible,
        select:focus-visible,
        [role="button"]:focus-visible,
        [role="link"]:focus-visible,
        [role="tab"]:focus-visible,
        [role="checkbox"]:focus-visible,
        [tabindex]:focus-visible {
          outline: 2px solid var(--qp-focus-ring, #FF5A1F) !important;
          outline-offset: 2px !important;
          border-radius: 6px;
        }
        blockquote, q, .qp-quote {
          hanging-punctuation: first last;
          text-indent: -0.42em;
        }
        #root > div {
          background-color: var(--qp-bg, var(--initial-bg));
          min-width: 0;
        }
        @media (prefers-reduced-motion: reduce) {
          [role="button"], button, a {
            transition: none !important;
            animation: none !important;
            transform: none !important;
          }
        }
      `;
      document.head.appendChild(style);
    }
  }, [mode, colors.background]);

  const handleApproveOtaUpdate = useCallback(() => {
    if (isDownloadingOta) return;
    setIsDownloadingOta(true);
    void (async () => {
      try {
        const Updates = getSafeExpoUpdates();
        if (!Updates?.fetchUpdateAsync) {
          setIsOtaModalVisible(false);
          return;
        }
        const fetched = await Updates.fetchUpdateAsync();
        if (fetched.isNew) {
          await Updates.reloadAsync();
        } else {
          setIsOtaModalVisible(false);
        }
      } catch (err) {
        console.warn('[OTA] Failed to download or reload Expo update:', err);
        setIsOtaModalVisible(false);
      } finally {
        setIsDownloadingOta(false);
      }
    })();
  }, [isDownloadingOta]);

  const handleDismissOtaUpdate = useCallback(() => {
    if (isDownloadingOta) return;
    hasDismissedOtaRef.current = true;
    setIsOtaModalVisible(false);
  }, [isDownloadingOta]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const SplashScreen = require('expo-splash-screen');
        SplashScreen?.hideAsync?.().catch(() => {});
      } catch {}
    }

    const cleanupOta = OtaUpdateService.initialize();
    const otaDiag = OtaUpdateService.getDebugDiagnostics();
    console.log(
      `[OTA] Boot diagnostics: enabled=${otaDiag.isEnabled} channel=${otaDiag.channel} runtime=${otaDiag.runtimeVersion} updateId=${otaDiag.updateId} embedded=${otaDiag.isEmbeddedLaunch} app=${otaDiag.appVersion}(${otaDiag.nativeBuildVersion})`
    );

    const checkAndPromptExpoUpdate = async () => {
      if (
        __DEV__ ||
        Platform.OS === 'web' ||
        isCheckingOtaRef.current ||
        isOtaModalVisibleRef.current ||
        hasDismissedOtaRef.current
      ) {
        return;
      }
      isCheckingOtaRef.current = true;
      try {
        const Updates = getSafeExpoUpdates();
        if (!Updates?.isEnabled) {
          console.log('[OTA] Updates.isEnabled is false; skipping checkForUpdateAsync.');
          return;
        }
        const check = await Updates.checkForUpdateAsync();
        console.log(
          `[OTA] checkForUpdateAsync result: isAvailable=${check.isAvailable} channel=${Updates.channel ?? 'none'} runtime=${Updates.runtimeVersion ?? 'none'} updateId=${Updates.updateId ?? 'embedded'}`
        );
        if (check.isAvailable && !isOtaModalVisibleRef.current) {
          setIsOtaModalVisible(true);
        }
      } catch (err) {
        console.warn('[OTA] Failed to check for Expo update:', err);
      } finally {
        isCheckingOtaRef.current = false;
      }
    };

    void checkAndPromptExpoUpdate();

    if (Platform.OS === 'android') {
      void checkForApkUpdate();
    }
    const cleanupAuth = useAuthStore.getState().initializeAuthListener();
    const isConfirmPage =
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      isWebAuthConfirmPath(window.location?.pathname);
    if (!isConfirmPage) {
      useAuthStore.getState().refreshSessionSilently().catch(() => {});
    }

    const triggerForegroundSync = () => {
      useThemeStore.getState().syncSystemColorScheme(Appearance?.getColorScheme?.());
      const onConfirmRoute =
        Platform.OS === 'web' &&
        typeof window !== 'undefined' &&
        isWebAuthConfirmPath(window.location?.pathname);
      if (onConfirmRoute) {
        return;
      }
      useAuthStore.getState().refreshSessionSilently().catch(() => {});
      const authState = useAuthStore.getState();
      if (authState.isAuthenticated && authState.user?.id) {
        void AccountSyncService.syncAllFromCloud();
      }
      void checkAndPromptExpoUpdate();
    };

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        triggerForegroundSync();
      }
    });

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        triggerForegroundSync();
      }
    };
    const handleWebFocusOrOnline = () => {
      triggerForegroundSync();
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
      window.addEventListener('focus', handleWebFocusOrOnline);
      window.addEventListener('online', handleWebFocusOrOnline);
    }

    return () => {
      cleanupOta();
      cleanupAuth();
      appStateSub.remove();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
        window.removeEventListener('focus', handleWebFocusOrOnline);
        window.removeEventListener('online', handleWebFocusOrOnline);
      }
      revealAnimRef.current?.stop();
      contentScale.stopAnimation();
      contentScale.removeAllListeners();
    };
  }, [contentScale]);

  useEffect(() => {
    if (Platform.OS === 'web' || !isAuthenticated || !user?.id || !paymentRemindersEnabled) {
      return;
    }
    const timer = setTimeout(() => {
      try {
        configureNotificationHandler();
        void registerForPaymentReminderNotifications(user.id).catch((err) => {
          console.warn('[Notifications] Deferred registration error:', err);
        });
      } catch (err) {
        console.warn('[Notifications] Deferred setup error:', err);
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [isAuthenticated, user?.id, paymentRemindersEnabled]);

  const handleRevealStart = useCallback(() => {
    revealAnimRef.current?.stop();
    const anim = Animated.timing(contentScale, {
      toValue: 1.0,
      duration: 800,
      easing: Easing.bezier(0.16, 1, 0.3, 1),
      useNativeDriver: Platform.OS !== 'web',
    });
    revealAnimRef.current = anim;
    anim.start();
  }, [contentScale]);

  const handleSplashFinish = useCallback(() => {
    revealAnimRef.current?.stop();
    contentScale.stopAnimation();
    contentScale.setValue(1.0);
    setIsSplashVisible(false);
  }, [contentScale]);

  return (
    <SafeAreaProvider>
      <View style={[styles.root, { backgroundColor: colors.background }]}>
        <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
        <Animated.View
          style={[
            styles.contentLayer,
            { backgroundColor: colors.background },
            isSplashVisible && {
              transform: [{ scale: contentScale }],
            },
          ]}
          pointerEvents={isSplashVisible ? 'none' : 'auto'}
          accessibilityElementsHidden={isSplashVisible}
          importantForAccessibility={isSplashVisible ? 'no-hide-descendants' : 'auto'}
        >
          <IosPwaInstallBanner />
          <RootNavigator />
        </Animated.View>
        <CustomAlertModal />
        <OtaUpdateModal
          visible={isOtaModalVisible}
          isDownloading={isDownloadingOta}
          onApprove={handleApproveOtaUpdate}
          onDismiss={handleDismissOtaUpdate}
        />
        {isSplashVisible && (
          <OpeningSplashScreen
            onFinish={handleSplashFinish}
            onRevealStart={handleRevealStart}
          />
        )}
        <ChristmasSnowOverlay />
      </View>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    overflow: 'hidden',
  },
  contentLayer: {
    flex: 1,
  },
});

import { useEffect, useState, useRef, useCallback } from 'react';
import { StyleSheet, View, Animated, Platform, Easing, AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useThemeStore } from './store/useThemeStore';
import { useAuthStore } from './store/useAuthStore';
import { OtaUpdateService } from './services/updates/OtaUpdateService';
import { RootNavigator } from './navigation/RootNavigator';
import { CustomAlertModal } from './components/common/CustomAlertModal';
import { OpeningSplashScreen } from './components/common/OpeningSplashScreen';
import { checkForApkUpdate } from './utils/apkUpdater';

const LEGAL_DIRECT_PATHS = ['/privacy', '/terms', '/cookies', '/refunds', '/legal', '/contact'];

export default function App() {
  const { mode, colors } = useThemeStore();
  const pathname = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location?.pathname || '' : '';
  const isDirectWebEntry =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    Boolean(
      window.location?.search?.includes('bill=') ||
        window.location?.search?.includes('claim=') ||
        window.location?.search?.includes('split=') ||
        pathname.includes('/pay/') ||
        pathname.includes('/bill/') ||
        LEGAL_DIRECT_PATHS.some((p) => pathname === p || pathname === `${p}/`)
    );

  const [isSplashVisible, setIsSplashVisible] = useState(!isDirectWebEntry);

  // Home dashboard spatial depth scale (0.96 -> 1.0 during reveal phase)
  const contentScale = useRef(new Animated.Value(isDirectWebEntry ? 1.0 : 0.96)).current;
  const revealAnimRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    document.documentElement.style.colorScheme = mode;
    document.documentElement.style.backgroundColor = colors.background;
    document.body.style.backgroundColor = colors.background;
    const themeMetas = document.querySelectorAll('meta[name="theme-color"]');
    if (themeMetas.length > 0) {
      themeMetas.forEach((meta) => {
        meta.setAttribute('content', colors.background);
      });
    } else {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'theme-color');
      meta.setAttribute('content', colors.background);
      document.head.appendChild(meta);
    }
  }, [mode, colors.background]);

  useEffect(() => {
    const cleanupOta = OtaUpdateService.initialize();
    if (Platform.OS === 'android') {
      void checkForApkUpdate();
    }
    const cleanupAuth = useAuthStore.getState().initializeAuthListener();
    useAuthStore.getState().refreshSessionSilently().catch(() => {});

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        useAuthStore.getState().refreshSessionSilently().catch(() => {});
      }
    });

    return () => {
      cleanupOta();
      cleanupAuth();
      appStateSub.remove();
      revealAnimRef.current?.stop();
      contentScale.stopAnimation();
      contentScale.removeAllListeners();
    };
  }, [contentScale]);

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
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <Animated.View
        style={[
          styles.contentLayer,
          isSplashVisible && {
            transform: [{ scale: contentScale }],
          },
        ]}
        pointerEvents={isSplashVisible ? 'none' : 'auto'}
        accessibilityElementsHidden={isSplashVisible}
        importantForAccessibility={isSplashVisible ? 'no-hide-descendants' : 'auto'}
      >
        <RootNavigator />
      </Animated.View>
      <CustomAlertModal />
      {isSplashVisible && (
        <OpeningSplashScreen
          onFinish={handleSplashFinish}
          onRevealStart={handleRevealStart}
        />
      )}
    </View>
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

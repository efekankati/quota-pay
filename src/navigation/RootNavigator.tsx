import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, StyleSheet, BackHandler, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { BillSyncService } from '../services/sync/BillSyncService';
import { subscribeToNotificationResponses } from '../services/notifications';
import { OnboardingScreen } from '../screens/OnboardingScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { QuotasScreen } from '../screens/QuotasScreen';
import { ScannerScreen } from '../screens/ScannerScreen';
import { ItemizerScreen } from '../screens/ItemizerScreen';
import { SplitPaymentScreen } from '../screens/SplitPaymentScreen';
import { SessionSummaryScreen } from '../screens/SessionSummaryScreen';
import { ProfileScreen } from '../screens/ProfileScreen';
import { GuestClaimScreen } from '../screens/GuestClaimScreen';
import { BillVerificationScreen } from '../screens/BillVerificationScreen';
import { AuthScreen } from '../screens/AuthScreen';
import { WebLandingScreen } from '../screens/WebLandingScreen';
import { ManualBillBuilderScreen } from '../screens/ManualBillBuilderScreen';
import { LegalPageScreen } from '../screens/LegalPageScreen';
import { OneUIBottomNav, MainTabType } from '../components/common/OneUIBottomNav';
import { CookieConsentBanner, LegalPageTarget } from '../components/common/CookieConsentBanner';

export type LegalScreenType =
  | 'legal_privacy'
  | 'legal_terms'
  | 'legal_cookies'
  | 'legal_refunds'
  | 'legal_notice';

export type ScreenType =
  | 'onboarding'
  | 'home'
  | 'quotas'
  | 'scanner'
  | 'verification'
  | 'itemizer'
  | 'payment'
  | 'summary'
  | 'profile'
  | 'guest_claim'
  | 'web_landing'
  | 'auth'
  | 'manual_builder'
  | LegalScreenType;

const LEGAL_SCREEN_TO_PAGE: Record<LegalScreenType, LegalPageTarget> = {
  legal_privacy: 'privacy',
  legal_terms: 'terms',
  legal_cookies: 'cookies',
  legal_refunds: 'refunds',
  legal_notice: 'legal',
};

const PAGE_TO_LEGAL_SCREEN: Record<LegalPageTarget, LegalScreenType> = {
  privacy: 'legal_privacy',
  terms: 'legal_terms',
  cookies: 'legal_cookies',
  refunds: 'legal_refunds',
  legal: 'legal_notice',
};

const LEGAL_SCREEN_PATHS: Record<LegalScreenType, string> = {
  legal_privacy: '/privacy',
  legal_terms: '/terms',
  legal_cookies: '/cookies',
  legal_refunds: '/refunds',
  legal_notice: '/legal',
};

const parseLegalPath = (pathname?: string): LegalScreenType | null => {
  if (!pathname) return null;
  const clean = pathname.replace(/\/+$/, '').toLowerCase() || '/';
  if (clean === '/privacy') return 'legal_privacy';
  if (clean === '/terms') return 'legal_terms';
  if (clean === '/cookies') return 'legal_cookies';
  if (clean === '/refunds') return 'legal_refunds';
  if (clean === '/legal' || clean === '/contact') return 'legal_notice';
  return null;
};

const isLegalScreen = (screen: ScreenType): screen is LegalScreenType =>
  screen in LEGAL_SCREEN_TO_PAGE;

const getUnauthenticatedEntryScreen = (): ScreenType =>
  Platform.OS === 'web' ? 'web_landing' : 'auth';

const isWebLoginPath = (pathname?: string): boolean =>
  Boolean(pathname && pathname.replace(/\/+$/, '').toLowerCase() === '/login');

export const RootNavigator: React.FC = () => {
  const { isAuthenticated } = useAuthStore();
  const { setActiveBill, bills, upsertBill, ensureBillExists } = useBillStore();

  // Check if launched directly with a bill URL on web
  const initialUrlInfo = useMemo(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.href) {
      return DeepLinkService.parseBillUrl(window.location.href);
    }
    return null;
  }, []);

  useEffect(() => {
    if (!initialUrlInfo) return;
    if (initialUrlInfo.lang) {
      useLanguageStore.getState().setLanguage(initialUrlInfo.lang);
    } else if (initialUrlInfo.isGuest || initialUrlInfo.billId || initialUrlInfo.claimId) {
      useLanguageStore.getState().syncWithSystemLanguage();
    }
    if (initialUrlInfo.billData) {
      const existing = useBillStore
        .getState()
        .bills.find((b) => b.id === (initialUrlInfo.billId || initialUrlInfo.billData?.id));
      if (!existing) {
        useBillStore.getState().upsertBill(initialUrlInfo.billData);
      }
    }
  }, [initialUrlInfo]);

  const savedGuestTabSession = useMemo(
    () => DeepLinkService.getGuestTabSession(initialUrlInfo?.billId),
    [initialUrlInfo?.billId]
  );

  const [isGuestSession, setIsGuestSession] = useState<boolean>(() =>
    Boolean(initialUrlInfo?.isGuest)
  );

  const [currentScreen, setCurrentScreen] = useState<ScreenType>(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const legalRoute = parseLegalPath(window.location?.pathname);
      if (legalRoute) return legalRoute;
    }
    if (initialUrlInfo?.billId || initialUrlInfo?.claimId) {
      if (initialUrlInfo.isGuest || initialUrlInfo.claimId) {
        const persistedScreen = savedGuestTabSession.screen;
        if (
          persistedScreen === 'summary' ||
          persistedScreen === 'payment' ||
          persistedScreen === 'guest_claim'
        ) {
          return persistedScreen;
        }
        return 'guest_claim';
      }
      return 'summary';
    }
    if (!isAuthenticated && Platform.OS === 'web' && typeof window !== 'undefined') {
      if (isWebLoginPath(window.location?.pathname)) {
        return 'auth';
      }
      return 'web_landing';
    }
    return isAuthenticated ? 'home' : 'auth';
  });

  const [history, setHistory] = useState<ScreenType[]>([]);

  // Reactive session guard: keep unauthenticated organizers on WebLandingScreen/AuthScreen
  // (unless on a shared guest bill link or legal page) and transition cleanly to HomeScreen when authenticated.
  useEffect(() => {
    if (isGuestSession || isLegalScreen(currentScreen)) return;
    if (
      !isAuthenticated &&
      currentScreen !== 'auth' &&
      currentScreen !== 'web_landing' &&
      currentScreen !== 'onboarding'
    ) {
      setHistory([]);
      setCurrentScreen(getUnauthenticatedEntryScreen());
    } else if (
      isAuthenticated &&
      (currentScreen === 'auth' || currentScreen === 'web_landing') &&
      history.length === 0
    ) {
      if (Platform.OS === 'web' && typeof window !== 'undefined' && isWebLoginPath(window.location?.pathname)) {
        window.history.replaceState(null, '', '/');
      }
      setCurrentScreen('home');
    }
  }, [isAuthenticated, isGuestSession, currentScreen, history.length]);
  const [activeBillId, setActiveBillId] = useState<string>(
    initialUrlInfo?.billId || bills[0]?.id || ''
  );
  const [activeParticipantId, setActiveParticipantId] = useState<string>(
    initialUrlInfo?.claimId || savedGuestTabSession.participantId || 'user_me'
  );
  const [openIbanTrigger, setOpenIbanTrigger] = useState(0);

  // Fetch deep-linked living bill from Supabase cloud on mount & subscribe with strict cleanup
  useEffect(() => {
    const targetBillId = initialUrlInfo?.billId || activeBillId;
    let isMounted = true;

    if (targetBillId) {
      BillSyncService.fetchBillFromCloud(targetBillId)
        .then((cloudBill) => {
          if (cloudBill && isMounted) {
            useBillStore.getState().upsertBill(cloudBill);
          }
        })
        .catch(() => { });
    } else if (initialUrlInfo?.claimId) {
      BillSyncService.fetchBillBySplitId(initialUrlInfo.claimId)
        .then(({ bill, participantId }) => {
          if (bill && isMounted) {
            useBillStore.getState().upsertBill(bill);
            setActiveBillId(bill.id);
            if (participantId) {
              setActiveParticipantId(participantId);
            }
          }
        })
        .catch(() => { });
    }

    const unsubscribeRealtime = BillSyncService.subscribeToBillUpdates((cloudBill) => {
      if (!isMounted || !cloudBill || !cloudBill.id) return;
      const existing = useBillStore.getState().bills.find((b) => b.id === cloudBill.id);
      if (!existing) {
        useBillStore.getState().upsertBill(cloudBill);
        return;
      }
      if (
        existing.items &&
        existing.items.length > 0 &&
        (!cloudBill.items || cloudBill.items.length === 0)
      ) {
        return;
      }
      useBillStore.getState().upsertBill(cloudBill);
    });

    return () => {
      isMounted = false;
      unsubscribeRealtime();
    };
  }, [initialUrlInfo?.billId, initialUrlInfo?.claimId, activeBillId]);

  // Push navigation
  const navigateTo = useCallback((screen: ScreenType) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      if (isLegalScreen(screen)) {
        const targetPath = LEGAL_SCREEN_PATHS[screen];
        if (window.location?.pathname !== targetPath) {
          window.history.pushState(null, '', targetPath);
        }
      } else if (screen === 'auth') {
        if (!isWebLoginPath(window.location?.pathname)) {
          window.history.pushState(null, '', '/login');
        }
      } else if (
        parseLegalPath(window.location?.pathname) ||
        isWebLoginPath(window.location?.pathname)
      ) {
        window.history.pushState(null, '', '/');
      }
    }
    setCurrentScreen((prev) => {
      setHistory((hist) => [...hist, prev]);
      return screen;
    });
  }, []);

  const openIbanSetup = useCallback(() => {
    setOpenIbanTrigger((n) => n + 1);
    navigateTo('profile');
  }, [navigateTo]);

  const openLegalPage = useCallback(
    (page: LegalPageTarget) => {
      const targetScreen = PAGE_TO_LEGAL_SCREEN[page];
      if (currentScreen === targetScreen) {
        return;
      }
      if (isLegalScreen(currentScreen)) {
        if (Platform.OS === 'web' && typeof window !== 'undefined') {
          const targetPath = LEGAL_SCREEN_PATHS[targetScreen];
          if (window.location?.pathname !== targetPath) {
            window.history.replaceState(null, '', targetPath);
          }
        }
        setCurrentScreen(targetScreen);
        return;
      }
      navigateTo(targetScreen);
    },
    [currentScreen, navigateTo]
  );

  // Sync browser back/forward on legal paths
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const handlePopState = () => {
      const legalRoute = parseLegalPath(window.location?.pathname);
      if (legalRoute) {
        setCurrentScreen(legalRoute);
      } else if (!isAuthenticated && isWebLoginPath(window.location?.pathname)) {
        setCurrentScreen('auth');
      } else if (isLegalScreen(currentScreen) || currentScreen === 'auth') {
        setCurrentScreen(
          isGuestSession
            ? 'guest_claim'
            : isAuthenticated
              ? 'home'
              : getUnauthenticatedEntryScreen()
        );
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentScreen, isAuthenticated, isGuestSession]);

  // Pop navigation / Back action
  const goBack = useCallback(() => {
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      (parseLegalPath(window.location?.pathname) || isWebLoginPath(window.location?.pathname))
    ) {
      window.history.replaceState(null, '', '/');
    }
    setHistory((prev) => {
      if (prev.length > 0) {
        const nextHistory = [...prev];
        const lastScreen = nextHistory.pop()!;
        setCurrentScreen(lastScreen);
        return nextHistory;
      }
      setCurrentScreen(
        isGuestSession ? 'guest_claim' : isAuthenticated ? 'home' : getUnauthenticatedEntryScreen()
      );
      return [];
    });
  }, [isGuestSession, isAuthenticated]);

  // Direct Home navigation (clears traveled wizard history)
  const goToHome = useCallback(() => {
    setHistory([]);
    if (Platform.OS === 'web' && isGuestSession) {
      setCurrentScreen('guest_claim');
    } else {
      setCurrentScreen(isAuthenticated ? 'home' : getUnauthenticatedEntryScreen());
    }
  }, [isGuestSession, isAuthenticated]);

  // Samsung One UI Bottom Navigation tab changer
  const handleTabChange = useCallback(
    (tab: MainTabType) => {
      if (tab === 'home') {
        goToHome();
      } else if (tab === 'quotas') {
        setHistory((hist) => (currentScreen !== 'home' ? [...hist, currentScreen] : ['home']));
        setCurrentScreen('quotas');
      } else if (tab === 'profile') {
        setHistory((hist) => (currentScreen !== 'home' ? [...hist, currentScreen] : ['home']));
        setCurrentScreen('profile');
      }
    },
    [currentScreen, goToHome]
  );

  // Is bottom navigation active
  const isBottomNavVisible =
    currentScreen === 'home' || currentScreen === 'quotas' || currentScreen === 'profile';

  const activeTab: MainTabType =
    currentScreen === 'quotas' ? 'quotas' : currentScreen === 'profile' ? 'profile' : 'home';

  // Phone hardware back button handling
  useEffect(() => {
    const handleHardwareBackPress = () => {
      if (currentScreen === 'auth' && !isAuthenticated) {
        return false;
      }
      if (currentScreen !== 'home') {
        if (
          currentScreen === 'scanner' ||
          currentScreen === 'verification' ||
          currentScreen === 'itemizer' ||
          currentScreen === 'manual_builder' ||
          currentScreen === 'summary' ||
          currentScreen === 'quotas' ||
          currentScreen === 'profile'
        ) {
          goToHome();
        } else {
          goBack();
        }
        return true;
      }
      return false;
    };

    const backHandlerSubscription = BackHandler.addEventListener(
      'hardwareBackPress',
      handleHardwareBackPress
    );

    return () => backHandlerSubscription.remove();
  }, [currentScreen, isAuthenticated, goBack, goToHome]);

  // Universal Links & Deep Link Ingestion (runs once on mount)
  useEffect(() => {
    const handleUrl = (event: { url: string }) => {
      if (DeepLinkService.isAuthCallbackUrl(event.url)) {
        useAuthStore.getState().completeOAuthFromUrl(event.url).catch(() => { });
        return;
      }
      const { billId, claimId, isGuest, billData, lang } = DeepLinkService.parseBillUrl(event.url);
      if (lang) {
        useLanguageStore.getState().setLanguage(lang);
      }
      const targetId = billId || billData?.id;
      if (billData) {
        const existing = useBillStore.getState().bills.find((b) => b.id === targetId);
        if (!existing) {
          upsertBill(billData);
        }
      }
      if (targetId) {
        BillSyncService.fetchBillFromCloud(targetId)
          .then((cloudBill) => {
            if (cloudBill) {
              upsertBill(cloudBill);
            }
          })
          .catch(() => { });
      }
      if (billId) {
        if (!billData && !isGuest && !claimId) {
          ensureBillExists(billId);
        }
        setActiveBillId(billId);
        setActiveBill(billId);
        if (claimId) {
          setIsGuestSession(true);
          setActiveParticipantId(claimId);
          setCurrentScreen('payment');
        } else if (isGuest) {
          setIsGuestSession(true);
          setCurrentScreen('guest_claim');
        } else {
          setCurrentScreen('itemizer');
        }
      }
    };

    if (Platform.OS !== 'web') {
      Linking.getInitialURL().then((url) => {
        if (url) handleUrl({ url });
      });
    }

    const subscription = Linking.addEventListener('url', handleUrl);
    const unsubscribeNotifications = subscribeToNotificationResponses((targetUrl) => {
      handleUrl({ url: targetUrl });
    });

    return () => {
      subscription.remove();
      unsubscribeNotifications();
    };
  }, [setActiveBill, upsertBill, ensureBillExists]);

  return (
    <View style={styles.container}>
      <View
        {...(Platform.OS === 'web' ? ({ role: 'main' } as any) : {})}
        style={[
          styles.screenContent,
          Platform.OS === 'web' &&
          isBottomNavVisible &&
          ({
            paddingBottom: 'calc(62px + max(10px, env(safe-area-inset-bottom) * 0.6))',
          } as any),
        ]}
      >
        {currentScreen === 'onboarding' && (
          <OnboardingScreen onComplete={() => setCurrentScreen('home')} />
        )}

        {currentScreen === 'home' && (
          <HomeScreen
            onOpenScanner={() => navigateTo('scanner')}
            onOpenBillDetails={(id) => {
              setActiveBillId(id);
              navigateTo('summary');
            }}
            onOpenItemizer={(id) => {
              setActiveBillId(id);
              navigateTo('itemizer');
            }}
            onOpenManualBuilder={(id) => {
              setActiveBillId(id);
              navigateTo('manual_builder');
            }}
            onOpenVerification={(id) => {
              setActiveBillId(id);
              navigateTo('verification');
            }}
            onOpenSettings={() => navigateTo('profile')}
            onOpenQuotas={() => navigateTo('quotas')}
            onOpenLegal={openLegalPage}
            onOpenIbanSetup={openIbanSetup}
          />
        )}

        {currentScreen === 'quotas' && (
          <QuotasScreen
            onOpenBillDetails={(id) => {
              setActiveBillId(id);
              navigateTo('summary');
            }}
            onOpenScanner={() => navigateTo('scanner')}
            onOpenItemizer={(id) => {
              setActiveBillId(id);
              navigateTo('itemizer');
            }}
            onOpenManualBuilder={(id) => {
              setActiveBillId(id);
              navigateTo('manual_builder');
            }}
            onOpenVerification={(id) => {
              setActiveBillId(id);
              navigateTo('verification');
            }}
            onOpenSettings={() => navigateTo('profile')}
            onOpenIbanSetup={openIbanSetup}
          />
        )}

        {currentScreen === 'profile' && (
          <ProfileScreen
            onBack={goToHome}
            onOpenAuth={() => navigateTo('auth')}
            onOpenLegal={openLegalPage}
            onOpenBillDetails={(id) => {
              setActiveBillId(id);
              navigateTo('summary');
            }}
            openIbanTrigger={openIbanTrigger}
          />
        )}

        {currentScreen === 'scanner' && (
          <ScannerScreen
            onBack={goToHome}
            onProceedToItemizer={(newBillId) => {
              setActiveBillId(newBillId);
              setHistory(['home']);
              setCurrentScreen('itemizer');
            }}
            onProceedToVerification={(newBillId) => {
              setActiveBillId(newBillId);
              setHistory(['home']);
              setCurrentScreen('verification');
            }}
          />
        )}

        {currentScreen === 'verification' && (
          <BillVerificationScreen
            billId={activeBillId}
            onBack={goToHome}
            onAcceptAndProceedToItemizer={(newBillId) => {
              setActiveBillId(newBillId);
              setHistory(['home']);
              setCurrentScreen('itemizer');
            }}
          />
        )}

        {currentScreen === 'itemizer' && (
          <ItemizerScreen
            billId={activeBillId}
            onBack={goToHome}
            onProceedToPayment={(bId, pId) => {
              setActiveBillId(bId);
              setActiveParticipantId(pId);
              setActiveBill(bId);
              navigateTo('payment');
            }}
            onProceedToSummary={(bId) => {
              setActiveBillId(bId);
              setHistory(['home']);
              setCurrentScreen('summary');
            }}
            onOpenVerification={(bId) => {
              setActiveBillId(bId);
              navigateTo('verification');
            }}
          />
        )}

        {currentScreen === 'manual_builder' && (
          <ManualBillBuilderScreen
            billId={activeBillId}
            onBack={goToHome}
            onProceedToSummary={(bId) => {
              setActiveBillId(bId);
              setHistory(['home']);
              setCurrentScreen('summary');
            }}
          />
        )}

        {currentScreen === 'payment' && (
          <SplitPaymentScreen
            billId={activeBillId}
            participantId={activeParticipantId}
            isGuest={isGuestSession}
            onOpenLegal={openLegalPage}
            onBack={() => {
              if (isGuestSession) {
                DeepLinkService.saveGuestTabSession(activeBillId, {
                  participantId: activeParticipantId,
                  screen: 'guest_claim',
                });
              }
              goBack();
            }}
            onPaymentSuccess={() => {
              if (isGuestSession) {
                DeepLinkService.saveGuestTabSession(activeBillId, {
                  participantId: activeParticipantId,
                  screen: 'summary',
                });
              }
              setHistory([isGuestSession ? 'guest_claim' : 'home']);
              setCurrentScreen('summary');
            }}
          />
        )}

        {currentScreen === 'summary' && (
          <SessionSummaryScreen
            billId={activeBillId}
            isGuest={isGuestSession}
            onBack={goToHome}
            onItemizeAgain={(targetBillId) => {
              if (isGuestSession) {
                DeepLinkService.saveGuestTabSession(targetBillId || activeBillId, {
                  screen: 'guest_claim',
                });
                setHistory([]);
                setCurrentScreen('guest_claim');
                return;
              }
              const currentBill = bills.find((b) => b.id === (targetBillId || activeBillId));
              const isManualBill =
                Boolean(currentBill?.isManual) ||
                (!currentBill?.items || currentBill.items.length === 0);

              setHistory(['home']);
              if (isManualBill) {
                setCurrentScreen('manual_builder');
              } else {
                setCurrentScreen('itemizer');
              }
            }}
          />
        )}

        {currentScreen === 'guest_claim' && (
          <GuestClaimScreen
            billId={activeBillId}
            initialParticipantId={activeParticipantId}
            onOpenLegal={openLegalPage}
            onProceedToPayment={(bId, pId) => {
              setActiveBillId(bId);
              setActiveParticipantId(pId);
              setActiveBill(bId);
              DeepLinkService.saveGuestTabSession(bId, {
                participantId: pId,
                screen: 'payment',
              });
              navigateTo('payment');
            }}
            onOpenSummary={(bId, pId) => {
              setActiveBillId(bId);
              if (pId) setActiveParticipantId(pId);
              DeepLinkService.saveGuestTabSession(bId, {
                ...(pId ? { participantId: pId } : {}),
                screen: 'summary',
              });
              setHistory([]);
              setCurrentScreen('summary');
            }}
            onBackToApp={
              Platform.OS !== 'web' && isAuthenticated
                ? () => navigateTo('home')
                : undefined
            }
          />
        )}

        {currentScreen === 'web_landing' && (
          <WebLandingScreen
            onSignIn={() => navigateTo('auth')}
            onOpenLegal={openLegalPage}
          />
        )}

        {currentScreen === 'auth' && (
          <AuthScreen
            canGoBack={Platform.OS === 'web' || (isAuthenticated && history.length > 0)}
            onBack={goBack}
            onOpenLegal={openLegalPage}
            onSuccess={() => {
              setHistory([]);
              setCurrentScreen('home');
            }}
          />
        )}

        {isLegalScreen(currentScreen) && (
          <LegalPageScreen
            page={LEGAL_SCREEN_TO_PAGE[currentScreen]}
            onBack={goBack}
            onSelectPage={openLegalPage}
          />
        )}
      </View>

      {/* Samsung One UI Bottom Navigation Bar */}
      {isBottomNavVisible && (
        <OneUIBottomNav
          activeTab={activeTab}
          onTabChange={handleTabChange}
        />
      )}

      {/* GDPR / Garante Privacy Cookie & Storage Banner */}
      <CookieConsentBanner onOpenLegal={openLegalPage} />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  screenContent: {
    flex: 1,
  },
});

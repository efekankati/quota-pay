import { resolveViewer, invitationRoute, ViewerScope } from '../services/sync/billViewer';
import { monitorInvitation } from '../services/sync/invitationMonitor';
import { formatCurrency } from '../utils/formatCurrency';
import { calculateBillAllocation } from '../utils/settlementIntegrity';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AppState, View, StyleSheet, BackHandler, Platform, ActivityIndicator, Text, Pressable } from 'react-native';
import * as Linking from 'expo-linking';
import { useBillStore } from '../store/useBillStore';
import {
  useAuthStore,
  hasWebOAuthCallbackParams,
  isWebAuthConfirmPath,
  setWebPostLoginPath,
} from '../store/useAuthStore';
import { useThemeStore } from '../store/useThemeStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { DeepLinkService } from '../services/deepLink/DeepLinkService';
import { BillSyncService, isBillOwnedByUser } from '../services/sync/BillSyncService';
import { isBillHost } from '../utils/settlementIntegrity';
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
import { AuthScreen } from '../screens/AuthScreen';
import { EmailConfirmScreen } from '../screens/EmailConfirmScreen';
import { WebLandingScreen } from '../screens/WebLandingScreen';
import { ManualBillBuilderScreen } from '../screens/ManualBillBuilderScreen';
import { LegalPageScreen } from '../screens/LegalPageScreen';
import { OneUIBottomNav, MainTabType } from '../components/common/OneUIBottomNav';
import { DesktopSidebarNav } from '../components/common/DesktopSidebarNav';
import { FloatingActionMenu, HOME_FAB_CLEARANCE } from '../components/home/FloatingActionMenu';
import { QuotaLogo } from '../components/common/QuotaLogo';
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
  | 'auth_confirm'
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

const isWebLoginPath = (pathname?: string): boolean => {
  if (!pathname) return false;
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  return clean === '/login' || clean === '/signin';
};

const parseInternalWebPath = (
  pathname?: string
): Extract<
  ScreenType,
  'home' | 'quotas' | 'scanner' | 'manual_builder' | 'verification' | 'itemizer' | 'summary' | 'profile'
> | null => {
  if (!pathname) return null;
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (clean === '/profile' || clean === '/settings') return 'profile';
  if (clean === '/quotas' || clean === '/bills') return 'quotas';
  if (clean === '/scan') return 'scanner';
  if (clean === '/new-bill') return 'manual_builder';
  if (clean === '/verify-bill') return 'itemizer';
  if (clean === '/itemizer') return 'itemizer';
  if (clean === '/bill' || clean.startsWith('/bill/')) return 'summary';
  if (clean === '/home' || clean === '/dashboard' || clean === '/app') return 'home';
  return null;
};

const parseBillIdFromPath = (pathname?: string): string | null => {
  if (!pathname) return null;
  const match = pathname.match(/^\/bill\/([^/?#]+)/i);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
};

const SCREEN_TO_WEB_PATH: Partial<Record<ScreenType, string>> = {
  home: '/home',
  quotas: '/quotas',
  scanner: '/scan',
  manual_builder: '/new-bill',
  verification: '/itemizer',
  itemizer: '/itemizer',
  summary: '/bill',
  profile: '/profile',
  auth: '/login',
  web_landing: '/',
};

const SCREEN_TO_WEB_TITLE: Partial<Record<ScreenType, string>> = {
  web_landing: 'QuotaPay — Split Restaurant Bills & Grocery Receipts in Seconds',
  auth: 'QuotaPay — Sign In or Register',
  auth_confirm: 'QuotaPay — Confirm Email Address',
  home: 'QuotaPay — Home',
  quotas: 'QuotaPay — All Bills (Quotas)',
  scanner: 'QuotaPay — Receipt Scanner',
  manual_builder: 'QuotaPay — New Bill',
  verification: 'QuotaPay — Assign Items',
  itemizer: 'QuotaPay — Assign Items',
  summary: 'QuotaPay — Receipt Summary',
  profile: 'QuotaPay — Profile & Settings',
};

export const RootNavigator: React.FC = () => {
  const { isAuthenticated, isResolvingSession, user } = useAuthStore();
  const { colors } = useThemeStore();
  const t = useLanguageStore(s => s.t);
  const { isWideWeb, isDesktopWeb } = useResponsiveLayout();
  const { setActiveBill, bills, pendingWrites, syncConflicts, retryBill } = useBillStore();
  const wasAuthenticatedRef = useRef<boolean>(isAuthenticated);
  const linkSequence = useRef(0);
  const pendingDeepLinkUrlRef = useRef<string | null>(null);
  const isResolvingSessionRef = useRef<boolean>(isResolvingSession);
  isResolvingSessionRef.current = isResolvingSession;
  const intendedPostLoginScreenRef = useRef<ScreenType>(
    Platform.OS === 'web' ? 'profile' : 'home'
  );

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
  }, [initialUrlInfo]);

  const savedGuestTabSession = useMemo(
    () => DeepLinkService.getGuestTabSession(initialUrlInfo?.billId),
    [initialUrlInfo?.billId]
  );

  const [isGuestSession, setIsGuestSession] = useState<boolean>(() =>
    Boolean(initialUrlInfo?.isGuest)
  );

  const [authConfirmParams, setAuthConfirmParams] = useState<{
    tokenHash: string | null;
    type: string | null;
    confirmed: boolean;
    pendingEmail?: string | null;
  }>(() => {
    if (
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      isWebAuthConfirmPath(window.location?.pathname)
    ) {
      return DeepLinkService.parseAuthConfirmUrl(window.location.href);
    }
    return { tokenHash: null, type: 'email', confirmed: false };
  });

  const [currentScreen, setCurrentScreen] = useState<ScreenType>(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const pathname = window.location?.pathname;
      const href = window.location?.href;
      if (isWebAuthConfirmPath(pathname)) {
        return 'auth_confirm';
      }
      const legalRoute = parseLegalPath(pathname);
      if (legalRoute) return legalRoute;

      const requestedInternal = parseInternalWebPath(pathname);
      if (requestedInternal) {
        intendedPostLoginScreenRef.current = requestedInternal;
      }

      if (hasWebOAuthCallbackParams(href, pathname)) {
        return 'profile';
      }
    }
    if (initialUrlInfo?.billId || initialUrlInfo?.claimId) {
      if (initialUrlInfo.isGuest || initialUrlInfo.claimId) {
        if (initialUrlInfo.claimId) return initialUrlInfo.billId ? 'payment' : 'guest_claim';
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
      const pathname = window.location?.pathname;
      const requestedInternal = parseInternalWebPath(pathname);
      if (isWebLoginPath(pathname) || requestedInternal) {
        if (requestedInternal) {
          setWebPostLoginPath(SCREEN_TO_WEB_PATH[requestedInternal] || '/profile');
          try {
            window.history?.replaceState?.(null, '', '/login');
          } catch {}
        } else {
          setWebPostLoginPath('/profile');
        }
        return 'auth';
      }
      return 'web_landing';
    }
    if (isAuthenticated && Platform.OS === 'web' && typeof window !== 'undefined') {
      const pathname = window.location?.pathname;
      const requestedInternal = parseInternalWebPath(pathname);
      if (requestedInternal) {
        return requestedInternal;
      }
      if (isWebLoginPath(pathname)) {
        try {
          window.history?.replaceState?.(null, '', '/profile');
        } catch {}
        return 'profile';
      }
    }
    return isAuthenticated ? 'home' : 'auth';
  });

  const [history, setHistory] = useState<ScreenType[]>([]);
  const currentScreenRef = useRef<ScreenType>(currentScreen);
  const historyRef = useRef<ScreenType[]>(history);
  currentScreenRef.current = currentScreen;
  historyRef.current = history;

  // Keep body overflow clean and document.title in sync with currentScreen on web
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    if (currentScreen === 'web_landing') {
      document.documentElement.style.overflowY = 'auto';
      document.documentElement.style.height = 'auto';
      document.body.style.overflowY = 'auto';
      document.body.style.height = 'auto';
    } else {
      document.documentElement.style.overflowY = 'hidden';
      document.documentElement.style.height = '100svh';
      document.body.style.overflowY = 'hidden';
      document.body.style.height = '100svh';
    }
    const nextTitle = SCREEN_TO_WEB_TITLE[currentScreen];
    if (nextTitle) {
      document.title = nextTitle;
    }
  }, [currentScreen]);

  // Reactive session guard: transition directly to /profile (or intended post-login route) on web
  // without ever flashing WebLandingScreen (/) while auth or redirect state resolves.
  useEffect(() => {
    if (
      isGuestSession ||
      isLegalScreen(currentScreen) ||
      currentScreen === 'auth_confirm' ||
      isResolvingSession
    ) {
      wasAuthenticatedRef.current = isAuthenticated;
      return;
    }

    const justSignedIn = !wasAuthenticatedRef.current && isAuthenticated;
    const justSignedOut = wasAuthenticatedRef.current && !isAuthenticated;
    wasAuthenticatedRef.current = isAuthenticated;

    if (
      !isAuthenticated &&
      currentScreen !== 'auth' &&
      currentScreen !== 'web_landing' &&
      currentScreen !== 'onboarding'
    ) {
      setHistory([]);
      if (Platform.OS === 'web' && justSignedOut) {
        intendedPostLoginScreenRef.current = 'profile';
        setWebPostLoginPath('/profile');
        try {
          window.history?.replaceState?.(null, '', '/login');
        } catch {}
        setCurrentScreen('auth');
      } else {
        setCurrentScreen(getUnauthenticatedEntryScreen());
      }
    } else if (
      isAuthenticated &&
      (currentScreen === 'web_landing' || (currentScreen === 'auth' && justSignedIn))
    ) {
      const targetScreen =
        Platform.OS === 'web'
          ? parseInternalWebPath(typeof window !== 'undefined' ? window.location?.pathname : undefined) ||
            intendedPostLoginScreenRef.current ||
            'profile'
          : 'home';

      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const targetPath = SCREEN_TO_WEB_PATH[targetScreen] || '/profile';
        if (window.location?.pathname !== targetPath) {
          try {
            window.history.replaceState(null, '', targetPath);
          } catch {}
        }
      }
      setHistory([]);
      setCurrentScreen(targetScreen);
    }
  }, [isAuthenticated, isResolvingSession, isGuestSession, currentScreen]);
  const [activeBillId, setActiveBillId] = useState<string>(
    initialUrlInfo?.claimId ? initialUrlInfo.billId || '' : initialUrlInfo?.billId ||
      (Platform.OS === 'web' && typeof window !== 'undefined'
        ? parseBillIdFromPath(window.location?.pathname)
        : null) ||
      ''
  );
  const [activeParticipantId, setActiveParticipantId] = useState('');
  const [verified, setVerified] = useState<ViewerScope | null>(null);
  const [openIbanTrigger, setOpenIbanTrigger] = useState(0);
  const [pendingHomeAction, setPendingHomeAction] = useState<'manual' | 'gallery' | null>(null);

  type Invitation = { id?: string; split?: string; seat?: string; host?: boolean };
  const [invitation, setInvitation] = useState<Invitation | null>(() => {
    if (initialUrlInfo?.billId) return {
      id: initialUrlInfo.billId, host: !initialUrlInfo.isGuest && !initialUrlInfo.claimId,
      seat: initialUrlInfo.claimId || (savedGuestTabSession.screen === 'payment'
        ? savedGuestTabSession.participantId || undefined : undefined),
    };
    if (initialUrlInfo?.claimId) return { split: initialUrlInfo.claimId };
    if (Platform.OS === 'web' && typeof window !== 'undefined' &&
        /[?&](bill|claim|split)=|\/(bill|pay|join)\//i.test(window.location.href)) return {};
    return null;
  });
  const [linkFailed, setLinkFailed] = useState(false);
  const [linkFailureReason, setLinkFailureReason] = useState<'unavailable' | 'expired' | null>(null);
  const requestInvitation = useCallback((target: Invitation | null) => {
    linkSequence.current++;
    setVerified(null);
    setActiveParticipantId('');
    setLinkFailed(false);
    setLinkFailureReason(null);
    setInvitation(target);
  }, []);

  useEffect(() => {
    if (isResolvingSession || !invitation) return;
    const sequence = linkSequence.current;
    let mounted = true;
    const account = user?.id ?? null;
    const current = () => mounted && linkSequence.current === sequence &&
      (useAuthStore.getState().user?.id ?? null) === account;
    const resolve = async () => {
      const match = invitation.split ? await BillSyncService.fetchBillBySplitId(invitation.split) : null;
      if (!current()) return;
      const id = match?.bill?.id || invitation.id;
      if (!id) return setLinkFailed(true);
      const result = match?.bill ? { kind: 'live' as const, bill: match.bill } :
        await BillSyncService.readInvitation(id, account);
      if (!current()) return;
      if (result.kind !== 'live') {
        if (result.kind !== 'retry') useBillStore.getState().retireInvitation(id);
        setLinkFailureReason(result.kind === 'expired' ? 'expired' : 'unavailable');
        return setLinkFailed(true);
      }
      const scope = { id, account, sequence };
      const viewer = resolveViewer(result.bill, scope, scope);
      const route = invitationRoute(viewer, result.bill, match?.participantId || invitation.seat);
      if (!route) return setLinkFailed(true);
      const bill = await useBillStore.getState().rejoinBill(id, { verifiedBill: result.bill, current });
      if (!current()) return;
      if (!bill) return setLinkFailed(true);
      setVerified(scope);
      setActiveBillId(id);
      setActiveParticipantId(viewer.role === 'guest' ? viewer.participantId : '');
      setIsGuestSession(viewer.role !== 'organizer');
      setHistory(route === 'payment' ? ['guest_claim'] : []);
      setCurrentScreen(route);
      setInvitation(null);
    };
    void resolve().catch(() => { if (current()) setLinkFailed(true); });
    return () => { mounted = false; };
  }, [invitation, isResolvingSession, user?.id]);

  useEffect(() => {
    if (isGuestSession || invitation) return;
    let isMounted = true;
    if (activeBillId && activeBillId !== initialUrlInfo?.billId) {
      BillSyncService.fetchBillFromCloud(activeBillId)
        .then((bill) => {
          if (isMounted && bill?.id === activeBillId && isBillOwnedByUser(bill, user?.id, user?.email)) useBillStore.getState().upsertBill(bill);
        })
        .catch(() => {});
    }

    const unsubscribeRealtime = BillSyncService.subscribeToBillUpdates((cloudBill) => {
      if (!isMounted || !cloudBill || !cloudBill.id) return;
      const existing = useBillStore.getState().bills.find((b) => b.id === cloudBill.id);
      if (!existing || cloudBill.id !== activeBillId || invitation) return;
      useBillStore.getState().upsertBill(cloudBill);
    });

    return () => {
      isMounted = false;
      unsubscribeRealtime();
    };
  }, [initialUrlInfo?.billId, activeBillId, isGuestSession, invitation, user?.id, user?.email]);

  // Push navigation (redirects any legacy 'verification' target directly to 'itemizer')
  const navigateTo = useCallback(
    (screen: ScreenType, billIdOverride?: string) => {
      const targetScreen: ScreenType = screen === 'verification' ? 'itemizer' : screen;
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (isLegalScreen(targetScreen)) {
          const targetPath = LEGAL_SCREEN_PATHS[targetScreen];
          if (window.location?.pathname !== targetPath) {
            window.history.pushState(null, '', targetPath);
          }
        } else if (targetScreen === 'auth') {
          setWebPostLoginPath('/profile');
          if (!isWebLoginPath(window.location?.pathname)) {
            window.history.pushState(null, '', '/login');
          }
        } else if (targetScreen === 'summary') {
          const idForPath = billIdOverride || activeBillId;
          const targetPath = idForPath ? `/bill/${encodeURIComponent(idForPath)}` : '/bill';
          if (window.location?.pathname !== targetPath) {
            window.history.pushState(null, '', targetPath);
          }
        } else if (SCREEN_TO_WEB_PATH[targetScreen]) {
          const targetPath = SCREEN_TO_WEB_PATH[targetScreen]!;
          if (window.location?.pathname !== targetPath) {
            window.history.pushState(null, '', targetPath);
          }
        } else if (
          parseLegalPath(window.location?.pathname) ||
          isWebLoginPath(window.location?.pathname)
        ) {
          window.history.pushState(null, '', '/home');
        }
      }
      const prev = currentScreenRef.current;
      const nextHistory = [...historyRef.current, prev];
      historyRef.current = nextHistory;
      currentScreenRef.current = targetScreen;
      setHistory(nextHistory);
      setCurrentScreen(targetScreen);
    },
    [activeBillId]
  );

  // Direct route to ItemizerScreen ("I already paid · share / claim my items"),
  // bypassing BillVerificationScreen for every receipt SPLIT action on web & mobile.
  const openItemizerDirectly = useCallback(
    (id: string, replaceHistoryWithHome = false) => {
      if (id) {
        setActiveBillId(id);
        setActiveBill(id);
      }
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        if (window.location?.pathname !== '/itemizer') {
          try {
            window.history.pushState(null, '', '/itemizer');
          } catch {}
        }
      }
      const prev = currentScreenRef.current;
      const nextHistory: ScreenType[] = replaceHistoryWithHome
        ? ['home']
        : prev !== 'itemizer'
          ? [...historyRef.current, prev]
          : historyRef.current;
      historyRef.current = nextHistory;
      currentScreenRef.current = 'itemizer';
      setHistory(nextHistory);
      setCurrentScreen('itemizer');
    },
    [setActiveBill]
  );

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

  // Sync browser back/forward on legal & app paths
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const handlePopState = () => {
      const pathname = window.location?.pathname;
      const legalRoute = parseLegalPath(pathname);
      const internalRoute = parseInternalWebPath(pathname);
      const link = DeepLinkService.parseBillUrl(window.location.href);
      if (link.billId || link.claimId) {
        const host = !link.isGuest && !link.claimId;
        setIsGuestSession(!host);
        setCurrentScreen(link.claimId ? 'payment' : host ? 'summary' : 'guest_claim');
        requestInvitation(link.billId
          ? { id: link.billId, host, seat: link.claimId || undefined }
          : { split: link.claimId! });
        return;
      }
      requestInvitation(/\/(bill|pay|join)\//i.test(pathname) ? {} : null);
      if (legalRoute) {
        setCurrentScreen(legalRoute);
      } else if (!isAuthenticated && isWebLoginPath(pathname)) {
        setCurrentScreen('auth');
      } else if (isAuthenticated && internalRoute) {
        setCurrentScreen(internalRoute);
      } else if (!isAuthenticated && internalRoute) {
        intendedPostLoginScreenRef.current = internalRoute;
        setWebPostLoginPath(SCREEN_TO_WEB_PATH[internalRoute] || '/profile');
        setCurrentScreen('auth');
      } else if (isLegalScreen(currentScreen) || currentScreen === 'auth') {
        setCurrentScreen(
          isGuestSession
            ? 'guest_claim'
            : isAuthenticated
              ? 'profile'
              : getUnauthenticatedEntryScreen()
        );
      } else if (isAuthenticated && (pathname === '/' || pathname === '')) {
        setCurrentScreen('home');
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [currentScreen, isAuthenticated, isGuestSession]);

  // Pop navigation / Back action
  const goBack = useCallback(() => {
    const prev = historyRef.current;
    let targetScreen: ScreenType;
    let nextHistory: ScreenType[] = [];
    if (prev.length > 0) {
      nextHistory = [...prev];
      targetScreen = nextHistory.pop()!;
    } else {
      targetScreen =
        isGuestSession && Platform.OS === 'web' && !isAuthenticated
          ? 'guest_claim'
          : isAuthenticated
            ? Platform.OS === 'web'
              ? 'profile'
              : 'home'
            : getUnauthenticatedEntryScreen();
    }
    if (!isAuthenticated && targetScreen !== 'web_landing' && targetScreen !== 'auth' && !isGuestSession) {
      targetScreen = getUnauthenticatedEntryScreen();
    }
    if (targetScreen !== 'guest_claim' && isGuestSession) {
      DeepLinkService.clearPendingDeepLink();
      pendingDeepLinkUrlRef.current = null;
      setIsGuestSession(false);
    }
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const targetPath = SCREEN_TO_WEB_PATH[targetScreen] || (targetScreen === 'web_landing' ? '/' : '/home');
      if (window.location?.pathname !== targetPath) {
        try {
          window.history.replaceState(null, '', targetPath);
        } catch {}
      }
    }
    historyRef.current = nextHistory;
    currentScreenRef.current = targetScreen;
    setHistory(nextHistory);
    setCurrentScreen(targetScreen);
  }, [isGuestSession, isAuthenticated]);

  // Direct Home navigation (clears traveled wizard history)
  const goToHome = useCallback(() => {
    setHistory([]);
    if (Platform.OS === 'web' && isGuestSession && !isAuthenticated) {
      setCurrentScreen('guest_claim');
    } else {
      if (isGuestSession) {
        DeepLinkService.clearPendingDeepLink();
        pendingDeepLinkUrlRef.current = null;
        setIsGuestSession(false);
      }
      const dest: ScreenType = isAuthenticated ? 'home' : getUnauthenticatedEntryScreen();
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const targetPath = SCREEN_TO_WEB_PATH[dest] || '/';
        if (window.location?.pathname !== targetPath || window.location?.search) {
          try {
            window.history.pushState(null, '', targetPath);
          } catch {}
        }
      }
      setCurrentScreen(dest);
    }
  }, [isGuestSession, isAuthenticated]);

  // Exit guest deep-link mode cleanly back to Home (or auth entry if signed out)
  const exitGuestToHome = useCallback(() => {
    DeepLinkService.clearPendingDeepLink();
    pendingDeepLinkUrlRef.current = null;
    setIsGuestSession(false);
    setHistory([]);
    const dest: ScreenType = isAuthenticated ? 'home' : getUnauthenticatedEntryScreen();
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const targetPath = SCREEN_TO_WEB_PATH[dest] || '/';
      if (window.location?.pathname !== targetPath || window.location?.search) {
        try {
          window.history.replaceState(null, '', targetPath);
        } catch {}
      }
    }
    setCurrentScreen(dest);
  }, [isAuthenticated]);

  const exitGuestToProfile = useCallback(() => {
    DeepLinkService.clearPendingDeepLink();
    pendingDeepLinkUrlRef.current = null;
    setIsGuestSession(false);
    setHistory([]);
    const dest: ScreenType = isAuthenticated ? 'profile' : getUnauthenticatedEntryScreen();
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const targetPath = SCREEN_TO_WEB_PATH[dest] || '/profile';
      if (window.location?.pathname !== targetPath || window.location?.search) {
        try {
          window.history.replaceState(null, '', targetPath);
        } catch {}
      }
    }
    setCurrentScreen(dest);
  }, [isAuthenticated]);

  // Tab changer (Desktop Sidebar & Mobile Bottom Nav)
  const handleTabChange = useCallback(
    (tab: MainTabType) => {
      if (tab === 'home') {
        goToHome();
      } else if (tab === 'quotas') {
        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.pathname !== '/quotas') {
          try {
            window.history.pushState(null, '', '/quotas');
          } catch {}
        }
        const prev = currentScreenRef.current;
        const nextHistory: ScreenType[] = prev !== 'home' ? [...historyRef.current, prev] : ['home'];
        historyRef.current = nextHistory;
        currentScreenRef.current = 'quotas';
        setHistory(nextHistory);
        setCurrentScreen('quotas');
      } else if (tab === 'profile') {
        if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.pathname !== '/profile') {
          try {
            window.history.pushState(null, '', '/profile');
          } catch {}
        }
        const prev = currentScreenRef.current;
        const nextHistory: ScreenType[] = prev !== 'home' ? [...historyRef.current, prev] : ['home'];
        historyRef.current = nextHistory;
        currentScreenRef.current = 'profile';
        setHistory(nextHistory);
        setCurrentScreen('profile');
      }
    },
    [goToHome]
  );

  // Is bottom navigation active (mobile only on web; desktop web uses DesktopSidebarNav)
  const isMainTabScreen =
    currentScreen === 'home' || currentScreen === 'quotas' || currentScreen === 'profile';

  const isBottomNavVisible = isMainTabScreen && !isWideWeb;

  const isDesktopShellVisible =
    isWideWeb &&
    isAuthenticated &&
    !isGuestSession &&
    !isLegalScreen(currentScreen) &&
    currentScreen !== 'web_landing' &&
    currentScreen !== 'auth' &&
    currentScreen !== 'auth_confirm' &&
    currentScreen !== 'onboarding' &&
    currentScreen !== 'scanner';

  const activeTab: MainTabType =
    currentScreen === 'quotas'
      ? 'quotas'
      : currentScreen === 'profile'
        ? 'profile'
        : 'home';

  const isGlobalFabVisible =
    isAuthenticated && !isGuestSession && isMainTabScreen;

  const handleGlobalCameraPress = useCallback(() => {
    navigateTo('scanner');
  }, [navigateTo]);

  const handleGlobalGalleryPress = useCallback(() => {
    setPendingHomeAction('gallery');
    if (currentScreen !== 'home') {
      goToHome();
    }
  }, [currentScreen, goToHome]);

  const handleGlobalManualPress = useCallback(() => {
    setPendingHomeAction('manual');
    if (currentScreen !== 'home') {
      goToHome();
    }
  }, [currentScreen, goToHome]);

  const handlePendingHomeActionHandled = useCallback(() => {
    setPendingHomeAction(null);
  }, []);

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

  const processIncomingDeepLinkUrl = useCallback(
    (url: string, isInitialLaunch = false) => {
      if (!DeepLinkService.shouldHandleIncomingUrl(url, isInitialLaunch)) return;
      requestInvitation(null);
      pendingDeepLinkUrlRef.current = null;
      if (DeepLinkService.isAuthConfirmUrl(url)) {
        DeepLinkService.markUrlHandled(url, isInitialLaunch);
        const parsedConfirm = DeepLinkService.parseAuthConfirmUrl(url);
        setAuthConfirmParams(parsedConfirm);
        setIsGuestSession(false);
        setHistory([]);
        setCurrentScreen('auth_confirm');
        return;
      }
      if (DeepLinkService.isAuthCallbackUrl(url)) {
        DeepLinkService.markUrlHandled(url, isInitialLaunch);
        useAuthStore.getState().completeOAuthFromUrl(url).catch(() => {});
        return;
      }

      // Hold pending deep-link billId until auth session finishes hydrating on cold start
      if (isResolvingSessionRef.current) {
        pendingDeepLinkUrlRef.current = url;
        DeepLinkService.setPendingDeepLink(url);
        return;
      }

      DeepLinkService.markUrlHandled(url, isInitialLaunch);

      const { billId, claimId, isGuest, lang } = DeepLinkService.parseBillUrl(url);
      if (lang) {
        useLanguageStore.getState().setLanguage(lang);
      }
      if (!billId && claimId) {
        requestInvitation({ split: claimId });
        return;
      }
      if (billId) {
        requestInvitation({ id: billId, host: !isGuest && !claimId, seat: claimId || undefined });
        const prev = currentScreenRef.current;
        if (claimId) {
          setIsGuestSession(true);
          if (!isInitialLaunch && prev !== 'payment' && prev !== 'auth' && prev !== 'web_landing') {
            const nextHistory = [...historyRef.current, prev];
            historyRef.current = nextHistory;
            setHistory(nextHistory);
          }
          currentScreenRef.current = 'payment';
          setCurrentScreen('payment');
        } else if (isGuest) {
          setIsGuestSession(true);
          if (!isInitialLaunch && prev !== 'guest_claim' && prev !== 'auth' && prev !== 'web_landing') {
            const nextHistory = [...historyRef.current, prev];
            historyRef.current = nextHistory;
            setHistory(nextHistory);
          }
          currentScreenRef.current = 'guest_claim';
          setCurrentScreen('guest_claim');
        } else {
          setIsGuestSession(false);
          if (!isInitialLaunch && prev !== 'itemizer' && prev !== 'auth' && prev !== 'web_landing') {
            const nextHistory = [...historyRef.current, prev];
            historyRef.current = nextHistory;
            setHistory(nextHistory);
          }
          currentScreenRef.current = 'itemizer';
          setCurrentScreen('itemizer');
        }
      } else if (/[?&](bill|claim|split)=|\/(bill|pay|join)\//i.test(url)) {
        requestInvitation({});
      }
    },
    [requestInvitation]
  );

  // Flush any cold-start deep link once auth session hydration completes
  useEffect(() => {
    if (!isResolvingSession && (pendingDeepLinkUrlRef.current || DeepLinkService.getPendingDeepLink())) {
      const pendingUrl = pendingDeepLinkUrlRef.current || DeepLinkService.getPendingDeepLink();
      pendingDeepLinkUrlRef.current = null;
      if (pendingUrl) {
        processIncomingDeepLinkUrl(pendingUrl, false);
      }
    }
  }, [isResolvingSession, processIncomingDeepLinkUrl]);

  // Universal Links & Deep Link Ingestion (runs once on mount)
  useEffect(() => {
    let subscribed = true;
    const initialSequence = linkSequence.current;
    const handleUrl = (event: { url: string }) => {
      processIncomingDeepLinkUrl(event.url, false);
    };

    if (Platform.OS !== 'web' && !DeepLinkService.isInitialUrlConsumed()) {
      Linking.getInitialURL().then((url) => {
        if (subscribed && url && initialSequence === linkSequence.current) processIncomingDeepLinkUrl(url, true);
      });
    }

    const subscription = Linking.addEventListener('url', handleUrl);
    const unsubscribeNotifications = subscribeToNotificationResponses((targetUrl) => {
      processIncomingDeepLinkUrl(targetUrl, false);
    });

    return () => {
      subscribed = false;
      subscription.remove();
      unsubscribeNotifications();
    };
  }, [processIncomingDeepLinkUrl]);

  const detail = ['itemizer', 'verification', 'manual_builder', 'payment', 'summary', 'guest_claim'].includes(currentScreen);
  const target = bills.find(b => b.id === activeBillId);
  const account = user?.id ?? null;
  const guestView = detail && (isGuestSession || currentScreen === 'guest_claim' ||
    Boolean(target && !isBillHost(target, user, false)));
  const viewer = resolveViewer(target, verified, { id: activeBillId, account, sequence: linkSequence.current });
  const guestSeat = viewer.role === 'guest' ? viewer.participantId : undefined;
  const guestStatus = target?.participants.find(p => p.id === guestSeat)?.status;
  const verifiedGuest = guestView && (viewer.role === 'unbound' || viewer.role === 'guest');

  useEffect(() => {
    if (!detail && verified) setVerified(null);
    if (!guestView || invitation || isResolvingSession) return;
    if (viewer.role === 'unresolved' && activeBillId) {
      requestInvitation({ id: activeBillId });
    } else if (verifiedGuest) {
      if (!isGuestSession) setIsGuestSession(true);
      if (viewer.role === 'unbound' || (currentScreen === 'payment' && guestSeat !== activeParticipantId)) {
        setCurrentScreen('guest_claim');
      } else if (guestStatus === 'paid' || guestStatus === 'pending_confirmation') {
        setCurrentScreen('summary');
      } else if (currentScreen === 'summary') setCurrentScreen('guest_claim');
    }
  }, [guestView, detail, verified, viewer.role, invitation, isResolvingSession, guestSeat, guestStatus,
    activeBillId, requestInvitation, isGuestSession, verifiedGuest, currentScreen, activeParticipantId]);

  useEffect(() => {
    if (!verifiedGuest || invitation || !verified || isResolvingSession) return;
    const id = verified.id;
    const monitor = monitorInvitation({
      subscribe: refresh => BillSyncService.subscribeToBillUpdates(b => { if (b.id === id) refresh(); }),
      read: () => BillSyncService.readInvitation(id, account),
      pending: () => useBillStore.getState().pendingWrites[id],
      flush: () => useBillStore.getState().retryBill(id),
      accept: result => {
        if (linkSequence.current !== verified.sequence || (useAuthStore.getState().user?.id ?? null) !== account) return;
        const state = useBillStore.getState();
        if (result.kind === 'live') state.receiveInvitation(result.bill);
        else if (result.kind !== 'retry') state.retireInvitation(id);
      },
    });
    const resume = () => {
      if (typeof document === 'undefined' || !document.hidden) void monitor.refresh(true);
    };
    const app = AppState.addEventListener('change', state => { if (state === 'active') resume(); });
    const timer = setInterval(() => void monitor.refresh(), 4000);
    if (typeof window !== 'undefined') window.addEventListener('online', resume);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', resume);
    if (useBillStore.getState().pendingWrites[id]) resume();
    return () => {
      clearInterval(timer);
      app.remove();
      if (typeof window !== 'undefined') window.removeEventListener('online', resume);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', resume);
      monitor.stop();
    };
  }, [verifiedGuest, verified, invitation, account, isResolvingSession]);

  const missingTarget = detail && (!target || isResolvingSession ||
    (guestView && (!verifiedGuest || !isGuestSession || !['guest_claim','payment','summary'].includes(currentScreen))) ||
    (currentScreen === 'payment' && (guestView ? !guestSeat || guestSeat !== activeParticipantId :
      !target.participants.some(p => p.id === activeParticipantId))));
  const resolvingLink = !linkFailed && (isResolvingSession || invitation ||
    (guestView && viewer.role === 'unresolved' && activeBillId));
  if (invitation || missingTarget) {
    return (
      <View style={[styles.resolvingShell, { backgroundColor: colors.background }]}>
        {resolvingLink ? <ActivityIndicator color={colors.accent} /> : (
          <>
            <Text style={{ color: colors.textPrimary }}>
              {linkFailureReason === 'expired' ? t('invitationExpired') : t('invitationUnavailable')}
            </Text>
            <Pressable onPress={() => requestInvitation(invitation ? { ...invitation } : {
              id: activeBillId, host: !isGuestSession,
              seat: currentScreen === 'payment' ? activeParticipantId : undefined,
            })}>
              <Text style={{ color: colors.accent, padding: 16 }}>{t('tryAgainBtn')}</Text>
            </Pressable>
          </>
        )}
        <Pressable onPress={() => { requestInvitation(null); exitGuestToHome(); }}>
          <Text style={{ color: colors.accent, padding: 16 }}>{t('cancel')}</Text>
        </Pressable>
      </View>
    );
  }

  if (guestView && target && currentScreen === 'summary') {
    if (viewer.role !== 'guest' || (guestStatus !== 'paid' && guestStatus !== 'pending_confirmation')) return null;
    const queued = Boolean(pendingWrites[target.id]);
    const status = queued ? t('guestQueued') : guestStatus === 'paid' ? t('paidStatus') : t('waitingOrganizerConfirm');
    return (
      <View style={[styles.resolvingShell, { backgroundColor: colors.background }]}>
        <Text style={{ color: colors.textSecondary }}>{target.restaurantName}</Text>
        <Text style={{ color: colors.textSecondary }}>
          {t('totalReceiptLabel')} {formatCurrency(calculateBillAllocation(target).payableTotal, target.currency)}
        </Text>
        <Text style={{ color: colors.textPrimary, fontSize: 24 }}>
          {t('myConsumedShare')} {formatCurrency(viewer.share, target.currency)}
        </Text>
        <Text accessibilityLiveRegion="polite" style={{ color: colors.textPrimary }}>
          {syncConflicts[target.id] ? t('guestConflict') : status}
        </Text>
        {queued && <Pressable onPress={() => void retryBill(target.id)}>
          <Text style={{ color: colors.accent, padding: 16 }}>{t('tryAgainBtn')}</Text>
        </Pressable>}
        <Pressable onPress={exitGuestToHome}>
          <Text style={{ color: colors.accent, padding: 16 }}>{t('close')}</Text>
        </Pressable>
      </View>
    );
  }

  // Seamless hue-matched transition shell while web session / OAuth redirect resolves (never flashes WebLandingScreen)
  if (
    Platform.OS === 'web' &&
    isResolvingSession &&
    currentScreen !== 'auth' &&
    currentScreen !== 'auth_confirm'
  ) {
    return (
      <View
        style={[
          styles.resolvingShell,
          { backgroundColor: colors.background },
        ]}
      >
        <QuotaLogo variant="badge" size={52} />
        <ActivityIndicator size="small" color={colors.accent} style={{ marginTop: 16 }} />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.background },
        isDesktopShellVisible && styles.desktopShellRow,
        Platform.OS === 'web' &&
          currentScreen !== 'web_landing' &&
          ({
            height: '100dvh',
            maxHeight: '100dvh',
            minHeight: 0,
            width: '100%',
            maxWidth: '100vw',
            overflow: 'hidden',
          } as any),
      ]}
    >
      {isDesktopShellVisible && (
        <DesktopSidebarNav
          activeTab={activeTab}
          isCompact={!isDesktopWeb}
          onTabChange={handleTabChange}
        />
      )}

      <View
        {...(Platform.OS === 'web' ? ({ role: 'main' } as any) : {})}
        style={[
          styles.screenContent,
          // Native tabs already occupy their own row including the safe area.
          Platform.OS !== 'web' && currentScreen === 'home' && isGlobalFabVisible &&
            { paddingBottom: HOME_FAB_CLEARANCE },
          { backgroundColor: colors.background },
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
              navigateTo('summary', id);
            }}
            onOpenItemizer={(id) => {
              const target = useBillStore.getState().bills.find((b) => b.id === id);
              if (target && !isBillHost(target, user, false)) {
                setActiveBillId(id);
                setActiveBill(id);
                setIsGuestSession(true);
                navigateTo('guest_claim', id);
                return;
              }
              openItemizerDirectly(id);
            }}
            onOpenManualBuilder={(id) => {
              const target = useBillStore.getState().bills.find((b) => b.id === id);
              if (target && !isBillHost(target, user, false)) {
                setActiveBillId(id);
                setActiveBill(id);
                setIsGuestSession(true);
                navigateTo('guest_claim', id);
                return;
              }
              setActiveBillId(id);
              navigateTo('manual_builder');
            }}
            onOpenVerification={(id) => {
              const target = useBillStore.getState().bills.find((b) => b.id === id);
              if (target && !isBillHost(target, user, false)) {
                setActiveBillId(id);
                setActiveBill(id);
                setIsGuestSession(true);
                navigateTo('guest_claim', id);
                return;
              }
              // Bypass BillVerificationScreen: gallery-upload SPLIT lands on ItemizerScreen.
              openItemizerDirectly(id);
            }}
            onOpenSettings={() => navigateTo('profile')}
            onOpenQuotas={() => navigateTo('quotas')}
            onOpenLegal={openLegalPage}
            onOpenIbanSetup={openIbanSetup}
            pendingAction={pendingHomeAction}
            onPendingActionHandled={handlePendingHomeActionHandled}
          />
        )}

        {currentScreen === 'quotas' && (
          <QuotasScreen
            onOpenBillDetails={(id) => {
              setActiveBillId(id);
              navigateTo('summary', id);
            }}
            onOpenScanner={() => navigateTo('scanner')}
            onOpenItemizer={(id) => {
              const target = useBillStore.getState().bills.find((b) => b.id === id);
              if (target && !isBillHost(target, user, false)) {
                setActiveBillId(id);
                setActiveBill(id);
                setIsGuestSession(true);
                navigateTo('guest_claim', id);
                return;
              }
              openItemizerDirectly(id);
            }}
            onOpenManualBuilder={(id) => {
              const target = useBillStore.getState().bills.find((b) => b.id === id);
              if (target && !isBillHost(target, user, false)) {
                setActiveBillId(id);
                setActiveBill(id);
                setIsGuestSession(true);
                navigateTo('guest_claim', id);
                return;
              }
              setActiveBillId(id);
              navigateTo('manual_builder');
            }}
            onOpenVerification={(id) => {
              const target = useBillStore.getState().bills.find((b) => b.id === id);
              if (target && !isBillHost(target, user, false)) {
                setActiveBillId(id);
                setActiveBill(id);
                setIsGuestSession(true);
                navigateTo('guest_claim', id);
                return;
              }
              // Bypass BillVerificationScreen: route directly to ItemizerScreen.
              openItemizerDirectly(id);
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
              navigateTo('summary', id);
            }}
            openIbanTrigger={openIbanTrigger}
          />
        )}

        {currentScreen === 'scanner' && (
          <ScannerScreen
            onBack={goToHome}
            onProceedToItemizer={(newBillId) => {
              openItemizerDirectly(newBillId, true);
            }}
            onProceedToVerification={(newBillId) => {
              // Bypass BillVerificationScreen: route directly to ItemizerScreen.
              openItemizerDirectly(newBillId, true);
            }}
          />
        )}

        {(currentScreen === 'itemizer' || currentScreen === 'verification') && (
          <ItemizerScreen
            key={activeBillId}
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
              setActiveBill(bId);
            }}
            onNavigateToProfile={isAuthenticated ? () => navigateTo('profile') : undefined}
            onNavigateToHome={goToHome}
            onNavigateToBill={(bId) => {
              setActiveBillId(bId);
              setActiveBill(bId);
              navigateTo('summary', bId);
            }}
          />
        )}

        {currentScreen === 'manual_builder' && (
          <ManualBillBuilderScreen
            key={activeBillId}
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
            key={activeBillId}
            billId={activeBillId}
            isGuest={isGuestSession}
            onBack={goToHome}
            onNavigateToProfile={isAuthenticated ? exitGuestToProfile : undefined}
            onNavigateToHome={isAuthenticated ? exitGuestToHome : undefined}
            onItemizeAgain={(targetBillId) => {
              const resolvedId = targetBillId || activeBillId;
              const currentBill = bills.find((b) => b.id === resolvedId);
              const hostAllowed = isBillHost(currentBill, user, isGuestSession);
              if (!hostAllowed) {
                DeepLinkService.saveGuestTabSession(resolvedId, {
                  screen: 'guest_claim',
                });
                setIsGuestSession(true);
                setHistory([]);
                setCurrentScreen('guest_claim');
                return;
              }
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
            key={activeBillId}
            billId={activeBillId}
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
              isAuthenticated || Platform.OS !== 'web'
                ? exitGuestToHome
                : () => requestInvitation({ id: activeBillId })
            }
            onNavigateToProfile={isAuthenticated ? exitGuestToProfile : undefined}
            onNavigateToHome={isAuthenticated ? exitGuestToHome : undefined}
          />
        )}

        {currentScreen === 'web_landing' && (
          <WebLandingScreen
            onSignIn={() => navigateTo('auth')}
            onOpenLegal={openLegalPage}
          />
        )}

        {currentScreen === 'auth_confirm' && (
          <EmailConfirmScreen
            tokenHash={authConfirmParams.tokenHash}
            type={authConfirmParams.type}
            confirmedParam={authConfirmParams.confirmed}
            pendingEmail={authConfirmParams.pendingEmail || null}
            onContinueToApp={() => {
              const targetScreen: ScreenType = Platform.OS === 'web' ? 'profile' : 'home';
              if (Platform.OS === 'web' && typeof window !== 'undefined') {
                const targetPath = SCREEN_TO_WEB_PATH[targetScreen] || '/profile';
                try {
                  window.history.replaceState(null, '', targetPath);
                } catch {}
              }
              setHistory([]);
              setCurrentScreen(useAuthStore.getState().isAuthenticated ? targetScreen : 'auth');
            }}
            onGoToSignIn={() => {
              if (Platform.OS === 'web' && typeof window !== 'undefined') {
                try {
                  window.history.replaceState(null, '', '/login');
                } catch {}
              }
              setHistory([]);
              setCurrentScreen('auth');
            }}
          />
        )}

        {currentScreen === 'auth' && (
          <AuthScreen
            canGoBack={Platform.OS === 'web' || (isAuthenticated && history.length > 0)}
            onBack={goBack}
            onOpenLegal={openLegalPage}
            onNeedsEmailConfirmation={(pendingEmail) => {
              setAuthConfirmParams({
                tokenHash: null,
                type: 'signup',
                confirmed: false,
                pendingEmail,
              });
              if (Platform.OS === 'web' && typeof window !== 'undefined') {
                try {
                  window.history.replaceState(null, '', '/auth/confirm');
                } catch {}
              }
              setHistory([]);
              setCurrentScreen('auth_confirm');
            }}
            onSuccess={() => {
              const targetScreen: ScreenType =
                Platform.OS === 'web'
                  ? intendedPostLoginScreenRef.current || 'profile'
                  : 'home';
              intendedPostLoginScreenRef.current = Platform.OS === 'web' ? 'profile' : 'home';
              if (Platform.OS === 'web' && typeof window !== 'undefined') {
                const targetPath = SCREEN_TO_WEB_PATH[targetScreen] || '/profile';
                try {
                  window.history.replaceState(null, '', targetPath);
                } catch {}
              }
              setHistory([]);
              setCurrentScreen(targetScreen);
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

        {/* Global Minimized + New Bill Pill FAB across main tabs (Web & Mobile) */}
        {isGlobalFabVisible && (
          <FloatingActionMenu
            onCameraPress={handleGlobalCameraPress}
            onGalleryPress={handleGlobalGalleryPress}
            onManualPress={handleGlobalManualPress}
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
    minWidth: 0,
  },
  desktopShellRow: {
    flexDirection: 'row',
  },
  screenContent: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  resolvingShell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

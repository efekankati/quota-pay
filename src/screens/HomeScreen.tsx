import { toLocaleLower } from '../utils/localeText';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  View,
  Text,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  TextInput,
  Platform,
} from 'react-native';
import { pickImageFromGallery } from '../utils/imagePicker';
import {
  Plus,
  Sparkles,
  X,
  Receipt,
  ChevronRight,
  ChevronDown,
  Check,
  Crown,
  Upload,
  PenLine,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { Header } from '../components/common/Header';
import { AuthenticatedAccountMenu } from '../components/common/AuthenticatedAccountMenu';
import { QuotaLogo } from '../components/common/QuotaLogo';
import { Avatar } from '../components/common/Avatar';
import { BalanceCard } from '../components/home/BalanceCard';
import { TableCard } from '../components/home/TableCard';
import { FloatingBottomModal } from '../components/common/FloatingBottomModal';
import { ReceiptContextMenuModal } from '../components/home/ReceiptContextMenuModal';
import { Button } from '../components/common/Button';
import { LegalFooter } from '../components/common/LegalFooter';
import { LegalPageTarget } from '../components/common/CookieConsentBanner';
import { showAppAlert } from '../store/useAlertStore';
import { GeminiReceiptService, type GeminiReceiptResult } from '../services/ai/GeminiReceiptService';
import { normalizeCurrencyCode, detectCurrencyFromText } from '../utils/currencyDetection';
import { parseMonetaryInput } from '../utils/formatCurrency';
import { ScanningOverlayHUD } from '../components/scanner/ScanningOverlayHUD';
import { ParsedOcrBillSummary } from '../components/scanner/ReceiptOcrSplitVisualizer';
import { base64ToBlobUrl } from '../utils/imageMemoryManager';
import {
  cleanupEphemeralReceiptUri,
  processReceiptImage,
  type ProcessedReceiptImage,
} from '../utils/receiptImageProcessor';
import {
  ScanSessionCoordinator,
  type ScanPipelineStage,
  computeImageFingerprint,
  getLocalizedScanErrorMessage,
  isScanCancelledError,
} from '../utils/scanLifecycle';
import { SPACING, TYPOGRAPHY, RADIUS, SHADOWS } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { isBillOwnedByUser } from '../services/sync/BillSyncService';
import { AccountSyncService } from '../services/sync/AccountSyncService';
import { BillSession } from '../types/bill';

const CURRENCIES = [
  { code: 'EUR', symbol: '€', label: 'EUR (€)' },
  { code: 'USD', symbol: '$', label: 'USD ($)' },
  { code: 'GBP', symbol: '£', label: 'GBP (£)' },
  { code: 'CHF', symbol: 'CHF', label: 'CHF' },
  { code: 'TRY', symbol: '₺', label: 'TRY (₺)' },
];

const SUGGESTED_NAMES = ['Marco', 'Sara', 'Elena', 'Davide', 'Giulia', 'Luca'];

const AnimatedHeaderGreeting: React.FC<{
  text: string;
  color: string;
}> = ({ text, color }) => {
  const [isRendered, setIsRendered] = useState(true);
  const contentAnim = useRef(new Animated.Value(0)).current;
  const waveAnim = useRef(new Animated.Value(0)).current;

  const { beforeEmoji, hasWave, afterEmoji } = useMemo(() => {
    const waveIdx = text.indexOf('👋');
    if (waveIdx === -1) {
      return { beforeEmoji: text, hasWave: false, afterEmoji: '' };
    }
    return {
      beforeEmoji: text.slice(0, waveIdx).trimEnd(),
      hasWave: true,
      afterEmoji: text.slice(waveIdx + '👋'.length),
    };
  }, [text]);

  useEffect(() => {
    let isCancelled = false;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    setIsRendered(true);
    contentAnim.setValue(0);
    waveAnim.setValue(0);

    const useNative = Platform.OS !== 'web';

    // 1. Smoothly drop down and pop in as an overlay (zero layout shift)
    const enterAnim = Animated.spring(contentAnim, {
      toValue: 1,
      friction: 7.5,
      tension: 54,
      useNativeDriver: useNative,
    });

    // 2. Playful waving rotation oscillations on the wave emoji
    const waveSequence = Animated.sequence([
      Animated.delay(140),
      Animated.timing(waveAnim, {
        toValue: 1,
        duration: 140,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: useNative,
      }),
      Animated.timing(waveAnim, {
        toValue: -1,
        duration: 150,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: useNative,
      }),
      Animated.timing(waveAnim, {
        toValue: 0.85,
        duration: 140,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: useNative,
      }),
      Animated.timing(waveAnim, {
        toValue: -0.65,
        duration: 140,
        easing: Easing.inOut(Easing.ease),
        useNativeDriver: useNative,
      }),
      Animated.timing(waveAnim, {
        toValue: 0,
        duration: 160,
        easing: Easing.out(Easing.ease),
        useNativeDriver: useNative,
      }),
    ]);

    const startTimer = setTimeout(() => {
      if (isCancelled) return;
      enterAnim.start();
      waveSequence.start();

      // 3. Hold briefly (~2.2s), then smoothly retract & fade away
      holdTimer = setTimeout(() => {
        if (isCancelled) return;
        Animated.timing(contentAnim, {
          toValue: 0,
          duration: 300,
          easing: Easing.bezier(0.4, 0, 0.2, 1),
          useNativeDriver: useNative,
        }).start(({ finished }) => {
          if (finished && !isCancelled) {
            setIsRendered(false);
          }
        });
      }, 2200);
    }, 120);

    return () => {
      isCancelled = true;
      clearTimeout(startTimer);
      if (holdTimer) clearTimeout(holdTimer);
      contentAnim.stopAnimation();
      waveAnim.stopAnimation();
    };
  }, [text, contentAnim, waveAnim]);

  if (!isRendered) {
    return null;
  }

  const translateY = contentAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-8, 0],
    extrapolate: 'clamp',
  });

  const scale = contentAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.94, 1],
    extrapolate: 'clamp',
  });

  const opacity = contentAnim.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0, 0.55, 1],
    extrapolate: 'clamp',
  });

  const waveRotate = waveAnim.interpolate({
    inputRange: [-1, 0, 1],
    outputRange: ['-14deg', '0deg', '22deg'],
    extrapolate: 'clamp',
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.greetingRow,
        {
          opacity,
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      <Text
        style={[styles.greetingText, { color }]}
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        {beforeEmoji}
      </Text>
      {hasWave && (
        <Animated.View
          style={[
            styles.waveEmojiWrap,
            { transform: [{ rotate: waveRotate }] },
            Platform.OS === 'web'
              ? ({ transformOrigin: '70% 70%' } as any)
              : undefined,
          ]}
        >
          <Text style={styles.waveEmoji}>👋</Text>
        </Animated.View>
      )}
      {afterEmoji ? (
        <Text style={[styles.greetingText, { color }]} numberOfLines={1}>
          {afterEmoji}
        </Text>
      ) : null}
    </Animated.View>
  );
};

interface HomeScreenProps {
  onOpenScanner: () => void;
  onOpenBillDetails: (billId: string) => void;
  onOpenSettings: () => void;
  onOpenQuotas?: () => void;
  onOpenItemizer?: (billId: string) => void;
  onOpenManualBuilder?: (billId: string) => void;
  onOpenVerification?: (billId: string) => void;
  onOpenLegal?: (page: LegalPageTarget) => void;
  onOpenIbanSetup?: () => void;
  pendingAction?: 'manual' | 'gallery' | null;
  onPendingActionHandled?: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  onOpenScanner,
  onOpenBillDetails,
  onOpenSettings,
  onOpenQuotas,
  onOpenItemizer,
  onOpenManualBuilder,
  onOpenVerification,
  onOpenLegal,
  onOpenIbanSetup,
  pendingAction,
  onPendingActionHandled,
}) => {
  const { colors } = useThemeStore();
  const {
    bills,
    createBill,
    setActiveBill,
    updateBillMetadata,
    setItems,
    addItemToBill,
    deleteBill,
  } = useBillStore();
  const { user } = useAuthStore();
  const { t, language } = useLanguageStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();

  const [refreshing, setRefreshing] = useState(false);
  const [isManualModalVisible, setIsManualModalVisible] = useState(false);
  const [quotaTitle, setQuotaTitle] = useState('');
  const [quotaAmount, setQuotaAmount] = useState('');
  const [selectedCurrency, setSelectedCurrency] = useState('EUR');
  const [isCurrencyDropdownOpen, setIsCurrencyDropdownOpen] = useState(false);
  const [participantsList, setParticipantsList] = useState<string[]>([]);
  const [newParticipantName, setNewParticipantName] = useState('');
  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);
  const [isAnalysisComplete, setIsAnalysisComplete] = useState(false);
  const [analyzingImageUri, setAnalyzingImageUri] = useState<string | null>(null);
  const [analyzingParsedBill, setAnalyzingParsedBill] = useState<ParsedOcrBillSummary | null>(null);
  const [analyzingError, setAnalyzingError] = useState<string | null>(null);
  const [scanStage, setScanStage] = useState<ScanPipelineStage>('idle');
  const [isRetrying, setIsRetrying] = useState(false);
  const [correctionDraft, setCorrectionDraft] = useState<GeminiReceiptResult | null>(null);
  const [pendingBillId, setPendingBillId] = useState<string | null>(null);
  const activeBillIdRef = React.useRef<string>('');
  const lastGalleryAssetRef = React.useRef<{ base64: string; uri?: string; width?: number; height?: number } | null>(null);
  const processedCaptureRef = React.useRef<{
    processed: ProcessedReceiptImage;
    fallbackBase64: string;
    fingerprint?: string;
    runId: number;
  } | null>(null);
  const committedBillRef = React.useRef(false);
  const scanCoordinatorRef = React.useRef(new ScanSessionCoordinator());
  const scrollTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const modalScrollRef = React.useRef<React.ComponentRef<typeof ScrollView>>(null);
  const isMountedRef = React.useRef(true);

  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      scanCoordinatorRef.current.cancelActive();
      if (!committedBillRef.current && processedCaptureRef.current?.processed.uri) {
        void cleanupEphemeralReceiptUri(processedCaptureRef.current.processed.uri);
      }
      if (scrollTimerRef.current) {
        clearTimeout(scrollTimerRef.current);
      }
    };
  }, []);

  // Floating Context Window State
  const [selectedBillForMenu, setSelectedBillForMenu] = useState<BillSession | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const onRefresh = async () => {
    lightImpact();
    setRefreshing(true);
    try {
      await AccountSyncService.syncBillsOnlyFromCloud({ force: true });
    } finally {
      setRefreshing(false);
    }
  };

  const handleAddParticipant = () => {
    const trimmed = newParticipantName.trim();
    if (!trimmed) return;
    if (participantsList.some((p) => toLocaleLower(p, language) === toLocaleLower(trimmed, language))) {
      showAppAlert(t('participantExistsTitle'), t('participantExistsBody', { name: trimmed }), [{ text: t('acknowledge') }], 'info');
      return;
    }
    lightImpact();
    setParticipantsList([...participantsList, trimmed]);
    setNewParticipantName('');
  };

  const handleCreateManualBill = () => {
    if (!quotaTitle.trim()) return;
    const rawAmount = quotaAmount.trim();
    let validInitialAmount = 0;
    if (rawAmount.length > 0) {
      const parsedAmount = parseMonetaryInput(rawAmount, { currency: selectedCurrency, allowZero: true });
      if (parsedAmount === null || parsedAmount < 0) {
        showAppAlert(
          t('appName'),
          t('enterValidAmountError', 'Please enter a valid monetary amount.'),
          [{ text: t('acknowledge') }],
          'warning'
        );
        return;
      }
      validInitialAmount = parsedAmount;
    }
    lightImpact();
    const cleanTitle = quotaTitle.trim();
    const billId = createBill(
      cleanTitle,
      cleanTitle,
      {
        id: user?.id || 'user_me',
        name: user?.fullName || t('selfOrganizerName'),
        isOrganizer: true,
        status: 'pending',
      },
      {
        currency: selectedCurrency,
        initialParticipants: participantsList,
        initialAmount: validInitialAmount,
      }
    );

    successNotification();
    setIsManualModalVisible(false);
    setQuotaTitle('');
    setQuotaAmount('');
    setSelectedCurrency('EUR');
    setIsCurrencyDropdownOpen(false);
    setParticipantsList([]);
    setNewParticipantName('');

    // Seamless Transition directly into Manual Bill Builder / Splitter
    if (onOpenManualBuilder) {
      onOpenManualBuilder(billId);
    } else if (onOpenItemizer) {
      onOpenItemizer(billId);
    } else {
      onOpenBillDetails(billId);
    }
  };

  /**
   * Commits a verified (or user-corrected) gallery scan result into the bill store.
   */
  const commitVerifiedGalleryScan = (
    parsed: GeminiReceiptResult,
    processed: ProcessedReceiptImage,
    fallbackBase64: string,
    opts?: { runId?: number; fingerprint?: string }
  ): string => {
    const detectedCurrency =
      normalizeCurrencyCode(parsed.currency) ||
      detectCurrencyFromText(
        [parsed.restaurantName, ...parsed.items.map((it) => it.name)].filter(Boolean).join(' ')
      );
    parsed.currency = detectedCurrency;
    const lineItems = GeminiReceiptService.toLineItems(parsed);

    if (!lineItems || lineItems.length === 0) {
      throw new Error(t('noItemsInReceipt'));
    }

    const fallbackVenue = t('ocrReceiptFallbackMerchant');
    const billTitle = parsed.restaurantName
      ? t('expenseAtName', { name: parsed.restaurantName })
      : t('newExpenseTitle');

    const newBillId = createBill(
      billTitle,
      parsed.restaurantName || fallbackVenue,
      {
        id: user?.id || 'user_me',
        name: user?.fullName || t('selfOrganizerName'),
        isOrganizer: true,
        status: 'pending',
      },
      {
        currency: detectedCurrency,
        receiptCategory: parsed.receiptCategory,
        receiptDate: parsed.receiptDate,
        taxPrinted: parsed.taxPrinted,
        vatBreakdown: parsed.vatBreakdown,
        initialAmount: parsed.total,
        initialItems: lineItems,
        billDiscounts: parsed.billDiscounts,
        discountTotal: parsed.discountTotal,
        scan: parsed.reconciliation,
        copertoTotal: parsed.copertoTotal,
        grandTotal: parsed.total,
      }
    );
    activeBillIdRef.current = newBillId;
    committedBillRef.current = true;
    if (opts?.runId !== undefined) {
      scanCoordinatorRef.current.recordCommittedBill(opts.runId, opts.fingerprint, newBillId);
    }

    const cleanBase64 = processed.base64 || fallbackBase64;
    const cleanUri = processed.uri;
    const managedBlobUrl = base64ToBlobUrl(cleanUri || cleanBase64, 'image/jpeg');

    setItems(newBillId, lineItems, parsed.copertoTotal, parsed.total, {
      receiptCategory: parsed.receiptCategory,
      receiptDate: parsed.receiptDate,
      taxPrinted: parsed.taxPrinted,
      vatBreakdown: parsed.vatBreakdown,
      billDiscounts: parsed.billDiscounts,
      discountTotal: parsed.discountTotal,
      scan: parsed.reconciliation,
    });
    updateBillMetadata(
      newBillId,
      {
        restaurantName: parsed.restaurantName,
        title: billTitle,
        receiptCategory: parsed.receiptCategory,
        receiptDate: parsed.receiptDate,
        currency: detectedCurrency,
        receiptImageUrl: managedBlobUrl || undefined,
        receiptImageWidth: processed.width,
        receiptImageHeight: processed.height,
        receiptImageAspectRatio: processed.aspectRatio,
      },
      cleanBase64
    );

    setActiveBill(newBillId);
    setPendingBillId(newBillId);
    const normalizedBill = useBillStore.getState().bills.find((b) => b.id === newBillId);
    setAnalyzingParsedBill({
      restaurantName: parsed.restaurantName,
      receiptCategory: normalizedBill?.receiptCategory || parsed.receiptCategory,
      currency: detectedCurrency,
      subtotal: parsed.subtotal,
      vatAmount: normalizedBill?.taxSummary.totalVat ?? parsed.vatAmount,
      total: normalizedBill?.taxSummary?.grandTotal ?? parsed.total,
      copertoTotal: normalizedBill?.taxSummary?.copertoTotal ?? parsed.copertoTotal,
      discountTotal: normalizedBill?.discountTotal ?? parsed.discountTotal,
      billDiscounts: normalizedBill?.billDiscounts ?? parsed.billDiscounts,
      items: (normalizedBill?.items || lineItems).map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        totalPrice: item.totalPrice,
        originalPrice: item.originalPrice,
        discountAmount: item.discountAmount,
        discountLabel: item.discountLabel,
        isCoperto: item.isCoperto,
      })),
    });
    setCorrectionDraft(null);
    setScanStage('ready');
    setIsRetrying(false);
    setIsAnalysisComplete(true);
    return newBillId;
  };

  /**
   * Run OCR receipt analysis for a picked gallery image (supports cancel, duplicate guard,
   * retry, and guided correction).
   */
  const runGalleryReceiptAnalysis = async (asset: {
    base64: string;
    uri?: string;
    width?: number;
    height?: number;
    allowDuplicate?: boolean;
  }) => {
    const fingerprint = computeImageFingerprint(asset.base64, asset.width, asset.height);
    const started = scanCoordinatorRef.current.beginRun({
      fingerprint,
      allowDuplicate: asset.allowDuplicate,
    });
    if (!started.started) {
      if (started.reason === 'duplicate_recent') {
        showAppAlert(
          t('appName'),
          t('scanErrorDuplicateRecent', 'This receipt was just added moments ago.'),
          [{ text: t('acknowledge') }],
          'info'
        );
      }
      return;
    }

    const { runId, signal } = started;
    lastGalleryAssetRef.current = {
      base64: asset.base64,
      uri: asset.uri,
      width: asset.width,
      height: asset.height,
    };
    committedBillRef.current = false;
    processedCaptureRef.current = null;
    const initialPreviewUri = asset.uri || `data:image/jpeg;base64,${asset.base64}`;
    setAnalyzingImageUri(initialPreviewUri);
    setAnalyzingParsedBill(null);
    setAnalyzingError(null);
    setCorrectionDraft(null);
    setScanStage('preparing');
    setIsRetrying(false);
    setIsAiAnalyzing(true);
    setIsAnalysisComplete(false);
    let createdBillId: string | null = null;
    let processedUriToClean: string | null = null;

    try {
      const processed = await processReceiptImage(
        {
          uri: asset.uri,
          base64: asset.base64,
          width: asset.width,
          height: asset.height,
        },
        {
          autoIsolate: true,
          autoPolish: true,
          maxLongestEdge: 1800,
          quality: 0.88,
          signal,
        }
      );

      if (!scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) {
        if (processed.uri && processed.uri !== asset.uri) {
          void cleanupEphemeralReceiptUri(processed.uri);
        }
        return;
      }

      if (processed.uri && processed.uri !== asset.uri) {
        processedUriToClean = processed.uri;
      }

      const cleanBase64 = processed.base64 || asset.base64;
      const cleanUri = processed.uri || initialPreviewUri;
      setAnalyzingImageUri(cleanUri);
      processedCaptureRef.current = {
        processed,
        fallbackBase64: asset.base64,
        fingerprint,
        runId,
      };

      const parsed = await GeminiReceiptService.parseReceipt(cleanBase64, 'image/jpeg', {
        signal,
        onStageChange: (stage, stageMeta) => {
          if (!scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) return;
          setScanStage(stage);
          setIsRetrying(Boolean(stageMeta?.retrying));
        },
      });

      if (!scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) {
        return;
      }

      if (!parsed.reconciliation || parsed.reconciliation.issues.length > 0) {
        if (parsed.items && parsed.items.length > 0) {
          setIsRetrying(false);
          setScanStage('needs_correction');
          setCorrectionDraft(parsed);
          return;
        }
        throw new Error(t('receiptNeedsReview'));
      }

      createdBillId = commitVerifiedGalleryScan(parsed, processed, asset.base64, {
        runId,
        fingerprint,
      });

      if (parsed.printedTotalPresent === undefined) {
        showAppAlert(t('receiptNeedsReview'), t('checkPrintedTotal'), [{ text: t('acknowledge') }], 'info');
      }
    } catch (err: any) {
      if (isScanCancelledError(err) || !scanCoordinatorRef.current.isCurrent(runId) || !isMountedRef.current) {
        if (!committedBillRef.current && processedUriToClean) {
          void cleanupEphemeralReceiptUri(processedUriToClean);
        }
        return;
      }
      setIsAnalysisComplete(false);
      setIsRetrying(false);
      setScanStage('error');
      setCorrectionDraft(null);
      if (createdBillId) {
        deleteBill(createdBillId);
      }
      setPendingBillId(null);
      console.error('Gallery AI parsing error:', err);
      setAnalyzingError(getLocalizedScanErrorMessage(err, t));
    } finally {
      scanCoordinatorRef.current.finishRun(runId);
    }
  };

  /**
   * Handle picking photo from gallery and parsing via Gemini AI
   */
  const handlePickFromGallery = async () => {
    lightImpact();
    try {
      const result = await pickImageFromGallery({
        allowsEditing: false,
        base64: true,
        quality: 0.85,
      });

      if (!result.canceled && result.asset) {
        const asset = result.asset;
        if (!asset.base64) {
          showAppAlert(
            t('aiErrorTitle'),
            t('selectImageFailed'),
            [{ text: t('acknowledge') }],
            'warning'
          );
          return;
        }
        await runGalleryReceiptAnalysis({
          base64: asset.base64,
          uri: asset.uri,
          width: asset.width,
          height: asset.height,
        });
      }
    } catch (err: any) {
      setIsAiAnalyzing(false);
      setIsAnalysisComplete(false);
      setAnalyzingImageUri(null);
      setAnalyzingParsedBill(null);
      setAnalyzingError(null);
      setPendingBillId(null);
      console.error('Gallery picker error:', err);
      showAppAlert(
        t('aiErrorTitle'),
        t('galleryOpenFailed'),
        [{ text: t('acknowledge') }],
        'warning'
      );
    }
  };

  // Handle actions triggered from the global + New Bill pill menu in RootNavigator
  React.useEffect(() => {
    if (!pendingAction) return;
    onPendingActionHandled?.();
    if (pendingAction === 'manual') {
      setIsManualModalVisible(true);
    } else if (pendingAction === 'gallery') {
      void handlePickFromGallery();
    }
  }, [pendingAction]);

  const handleProceedFromHud = (resolvedBillId?: string) => {
    const targetBillId = resolvedBillId || activeBillIdRef.current || pendingBillId;
    if (targetBillId) {
      setActiveBill(targetBillId);
      // Navigate straight to ItemizerScreen BEFORE clearing the scanning overlay state
      // so the opaque HUD covers HomeScreen until ItemizerScreen mounts.
      if (onOpenItemizer) {
        onOpenItemizer(targetBillId);
      } else if (onOpenVerification) {
        onOpenVerification(targetBillId);
      } else {
        onOpenBillDetails(targetBillId);
      }
      // Fallback cleanup only if the host kept HomeScreen mounted.
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          if (!isMountedRef.current) return;
          setIsAiAnalyzing(false);
          setIsAnalysisComplete(false);
          setAnalyzingImageUri(null);
          setAnalyzingParsedBill(null);
          setAnalyzingError(null);
          setPendingBillId(null);
        });
      }
      return;
    }
    setIsAiAnalyzing(false);
    setIsAnalysisComplete(false);
    setAnalyzingImageUri(null);
    setAnalyzingParsedBill(null);
    setAnalyzingError(null);
    setPendingBillId(null);
  };

  // Filter out any empty bills (no items and 0 total) and any bills not belonging to the active user
  const validBills = bills.filter(
    (b) =>
      (!user?.id || isBillOwnedByUser(b, user.id)) &&
      ((b.items && b.items.length > 0) ||
        (b.taxSummary && b.taxSummary.grandTotal > 0) ||
        (b.manualTotalAmount && b.manualTotalAmount > 0) ||
        b.isManual ||
        b.status === 'draft')
  );

  // Auto-prune any lingering ghost bills from persistent store
  React.useEffect(() => {
    const now = Date.now();
    const ghostBills = bills.filter((b) => {
      const ageMs = now - new Date(b.createdAt || 0).getTime();
      return (
        (!b.items || b.items.length === 0) &&
        (!b.taxSummary || b.taxSummary.grandTotal === 0) &&
        (!b.manualTotalAmount || b.manualTotalAmount === 0) &&
        !b.isManual &&
        b.status !== 'draft' &&
        ageMs > 600000 // 10 minutes
      );
    });
    if (ghostBills.length > 0) {
      ghostBills.forEach((b) => deleteBill(b.id));
    }
  }, [bills, deleteBill]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title="Quota Pay"
        hideTitle={isWideWeb}
        titleLeading={!isWideWeb ? <QuotaLogo variant="badge" size={28} /> : undefined}
        titleOverlayNode={
          <AnimatedHeaderGreeting
            text={t('greeting', { name: user?.fullName?.split(' ')[0] || 'Quota' })}
            color={colors.textSecondary}
          />
        }
        rightAction={
          <AuthenticatedAccountMenu
            embedNotifications
            onNavigateToProfile={onOpenSettings}
            onNavigateToIban={onOpenIbanSetup || onOpenSettings}
            onNavigateToBill={(id) => {
              setActiveBill(id);
              onOpenBillDetails(id);
            }}
          />
        }
      />

      <ScrollView
        style={Platform.OS === 'web' ? ({ flex: 1, minHeight: 0, overflowY: 'auto' } as any) : undefined}
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && {
            paddingHorizontal: workspaceGutter,
            paddingTop: SPACING.xl,
            paddingBottom: 96,
          },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
          />
        }
      >
        <View
          style={[
            isWideWeb && {
              maxWidth: workspaceMaxWidth,
              width: '100%',
              alignSelf: 'center',
            },
          ]}
        >
          {/* Top Hero Card: Organizer Balance */}
          <BalanceCard noHorizontalMargin={isWideWeb} />

          {/* Recent & Active Splits directly below */}
          <View style={[styles.deckHeader, isWideWeb && { marginHorizontal: 0, marginTop: SPACING.md }]}>
            <Text numberOfLines={1} style={[styles.deckTitle, { color: colors.textSecondary }]}>
              {t('latestReceiptHeader')}
            </Text>
            {validBills.length > 0 && onOpenQuotas && (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={onOpenQuotas}
                style={[
                  styles.viewAllBtn,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.borderSubtle,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                  style={[styles.viewAllText, { color: colors.accent }]}
                >
                  {t('viewAllBtn')} ({validBills.length})
                </Text>
                <ChevronRight size={13} color={colors.accent} strokeWidth={2.5} />
              </TouchableOpacity>
            )}
          </View>

          <View
            style={[
              styles.deckList,
              isWideWeb && {
                marginHorizontal: 0,
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: 16,
              },
            ]}
          >
            {validBills.length === 0 ? (
              <View
                style={[
                  styles.emptyStateCard,
                  SHADOWS.card,
                  isWideWeb && { width: '100%' },
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.emptyIconBox,
                    { backgroundColor: colors.accentLight },
                  ]}
                >
                  <Receipt size={32} color={colors.accent} />
                </View>
                <Text
                  style={[styles.emptyStateTitle, { color: colors.textPrimary }]}
                >
                  {t('noActiveBillsTitle')}
                </Text>
                <Text
                  style={[
                    styles.emptyStateDesc,
                    { color: colors.textSecondary },
                  ]}
                >
                  {t('noActiveBillsDesc') ||
                    'Inquadra uno scontrino con la fotocamera o crea un conto per iniziare a dividere con i tuoi amici.'}
                </Text>
              </View>
            ) : (
              validBills.slice(0, isWideWeb ? 4 : 1).map((billItem) => (
                <View
                  key={billItem.id}
                  style={
                    isDesktopWeb
                      ? ({ width: 'calc(50% - 8px)' } as any)
                      : isWideWeb
                      ? { width: '100%' }
                      : undefined
                  }
                >
                  <TableCard
                    bill={billItem}
                    onPress={() => {
                      setActiveBill(billItem.id);
                      onOpenBillDetails(billItem.id);
                    }}
                    onLongPress={() => {
                      setSelectedBillForMenu(billItem);
                      setIsMenuOpen(true);
                    }}
                  />
                </View>
              ))
            )}
          </View>

          {isWideWeb && onOpenLegal && <LegalFooter onOpenLegal={onOpenLegal} compact />}
        </View>
      </ScrollView>

      {/* Floating Context Window for Scanned Receipts */}
      <ReceiptContextMenuModal
        visible={isMenuOpen}
        bill={selectedBillForMenu}
        onClose={() => {
          setIsMenuOpen(false);
          setSelectedBillForMenu(null);
        }}
        onOpenDetails={(id) => {
          setActiveBill(id);
          onOpenBillDetails(id);
        }}
        onOpenItemizer={(id) => {
          setActiveBill(id);
          const target = bills.find((b) => b.id === id);
          if (target?.isManual && onOpenManualBuilder) {
            onOpenManualBuilder(id);
          } else if (onOpenItemizer) {
            onOpenItemizer(id);
          } else {
            onOpenBillDetails(id);
          }
        }}
        onOpenVerification={(id) => {
          setActiveBill(id);
          if (onOpenVerification) {
            onOpenVerification(id);
          }
        }}
        onDeleteBill={(id) => {
          deleteBill(id);
        }}
      />

      {/* Neo-Fintech Receipt Processing Progress Steps & Bars HUD */}
      <ScanningOverlayHUD
        isScanning={isAiAnalyzing}
        isComplete={isAnalysisComplete}
        billId={activeBillIdRef.current || pendingBillId || null}
        receiptImageUri={analyzingImageUri}
        parsedBill={analyzingParsedBill}
        errorMessage={analyzingError}
        scanStage={scanStage}
        isRetrying={isRetrying}
        correctionDraft={correctionDraft}
        onConfirmCorrection={(corrected) => {
          const cap = processedCaptureRef.current;
          if (!cap) return;
          try {
            const newId = commitVerifiedGalleryScan(corrected, cap.processed, cap.fallbackBase64, {
              runId: cap.runId,
              fingerprint: cap.fingerprint,
            });
            handleProceedFromHud(newId);
          } catch (err: any) {
            setCorrectionDraft(null);
            setScanStage('error');
            setAnalyzingError(getLocalizedScanErrorMessage(err, t));
          }
        }}
        onRetry={() => {
          if (lastGalleryAssetRef.current) {
            void runGalleryReceiptAnalysis({
              ...lastGalleryAssetRef.current,
              allowDuplicate: true,
            });
          }
        }}
        onAddItem={(item) => {
          const targetBillId = activeBillIdRef.current || pendingBillId;
          if (targetBillId) {
            addItemToBill(targetBillId, item);
          }
        }}
        onSplit={handleProceedFromHud}
        onFinishedAnimation={() => handleProceedFromHud()}
        onCancel={() => {
          scanCoordinatorRef.current.cancelActive();
          if (!committedBillRef.current && processedCaptureRef.current?.processed.uri) {
            void cleanupEphemeralReceiptUri(processedCaptureRef.current.processed.uri);
          }
          processedCaptureRef.current = null;
          committedBillRef.current = false;
          if (pendingBillId) {
            deleteBill(pendingBillId);
            setPendingBillId(null);
          }
          activeBillIdRef.current = '';
          setScanStage('idle');
          setIsRetrying(false);
          setCorrectionDraft(null);
          setIsAiAnalyzing(false);
          setIsAnalysisComplete(false);
          setAnalyzingImageUri(null);
          setAnalyzingParsedBill(null);
          setAnalyzingError(null);
        }}
      />

      {/* Floating Manual Bill Creation Modal */}
      <FloatingBottomModal
        visible={isManualModalVisible}
        onClose={() => setIsManualModalVisible(false)}
      >
        <ScrollView
          ref={modalScrollRef}
          showsVerticalScrollIndicator={false}
          style={{ flexShrink: 1 }}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.modalHeader}>
            <View style={styles.modalTitleRow}>
              <Sparkles size={20} color={colors.accent} />
              <Text style={[styles.modalHeading, { color: colors.textPrimary }]}>
                {t('manualModalTitle')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setIsManualModalVisible(false)}
              style={[styles.closeIcon, { backgroundColor: colors.surfaceElevated }]}
            >
              <X size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          {/* Section: Title for the entries for the sub items */}
          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('restaurantNameLabel')}
            </Text>
            <TextInput
              testID="home-manual-title-input"
              value={quotaTitle}
              onChangeText={setQuotaTitle}
              onFocus={() => {
                setIsCurrencyDropdownOpen(false);
                setTimeout(() => {
                  modalScrollRef.current?.scrollTo({ y: 0, animated: true });
                }, 100);
              }}
              placeholder={t('restaurantPlaceholder')}
              placeholderTextColor={colors.textTertiary}
              style={[
                styles.textInput,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
          </View>

          {/* Section: Amount & Currency Dropdown (without "currency" title) */}
          <View style={[styles.inputGroup, { zIndex: isCurrencyDropdownOpen ? 100 : 1 }]}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('amountLabel')}
            </Text>
            <View style={styles.amountCurrencyRow}>
              <View
                style={[
                  styles.amountInputBox,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text style={[styles.amountCurrencyPrefix, { color: colors.accent }]}>
                  {CURRENCIES.find((c) => c.code === selectedCurrency)?.symbol || '€'}
                </Text>
                <TextInput
                  testID="home-manual-amount-input"
                  value={quotaAmount}
                  onChangeText={setQuotaAmount}
                  onFocus={() => {
                    setIsCurrencyDropdownOpen(false);
                    setTimeout(() => {
                      modalScrollRef.current?.scrollTo({ y: 65, animated: true });
                    }, 100);
                  }}
                  placeholder="0.00"
                  placeholderTextColor={colors.textTertiary}
                  keyboardType="decimal-pad"
                  style={[styles.amountTextInput, { color: colors.textPrimary }]}
                  returnKeyType="done"
                />
              </View>

              <View style={styles.currencyDropdownWrapper}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    setIsCurrencyDropdownOpen(!isCurrencyDropdownOpen);
                  }}
                  style={[
                    styles.currencyDropdownBtn,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: isCurrencyDropdownOpen ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.currencyDropdownBtnText, { color: colors.textPrimary }]}>
                    {CURRENCIES.find((c) => c.code === selectedCurrency)?.label || 'EUR (€)'}
                  </Text>
                  <ChevronDown
                    size={16}
                    color={colors.accent}
                    style={isCurrencyDropdownOpen ? { transform: [{ rotate: '180deg' }] } : undefined}
                  />
                </TouchableOpacity>

                {isCurrencyDropdownOpen && (
                  <View
                    style={[
                      styles.currencyDropdownMenu,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    {CURRENCIES.map((c) => {
                      const isSelected = selectedCurrency === c.code;
                      return (
                        <TouchableOpacity
                          key={c.code}
                          activeOpacity={0.75}
                          onPress={() => {
                            lightImpact();
                            setSelectedCurrency(c.code);
                            setIsCurrencyDropdownOpen(false);
                          }}
                          style={[
                            styles.currencyDropdownItem,
                            isSelected && { backgroundColor: colors.accentLight },
                          ]}
                        >
                          <Text
                            style={[
                              styles.currencyDropdownItemText,
                              {
                                color: isSelected ? colors.accent : colors.textPrimary,
                                fontWeight: isSelected ? '700' : '500',
                              },
                            ]}
                          >
                            {c.label}
                          </Text>
                          {isSelected && <Check size={14} color={colors.accent} strokeWidth={2.5} />}
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                )}
              </View>
            </View>
          </View>

          {/* Section: Manually add participants */}
          <View style={styles.inputGroup}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.label, { color: colors.textSecondary }]}>
                {t('participantsLabel')}
              </Text>
              <Text style={[styles.participantsCountBadge, { color: colors.accent }]}>
                {t('seatedCount', { count: 1 + participantsList.length })}
              </Text>
            </View>

            {/* Input Row */}
            <View style={styles.addParticipantRow}>
              <TextInput
                testID="home-manual-participant-input"
                value={newParticipantName}
                onChangeText={setNewParticipantName}
                onFocus={() => {
                  setIsCurrencyDropdownOpen(false);
                  setTimeout(() => {
                    modalScrollRef.current?.scrollTo({ y: 175, animated: true });
                  }, 120);
                }}
                placeholder={t('friendNamePlaceholder')}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.participantInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
                onSubmitEditing={handleAddParticipant}
                returnKeyType="done"
              />
              <TouchableOpacity
                testID="home-manual-add-participant-btn"
                onPress={handleAddParticipant}
                disabled={!newParticipantName.trim()}
                style={[
                  styles.addParticipantBtn,
                  {
                    backgroundColor: newParticipantName.trim() ? colors.accent : colors.surfaceElevated,
                    opacity: newParticipantName.trim() ? 1 : 0.6,
                  },
                ]}
              >
                <Plus
                  size={16}
                  color={newParticipantName.trim() ? '#FFFFFF' : colors.textTertiary}
                  strokeWidth={2.5}
                />
                <Text
                  style={[
                    styles.addParticipantBtnText,
                    { color: newParticipantName.trim() ? '#FFFFFF' : colors.textTertiary },
                  ]}
                >
                  {t('addBtn')}
                </Text>
              </TouchableOpacity>
            </View>

            {/* Suggested Quick Add Chips */}
            <View style={styles.suggestionsRow}>
              <Text style={[styles.suggestionsLabel, { color: colors.textTertiary }]}>
                {t('quickAddLabel')}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.suggestionsScroll}
              >
                {SUGGESTED_NAMES.filter((name) => !participantsList.includes(name)).map((name) => (
                  <TouchableOpacity
                    key={name}
                    testID={`home-manual-quick-add-${name.toLowerCase()}`}
                    onPress={() => {
                      lightImpact();
                      setParticipantsList([...participantsList, name]);
                    }}
                    style={[
                      styles.suggestedChip,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Plus size={11} color={colors.accent} strokeWidth={2.5} />
                    <Text style={[styles.suggestedChipText, { color: colors.textPrimary }]}>
                      {name}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {/* Active Seated Diners Chips */}
            <View style={styles.rosterChipsContainer}>
              {/* Organizer "You" */}
              <View
                style={[
                  styles.rosterChip,
                  {
                    backgroundColor: colors.accentLight,
                    borderColor: colors.accent,
                  },
                ]}
              >
                <Avatar name={user?.fullName || t('fallbackSelfName')} size={20} />
                <Text style={[styles.rosterChipText, { color: colors.accent, fontWeight: '700' }]}>
                  {user?.fullName?.split(' ')[0] || t('fallbackSelfName')} {t('meBadge')}
                </Text>
                <Crown size={12} color={colors.accent} />
              </View>

              {/* Added Friends */}
              {participantsList.map((name, index) => (
                <View
                  key={`${name}_${index}`}
                  style={[
                    styles.rosterChip,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Avatar name={name} size={20} />
                  <Text style={[styles.rosterChipText, { color: colors.textPrimary }]}>
                    {name}
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      lightImpact();
                      setParticipantsList(participantsList.filter((_, i) => i !== index));
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <X size={13} color={colors.textSecondary} />
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          </View>

          {/* Button: Create Quota */}
          <Button
            testID="home-manual-create-btn"
            title={t('createQuota')}
            onPress={handleCreateManualBill}
            disabled={!quotaTitle.trim()}
            style={{
              marginTop: SPACING.sm,
              marginBottom: SPACING.xs,
              ...(isWideWeb ? { alignSelf: 'flex-end', paddingHorizontal: SPACING.xxl } : {}),
            }}
          />
        </ScrollView>
      </FloatingBottomModal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: SPACING.md,
    paddingBottom: Platform.OS === 'web' ? SPACING.xxxl + 56 : SPACING.xs,
  },
  greetingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    minHeight: 18,
  },
  greetingText: {
    ...TYPOGRAPHY.kicker,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
    letterSpacing: 0.2,
    flexShrink: 1,
  },
  waveEmojiWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveEmoji: {
    fontSize: 14,
    lineHeight: 18,
  },
  desktopDashboardGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.xl,
  },
  desktopLeftCol: {
    flex: 0.95,
    minWidth: 0,
  },
  desktopRightCol: {
    flex: 1.05,
    minWidth: 0,
  },
  desktopQuickActionsCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    marginBottom: SPACING.xl,
  },
  desktopQuickTitle: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
    marginBottom: 4,
  },
  desktopQuickSubtitle: {
    fontSize: 13,
    lineHeight: 19,
    marginBottom: SPACING.lg,
  },
  desktopQuickBtnsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: SPACING.sm + 2,
  },
  desktopQuickPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
  },
  desktopQuickPrimaryText: {
    flexShrink: 1,
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  desktopQuickSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  desktopQuickSecondaryText: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
  },
  deckHeader: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  desktopSectionHeaderRow: {
    marginHorizontal: 0,
    minHeight: 28,
    marginBottom: SPACING.sm,
  },
  deckTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    flex: 1,
    flexShrink: 1,
  },
  viewAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  viewAllText: {
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  deckHint: {
    fontSize: 11,
    fontWeight: '600',
  },
  deckList: {
    marginHorizontal: SPACING.lg,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(20, 12, 8, 0.72)',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.xl,
  },
  modalBackdropDismiss: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  floatingModalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    padding: SPACING.xl,
    ...SHADOWS.modal,
  },
  analyzingOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(20, 12, 8, 0.78)',
    paddingHorizontal: SPACING.xl,
  },
  analyzingCard: {
    width: '100%',
    maxWidth: 320,
    padding: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    alignItems: 'center',
    gap: SPACING.md,
    ...SHADOWS.modal,
  },
  analyzingTitle: {
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
  analyzingDesc: {
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.lg,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  modalHeading: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '700',
    flexShrink: 1,
  },
  closeIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inputGroup: {
    marginBottom: SPACING.md,
  },
  label: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  textInput: {
    height: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 15,
  },
  emptyStateCard: {
    padding: SPACING.xl,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.xs,
  },
  emptyIconBox: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  emptyStateTitle: {
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 6,
    textAlign: 'center',
  },
  emptyStateDesc: {
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 0,
    maxWidth: 280,
  },
  emptyStateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 12,
    borderRadius: RADIUS.full,
  },
  emptyStateBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
  },
  amountCurrencyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  amountInputBox: {
    flex: 1,
    height: 48,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  amountCurrencyPrefix: {
    fontSize: 16,
    fontWeight: '800',
  },
  amountTextInput: {
    flex: 1,
    height: '100%',
    fontSize: 16,
    fontWeight: '700',
    padding: 0,
  },
  currencyDropdownWrapper: {
    width: 122,
    position: 'relative',
    zIndex: 100,
  },
  currencyDropdownBtn: {
    width: '100%',
    height: 48,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  currencyDropdownBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  currencyDropdownMenu: {
    position: 'absolute',
    top: 52,
    left: 0,
    right: 0,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    overflow: 'hidden',
    zIndex: 100,
    ...SHADOWS.floating,
  },
  currencyDropdownItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  currencyDropdownItemText: {
    fontSize: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  participantsCountBadge: {
    fontSize: 11,
    fontWeight: '700',
  },
  addParticipantRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  participantInput: {
    flex: 1,
    height: 44,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 14,
  },
  addParticipantBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    justifyContent: 'center',
  },
  addParticipantBtnText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  suggestionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    marginBottom: 8,
  },
  suggestionsLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  suggestionsScroll: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  suggestedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  suggestedChipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  rosterChipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  rosterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  rosterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
});

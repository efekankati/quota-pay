import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  FlatList,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Fuel,
  Lock,
  Minus,
  Pencil,
  Plus,
  PlusCircle,
  Receipt,
  RotateCcw,
  ShoppingBag,
  ShoppingCart,
  Tag,
  Ticket,
  Trash2,
  UtensilsCrossed,
  AlertTriangle,
  X,
} from 'lucide-react-native';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useBillStore } from '../../store/useBillStore';
import { FONT_FAMILIES, RADIUS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import {
  formatCurrency,
  fromScaledMinorUnits,
  parseMonetaryInput,
  roundToCurrency,
} from '../../utils/formatCurrency';
import {
  VALID_RECEIPT_CATEGORIES,
  resolveBillReceiptCategory,
} from '../../utils/receiptEngine';
import type { BillDiscount, LineItem, ReceiptCategory } from '../../types/bill';
import type { GeminiReceiptResult } from '../../services/ai/GeminiReceiptService';
import {
  type ScanCorrectionDraft,
  type ScanCorrectionDraftItem,
  type ScanPipelineStage,
  createCorrectionDraft, acceptCalculatedTotal, reviewCorrectionIssue,
  reconcileCorrectionDraft,
} from '../../utils/scanLifecycle';
import type { Issue } from '../../utils/receiptReconciliation';
import { QuotaLogo } from '../common/QuotaLogo';
import { FloatingBottomModal } from '../common/FloatingBottomModal';
import {
  ParsedOcrBillSummary,
  ParsedOcrLinePreview,
  ReceiptOcrSplitVisualizer,
} from './ReceiptOcrSplitVisualizer';

export interface ScanningHudNewItemPayload {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  isCoperto?: boolean;
}

interface ScanningOverlayHUDProps {
  isScanning: boolean;
  isComplete?: boolean;
  billId?: string | null;
  receiptImageUri?: string | null;
  parsedBill?: ParsedOcrBillSummary | null;
  errorMessage?: string | null;
  scanStage?: ScanPipelineStage;
  isRetrying?: boolean;
  correctionDraft?: GeminiReceiptResult | null;
  onConfirmCorrection?: (corrected: GeminiReceiptResult) => void;
  onFinishedAnimation?: () => void;
  /**
   * Invoked when the user taps the interactive top-right `SPLIT` button on the
   * ready receipt card. When omitted (legacy callers), falls back to `onFinishedAnimation`.
   */
  onSplit?: (billId?: string) => void;
  /**
   * Invoked when the user adds a missing item inside the inline receipt card.
   * When omitted, updates `useBillStore.addItemToBill` using `billId` (or `activeBillId`).
   */
  onAddItem?: (item: ScanningHudNewItemPayload) => void;
  onRetry?: () => void;
  onCancel?: () => void;
}

const CORRECTION_CURRENCIES = ['EUR', 'TRY', 'USD', 'GBP', 'CHF', 'PLN', 'CAD', 'AUD', 'JPY'];

function mapIssueToLabel(issue: Issue, t: (key: string, fallback?: string) => string): string {
  switch (issue) {
    case 'missing_total':
      return t('correctionIssueMissingTotal', 'Printed total missing');
    case 'unexplained_difference':
    case 'line_total_mismatch':
      return t('correctionIssueMismatch', 'Sum differs from printed total');
    case 'ambiguous_currency':
      return t('correctionIssueCurrency', 'Confirm currency');
    case 'ambiguous_discount':
      return t('correctionIssueDiscount', 'Check discount');
    case 'ambiguous_tax':
      return t('correctionIssueTax', 'Check VAT or tax');
    case 'duplicate_candidate':
      return t('correctionIssueDuplicate', 'Possible duplicate item');
    case 'incomplete_extraction':
      return t('correctionIssueIncomplete', 'Incomplete scan');
    default:
      return t('correctionIssueGeneric', 'Verify extracted amounts');
  }
}

interface ReviewLineItem extends ParsedOcrLinePreview {
  isNewlyAdded?: boolean;
  fullLineItem?: LineItem;
}

interface DeletedUndoSnapshot {
  item: ReviewLineItem;
  index: number;
  storeItem?: LineItem;
}

function formatCurrencyAmount(amount: number, currency = 'EUR'): string {
  return formatCurrency(amount, currency);
}

function getCategoryIcon(category: ReceiptCategory, size: number, color: string) {
  switch (category) {
    case 'restaurant':
      return <UtensilsCrossed size={size} color={color} strokeWidth={2.2} />;
    case 'grocery':
      return <ShoppingCart size={size} color={color} strokeWidth={2.2} />;
    case 'fuel_travel':
      return <Fuel size={size} color={color} strokeWidth={2.2} />;
    case 'activity':
      return <Ticket size={size} color={color} strokeWidth={2.2} />;
    case 'retail':
      return <ShoppingBag size={size} color={color} strokeWidth={2.2} />;
    case 'other':
    default:
      return <Receipt size={size} color={color} strokeWidth={2.2} />;
  }
}

const DashedDivider: React.FC<{ color: string }> = ({ color }) => {
  if (Platform.OS === 'web') {
    return (
      <View
        style={{
          width: '100%',
          borderBottomWidth: 1,
          borderStyle: 'dashed',
          borderBottomColor: color,
          flexShrink: 0,
        }}
      />
    );
  }
  return (
    <View
      style={{
        width: '100%',
        flexDirection: 'row',
        overflow: 'hidden',
        height: 1,
        gap: 4,
        flexShrink: 0,
      }}
    >
      {Array.from({ length: 52 }).map((_, idx) => (
        <View
          key={idx}
          style={{
            width: 5,
            height: 1,
            backgroundColor: color,
            opacity: 0.75,
          }}
        />
      ))}
    </View>
  );
};

interface AnimatedReceiptRowProps {
  item: ReviewLineItem;
  currency: string;
  reduceMotion: boolean;
  useNative: boolean;
  textPrimary: string;
  textTertiary: string;
  accent: string;
  accentLight: string;
  crimson: string;
  surfaceElevated: string;
  borderSubtle: string;
  isDark: boolean;
  canDelete: boolean;
  deleteA11yLabel: string;
  copertoLabel: string;
  onDelete: (item: ReviewLineItem) => void;
}

const AnimatedReceiptRow: React.FC<AnimatedReceiptRowProps> = React.memo(
  ({
    item,
    currency,
    reduceMotion,
    useNative,
    textPrimary,
    textTertiary,
    accent,
    accentLight,
    crimson,
    surfaceElevated,
    borderSubtle,
    isDark,
    canDelete,
    deleteA11yLabel,
    copertoLabel,
    onDelete,
  }) => {
    const opacity = useRef(new Animated.Value(item.isNewlyAdded && !reduceMotion ? 0 : 1)).current;
    const translateY = useRef(
      new Animated.Value(item.isNewlyAdded && !reduceMotion ? 10 : 0)
    ).current;
    const scale = useRef(
      new Animated.Value(item.isNewlyAdded && !reduceMotion ? 0.96 : 1)
    ).current;

    useEffect(() => {
      if (!item.isNewlyAdded || reduceMotion) {
        opacity.setValue(1);
        translateY.setValue(0);
        scale.setValue(1);
        return;
      }
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.spring(scale, {
          toValue: 1,
          damping: 20,
          stiffness: 280,
          mass: 0.85,
          useNativeDriver: useNative,
        }),
      ]).start();
    }, [item.isNewlyAdded, opacity, translateY, scale, reduceMotion, useNative]);

    const hasItemDiscount =
      item.originalPrice !== undefined &&
      item.discountAmount !== undefined &&
      item.discountAmount > 0 &&
      item.originalPrice > item.totalPrice;

    return (
      <Animated.View
        testID={`scanning-hud-item-row-${item.id}`}
        style={[
          styles.reviewItemRow,
          item.isNewlyAdded && {
            backgroundColor: isDark ? 'rgba(255, 107, 44, 0.12)' : 'rgba(255, 90, 31, 0.08)',
            borderRadius: RADIUS.sm,
            paddingHorizontal: 8,
            paddingVertical: 6,
            marginHorizontal: -8,
          },
          {
            opacity,
            transform: [{ translateY }, { scale }],
          },
        ]}
      >
        <View style={styles.reviewItemNameWrap}>
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={[styles.reviewItemName, { color: textPrimary }]}
          >
            {item.quantity > 1 ? (
              <Text style={[styles.reviewItemQty, { color: textTertiary }]}>
                {item.quantity}×{' '}
              </Text>
            ) : null}
            {item.name}
          </Text>

          <View style={styles.reviewItemBadgesRow}>
            {item.isCoperto ? (
              <View style={[styles.copertoMiniTag, { backgroundColor: accentLight }]}>
                <Text style={[styles.copertoMiniTagText, { color: accent }]}>{copertoLabel}</Text>
              </View>
            ) : null}

            {hasItemDiscount ? (
              <View style={[styles.itemDiscountPill, { backgroundColor: accentLight }]}>
                <Tag size={9.5} color={accent} strokeWidth={2.4} />
                <Text style={[styles.itemDiscountPillText, { color: accent }]} numberOfLines={1}>
                  -{formatCurrencyAmount(item.discountAmount!, currency)}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        <View style={styles.reviewItemRight}>
          <View style={styles.reviewPriceCol}>
            {hasItemDiscount ? (
              <Text
                style={[styles.reviewOriginalPriceStrike, { color: textTertiary }]}
                numberOfLines={1}
              >
                {formatCurrencyAmount(item.originalPrice!, currency)}
              </Text>
            ) : null}
            <Text style={[styles.reviewItemPrice, { color: textPrimary }]} numberOfLines={1}>
              {formatCurrencyAmount(item.totalPrice, currency)}
            </Text>
          </View>

          <TouchableOpacity
            testID={`scanning-hud-delete-item-${item.id}`}
            activeOpacity={0.7}
            disabled={!canDelete}
            onPress={() => onDelete(item)}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={deleteA11yLabel}
            accessibilityState={{ disabled: !canDelete }}
            style={[
              styles.rowDeleteBtn,
              {
                backgroundColor: surfaceElevated,
                borderColor: borderSubtle,
                opacity: canDelete ? 0.85 : 0.28,
              },
            ]}
          >
            <Trash2 size={13} color={canDelete ? crimson : textTertiary} strokeWidth={2.1} />
          </TouchableOpacity>
        </View>
      </Animated.View>
    );
  }
);

/**
 * Fullscreen Theme-Aware Receipt Analysis & Inline Confirmation Overlay (Web + iOS + Android).
 *
 * Uses a strict non-overlapping flex hierarchy respecting SafeAreaView insets:
 * - Fixed top header region (Logo + Close on row 1, Title on row 2, Stepper on row 3,
 *   Total/count + Category pills on row 4)
 * - Flex-bounded middle stage with `FlatList` (`flex: 1`, `minHeight: 0`) so 3 items or 80 items
 *   scroll cleanly without ever colliding with the header, "+ Add Missing Item" button, or footer
 * - Pinned totals summary (Subtotal, locked bill-level Discounts, Coperto only for restaurant > 0,
 *   VAT/Service if present, bold Total) and bottom safe-area footer with instant Undo toast
 */
export const ScanningOverlayHUD: React.FC<ScanningOverlayHUDProps> = ({
  isScanning,
  isComplete = false,
  billId,
  receiptImageUri,
  parsedBill,
  errorMessage,
  scanStage,
  isRetrying = false,
  correctionDraft,
  onConfirmCorrection,
  onFinishedAnimation,
  onSplit,
  onAddItem,
  onRetry,
  onCancel,
}) => {
  const { t } = useLanguageStore();
  const { colors, mode } = useThemeStore();
  const { lightImpact, successNotification } = useHaptics();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isDark = mode === 'dark';
  const isWeb = Platform.OS === 'web';
  const useNative = !isWeb;

  // Subscribe to live store bill when billId is provided so deletes, adds, undo, and category
  // switches immediately reflect the single source of truth.
  const storeBill = useBillStore((s) =>
    billId ? s.bills.find((b) => b.id === billId) : undefined
  );

  const [reduceMotion, setReduceMotion] = useState(false);
  const [hudPhase, setHudPhase] = useState<'analyzing' | 'review'>('analyzing');
  const [stageCenterHeight, setStageCenterHeight] = useState<number>(0);
  const [localReviewItems, setLocalReviewItems] = useState<ReviewLineItem[]>([]);
  const [newlyAddedIds, setNewlyAddedIds] = useState<string[]>([]);
  const [localCategory, setLocalCategory] = useState<ReceiptCategory | undefined>(undefined);
  const [undoSnapshot, setUndoSnapshot] = useState<DeletedUndoSnapshot | null>(null);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);

  // Embedded "Add Missing Item" centered modal state
  const [isAddItemModalOpen, setIsAddItemModalOpen] = useState(false);
  const [newItemName, setNewItemName] = useState('');
  const [newItemQuantity, setNewItemQuantity] = useState(1);
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemIsCoperto, setNewItemIsCoperto] = useState(false);
  const [addItemError, setAddItemError] = useState<string | null>(null);

  // Guided Correction Mode state (active only when `correctionDraft` prop is non-null)
  const [draftState, setDraftState] = useState<ScanCorrectionDraft | null>(null);
  const [draftTotalInput, setDraftTotalInput] = useState('');
  const [isCurrencyPickerOpen, setIsCurrencyPickerOpen] = useState(false);
  const [editingDraftItem, setEditingDraftItem] = useState<ScanCorrectionDraftItem | null>(null);
  const [editItemName, setEditItemName] = useState('');
  const [editItemQuantity, setEditItemQuantity] = useState(1);
  const [editItemTotal, setEditItemTotal] = useState('');
  const [editItemError, setEditItemError] = useState<string | null>(null);
  const [draftUndoItem, setDraftUndoItem] = useState<{
    item: ScanCorrectionDraftItem;
    index: number;
  } | null>(null);

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(10)).current;
  const reviewFadeAnim = useRef(new Animated.Value(0)).current;
  const reviewScaleAnim = useRef(new Animated.Value(0.97)).current;
  const reviewTranslateY = useRef(new Animated.Value(8)).current;
  const badgePulseAnim = useRef(new Animated.Value(1)).current;
  const splitBtnScaleAnim = useRef(new Animated.Value(1)).current;

  const itemsListRef = useRef<FlatList<ReviewLineItem>>(null);
  const autoScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didNotifyFinishedRef = useRef(false);
  const isExitingRef = useRef(false);
  const seededBillRef = useRef<ParsedOcrBillSummary | null>(null);

  const onFinishedRef = useRef(onFinishedAnimation);
  onFinishedRef.current = onFinishedAnimation;
  const onSplitRef = useRef(onSplit);
  onSplitRef.current = onSplit;

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => setReduceMotion(Boolean(enabled)))
      .catch(() => {});

    if (isWeb && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (mql.matches) setReduceMotion(true);
      const onChange = (e: MediaQueryListEvent) => setReduceMotion(e.matches);
      mql.addEventListener?.('change', onChange);
      return () => mql.removeEventListener?.('change', onChange);
    }
  }, [isWeb]);

  useEffect(() => {
    return () => {
      if (autoScrollTimerRef.current) clearTimeout(autoScrollTimerRef.current);
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);

  // Reset & smoothly enter when overlay opens
  useEffect(() => {
    if (isScanning) {
      didNotifyFinishedRef.current = false;
      isExitingRef.current = false;
      seededBillRef.current = null;
      setHudPhase('analyzing');
      setLocalReviewItems([]);
      setNewlyAddedIds([]);
      setLocalCategory(undefined);
      setUndoSnapshot(null);
      setIsCategoryModalOpen(false);
      setIsAddItemModalOpen(false);
      setAddItemError(null);
      if (undoTimerRef.current) {
        clearTimeout(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      reviewFadeAnim.setValue(0);
      reviewScaleAnim.setValue(reduceMotion ? 1 : 0.97);
      reviewTranslateY.setValue(reduceMotion ? 0 : 8);

      if (reduceMotion) {
        fadeAnim.setValue(1);
        slideAnim.setValue(0);
      } else {
        fadeAnim.setValue(0);
        slideAnim.setValue(10);
        Animated.parallel([
          Animated.timing(fadeAnim, {
            toValue: 1,
            duration: 240,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: useNative,
          }),
          Animated.timing(slideAnim, {
            toValue: 0,
            duration: 260,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: useNative,
          }),
        ]).start();
      }
    } else {
      fadeAnim.setValue(0);
      slideAnim.setValue(10);
      setHudPhase('analyzing');
      setIsAddItemModalOpen(false);
      setIsCategoryModalOpen(false);
      setUndoSnapshot(null);
    }
  }, [
    isScanning,
    fadeAnim,
    slideAnim,
    reviewFadeAnim,
    reviewScaleAnim,
    reviewTranslateY,
    reduceMotion,
    useNative,
  ]);

  // Seed local fallback review items once parsedBill arrives for this scan session
  useEffect(() => {
    if (!isScanning || !parsedBill) return;
    if (seededBillRef.current === parsedBill) return;
    seededBillRef.current = parsedBill;
    setLocalReviewItems(parsedBill.items.map((it) => ({ ...it, isNewlyAdded: false })));
    setLocalCategory(parsedBill.receiptCategory);
    setNewlyAddedIds([]);
    setUndoSnapshot(null);
  }, [isScanning, parsedBill]);

  // Seed Guided Correction draft when a flagged scan arrives
  useEffect(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    if (!isScanning || !correctionDraft) {
      setDraftState(null);
      setDraftTotalInput('');
      setEditingDraftItem(null);
      setIsCurrencyPickerOpen(false);
      setDraftUndoItem(null);
      return;
    }
    const seeded = createCorrectionDraft(correctionDraft);
    setDraftState(seeded);
    setDraftTotalInput(
      seeded.printedTotal !== null ? String(seeded.printedTotal) : ''
    );
    setEditingDraftItem(null);
    setIsCurrencyPickerOpen(false);
    setDraftUndoItem(null);
  }, [isScanning, correctionDraft]);

  const draftReconciliation = useMemo(() => {
    if (!draftState) return null;
    return reconcileCorrectionDraft(draftState);
  }, [draftState]);

  useEffect(() => {
    if (isScanning && isComplete && !errorMessage) {
      successNotification();
    }
  }, [isScanning, isComplete, errorMessage, successNotification]);

  // If error occurs while reviewing, fall back to analyzer error view
  useEffect(() => {
    if (errorMessage && hudPhase === 'review') {
      setHudPhase('analyzing');
    }
  }, [errorMessage, hudPhase]);

  const transitionToReview = useCallback(() => {
    if (errorMessage || (!parsedBill && !storeBill)) return;
    if (parsedBill) {
      setLocalReviewItems((prev) =>
        prev.length > 0 ? prev : parsedBill.items.map((it) => ({ ...it, isNewlyAdded: false }))
      );
    }
    setHudPhase('review');
    if (reduceMotion) {
      reviewFadeAnim.setValue(1);
      reviewScaleAnim.setValue(1);
      reviewTranslateY.setValue(0);
      return;
    }
    reviewFadeAnim.setValue(0);
    reviewScaleAnim.setValue(0.97);
    reviewTranslateY.setValue(8);
    Animated.parallel([
      Animated.timing(reviewFadeAnim, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.spring(reviewScaleAnim, {
        toValue: 1,
        damping: 22,
        stiffness: 260,
        mass: 0.9,
        useNativeDriver: useNative,
      }),
      Animated.timing(reviewTranslateY, {
        toValue: 0,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
    ]).start();
  }, [
    errorMessage,
    parsedBill,
    storeBill,
    reduceMotion,
    reviewFadeAnim,
    reviewScaleAnim,
    reviewTranslateY,
    useNative,
  ]);

  const handleProceedSplit = useCallback(() => {
    if (didNotifyFinishedRef.current || isExitingRef.current) return;
    isExitingRef.current = true;
    didNotifyFinishedRef.current = true;
    lightImpact();
    successNotification();

    const effectiveBillId = billId || useBillStore.getState().activeBillId || undefined;
    if (onSplitRef.current) {
      onSplitRef.current(effectiveBillId);
    } else {
      onFinishedRef.current?.();
    }
  }, [billId, lightImpact, successNotification]);

  const pulseSummaryBadge = useCallback(() => {
    if (reduceMotion) return;
    badgePulseAnim.stopAnimation();
    badgePulseAnim.setValue(1);
    Animated.sequence([
      Animated.timing(badgePulseAnim, {
        toValue: 1.07,
        duration: 120,
        easing: Easing.out(Easing.quad),
        useNativeDriver: useNative,
      }),
      Animated.spring(badgePulseAnim, {
        toValue: 1,
        damping: 16,
        stiffness: 260,
        useNativeDriver: useNative,
      }),
    ]).start();
  }, [badgePulseAnim, reduceMotion, useNative]);

  // Resolve effective category, items, bill-level discounts, and totals
  const effectiveCategory: ReceiptCategory = useMemo(() => {
    if (storeBill) return resolveBillReceiptCategory(storeBill);
    return localCategory || parsedBill?.receiptCategory || 'other';
  }, [storeBill, localCategory, parsedBill?.receiptCategory]);

  const isRestaurantReceipt = effectiveCategory === 'restaurant';

  const categoryLabelMap: Record<ReceiptCategory, string> = useMemo(
    () => ({
      restaurant: t('categoryRestaurant'),
      grocery: t('categoryGrocery'),
      fuel_travel: t('categoryFuelTravel'),
      activity: t('categoryActivity'),
      retail: t('categoryRetail'),
      other: t('categoryOther'),
    }),
    [t]
  );

  const newlyAddedSet = useMemo(() => new Set(newlyAddedIds), [newlyAddedIds]);

  const allReviewItems: ReviewLineItem[] = useMemo(() => {
    if (storeBill) {
      return storeBill.items.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        totalPrice: item.totalPrice,
        originalPrice: item.originalPrice,
        discountAmount: item.discountAmount,
        discountLabel: item.discountLabel,
        isCoperto: item.isCoperto,
        isNewlyAdded: newlyAddedSet.has(item.id),
        fullLineItem: item,
      }));
    }
    return localReviewItems;
  }, [storeBill, localReviewItems, newlyAddedSet]);

  // Regular items shown in the scrollable list (on restaurant receipts, coperto rows are
  // summarized in the coperto footer unless newly added by the user; on non-restaurant receipts,
  // all items are regular items).
  const displayListItems: ReviewLineItem[] = useMemo(() => {
    if (!isRestaurantReceipt) return allReviewItems;
    return allReviewItems.filter((it) => !it.isCoperto || it.isNewlyAdded);
  }, [allReviewItems, isRestaurantReceipt]);

  const billDiscounts: BillDiscount[] = useMemo(() => {
    const raw = storeBill?.billDiscounts ?? parsedBill?.billDiscounts ?? [];
    return raw.filter((d) => Number.isFinite(d.amount) && d.amount > 0);
  }, [storeBill?.billDiscounts, parsedBill?.billDiscounts]);

  const currency = storeBill?.currency || parsedBill?.currency || 'EUR';
  const billDiscountTotal = useMemo(() => {
    if (billDiscounts.length > 0) {
      return roundToCurrency(billDiscounts.reduce((sum, d) => sum + d.amount, 0), currency);
    }
    const rawTotal =
      storeBill?.discountTotal ??
      storeBill?.taxSummary?.discount ??
      parsedBill?.discountTotal ??
      0;
    return Math.max(0, roundToCurrency(rawTotal, currency));
  }, [currency, billDiscounts, storeBill?.discountTotal, storeBill?.taxSummary?.discount, parsedBill?.discountTotal]);

  const liveCopertoTotal = useMemo(() => {
    if (!isRestaurantReceipt) return 0;
    if (storeBill) {
      return Math.max(0, roundToCurrency((storeBill.taxSummary?.copertoTotal || 0), currency));
    }
    const fromItems = allReviewItems
      .filter((it) => it.isCoperto)
      .reduce((sum, it) => sum + (it.totalPrice || 0), 0);
    if (fromItems > 0) return roundToCurrency(fromItems, currency);
    return Math.max(0, roundToCurrency((parsedBill?.copertoTotal || 0), currency));
  }, [currency, isRestaurantReceipt, storeBill, allReviewItems, parsedBill?.copertoTotal]);

  const liveServiceFee = useMemo(() => {
    const summary = storeBill?.taxSummary;
    const raw = summary?.receiptRounding !== undefined
      ? summary.receiptRounding + (summary.additionalTax ?? summary.unverifiedAdjustment ?? 0)
      : summary?.serviceCharge ?? parsedBill?.serviceFee ?? 0;
    return Math.max(0, roundToCurrency(raw, currency));
  }, [currency, storeBill?.taxSummary, parsedBill?.serviceFee]);

  const liveVatAmount = useMemo(() => {
    // Only show explicit VAT row if parsedBill reported a positive VAT amount
    const raw = storeBill?.taxSummary.totalVat ?? parsedBill?.vatAmount ?? 0;
    return Math.max(0, roundToCurrency(raw, currency));
  }, [currency, storeBill?.taxSummary.totalVat, parsedBill?.vatAmount]);

  const regularItemsSubtotal = useMemo(() => {
    const sum = allReviewItems
      .filter((it) => !(isRestaurantReceipt && it.isCoperto))
      .reduce((acc, it) => acc + (it.totalPrice || 0), 0);
    return roundToCurrency(sum, currency);
  }, [currency, allReviewItems, isRestaurantReceipt]);

  const liveTotal = useMemo(() => {
    if (storeBill) {
      return Math.max(0, roundToCurrency((storeBill.taxSummary?.grandTotal || 0), currency));
    }
    const itemsSum = allReviewItems.reduce((acc, it) => acc + (it.totalPrice || 0), 0);
    return Math.max(
      0,
      roundToCurrency((itemsSum + liveServiceFee - billDiscountTotal), currency)
    );
  }, [currency, storeBill, allReviewItems, liveServiceFee, billDiscountTotal]);

  const totalItemsCount = displayListItems.length;
  const canDeleteRegularItem = displayListItems.length > 1;

  const hasCoperto = isRestaurantReceipt && liveCopertoTotal > 0;
  const hasServiceFee = liveServiceFee > 0;
  const hasVat = liveVatAmount > 0;
  const hasDiscount = billDiscountTotal > 0;
  const hasSubtotal = Boolean(
    regularItemsSubtotal > 0 &&
      (hasDiscount ||
        hasCoperto ||
        hasServiceFee ||
        hasVat ||
        regularItemsSubtotal !== liveTotal)
  );

  const openAddItemModal = useCallback(() => {
    lightImpact();
    setNewItemName('');
    setNewItemQuantity(1);
    setNewItemPrice('');
    setNewItemIsCoperto(false);
    setAddItemError(null);
    setIsAddItemModalOpen(true);
  }, [lightImpact]);

  const closeAddItemModal = useCallback(() => {
    lightImpact();
    setAddItemError(null);
    setIsAddItemModalOpen(false);
  }, [lightImpact]);

  const handleConfirmAddItem = useCallback(() => {
    const trimmedName = newItemName.trim();
    const effectiveCurrency = draftState?.currency || currency;
    const parsedPrice = parseMonetaryInput(newItemPrice, { currency: effectiveCurrency });
    if (!trimmedName || parsedPrice === null || parsedPrice <= 0) {
      setAddItemError(t('invalidItemError'));
      return;
    }

    const qty = Math.max(1, newItemQuantity);
    const roundedTotal = parsedPrice;
    const unitPrice = roundToCurrency(roundedTotal / qty, effectiveCurrency);

    if (draftState) {
      const addedDraft: ScanCorrectionDraftItem = {
        draftId: `draft_added_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: trimmedName,
        quantity: qty,
        unitPrice,
        totalPrice: roundedTotal,
        isCoperto: draftState.receiptCategory === 'restaurant' && newItemIsCoperto,
      };
      setDraftState((prev) =>
        prev ? { ...prev, items: [...prev.items, addedDraft] } : prev
      );
      successNotification();
      setIsAddItemModalOpen(false);
      setNewItemName('');
      setNewItemQuantity(1);
      setNewItemPrice('');
      setNewItemIsCoperto(false);
      setAddItemError(null);
      return;
    }

    const effectiveIsCoperto = isRestaurantReceipt && newItemIsCoperto;

    const targetBillId = billId || useBillStore.getState().activeBillId;
    const prevIds = new Set(
      (targetBillId
        ? useBillStore.getState().bills.find((b) => b.id === targetBillId)?.items
        : undefined
      )?.map((it) => it.id) || []
    );

    if (onAddItem) {
      onAddItem({
        name: trimmedName,
        quantity: qty,
        unitPrice,
        totalPrice: roundedTotal,
        isCoperto: effectiveIsCoperto,
      });
    } else if (targetBillId) {
      useBillStore.getState().addItemToBill(targetBillId, {
        name: trimmedName,
        quantity: qty,
        unitPrice,
        totalPrice: roundedTotal,
        isCoperto: effectiveIsCoperto,
      });
    }

    if (targetBillId) {
      const updatedBill = useBillStore.getState().bills.find((b) => b.id === targetBillId);
      const created = updatedBill?.items.find((it) => !prevIds.has(it.id));
      if (created) {
        setNewlyAddedIds((prev) => [...prev, created.id]);
      }
    } else {
      const addedItem: ReviewLineItem = {
        id: `hud_added_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: trimmedName,
        quantity: qty,
        totalPrice: roundedTotal,
        isCoperto: effectiveIsCoperto,
        isNewlyAdded: true,
      };
      setLocalReviewItems((prev) => [...prev, addedItem]);
    }

    successNotification();
    pulseSummaryBadge();
    setIsAddItemModalOpen(false);
    setNewItemName('');
    setNewItemQuantity(1);
    setNewItemPrice('');
    setNewItemIsCoperto(false);
    setAddItemError(null);

    if (autoScrollTimerRef.current) clearTimeout(autoScrollTimerRef.current);
    autoScrollTimerRef.current = setTimeout(() => {
      itemsListRef.current?.scrollToEnd({ animated: !reduceMotion });
    }, 80);
  }, [
    newItemName,
    newItemPrice,
    currency,
    draftState,
    newItemQuantity,
    newItemIsCoperto,
    isRestaurantReceipt,
    onAddItem,
    billId,
    t,
    successNotification,
    pulseSummaryBadge,
    reduceMotion,
  ]);

  const openEditDraftItem = useCallback(
    (item: ScanCorrectionDraftItem) => {
      lightImpact();
      setEditingDraftItem(item);
      setEditItemName(item.name);
      setEditItemQuantity(Math.max(1, Math.round(item.quantity)));
      setEditItemTotal(String(item.totalPrice));
      setEditItemError(null);
    },
    [lightImpact]
  );

  const handleSaveDraftItem = useCallback(() => {
    if (!editingDraftItem || !draftState) return;
    const trimmedName = editItemName.trim();
    const parsedTotal = parseMonetaryInput(editItemTotal, {
      currency: draftState.currency || 'EUR',
      allowZero: true,
    });
    if (!trimmedName || parsedTotal === null || parsedTotal < 0) {
      setEditItemError(t('invalidItemError'));
      return;
    }
    const qty = editItemQuantity;
    if (!Number.isInteger(qty) || qty < 1 || qty > 10000) {
      setEditItemError(t('invalidItemError'));
      return;
    }
    const effCur = draftState.currency || 'EUR';
    const unit = roundToCurrency(parsedTotal / qty, effCur);
    setDraftState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((row) =>
          row.draftId === editingDraftItem.draftId
            ? {
                ...row,
                name: trimmedName,
                quantity: qty,
                unitPrice: unit,
                totalPrice: parsedTotal,
              }
            : row
        ),
      };
    });
    successNotification();
    setEditingDraftItem(null);
    setEditItemError(null);
  }, [editingDraftItem, draftState, editItemName, editItemTotal, editItemQuantity, t, successNotification]);

  const handleDeleteDraftItem = useCallback(
    (item: ScanCorrectionDraftItem) => {
      if (!draftState || draftState.items.length <= 1) return;
      lightImpact();
      const idx = draftState.items.findIndex((row) => row.draftId === item.draftId);
      setDraftUndoItem({ item, index: idx >= 0 ? idx : draftState.items.length });
      setDraftState((prev) =>
        prev
          ? { ...prev, items: prev.items.filter((row) => row.draftId !== item.draftId) }
          : prev
      );
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      undoTimerRef.current = setTimeout(() => setDraftUndoItem(null), 4500);
    },
    [draftState, lightImpact]
  );

  const handleUndoDraftDelete = useCallback(() => {
    if (!draftUndoItem) return;
    lightImpact();
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    setDraftState((prev) => {
      if (!prev) return prev;
      if (prev.items.some((r) => r.draftId === draftUndoItem.item.draftId)) return prev;
      const next = [...prev.items];
      next.splice(Math.max(0, Math.min(next.length, draftUndoItem.index)), 0, draftUndoItem.item);
      return { ...prev, items: next };
    });
    setDraftUndoItem(null);
  }, [draftUndoItem, lightImpact]);

  const handleConfirmDraftCorrection = useCallback(() => {
    if (!draftReconciliation?.valid || !onConfirmCorrection) return;
    lightImpact();
    successNotification();
    onConfirmCorrection(draftReconciliation.result as GeminiReceiptResult);
  }, [draftReconciliation, onConfirmCorrection, lightImpact, successNotification]);

  const handleDeleteItem = useCallback(
    (item: ReviewLineItem) => {
      if (!canDeleteRegularItem) return;
      lightImpact();

      const targetBillId = billId || storeBill?.id;
      const sourceIndex = allReviewItems.findIndex((it) => it.id === item.id);
      const snapshot: DeletedUndoSnapshot = {
        item,
        index: sourceIndex >= 0 ? sourceIndex : allReviewItems.length,
        storeItem: item.fullLineItem,
      };

      if (targetBillId && storeBill) {
        useBillStore.getState().deleteLineItem(targetBillId, item.id);
      } else {
        setLocalReviewItems((prev) => prev.filter((it) => it.id !== item.id));
      }

      setUndoSnapshot(snapshot);
      pulseSummaryBadge();

      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
      undoTimerRef.current = setTimeout(() => {
        setUndoSnapshot(null);
      }, 4500);
    },
    [canDeleteRegularItem, lightImpact, billId, storeBill, allReviewItems, pulseSummaryBadge]
  );

  const handleUndoDelete = useCallback(() => {
    if (!undoSnapshot) return;
    lightImpact();
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }

    const targetBillId = billId || storeBill?.id;
    if (targetBillId && storeBill && undoSnapshot.storeItem) {
      useBillStore
        .getState()
        .restoreLineItem(targetBillId, undoSnapshot.storeItem, undoSnapshot.index);
    } else {
      setLocalReviewItems((prev) => {
        if (prev.some((it) => it.id === undoSnapshot.item.id)) return prev;
        const next = [...prev];
        const insertAt = Math.max(0, Math.min(next.length, undoSnapshot.index));
        next.splice(insertAt, 0, undoSnapshot.item);
        return next;
      });
    }

    setUndoSnapshot(null);
    successNotification();
    pulseSummaryBadge();
  }, [undoSnapshot, lightImpact, billId, storeBill, successNotification, pulseSummaryBadge]);

  const handleSelectCategory = useCallback(
    (nextCategory: ReceiptCategory) => {
      lightImpact();
      const targetBillId = billId || storeBill?.id;
      if (targetBillId && storeBill) {
        useBillStore.getState().setReceiptCategory(targetBillId, nextCategory);
      } else {
        setLocalCategory(nextCategory);
      }
      setIsCategoryModalOpen(false);
    },
    [lightImpact, billId, storeBill]
  );

  const renderReviewItem = useCallback(
    ({ item }: { item: ReviewLineItem }) => (
      <AnimatedReceiptRow
        item={item}
        currency={currency}
        reduceMotion={reduceMotion}
        useNative={useNative}
        textPrimary={colors.textPrimary}
        textTertiary={colors.textTertiary}
        accent={colors.accent}
        accentLight={colors.accentLight}
        crimson={colors.crimson}
        surfaceElevated={colors.surfaceElevated}
        borderSubtle={colors.borderSubtle}
        isDark={isDark}
        canDelete={canDeleteRegularItem}
        deleteA11yLabel={t('deleteItemA11y', { name: item.name })}
        copertoLabel={t('coperto')}
        onDelete={handleDeleteItem}
      />
    ),
    [
      currency,
      reduceMotion,
      useNative,
      colors.textPrimary,
      colors.textTertiary,
      colors.accent,
      colors.accentLight,
      colors.crimson,
      colors.surfaceElevated,
      colors.borderSubtle,
      isDark,
      canDeleteRegularItem,
      t,
      handleDeleteItem,
    ]
  );

  if (!isScanning) return null;

  const isCompactHeight = height < 700;
  const horizontalPadding = width < 390 ? 14 : 20;
  const stageWidth = Math.min(Math.max(width - horizontalPadding * 2, 280), 430);
  const analyzerStageHeight = Math.min(Math.max(Math.round(height * 0.42), 250), 390);
  const topInset = Math.max(insets.top + 8, isWeb ? 14 : 14);
  const bottomInset = Math.max(insets.bottom + 10, isWeb ? 16 : 16);

  const digitalSurface = isDark ? colors.surfaceElevated : '#FFFFFF';
  const cardBorder = isDark ? 'rgba(255, 107, 44, 0.38)' : 'rgba(255, 90, 31, 0.28)';
  const isCorrectionMode = Boolean(draftState && draftReconciliation && !errorMessage);
  const isReviewStage =
    !isCorrectionMode && hudPhase === 'review' && Boolean(parsedBill || storeBill) && !errorMessage;
  const isLongItemList = displayListItems.length > 5;
  const maxCardHeight =
    stageCenterHeight > 0
      ? Math.min(stageCenterHeight, height > 840 ? 620 : stageCenterHeight)
      : height > 840
      ? 620
      : undefined;

  const stageItems: Array<{ key: 'scan' | 'items' | 'split'; label: string }> = [
    { key: 'scan', label: t('ocrStageScan') },
    { key: 'items', label: t('ocrStageItems') },
    { key: 'split', label: t('ocrStageSplit') },
  ];

  const merchantName =
    storeBill?.restaurantName?.trim() ||
    parsedBill?.restaurantName?.trim() ||
    t('ocrReceiptFallbackMerchant');

  return (
    <Modal
      visible={isScanning}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={() => {
        if (isCurrencyPickerOpen) {
          setIsCurrencyPickerOpen(false);
          return;
        }
        if (editingDraftItem) {
          setEditingDraftItem(null);
          return;
        }
        if (isCategoryModalOpen) {
          setIsCategoryModalOpen(false);
          return;
        }
        if (isAddItemModalOpen) {
          closeAddItemModal();
          return;
        }
        onCancel?.();
      }}
    >
      <Animated.View
        testID="scanning-hud-root"
        style={[
          styles.fullscreenBackdrop,
          {
            backgroundColor: colors.background,
            opacity: fadeAnim,
            paddingTop: topInset,
            paddingBottom: bottomInset,
            paddingHorizontal: horizontalPadding,
          },
          isWeb ? ({ isolation: 'isolate', height: '100%', maxHeight: '100dvh' } as any) : undefined,
        ]}
      >
        {/* FIXED TOP HEADER REGION: Zero absolute positioning, 4 clean stacked rows */}
        <View style={[styles.headerRegion, { maxWidth: stageWidth }]}>
          {/* Row 1: Quota Logo + Close Button */}
          <View style={styles.topBarRow}>
            <View style={styles.brandRow}>
              <QuotaLogo variant="badge" size={26} />
              <Text
                style={[styles.brandTitle, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                Quota Pay
              </Text>
            </View>
            {onCancel ? (
              <TouchableOpacity
                testID="scanning-hud-close-btn"
                activeOpacity={0.72}
                onPress={onCancel}
                style={[
                  styles.cancelButton,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
                accessibilityRole="button"
                accessibilityLabel={t('cancel')}
              >
                <X size={18} color={colors.textSecondary} />
              </TouchableOpacity>
            ) : (
              <View style={styles.cancelSpacer} />
            )}
          </View>

          {/* Row 2: Screen Heading */}
          <Text
            testID="scanning-hud-heading"
            style={[
              styles.screenHeading,
              isCompactHeight && styles.screenHeadingCompact,
              { color: colors.textPrimary },
            ]}
            numberOfLines={1}
          >
            {isCorrectionMode
              ? t('correctionBannerTitle', 'Quick review needed')
              : isReviewStage
              ? t('ocrStatusReady')
              : t('processingReceiptTitle')}
          </Text>

          {/* Row 3 & Row 4 (Review Stage): Stepper Pills + Summary & Category Pills */}
          {isReviewStage && (
            <>
              <View style={styles.stagePillsRow} testID="scanning-hud-stepper">
                {stageItems.map((st, idx) => (
                  <React.Fragment key={st.key}>
                    <View
                      style={[
                        styles.stagePill,
                        {
                          backgroundColor: colors.accentLight,
                          borderColor: colors.accent,
                        },
                      ]}
                    >
                      <CheckCircle2 size={10.5} color={colors.accent} />
                      <Text
                        numberOfLines={1}
                        style={[styles.stagePillText, { color: colors.accent }]}
                      >
                        {st.label}
                      </Text>
                    </View>
                    {idx < stageItems.length - 1 && (
                      <View
                        style={[styles.stageConnector, { backgroundColor: colors.accent }]}
                      />
                    )}
                  </React.Fragment>
                ))}
              </View>

              <View style={styles.pillsMetaRow}>
                <Animated.View
                  testID="scanning-hud-summary-pill"
                  style={[
                    styles.dualBadgePill,
                    { transform: [{ scale: badgePulseAnim }] },
                    isWeb
                      ? ({ boxShadow: '0 0 16px rgba(255, 90, 31, 0.26)' } as any)
                      : {
                          shadowColor: colors.accent,
                          shadowOffset: { width: 0, height: 2 },
                          shadowOpacity: 0.24,
                          shadowRadius: 6,
                          elevation: 3,
                        },
                  ]}
                >
                  <View style={[styles.dualBadgeAmt, { backgroundColor: colors.accent }]}>
                    <Text style={styles.dualBadgeAmtText} numberOfLines={1}>
                      {formatCurrencyAmount(liveTotal, currency)}
                    </Text>
                  </View>
                  <View style={[styles.dualBadgeMeta, { backgroundColor: colors.accentSoft }]}>
                    <Text
                      style={[styles.dualBadgeMetaText, { color: colors.accentSoftInk }]}
                      numberOfLines={1}
                    >
                      {totalItemsCount}{' '}
                      {totalItemsCount === 1 ? t('itemSingular') : t('itemsPlural')}
                    </Text>
                  </View>
                </Animated.View>

                <TouchableOpacity
                  testID="scanning-hud-category-pill"
                  activeOpacity={0.78}
                  onPress={() => {
                    lightImpact();
                    setIsCategoryModalOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${t('receiptCategoryPickerTitle')}: ${categoryLabelMap[effectiveCategory]}`}
                  style={[
                    styles.categoryPill,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  {getCategoryIcon(effectiveCategory, 12.5, colors.accent)}
                  <Text
                    style={[styles.categoryPillText, { color: colors.textPrimary }]}
                    numberOfLines={1}
                  >
                    {categoryLabelMap[effectiveCategory]}
                  </Text>
                  <ChevronDown size={12} color={colors.textTertiary} />
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>

        {/* BOUNDED MIDDLE STAGE: flex: 1 + minHeight: 0 so card & list NEVER overflow header/footer */}
        <Animated.View
          onLayout={(e) => {
            const nextH = Math.floor(e.nativeEvent.layout.height);
            if (nextH > 0 && Math.abs(nextH - stageCenterHeight) > 1) {
              setStageCenterHeight(nextH);
            }
          }}
          style={[
            styles.stageCenter,
            { maxWidth: stageWidth, transform: [{ translateY: slideAnim }] },
            isWeb ? ({ minHeight: 0 } as any) : undefined,
          ]}
        >
          {isCorrectionMode && draftState && draftReconciliation ? (
            <View
              testID="scanning-hud-correction-card"
              style={[
                styles.reviewCard,
                styles.reviewCardExpanded,
                {
                  backgroundColor: digitalSurface,
                  borderColor: draftReconciliation.valid ? '#16A34A' : '#D97706',
                  maxHeight: maxCardHeight ?? '100%',
                },
                isWeb ? ({ minHeight: 0 } as any) : undefined,
              ]}
            >
              {/* Status / Reconciliation Banner */}
              <View
                style={[
                  styles.correctionBanner,
                  {
                    backgroundColor: draftReconciliation.valid
                      ? isDark
                        ? 'rgba(22, 163, 74, 0.16)'
                        : '#ECFDF5'
                      : isDark
                      ? 'rgba(217, 119, 6, 0.16)'
                      : '#FFFBEB',
                    borderColor: draftReconciliation.valid ? '#16A34A' : '#F59E0B',
                  },
                ]}
              >
                <View style={styles.correctionBannerTop}>
                  {draftReconciliation.valid ? (
                    <CheckCircle2 size={15} color="#15803D" />
                  ) : (
                    <AlertTriangle size={15} color="#B45309" />
                  )}
                  <Text
                    style={[
                      styles.correctionBannerText,
                      { color: draftReconciliation.valid ? '#15803D' : isDark ? '#FCD34D' : '#92400E' },
                    ]}
                  >
                    {draftReconciliation.valid
                      ? t('correctionTotalsMatch', 'Totals match')
                      : mapIssueToLabel(
                          draftReconciliation.reconciliation.issues[0] ||
                            draftState.sourceIssues[0] ||
                            'unexplained_difference',
                          t
                        )}
                  </Text>
                </View>

                {draftReconciliation.warnings.map(issue => (
                  <TouchableOpacity key={issue} accessibilityRole="button"
                    onPress={() => setDraftState(prev => prev ? reviewCorrectionIssue(prev, issue) : prev)}>
                    <Text style={{ color: colors.accent, paddingVertical: 8 }}>
                      {t('confirmPaidBtn')} · {mapIssueToLabel(issue, t)}
                      {issue === 'ambiguous_tax' && ' · ' + formatCurrencyAmount(draftState.vatAmount + draftState.additionalTax, draftState.currency || 'EUR')}
                      {issue === 'ambiguous_discount' && ' · ' + formatCurrencyAmount(draftReconciliation.result.discountTotal || 0, draftState.currency || 'EUR')}
                    </Text>
                  </TouchableOpacity>
                ))}
                <View style={styles.correctionMetricsRow}>
                  <View style={styles.correctionMetricCol}>
                    <Text style={[styles.correctionMetricLabel, { color: colors.textTertiary }]}>
                      {t('correctionCalculatedTotal', 'Calculated total')}
                    </Text>
                    <Text style={[styles.correctionMetricVal, { color: colors.textPrimary }]}>
                      {formatCurrencyAmount(draftReconciliation.calculatedTotal, draftState.currency || 'EUR')}
                    </Text>
                  </View>
                  <View style={styles.correctionMetricCol}>
                    <Text style={[styles.correctionMetricLabel, { color: colors.textTertiary }]}>
                      {t('correctionPrintedTotal', 'Printed total')}
                    </Text>
                    <Text style={[styles.correctionMetricVal, { color: colors.textPrimary }]}>
                      {draftReconciliation.reconciliation.printedTotal !== null
                        ? formatCurrencyAmount(
                            draftReconciliation.reconciliation.printedTotal,
                            draftState.currency || 'EUR'
                          )
                        : '—'}
                    </Text>
                  </View>
                  {draftReconciliation.reconciliation.differenceMinor !== null &&
                  draftReconciliation.reconciliation.differenceMinor !== 0 ? (
                    <View style={styles.correctionMetricCol}>
                      <Text style={[styles.correctionMetricLabel, { color: colors.textTertiary }]}>
                        {t('correctionDifference', 'Difference')}
                      </Text>
                      <Text style={[styles.correctionMetricVal, { color: '#B45309' }]}>
                        {formatCurrencyAmount(
                          fromScaledMinorUnits(
                            draftReconciliation.reconciliation.differenceMinor,
                            draftState.currency || 'EUR'
                          ),
                          draftState.currency || 'EUR'
                        )}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {/* Compact Merchant + Currency + Printed Total Controls */}
              <View style={styles.correctionInputsRow}>
                <TextInput
                  testID="correction-merchant-input"
                  value={draftState.restaurantName}
                  onChangeText={(txt) =>
                    setDraftState((prev) => (prev ? { ...prev, restaurantName: txt } : prev))
                  }
                  placeholder={t('correctionMerchantLabel', 'Merchant')}
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.correctionInput,
                    {
                      flex: 1.4,
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                />
                <TouchableOpacity
                  testID="correction-currency-btn"
                  activeOpacity={0.78}
                  onPress={() => {
                    lightImpact();
                    setIsCurrencyPickerOpen(true);
                  }}
                  style={[
                    styles.correctionCurrencyBtn,
                    {
                      backgroundColor: colors.surface,
                      borderColor: draftReconciliation.validCurrency ? colors.border : '#F59E0B',
                    },
                  ]}
                >
                  <Text style={[styles.correctionCurrencyText, { color: colors.textPrimary }]}>
                    {draftState.currency || '—'}
                  </Text>
                  <ChevronDown size={12} color={colors.textTertiary} />
                </TouchableOpacity>
              </View>

              <View style={styles.correctionTotalInputRow}>
                <TextInput
                  testID="correction-printed-total-input"
                  value={draftTotalInput}
                  onChangeText={(txt) => {
                    setDraftTotalInput(txt);
                    const parsedVal = parseMonetaryInput(txt, {
                      currency: draftState.currency || 'EUR',
                      allowZero: true,
                    });
                    setDraftState((prev) =>
                      prev
                        ? {
                            ...prev,
                            printedTotal: parsedVal,
                            useCalculatedTotal: false,
                          }
                        : prev
                    );
                  }}
                  keyboardType="decimal-pad"
                  placeholder={t('correctionPrintedTotal', 'Printed total')}
                  placeholderTextColor={colors.textTertiary}
                  style={[
                    styles.correctionInput,
                    {
                      flex: 1,
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                />
                <TouchableOpacity
                  testID="correction-use-calculated-btn"
                  disabled={draftState.originalPrintedTotal !== null || draftState.printedTotal !== null}
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    setDraftState(prev => prev ? acceptCalculatedTotal(prev) : prev);
                  }}
                  style={[
                    styles.correctionUseCalcBtn,
                    {
                      backgroundColor: colors.accentLight,
                      borderColor: colors.accent,
                    },
                  ]}
                >
                  <Text style={[styles.correctionUseCalcText, { color: colors.accent }]} numberOfLines={1}>
                    {t('correctionUseCalculatedBtn', 'Use calculated total')}
                  </Text>
                </TouchableOpacity>
              </View>

              <DashedDivider color={colors.border} />

              {/* Editable Items List */}
              <View style={[styles.itemsListContainerExpanded, isWeb ? ({ minHeight: 0 } as any) : undefined]}>
                <FlatList
                  testID="correction-items-list"
                  data={draftState.items}
                  keyExtractor={(item) => item.draftId}
                  style={[styles.itemsFlatListExpanded, isWeb ? ({ minHeight: 0, overflowY: 'auto' } as any) : undefined]}
                  contentContainerStyle={styles.itemsScrollContent}
                  showsVerticalScrollIndicator
                  renderItem={({ item }) => (
                    <View style={styles.reviewItemRow}>
                      <View style={styles.reviewItemNameWrap}>
                        <Text
                          numberOfLines={2}
                          style={[styles.reviewItemName, { color: colors.textPrimary }]}
                        >
                          {item.quantity > 1 ? (
                            <Text style={[styles.reviewItemQty, { color: colors.textTertiary }]}>
                              {item.quantity}×{' '}
                            </Text>
                          ) : null}
                          {item.name}
                        </Text>
                      </View>
                      <View style={styles.reviewItemRight}>
                        <Text style={[styles.reviewItemPrice, { color: colors.textPrimary }]}>
                          {formatCurrencyAmount(item.totalPrice, draftState.currency || 'EUR')}
                        </Text>
                        <TouchableOpacity
                          testID={`correction-edit-item-${item.draftId}`}
                          activeOpacity={0.72}
                          onPress={() => openEditDraftItem(item)}
                          style={[
                            styles.rowDeleteBtn,
                            { backgroundColor: colors.surface, borderColor: colors.borderSubtle },
                          ]}
                          accessibilityLabel={t('correctionEditItemTitle', 'Edit item')}
                        >
                          <Pencil size={12.5} color={colors.textSecondary} strokeWidth={2.1} />
                        </TouchableOpacity>
                        <TouchableOpacity
                          testID={`correction-delete-item-${item.draftId}`}
                          activeOpacity={0.72}
                          disabled={draftState.items.length <= 1}
                          onPress={() => handleDeleteDraftItem(item)}
                          style={[
                            styles.rowDeleteBtn,
                            {
                              backgroundColor: colors.surface,
                              borderColor: colors.borderSubtle,
                              opacity: draftState.items.length > 1 ? 0.85 : 0.3,
                            },
                          ]}
                          accessibilityLabel={t('deleteItemA11y', { name: item.name })}
                        >
                          <Trash2
                            size={12.5}
                            color={draftState.items.length > 1 ? colors.crimson : colors.textTertiary}
                            strokeWidth={2.1}
                          />
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                />
              </View>

              <View style={styles.pinnedCardBottom}>
                <TouchableOpacity
                  testID="correction-add-item-btn"
                  activeOpacity={0.78}
                  onPress={openAddItemModal}
                  style={[
                    styles.addMissingItemBtn,
                    {
                      borderColor: isDark
                        ? 'rgba(255, 107, 44, 0.45)'
                        : 'rgba(255, 90, 31, 0.35)',
                      backgroundColor: isDark
                        ? 'rgba(255, 107, 44, 0.08)'
                        : 'rgba(255, 90, 31, 0.05)',
                    },
                  ]}
                >
                  <PlusCircle size={15} color={colors.accent} strokeWidth={2.4} />
                  <Text style={[styles.addMissingItemBtnText, { color: colors.accent }]}>
                    {t('addItemModalTitle')}
                  </Text>
                </TouchableOpacity>

                <View style={styles.correctionFooterActions}>
                  {onRetry ? (
                    <TouchableOpacity
                      testID="correction-retry-btn"
                      activeOpacity={0.8}
                      onPress={onRetry}
                      style={[
                        styles.correctionSecondaryBtn,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <RotateCcw size={14} color={colors.textPrimary} />
                      <Text style={[styles.correctionSecondaryText, { color: colors.textPrimary }]} numberOfLines={1}>
                        {t('ocrRetryBtn')}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    testID="correction-confirm-btn"
                    activeOpacity={0.85}
                    disabled={!draftReconciliation.valid}
                    onPress={handleConfirmDraftCorrection}
                    style={[
                      styles.correctionPrimaryBtn,
                      {
                        backgroundColor: draftReconciliation.valid ? colors.accent : colors.border,
                        opacity: draftReconciliation.valid ? 1 : 0.6,
                      },
                    ]}
                  >
                    <Check size={15} color="#FFFFFF" strokeWidth={2.6} />
                    <Text style={styles.correctionPrimaryText} numberOfLines={1}>
                      {t('correctionConfirmSplitBtn', 'Confirm & Split')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : !isReviewStage ? (
            <View style={styles.analyzerCenterWrap}>
              <ReceiptOcrSplitVisualizer
                receiptImageUri={receiptImageUri}
                parsedBill={parsedBill}
                isComplete={isComplete}
                errorMessage={errorMessage}
                scanStage={scanStage}
                isRetrying={isRetrying}
                onRevealComplete={transitionToReview}
                onSkipHold={transitionToReview}
                onRetry={onRetry}
                onCancel={onCancel}
                stageWidth={Math.min(stageWidth, 380)}
                stageHeight={analyzerStageHeight}
              />
            </View>
          ) : (
            <Animated.View
              style={[
                styles.reviewWrapper,
                {
                  opacity: reviewFadeAnim,
                  transform: [{ translateY: reviewTranslateY }, { scale: reviewScaleAnim }],
                },
                isWeb ? ({ minHeight: 0 } as any) : undefined,
              ]}
            >
              {/* Inline Interactive Digitized Receipt Card (flex-bounded) */}
              <View
                testID="scanning-hud-receipt-card"
                style={[
                  styles.reviewCard,
                  isLongItemList ? styles.reviewCardExpanded : styles.reviewCardCompact,
                  {
                    backgroundColor: digitalSurface,
                    borderColor: cardBorder,
                    maxHeight: maxCardHeight ?? '100%',
                  },
                  isWeb
                    ? ({
                        minHeight: 0,
                        boxShadow: isDark
                          ? '0 18px 46px rgba(0, 0, 0, 0.52)'
                          : '0 14px 38px rgba(26, 17, 12, 0.13)',
                      } as any)
                    : {
                        shadowColor: '#000000',
                        shadowOffset: { width: 0, height: 10 },
                        shadowOpacity: isDark ? 0.48 : 0.13,
                        shadowRadius: 18,
                        elevation: 9,
                      },
                ]}
              >
                {/* Pinned Card Header: Merchant Name + SPLIT Button */}
                <View style={styles.reviewHeader}>
                  <View style={styles.reviewMerchantWrap}>
                    <Text
                      testID="scanning-hud-merchant-name"
                      numberOfLines={2}
                      ellipsizeMode="tail"
                      style={[
                        styles.reviewMerchantName,
                        { color: colors.textPrimary },
                        isWeb ? ({ overflowWrap: 'break-word' } as any) : undefined,
                      ]}
                    >
                      {merchantName}
                    </Text>
                  </View>

                  <Animated.View
                    style={[styles.splitBtnWrap, { transform: [{ scale: splitBtnScaleAnim }] }]}
                  >
                    <TouchableOpacity
                      testID="scanning-hud-split-btn"
                      activeOpacity={0.85}
                      accessibilityRole="button"
                      accessibilityLabel={t('ocrStageSplit')}
                      onPressIn={() => {
                        if (reduceMotion) return;
                        Animated.timing(splitBtnScaleAnim, {
                          toValue: 0.94,
                          duration: 90,
                          useNativeDriver: useNative,
                        }).start();
                      }}
                      onPressOut={() => {
                        if (reduceMotion) return;
                        Animated.spring(splitBtnScaleAnim, {
                          toValue: 1,
                          damping: 18,
                          stiffness: 280,
                          useNativeDriver: useNative,
                        }).start();
                      }}
                      onPress={handleProceedSplit}
                      style={[
                        styles.splitBadgeBtn,
                        { backgroundColor: colors.accent },
                        isWeb
                          ? ({ boxShadow: '0 4px 14px rgba(255, 90, 31, 0.34)' } as any)
                          : {
                              shadowColor: colors.accent,
                              shadowOffset: { width: 0, height: 3 },
                              shadowOpacity: 0.32,
                              shadowRadius: 7,
                              elevation: 4,
                            },
                      ]}
                    >
                      <Text style={styles.splitBadgeBtnText} numberOfLines={1}>
                        {t('ocrStageSplit')}
                      </Text>
                      <ArrowRight size={13} color="#FFFFFF" strokeWidth={2.8} />
                    </TouchableOpacity>
                  </Animated.View>
                </View>

                <DashedDivider color={colors.border} />

                {/* Bounded Scrollable Items List (flex: 1 + minHeight: 0, zero clipping into button) */}
                <View
                  style={[
                    isLongItemList ? styles.itemsListContainerExpanded : styles.itemsListContainerCompact,
                    isWeb ? ({ minHeight: 0 } as any) : undefined,
                  ]}
                >
                  <FlatList
                    ref={itemsListRef}
                    testID="scanning-hud-items-list"
                    data={displayListItems}
                    keyExtractor={(item) => item.id}
                    renderItem={renderReviewItem}
                    style={[
                      isLongItemList ? styles.itemsFlatListExpanded : styles.itemsFlatListCompact,
                      isWeb ? ({ minHeight: 0, overflowY: 'auto' } as any) : undefined,
                    ]}
                    contentContainerStyle={styles.itemsScrollContent}
                    showsVerticalScrollIndicator
                    indicatorStyle={isDark ? 'white' : 'black'}
                    nestedScrollEnabled
                    initialNumToRender={16}
                    maxToRenderPerBatch={14}
                    windowSize={7}
                    removeClippedSubviews={Platform.OS !== 'web'}
                  />
                </View>

                {/* Pinned Bottom Action + Read-Only Totals Footer */}
                <View style={styles.pinnedCardBottom}>
                  <TouchableOpacity
                    testID="scanning-hud-add-missing-item-btn"
                    activeOpacity={0.78}
                    accessibilityRole="button"
                    accessibilityLabel={t('addItemModalTitle')}
                    onPress={openAddItemModal}
                    style={[
                      styles.addMissingItemBtn,
                      {
                        borderColor: isDark
                          ? 'rgba(255, 107, 44, 0.45)'
                          : 'rgba(255, 90, 31, 0.35)',
                        backgroundColor: isDark
                          ? 'rgba(255, 107, 44, 0.08)'
                          : 'rgba(255, 90, 31, 0.05)',
                      },
                    ]}
                  >
                    <PlusCircle size={15} color={colors.accent} strokeWidth={2.4} />
                    <Text style={[styles.addMissingItemBtnText, { color: colors.accent }]}>
                      {t('addItemModalTitle')}
                    </Text>
                  </TouchableOpacity>

                  <DashedDivider color={colors.border} />

                  <View style={styles.reviewFooter} testID="scanning-hud-totals-footer">
                    {hasSubtotal && (
                      <View style={styles.reviewSubRow}>
                        <Text style={[styles.reviewSubLabel, { color: colors.textSecondary }]}>
                          {t('subtotal')}
                        </Text>
                        <Text
                          testID="scanning-hud-subtotal-amount"
                          style={[styles.reviewSubVal, { color: colors.textSecondary }]}
                        >
                          {formatCurrencyAmount(regularItemsSubtotal, currency)}
                        </Text>
                      </View>
                    )}

                    {/* Read-Only Locked Bill-Level Discounts (non-deletable) */}
                    {hasDiscount &&
                      (billDiscounts.length > 0 ? (
                        billDiscounts.map((disc) => (
                          <View
                            key={disc.id}
                            testID={`scanning-hud-bill-discount-${disc.id}`}
                            style={styles.reviewSubRow}
                            accessibilityLabel={`${disc.label}: -${formatCurrencyAmount(disc.amount, currency)} (${t('lockedDiscountHint')})`}
                          >
                            <View style={styles.lockedDiscountLabelWrap}>
                              <Lock size={10.5} color={colors.accent} strokeWidth={2.3} />
                              <Text
                                numberOfLines={1}
                                ellipsizeMode="tail"
                                style={[styles.reviewSubLabel, { color: colors.accent }]}
                              >
                                {disc.label || t('discountRow')}
                              </Text>
                            </View>
                            <Text style={[styles.reviewSubVal, { color: colors.accent }]}>
                              -{formatCurrencyAmount(disc.amount, currency)}
                            </Text>
                          </View>
                        ))
                      ) : (
                        <View
                          testID="scanning-hud-bill-discount-summary"
                          style={styles.reviewSubRow}
                        >
                          <View style={styles.lockedDiscountLabelWrap}>
                            <Lock size={10.5} color={colors.accent} strokeWidth={2.3} />
                            <Text style={[styles.reviewSubLabel, { color: colors.accent }]}>
                              {t('discountRow')}
                            </Text>
                          </View>
                          <Text style={[styles.reviewSubVal, { color: colors.accent }]}>
                            -{formatCurrencyAmount(billDiscountTotal, currency)}
                          </Text>
                        </View>
                      ))}

                    {/* Coperto: ONLY shown on restaurant receipts when > 0 */}
                    {hasCoperto && (
                      <View style={styles.reviewSubRow} testID="scanning-hud-coperto-row">
                        <Text
                          numberOfLines={1}
                          style={[styles.reviewSubLabel, { color: colors.textSecondary }]}
                        >
                          {t('copertoRow')}
                        </Text>
                        <Text style={[styles.reviewSubVal, { color: colors.textSecondary }]}>
                          {formatCurrencyAmount(liveCopertoTotal, currency)}
                        </Text>
                      </View>
                    )}

                    {hasServiceFee && (
                      <View style={styles.reviewSubRow}>
                        <Text style={[styles.reviewSubLabel, { color: colors.textSecondary }]}>
                          {parsedBill?.serviceFee ? t('serviceFeeLabel') : t('receiptAdjustments')}
                        </Text>
                        <Text style={[styles.reviewSubVal, { color: colors.textSecondary }]}>
                          {formatCurrencyAmount(liveServiceFee, currency)}
                        </Text>
                      </View>
                    )}

                    {hasVat && (
                      <View style={styles.reviewSubRow}>
                        <Text style={[styles.reviewSubLabel, { color: colors.textSecondary }]}>
                          {t('vat')}
                        </Text>
                        <Text style={[styles.reviewSubVal, { color: colors.textSecondary }]}>
                          {formatCurrencyAmount(liveVatAmount, currency)}
                        </Text>
                      </View>
                    )}

                    <View style={styles.reviewTotalRow}>
                      <Text style={[styles.reviewTotalLabel, { color: colors.textPrimary }]}>
                        {t('totalLabel')}
                      </Text>
                      <Text
                        testID="scanning-hud-total-amount"
                        style={[styles.reviewTotalVal, { color: colors.accent }]}
                      >
                        {formatCurrencyAmount(liveTotal, currency)}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>
            </Animated.View>
          )}
        </Animated.View>

        {/* FIXED BOTTOM SAFE-AREA FOOTER: Undo Toast OR Helper Caption */}
        <View style={[styles.footerSection, { maxWidth: stageWidth }]}>
          {draftUndoItem ? (
            <View
              testID="correction-undo-toast"
              style={[
                styles.undoToastBar,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.accent,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[styles.undoToastText, { color: colors.textPrimary }]}
              >
                {t('itemRemovedToast', { name: draftUndoItem.item.name })}
              </Text>
              <TouchableOpacity
                testID="correction-undo-btn"
                activeOpacity={0.78}
                onPress={handleUndoDraftDelete}
                style={[styles.undoActionBtn, { backgroundColor: colors.accent }]}
                accessibilityRole="button"
                accessibilityLabel={t('undoAction')}
              >
                <RotateCcw size={12} color="#FFFFFF" strokeWidth={2.4} />
                <Text style={styles.undoActionBtnText}>{t('undoAction')}</Text>
              </TouchableOpacity>
            </View>
          ) : undoSnapshot ? (
            <View
              testID="scanning-hud-undo-toast"
              style={[
                styles.undoToastBar,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.accent,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                ellipsizeMode="tail"
                style={[styles.undoToastText, { color: colors.textPrimary }]}
              >
                {t('itemRemovedToast', { name: undoSnapshot.item.name })}
              </Text>
              <TouchableOpacity
                testID="scanning-hud-undo-btn"
                activeOpacity={0.78}
                onPress={handleUndoDelete}
                style={[styles.undoActionBtn, { backgroundColor: colors.accent }]}
                accessibilityRole="button"
                accessibilityLabel={t('undoAction')}
              >
                <RotateCcw size={12} color="#FFFFFF" strokeWidth={2.4} />
                <Text style={styles.undoActionBtnText}>{t('undoAction')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <Text
              testID="scanning-hud-footer-caption"
              style={[styles.footerExplanation, { color: colors.textSecondary }]}
              numberOfLines={2}
            >
              {isCorrectionMode
                ? t('correctionBannerSubtitle', 'Adjust items or the printed total until everything balances.')
                : isReviewStage
                ? t('verificationSubtitle')
                : t('processingExplanation')}
            </Text>
          )}
        </View>
      </Animated.View>

      {/* Receipt Category Picker Modal */}
      <FloatingBottomModal
        visible={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        maxWidth={380}
      >
        <View style={styles.categoryModalBody}>
          <View style={styles.addModalHeader}>
            <Text style={[styles.addModalTitle, { color: colors.textPrimary }]}>
              {t('receiptCategoryPickerTitle')}
            </Text>
            <TouchableOpacity
              onPress={() => setIsCategoryModalOpen(false)}
              style={[styles.addModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
              accessibilityRole="button"
              accessibilityLabel={t('cancel')}
            >
              <X size={17} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <View style={styles.categoryOptionList}>
            {VALID_RECEIPT_CATEGORIES.map((cat) => {
              const isSelected = effectiveCategory === cat;
              return (
                <TouchableOpacity
                  key={cat}
                  testID={`scanning-hud-category-option-${cat}`}
                  activeOpacity={0.78}
                  onPress={() => handleSelectCategory(cat)}
                  style={[
                    styles.categoryOptionRow,
                    {
                      backgroundColor: isSelected ? colors.accentLight : colors.surfaceElevated,
                      borderColor: isSelected ? colors.accent : colors.borderSubtle,
                    },
                  ]}
                >
                  <View style={styles.categoryOptionLeft}>
                    {getCategoryIcon(cat, 16, isSelected ? colors.accent : colors.textSecondary)}
                    <Text
                      style={[
                        styles.categoryOptionText,
                        { color: isSelected ? colors.accent : colors.textPrimary },
                      ]}
                    >
                      {categoryLabelMap[cat]}
                    </Text>
                  </View>
                  {isSelected && <Check size={16} color={colors.accent} strokeWidth={2.6} />}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </FloatingBottomModal>

      {/* Centered Floating "Add Missing Item" Modal */}
      <FloatingBottomModal
        visible={isAddItemModalOpen}
        onClose={closeAddItemModal}
        maxWidth={420}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.addModalScroll}
        >
          <View style={styles.addModalHeader}>
            <View style={styles.addModalTitleRow}>
              <PlusCircle size={20} color={colors.accent} />
              <Text style={[styles.addModalTitle, { color: colors.textPrimary }]}>
                {t('addItemModalTitle')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={closeAddItemModal}
              style={[styles.addModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
              accessibilityRole="button"
              accessibilityLabel={t('cancel')}
            >
              <X size={17} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <View style={styles.formGroup}>
            <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
              {t('itemNameLabel')}
            </Text>
            <TextInput
              testID="scanning-hud-add-item-name"
              value={newItemName}
              onChangeText={(txt) => {
                setNewItemName(txt);
                if (addItemError) setAddItemError(null);
              }}
              placeholder={t('itemNamePlaceholder')}
              placeholderTextColor={colors.textTertiary}
              autoFocus
              returnKeyType="next"
              style={[
                styles.formInput,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
          </View>

          <View style={styles.formRowTwoCol}>
            <View style={[styles.formGroup, { flex: 1 }]}>
              <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                {t('itemQuantityLabel')}
              </Text>
              <View
                style={[
                  styles.stepperContainer,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <TouchableOpacity
                  onPress={() => {
                    lightImpact();
                    setNewItemQuantity((q) => Math.max(1, q - 1));
                  }}
                  style={[styles.stepperBtn, { backgroundColor: colors.surface }]}
                  accessibilityLabel={t('stepDownQuantity')}
                >
                  <Minus size={14} color={colors.textPrimary} />
                </TouchableOpacity>
                <Text
                  testID="scanning-hud-add-item-qty"
                  style={[styles.stepperValue, { color: colors.textPrimary }]}
                >
                  {newItemQuantity}
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    lightImpact();
                    setNewItemQuantity((q) => q + 1);
                  }}
                  style={[styles.stepperBtn, { backgroundColor: colors.surface }]}
                  accessibilityLabel={t('stepUpQuantity')}
                >
                  <Plus size={14} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={[styles.formGroup, { flex: 1.25 }]}>
              <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                {t('itemPriceLabel')}
              </Text>
              <TextInput
                testID="scanning-hud-add-item-price"
                value={newItemPrice}
                onChangeText={(txt) => {
                  setNewItemPrice(txt);
                  if (addItemError) setAddItemError(null);
                }}
                placeholder="14.50"
                placeholderTextColor={colors.textTertiary}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={handleConfirmAddItem}
                style={[
                  styles.formInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
            </View>
          </View>

          {isRestaurantReceipt && (
            <TouchableOpacity
              activeOpacity={0.78}
              onPress={() => {
                lightImpact();
                setNewItemIsCoperto((prev) => !prev);
              }}
              style={[
                styles.copertoToggleRow,
                {
                  backgroundColor: newItemIsCoperto ? colors.accentLight : colors.surfaceElevated,
                  borderColor: newItemIsCoperto ? colors.accent : colors.border,
                },
              ]}
            >
              <View
                style={[
                  styles.checkboxCircle,
                  {
                    backgroundColor: newItemIsCoperto ? colors.accent : 'transparent',
                    borderColor: newItemIsCoperto ? colors.accent : colors.textTertiary,
                  },
                ]}
              >
                {newItemIsCoperto && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
              </View>
              <Text style={[styles.copertoToggleLabel, { color: colors.textPrimary }]}>
                {t('isCopertoLabel')}
              </Text>
            </TouchableOpacity>
          )}

          {addItemError ? (
            <Text style={[styles.inlineErrorText, { color: colors.crimson }]}>
              {addItemError}
            </Text>
          ) : null}

          <View style={styles.addModalActions}>
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={closeAddItemModal}
              style={[
                styles.addModalCancelBtn,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.addModalCancelText, { color: colors.textPrimary }]}>
                {t('cancel')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="scanning-hud-add-item-submit"
              activeOpacity={0.85}
              onPress={handleConfirmAddItem}
              style={[styles.addModalSubmitBtn, { backgroundColor: colors.accent }]}
            >
              <PlusCircle size={16} color="#FFFFFF" strokeWidth={2.4} />
              <Text style={styles.addModalSubmitText} numberOfLines={1}>
                {t('addItemBtn')}
              </Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </FloatingBottomModal>

      {/* Currency Picker Modal for Guided Correction Mode */}
      <FloatingBottomModal
        visible={isCurrencyPickerOpen}
        onClose={() => setIsCurrencyPickerOpen(false)}
        maxWidth={340}
      >
        <View style={styles.categoryModalBody}>
          <View style={styles.addModalHeader}>
            <Text style={[styles.addModalTitle, { color: colors.textPrimary }]}>
              {t('correctionCurrencyLabel', 'Currency')}
            </Text>
            <TouchableOpacity
              onPress={() => setIsCurrencyPickerOpen(false)}
              style={[styles.addModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
            >
              <X size={17} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>
          <View style={styles.currencyGrid}>
            {CORRECTION_CURRENCIES.map((code) => {
              const selected = (draftState?.currency || '') === code;
              return (
                <TouchableOpacity
                  key={code}
                  testID={`correction-currency-option-${code}`}
                  activeOpacity={0.78}
                  onPress={() => {
                    lightImpact();
                    setDraftState((prev) => (prev ? { ...prev, currency: code } : prev));
                    setIsCurrencyPickerOpen(false);
                  }}
                  style={[
                    styles.currencyGridPill,
                    {
                      backgroundColor: selected ? colors.accentLight : colors.surfaceElevated,
                      borderColor: selected ? colors.accent : colors.borderSubtle,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.currencyGridPillText,
                      { color: selected ? colors.accent : colors.textPrimary },
                    ]}
                  >
                    {code}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      </FloatingBottomModal>

      {/* Edit Item Modal for Guided Correction Mode */}
      <FloatingBottomModal
        visible={Boolean(editingDraftItem)}
        onClose={() => setEditingDraftItem(null)}
        maxWidth={400}
      >
        <View>
          <View style={styles.addModalHeader}>
            <View style={styles.addModalTitleRow}>
              <Pencil size={18} color={colors.accent} />
              <Text style={[styles.addModalTitle, { color: colors.textPrimary }]}>
                {t('correctionEditItemTitle', 'Edit item')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setEditingDraftItem(null)}
              style={[styles.addModalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
            >
              <X size={17} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>
          <View style={styles.formGroup}>
            <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
              {t('itemNameLabel')}
            </Text>
            <TextInput
              testID="correction-edit-name-input"
              value={editItemName}
              onChangeText={(txt) => {
                setEditItemName(txt);
                if (editItemError) setEditItemError(null);
              }}
              style={[
                styles.formInput,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border, color: colors.textPrimary },
              ]}
            />
          </View>
          <View style={styles.formRowTwoCol}>
            <View style={[styles.formGroup, { flex: 1 }]}>
              <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                {t('itemQuantityLabel')}
              </Text>
              <View
                style={[
                  styles.stepperContainer,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                ]}
              >
                <TouchableOpacity
                  onPress={() => setEditItemQuantity((q) => Math.max(1, q - 1))}
                  style={[styles.stepperBtn, { backgroundColor: colors.surface }]}
                >
                  <Minus size={14} color={colors.textPrimary} />
                </TouchableOpacity>
                <Text style={[styles.stepperValue, { color: colors.textPrimary }]}>
                  {editItemQuantity}
                </Text>
                <TouchableOpacity
                  onPress={() => setEditItemQuantity((q) => q + 1)}
                  style={[styles.stepperBtn, { backgroundColor: colors.surface }]}
                >
                  <Plus size={14} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>
            </View>
            <View style={[styles.formGroup, { flex: 1.25 }]}>
              <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                {t('correctionEditTotalLabel', 'Line total')}
              </Text>
              <TextInput
                testID="correction-edit-total-input"
                value={editItemTotal}
                onChangeText={(txt) => {
                  setEditItemTotal(txt);
                  if (editItemError) setEditItemError(null);
                }}
                keyboardType="decimal-pad"
                style={[
                  styles.formInput,
                  { backgroundColor: colors.surfaceElevated, borderColor: colors.border, color: colors.textPrimary },
                ]}
              />
            </View>
          </View>
          {editItemError ? (
            <Text style={[styles.inlineErrorText, { color: colors.crimson }]}>{editItemError}</Text>
          ) : null}
          <View style={styles.addModalActions}>
            <TouchableOpacity
              onPress={() => setEditingDraftItem(null)}
              style={[
                styles.addModalCancelBtn,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.addModalCancelText, { color: colors.textPrimary }]}>
                {t('cancel')}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="correction-edit-save-btn"
              onPress={handleSaveDraftItem}
              style={[styles.addModalSubmitBtn, { backgroundColor: colors.accent }]}
            >
              <Check size={16} color="#FFFFFF" strokeWidth={2.6} />
              <Text style={styles.addModalSubmitText}>{t('save')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </FloatingBottomModal>
    </Modal>
  );
};

const styles = StyleSheet.create({
  fullscreenBackdrop: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    overflow: 'hidden',
  },
  headerRegion: {
    width: '100%',
    flexShrink: 0,
    gap: 8,
  },
  topBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    minHeight: 36,
    gap: 12,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  brandTitle: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 13.5,
    fontWeight: '700',
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  screenHeading: {
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '800',
    letterSpacing: -0.35,
    textAlign: 'center',
  },
  screenHeadingCompact: {
    fontSize: 18,
    lineHeight: 23,
  },
  cancelButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cancelSpacer: {
    width: 36,
    height: 36,
  },
  stagePillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    flexShrink: 0,
  },
  stagePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  stagePillText: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  stageConnector: {
    width: 12,
    height: 1.5,
    borderRadius: 1,
  },
  pillsMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    flexShrink: 0,
  },
  dualBadgePill: {
    height: 28,
    borderRadius: RADIUS.full,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  dualBadgeAmt: {
    paddingHorizontal: 11,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dualBadgeAmtText: {
    fontFamily: FONT_FAMILIES.mono,
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  dualBadgeMeta: {
    paddingHorizontal: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dualBadgeMetaText: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 11,
    fontWeight: '600',
  },
  categoryPill: {
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    maxWidth: 190,
  },
  categoryPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  stageCenter: {
    flex: 1,
    width: '100%',
    marginTop: 10,
    marginBottom: 8,
    overflow: 'hidden',
  },
  analyzerCenterWrap: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewWrapper: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewCard: {
    width: '100%',
    borderRadius: RADIUS.xl,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
    overflow: 'hidden',
  },
  reviewCardExpanded: {
    flex: 1,
  },
  reviewCardCompact: {
    flexShrink: 1,
  },
  reviewHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexShrink: 0,
  },
  reviewMerchantWrap: {
    flex: 1,
    minWidth: 0,
  },
  reviewMerchantName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '800',
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  splitBtnWrap: {
    flexShrink: 0,
  },
  splitBadgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    flexShrink: 0,
  },
  splitBadgeBtnText: {
    fontFamily: FONT_FAMILIES.sans,
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  itemsListContainerExpanded: {
    flex: 1,
    width: '100%',
    overflow: 'hidden',
  },
  itemsListContainerCompact: {
    flexShrink: 1,
    width: '100%',
    overflow: 'hidden',
  },
  itemsFlatListExpanded: {
    flex: 1,
    width: '100%',
  },
  itemsFlatListCompact: {
    flexShrink: 1,
    width: '100%',
  },
  itemsScrollContent: {
    gap: 9,
    paddingVertical: 4,
    paddingRight: 4,
  },
  reviewItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reviewItemNameWrap: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  reviewItemName: {
    fontSize: 13.5,
    fontWeight: '500',
    lineHeight: 18.5,
  },
  reviewItemQty: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 12.5,
    fontWeight: '600',
  },
  reviewItemBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  copertoMiniTag: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.sm,
  },
  copertoMiniTagText: {
    fontSize: 10,
    fontWeight: '700',
  },
  itemDiscountPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.sm,
  },
  itemDiscountPillText: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  reviewItemRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  reviewPriceCol: {
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  reviewOriginalPriceStrike: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 10.5,
    fontWeight: '500',
    textDecorationLine: 'line-through',
    fontVariant: ['tabular-nums'],
    lineHeight: 13,
  },
  reviewItemPrice: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  rowDeleteBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pinnedCardBottom: {
    flexShrink: 0,
    gap: 10,
  },
  addMissingItemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 9,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  addMissingItemBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  reviewFooter: {
    gap: 4,
    paddingTop: 2,
  },
  reviewSubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  lockedDiscountLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flex: 1,
    minWidth: 0,
  },
  reviewSubLabel: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  reviewSubVal: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  reviewTotalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: 4,
  },
  reviewTotalLabel: {
    fontSize: 15,
    fontWeight: '800',
  },
  reviewTotalVal: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    letterSpacing: -0.4,
  },
  footerSection: {
    width: '100%',
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 34,
  },
  footerExplanation: {
    fontSize: 12.5,
    lineHeight: 17.5,
    textAlign: 'center',
    paddingHorizontal: 8,
  },
  undoToastBar: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 7,
    paddingLeft: 12,
    paddingRight: 8,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  undoToastText: {
    fontSize: 12.5,
    fontWeight: '600',
    flex: 1,
    minWidth: 0,
  },
  undoActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    flexShrink: 0,
  },
  undoActionBtnText: {
    color: '#FFFFFF',
    fontSize: 11.5,
    fontWeight: '800',
  },
  // Category Picker Modal
  categoryModalBody: {
    gap: 4,
  },
  categoryOptionList: {
    gap: 8,
  },
  categoryOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  categoryOptionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  categoryOptionText: {
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  // Add Missing Item centered modal styles
  addModalScroll: {
    flexShrink: 1,
  },
  addModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.lg,
  },
  addModalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  addModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    flexShrink: 1,
  },
  addModalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formGroup: {
    marginBottom: SPACING.md,
  },
  formLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  formInput: {
    height: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 15,
  },
  formRowTwoCol: {
    flexDirection: 'row',
    gap: SPACING.sm,
    alignItems: 'flex-start',
  },
  stepperContainer: {
    height: 46,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
  },
  stepperBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValue: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 15,
    fontWeight: '700',
    minWidth: 24,
    textAlign: 'center',
  },
  copertoToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  checkboxCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copertoToggleLabel: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  inlineErrorText: {
    fontSize: 12.5,
    fontWeight: '600',
    marginBottom: SPACING.md,
  },
  addModalActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  addModalCancelBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  addModalCancelText: {
    fontSize: 14,
    fontWeight: '700',
  },
  addModalSubmitBtn: {
    flex: 1.4,
    minHeight: 46,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.md,
  },
  addModalSubmitText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    flexShrink: 1,
  },
  // Guided Correction Mode styles
  correctionBanner: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    gap: 7,
    flexShrink: 0,
  },
  correctionBannerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  correctionBannerText: {
    fontSize: 12.5,
    fontWeight: '700',
    flex: 1,
  },
  correctionMetricsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  correctionMetricCol: {
    flex: 1,
    minWidth: 0,
  },
  correctionMetricLabel: {
    fontSize: 10,
    fontWeight: '600',
  },
  correctionMetricVal: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  correctionInputsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  correctionTotalInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  correctionInput: {
    height: 38,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 13,
  },
  correctionCurrencyBtn: {
    height: 38,
    minWidth: 74,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  correctionCurrencyText: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 12.5,
    fontWeight: '700',
  },
  correctionUseCalcBtn: {
    height: 38,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  correctionUseCalcText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  correctionFooterActions: {
    flexDirection: 'row',
    gap: 8,
  },
  correctionSecondaryBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  correctionSecondaryText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  correctionPrimaryBtn: {
    flex: 1.4,
    minHeight: 42,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  correctionPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
  },
  currencyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  currencyGridPill: {
    minWidth: 74,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currencyGridPillText: {
    fontFamily: FONT_FAMILIES.mono,
    fontSize: 13,
    fontWeight: '700',
  },
});

/**
 * INTENTIONALLY BYPASSED (PR 5):
 * This screen (the separate Accept Receipt / Bill Verification step) is disconnected from
 * the active receipt-scanning flow in favor of the inline interactive receipt confirmation
 * card inside `ScanningOverlayHUD`. It is kept intact and compiling cleanly as a preserved
 * fallback (and its route in `RootNavigator.tsx` remains untouched).
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TextInput,
  TouchableOpacity,
  Modal,
  KeyboardAvoidingView,
  Platform,
  Animated,
  Easing,
  AccessibilityInfo,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CheckCheck,
  CheckCircle2,
  PlusCircle,
  Pencil,
  Trash2,
  ArrowRight,
  Plus,
  Minus,
  X,
  UtensilsCrossed,
  Sparkles,
  ChevronDown,
  Lock,
  Tag,
  ShoppingCart,
  Fuel,
  Ticket,
  ShoppingBag,
  Receipt,
} from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { toLocaleUpper } from '../utils/localeText';
import { formatCurrency, getCurrencyDecimals, parseMonetaryInput, roundToCurrency } from '../utils/formatCurrency';
import { Header } from '../components/common/Header';
import { CurrencySwitcherModal } from '../components/common/CurrencySwitcherModal';
import { CurrencyConversionBanner } from '../components/common/CurrencyConversionBanner';
import { TipControlsCard } from '../components/bill/TipControlsCard';
import { showAppAlert } from '../store/useAlertStore';
import {
  calculateBillAllocation,
  isBillHost,
  isOrganizerParticipant,
  shouldTriggerPaidParticipantWarning,
} from '../utils/settlementIntegrity';
import { LineItem, ReceiptCategory } from '../types/bill';
import {
  VALID_RECEIPT_CATEGORIES,
  resolveBillReceiptCategory,
} from '../utils/receiptEngine';
import { RADIUS, SHADOWS, SPACING } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface BillVerificationScreenProps {
  billId: string;
  onBack: () => void;
  onAcceptAndProceedToItemizer: (billId: string) => void;
}

export const BillVerificationScreen: React.FC<BillVerificationScreenProps> = ({
  billId,
  onBack,
  onAcceptAndProceedToItemizer,
}) => {
  const { colors } = useThemeStore();
  const { user } = useAuthStore();
  const { t, language } = useLanguageStore();
  const {
    bills,
    addItemToBill,
    updateLineItem,
    deleteLineItem,
    setReceiptCategory,
    setBillCurrency,
    convertBillCurrency,
    setTipPercentage,
    setTipCustomAmount,
  } = useBillStore();
  const { lightImpact, heavyImpact, successNotification } = useHaptics();
  const { width, isWideWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const nativeBottomInset = Platform.OS === 'web' ? 0 : insets.bottom;
  const isNarrowMobile = width < 430;

  // Smooth cross-fade/settle entrance when handed off from Processing Receipt
  const enterOpacity = useRef(new Animated.Value(0)).current;
  const enterTranslateY = useRef(new Animated.Value(10)).current;
  useEffect(() => {
    let cancelled = false;
    const useNative = Platform.OS !== 'web';
    const run = (reduce: boolean) => {
      if (cancelled) return;
      if (reduce) {
        enterOpacity.setValue(1);
        enterTranslateY.setValue(0);
        return;
      }
      Animated.parallel([
        Animated.timing(enterOpacity, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
        Animated.timing(enterTranslateY, {
          toValue: 0,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
      ]).start();
    };
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      run(window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } else {
      AccessibilityInfo.isReduceMotionEnabled?.()
        .then((enabled) => run(Boolean(enabled)))
        .catch(() => run(false));
    }
    return () => {
      cancelled = true;
    };
  }, [enterOpacity, enterTranslateY]);

  const bill = bills.find((b) => b.id === billId);
  const isHost = isBillHost(bill, user, false);

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<LineItem | null>(null);
  const [isCurrencyModalOpen, setIsCurrencyModalOpen] = useState(false);

  // New item form
  const [newItemName, setNewItemName] = useState('');
  const [newItemQuantity, setNewItemQuantity] = useState(1);
  const [newItemPrice, setNewItemPrice] = useState('');
  const [newItemIsCoperto, setNewItemIsCoperto] = useState(false);

  // Edit item form
  const [editName, setEditName] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editQuantity, setEditQuantity] = useState(1);

  if (!bill) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header title={t('verificationTitle')} showBack onBack={onBack} />
        <View style={styles.emptyContainer}>
          <Text style={{ color: colors.textPrimary }}>{t('noQuotasFound')}</Text>
        </View>
      </View>
    );
  }

  if (!isHost) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header
          title={t('verificationTitle')}
          subtitle={bill.restaurantName}
          showBack
          onBack={onBack}
        />
        <View style={[styles.emptyContainer, { padding: SPACING.xl }]}>
          <Text style={{ color: colors.textPrimary, fontSize: 16, fontWeight: '700', textAlign: 'center' }}>
            {t('hostOnlyEditNotice')}
          </Text>
        </View>
      </View>
    );
  }

  const billCurrency = bill.currency || 'EUR';
  const billAllocation = calculateBillAllocation(bill);
  const organizerParticipant =
    bill.participants.find((p) => isOrganizerParticipant(bill, p)) || bill.participants[0];
  const organizerAlloc = organizerParticipant
    ? billAllocation.byParticipantId[organizerParticipant.id]
    : undefined;
  const effectiveCategory: ReceiptCategory = resolveBillReceiptCategory(bill);
  const isRestaurantBill = effectiveCategory === 'restaurant';
  const showCopertoMetric = isRestaurantBill && (bill.taxSummary.copertoTotal || 0) > 0;
  const billDiscounts = (bill.billDiscounts || []).filter(
    (d) => Number.isFinite(d.amount) && d.amount > 0
  );
  const effectiveDiscountTotal =
    billDiscounts.length > 0
      ? Math.round(billDiscounts.reduce((sum, d) => sum + d.amount, 0) * 100) / 100
      : Math.max(0, Math.round((bill.discountTotal ?? bill.taxSummary.discount ?? 0) * 100) / 100);
  const canDeleteAnyItem = bill.items.length > 1;
  const categoryLabelMap: Record<ReceiptCategory, string> = {
    restaurant: t('categoryRestaurant'),
    grocery: t('categoryGrocery'),
    fuel_travel: t('categoryFuelTravel'),
    activity: t('categoryActivity'),
    retail: t('categoryRetail'),
    other: t('categoryOther'),
  };
  const showTipControls =
    isRestaurantBill ||
    (bill.tipPercentage || 0) > 0 ||
    Boolean(bill.tipCustomAmount && bill.tipCustomAmount > 0);

  const confirmVerificationEdit = (
    draftBill: typeof bill,
    applyMutation: () => void
  ) => {
    const { shouldWarn, affectedParticipants: affected } = shouldTriggerPaidParticipantWarning(
      bill,
      draftBill
    );
    if (!shouldWarn) {
      applyMutation();
      return;
    }
    const targetCurrency = draftBill.currency || billCurrency;
    const summaryNames = affected
      .map((a) => {
        const prevCur = a.previousPaidCurrency || billCurrency;
        return `${a.name} (${formatCurrency(a.previousPaidAmount, prevCur)} → ${formatCurrency(a.newTotalDue, targetCurrency)})`;
      })
      .join(', ');
    showAppAlert(
      t('recalcConfirmTitle'),
      t('recalcConfirmDesc', { names: summaryNames }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('recalcConfirmAction'),
          style: 'destructive',
          onPress: () => {
            applyMutation();
            successNotification();
          },
        },
      ],
      'warning'
    );
  };

  // Open Edit Modal for an item
  const handleOpenEdit = (item: LineItem) => {
    lightImpact();
    setEditingItem(item);
    setEditName(item.name);
    setEditQuantity(item.quantity);
    setEditPrice(item.totalPrice.toFixed(getCurrencyDecimals(billCurrency)));
  };

  // Save Edit Changes
  const handleSaveEdit = () => {
    if (!editingItem) return;
    const parsedPrice = parseMonetaryInput(editPrice, { currency: billCurrency, allowZero: false });
    if (parsedPrice === null || parsedPrice <= 0 || !editName.trim()) {
      showAppAlert(
        t('appName'),
        t('invalidItemError'),
        [{ text: t('acknowledge') }],
        'warning'
      );
      return;
    }

    lightImpact();
    const unitPrice = roundToCurrency(parsedPrice / Math.max(editQuantity, 1), billCurrency);
    const draftItems = bill.items.map((it) =>
      it.id === editingItem.id
        ? { ...it, name: editName.trim(), quantity: editQuantity, unitPrice, totalPrice: parsedPrice }
        : it
    );
    confirmVerificationEdit({ ...bill, items: draftItems }, () => {
      updateLineItem(bill.id, editingItem.id, {
        name: editName.trim(),
        quantity: editQuantity,
        unitPrice,
        totalPrice: parsedPrice,
      });
      successNotification();
      setEditingItem(null);
    });
  };

  // Add Item to Bill
  const handleAddItem = () => {
    const parsedPrice = parseMonetaryInput(newItemPrice, { currency: billCurrency, allowZero: false });
    if (parsedPrice === null || parsedPrice <= 0 || !newItemName.trim()) {
      showAppAlert(
        t('appName'),
        t('invalidItemError'),
        [{ text: t('acknowledge') }],
        'warning'
      );
      return;
    }

    lightImpact();
    const unitPrice = roundToCurrency(parsedPrice / Math.max(newItemQuantity, 1), billCurrency);
    const draftItems: LineItem[] = [
      ...bill.items,
      {
        id: `draft_${Date.now()}`,
        name: newItemName.trim(),
        rawText: newItemName.trim(),
        quantity: newItemQuantity,
        unitPrice,
        totalPrice: parsedPrice,
        vatRate: 10,
        isCoperto: newItemIsCoperto,
        assignedParticipantIds: newItemIsCoperto ? bill.participants.map((p) => p.id) : [],
      },
    ];
    confirmVerificationEdit({ ...bill, items: draftItems }, () => {
      addItemToBill(bill.id, {
        name: newItemName.trim(),
        quantity: newItemQuantity,
        unitPrice,
        isCoperto: isRestaurantBill && newItemIsCoperto,
      });
      successNotification();

      setNewItemName('');
      setNewItemQuantity(1);
      setNewItemPrice('');
      setNewItemIsCoperto(false);
      setIsAddModalOpen(false);
    });
  };

  // Delete Item Confirmation (mentions affected settled non-organizer participants if any)
  const handleDeleteItem = (item: LineItem) => {
    if (bill.items.length <= 1) return;
    heavyImpact();
    const draftItems = bill.items.filter((it) => it.id !== item.id);
    const { affectedParticipants: affected } = shouldTriggerPaidParticipantWarning(bill, {
      ...bill,
      items: draftItems,
    });
    const summaryNames = affected
      .map(
        (a) =>
          `${a.name} (${formatCurrency(a.previousPaidAmount, billCurrency)} → ${formatCurrency(a.newTotalDue, billCurrency)})`
      )
      .join(', ');
    showAppAlert(
      affected.length > 0 ? t('recalcConfirmTitle') : t('deleteItemConfirmTitle'),
      affected.length > 0
        ? t('recalcConfirmDesc', { names: summaryNames })
        : t('deleteItemConfirmDesc', { name: item.name }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('confirmDelete'),
          onPress: () => {
            deleteLineItem(bill.id, item.id);
            successNotification();
          },
        },
      ],
      'warning'
    );
  };

  // Accept and Proceed to Itemizer
  const handleAcceptAndProceed = () => {
    lightImpact();
    if (bill.items.length === 0) {
      showAppAlert(
        t('appName'),
        t('addAtLeastOneItemPrompt'),
        [{ text: t('acknowledge') }],
        'warning'
      );
      return;
    }
    successNotification();
    onAcceptAndProceedToItemizer(bill.id);
  };

  return (
    <Animated.View style={[styles.container, { backgroundColor: colors.background, opacity: enterOpacity, transform: [{ translateY: enterTranslateY }] }]}>
      <Header
        title={t('verificationTitle')}
        subtitle={bill.restaurantName}
        showBack
        onBack={onBack}
      />

      <FlatList
        data={bill.items}
        keyExtractor={(item) => item.id}
        style={[
          { flex: 1, width: '100%' },
          Platform.OS === 'web' && ({ minHeight: 0, overflowY: 'auto' } as any),
        ]}
        contentContainerStyle={[
          styles.scrollContent,
          !isWideWeb && footerHeight > 0 ? { paddingBottom: footerHeight + SPACING.md } : undefined,
          isWideWeb && {
            maxWidth: workspaceMaxWidth,
            width: '100%',
            alignSelf: 'center',
            paddingHorizontal: workspaceGutter,
            paddingTop: SPACING.xl,
            paddingBottom: 24,
          },
        ]}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== 'web'}
        ListHeaderComponent={
          <>
            {/* Verification Stage Banner */}
            <View
              style={[
                styles.bannerCard,
                { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
              ]}
            >
              <View style={styles.bannerHeaderRow}>
                <View style={[styles.bannerIconBox, { backgroundColor: colors.accentLight }]}>
                  <CheckCheck size={18} color={colors.accent} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.bannerTitle, { color: colors.textPrimary }]}>
                    {t('verificationBannerTitle')}
                  </Text>
                  <Text style={[styles.bannerDesc, { color: colors.textSecondary }]}>
                    {t('verificationBannerDesc')}
                  </Text>
                </View>
              </View>
            </View>

            {/* Currency Conversion Info Banner */}
            <CurrencyConversionBanner
              originalCurrency={bill.originalCurrency}
              currency={billCurrency}
              exchangeRate={bill.exchangeRate}
              convertedAt={bill.convertedAt}
            />

            {/* Live Calculation Overview Card */}
            <View
              style={[
                styles.overviewCard,
                SHADOWS.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.overviewTopRow}>
                <View>
                  <Text style={[styles.overviewSublabel, { color: colors.textSecondary }]}>
                    {t('verifiedTotals')}
                  </Text>
                  <Text testID="verification-grand-total" style={[styles.overviewGrandTotal, { color: colors.accent }]}>
                    {formatCurrency(bill.taxSummary.grandTotal, billCurrency)}
                  </Text>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <TouchableOpacity
                    testID="verification-currency-btn"
                    activeOpacity={0.8}
                    onPress={() => {
                      lightImpact();
                      setIsCurrencyModalOpen(true);
                    }}
                    style={[
                      styles.badgePill,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderWidth: 1,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.badgePillText, { color: colors.accent }]}>
                      {billCurrency}
                    </Text>
                    <ChevronDown size={13} color={colors.accent} />
                  </TouchableOpacity>

                  <View style={[styles.badgePill, { backgroundColor: colors.accentLight }]}>
                    <Sparkles size={14} color={colors.accent} />
                    <Text style={[styles.badgePillText, { color: colors.accent }]}>
                      {t('itemsCount', { count: bill.items.length })}
                    </Text>
                  </View>
                </View>
              </View>

              {/* Compact Receipt Category Switcher */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                {VALID_RECEIPT_CATEGORIES.map((cat) => {
                  const selected = effectiveCategory === cat;
                  const IconComp =
                    cat === 'restaurant'
                      ? UtensilsCrossed
                      : cat === 'grocery'
                      ? ShoppingCart
                      : cat === 'fuel_travel'
                      ? Fuel
                      : cat === 'activity'
                      ? Ticket
                      : cat === 'retail'
                      ? ShoppingBag
                      : Receipt;
                  return (
                    <TouchableOpacity
                      key={cat}
                      testID={`verification-category-${cat}`}
                      activeOpacity={0.8}
                      onPress={() => {
                        if (selected) return;
                        lightImpact();
                        setReceiptCategory(bill.id, cat);
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                        paddingHorizontal: 9,
                        paddingVertical: 4,
                        borderRadius: RADIUS.full,
                        backgroundColor: selected ? colors.accentLight : colors.surfaceElevated,
                        borderWidth: 1,
                        borderColor: selected ? colors.accent : colors.borderSubtle,
                      }}
                    >
                      <IconComp size={11} color={selected ? colors.accent : colors.textSecondary} />
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: selected ? '700' : '600',
                          color: selected ? colors.accent : colors.textSecondary,
                        }}
                      >
                        {categoryLabelMap[cat]}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Sub-breakdown metrics */}
              <View style={[styles.metricsGrid, { borderTopColor: colors.borderSubtle }]}>
                <View style={styles.metricItem}>
                  <Text style={[styles.metricLabel, { color: colors.textTertiary }]}>{toLocaleUpper(t('subtotal'), language)}</Text>
                  <Text style={[styles.metricVal, { color: colors.textPrimary }]} numberOfLines={1}>
                    {formatCurrency(bill.taxSummary.subtotal, billCurrency)}
                  </Text>
                </View>

                {showCopertoMetric && (
                  <View style={styles.metricItem}>
                    <Text style={[styles.metricLabel, { color: colors.textTertiary }]}>{toLocaleUpper(t('coperto'), language)}</Text>
                    <Text style={[styles.metricVal, { color: colors.textPrimary }]} numberOfLines={1}>
                      {formatCurrency(bill.taxSummary.copertoTotal, billCurrency)}
                    </Text>
                  </View>
                )}

                {effectiveDiscountTotal > 0 && (
                  <View style={styles.metricItem}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                      <Lock size={10} color={colors.accent} />
                      <Text style={[styles.metricLabel, { color: colors.accent }]}>
                        {toLocaleUpper(t('discountRow'), language)}
                      </Text>
                    </View>
                    <Text style={[styles.metricVal, { color: colors.accent }]} numberOfLines={1}>
                      -{formatCurrency(effectiveDiscountTotal, billCurrency)}
                    </Text>
                  </View>
                )}

                <View style={styles.metricItem}>
                  <Text style={[styles.metricLabel, { color: colors.textTertiary }]}>{t('vat')}</Text>
                  <Text style={[styles.metricVal, { color: colors.textPrimary }]} numberOfLines={1}>
                    {formatCurrency(bill.taxSummary.totalVat, billCurrency)}
                  </Text>
                </View>
              </View>

              {billDiscounts.length > 0 && (
                <View
                  style={{
                    marginTop: 8,
                    paddingTop: 8,
                    borderTopWidth: 1,
                    borderTopColor: colors.borderSubtle,
                    gap: 4,
                  }}
                >
                  {billDiscounts.map((disc) => (
                    <View
                      key={disc.id}
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1 }}>
                        <Lock size={11} color={colors.accent} />
                        <Text
                          numberOfLines={1}
                          style={{ fontSize: 12, fontWeight: '600', color: colors.accent, flexShrink: 1 }}
                        >
                          {disc.label}
                        </Text>
                      </View>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>
                        -{formatCurrency(disc.amount, billCurrency)}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {/* Tip Controls Parity Card (only for restaurant bills or when a tip is active) */}
            {showTipControls && (
              <TipControlsCard
                currency={billCurrency}
                baseAmount={organizerAlloc?.netPreTip ?? 0}
                effectiveTipAmount={organizerAlloc?.tipShare ?? 0}
                tipPercentage={bill.tipPercentage || 0}
                tipCustomAmount={bill.tipCustomAmount}
                onChangeTipPercentage={(pct) => setTipPercentage(bill.id, pct)}
                onChangeTipCustomAmount={(amt) => setTipCustomAmount(bill.id, amt)}
              />
            )}

            {/* Section Heading & Add Button */}
            <View style={styles.sectionHeaderRow}>
              <View style={styles.sectionTitleCluster}>
                <Text
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  style={[
                    styles.sectionTitle,
                    isNarrowMobile && { fontSize: 14 },
                    { color: colors.textPrimary },
                  ]}
                >
                  {t('recognizedItemsHeading', { count: bill.items.length }).replace(
                    /\s*\(\d+\)\s*$/,
                    ''
                  )}
                </Text>
                <View
                  style={[
                    styles.itemCountPill,
                    { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
                  ]}
                >
                  <Text style={[styles.itemCountPillText, { color: colors.textSecondary }]}>
                    {bill.items.length}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setIsAddModalOpen(true);
                }}
                style={[
                  styles.addItemBtn,
                  { backgroundColor: colors.accentLight, borderColor: colors.accent },
                ]}
              >
                <PlusCircle size={14} color={colors.accent} />
                <Text style={[styles.addItemBtnText, { color: colors.accent }]}>
                  {t('addItemModalTitle')}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        }
        renderItem={({ item }) => (
          <View
            style={[
              styles.itemRowCard,
              SHADOWS.card,
              {
                marginBottom: SPACING.sm,
                backgroundColor: item.isCoperto
                  ? 'rgba(255, 90, 31, 0.06)'
                  : colors.surface,
                borderColor: item.isCoperto
                  ? 'rgba(255, 90, 31, 0.28)'
                  : colors.border,
              },
            ]}
          >
            <View style={styles.itemMainInfo}>
              <View style={styles.itemNameRow}>
                <Text style={[styles.itemNameText, { color: colors.textPrimary }]}>
                  {item.name}
                </Text>
                {item.isCoperto && (
                  <View style={styles.copertoTag}>
                    <Text style={styles.copertoTagText}>{t('coperto')}</Text>
                  </View>
                )}
                {item.originalPrice !== undefined &&
                  item.discountAmount !== undefined &&
                  item.discountAmount > 0 &&
                  item.originalPrice > item.totalPrice && (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 3,
                        backgroundColor: colors.accentLight,
                        paddingHorizontal: 6,
                        paddingVertical: 1.5,
                        borderRadius: RADIUS.sm,
                      }}
                    >
                      <Tag size={10} color={colors.accent} />
                      <Text style={{ fontSize: 10.5, fontWeight: '700', color: colors.accent }}>
                        -{formatCurrency(item.discountAmount, billCurrency)}
                      </Text>
                    </View>
                  )}
              </View>

              <Text style={[styles.itemSubText, { color: colors.textTertiary }]}>
                {item.quantity}x • {formatCurrency(item.unitPrice, billCurrency)} {t('eachUnit')}
              </Text>
            </View>

            {/* Quantity Stepper & Price */}
            <View style={styles.itemActionCol}>
              {item.originalPrice !== undefined &&
                item.discountAmount !== undefined &&
                item.discountAmount > 0 &&
                item.originalPrice > item.totalPrice && (
                  <Text
                    style={{
                      fontSize: 11,
                      color: colors.textTertiary,
                      textDecorationLine: 'line-through',
                    }}
                  >
                    {formatCurrency(item.originalPrice, billCurrency)}
                  </Text>
                )}
              <Text style={[styles.itemTotalPriceText, { color: colors.textPrimary }]}>
                {formatCurrency(item.totalPrice, billCurrency)}
              </Text>

              <View style={styles.itemControlsRow}>
                {/* Stepper */}
                <View style={styles.miniStepper}>
                  <TouchableOpacity
                    onPress={() => {
                      if (item.quantity > 1) {
                        lightImpact();
                        const nextQty = item.quantity - 1;
                        const nextTotal = Math.round(nextQty * item.unitPrice * 100) / 100;
                        const draftItems = bill.items.map((it) =>
                          it.id === item.id ? { ...it, quantity: nextQty, totalPrice: nextTotal } : it
                        );
                        confirmVerificationEdit({ ...bill, items: draftItems }, () => {
                          updateLineItem(bill.id, item.id, {
                            quantity: nextQty,
                            totalPrice: nextTotal,
                          });
                        });
                      }
                    }}
                    disabled={item.quantity <= 1}
                    style={[
                      styles.miniStepperBtn,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: colors.borderSubtle,
                        opacity: item.quantity <= 1 ? 0.3 : 1,
                      },
                    ]}
                  >
                    <Minus size={12} color={colors.textPrimary} />
                  </TouchableOpacity>

                  <Text style={[styles.miniStepperText, { color: colors.textPrimary }]}>
                    {item.quantity}
                  </Text>

                  <TouchableOpacity
                    onPress={() => {
                      lightImpact();
                      const nextQty = item.quantity + 1;
                      const nextTotal = Math.round(nextQty * item.unitPrice * 100) / 100;
                      const draftItems = bill.items.map((it) =>
                        it.id === item.id ? { ...it, quantity: nextQty, totalPrice: nextTotal } : it
                      );
                      confirmVerificationEdit({ ...bill, items: draftItems }, () => {
                        updateLineItem(bill.id, item.id, {
                          quantity: nextQty,
                          totalPrice: nextTotal,
                        });
                      });
                    }}
                    style={[
                      styles.miniStepperBtn,
                      {
                        backgroundColor: colors.surfaceElevated,
                        borderColor: colors.borderSubtle,
                      },
                    ]}
                  >
                    <Plus size={12} color={colors.textPrimary} />
                  </TouchableOpacity>
                </View>

                {/* Edit Pencil */}
                <TouchableOpacity
                  onPress={() => handleOpenEdit(item)}
                  style={[
                    styles.iconActionBtn,
                    {
                      backgroundColor: colors.surfaceElevated,
                      borderColor: colors.borderSubtle,
                    },
                  ]}
                >
                  <Pencil size={13} color={colors.accent} />
                </TouchableOpacity>

                {/* Delete Trash */}
                <TouchableOpacity
                  disabled={!canDeleteAnyItem}
                  onPress={() => handleDeleteItem(item)}
                  accessibilityRole="button"
                  accessibilityLabel={t('deleteItemA11y', { name: item.name })}
                  accessibilityState={{ disabled: !canDeleteAnyItem }}
                  style={[
                    styles.iconActionBtn,
                    {
                      backgroundColor: colors.crimsonLight,
                      borderColor: colors.crimson,
                      opacity: canDeleteAnyItem ? 1 : 0.3,
                    },
                  ]}
                >
                  <Trash2 size={13} color={colors.crimson} />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}
        ListEmptyComponent={
          <View style={styles.emptyItemsBox}>
            <UtensilsCrossed size={36} color={colors.textTertiary} />
            <Text style={[styles.emptyItemsText, { color: colors.textSecondary }]}>
              {t('noItemsInReceipt')}
            </Text>
          </View>
        }
      />

      {/* Floating Bottom Acceptance Bar */}
      <View
        onLayout={({ nativeEvent }) => setFooterHeight(Math.ceil(nativeEvent.layout.height))}
        style={[
          styles.bottomStickyBar,
          SHADOWS.floating,
          isWideWeb && styles.bottomStickyBarDesktopWrap,
          { backgroundColor: colors.surface, borderTopColor: colors.border },
          nativeBottomInset > 0 ? { paddingBottom: SPACING.md + nativeBottomInset } : undefined,
        ]}
      >
        <View style={[styles.bottomBarInner, isWideWeb ? styles.bottomBarInnerDesktop : styles.stackedFooter]}>
          <View style={styles.bottomInfo}>
            <Text style={[styles.bottomTotalLabel, { color: colors.textSecondary }]}>
              {t('verifiedTotals')}
            </Text>
            <Text testID="verification-bottom-total" style={[styles.bottomGrandTotal, { color: colors.accent }]}>
              {formatCurrency(bill.taxSummary.grandTotal, billCurrency)}
            </Text>
          </View>

          <TouchableOpacity
            testID="verification-accept-btn"
            activeOpacity={0.85}
            onPress={handleAcceptAndProceed}
            style={[
              styles.acceptCtaBtn,
              isWideWeb && styles.acceptCtaBtnDesktop,
              { backgroundColor: colors.accent },
            ]}
          >
            <CheckCircle2 size={18} color="#FFFFFF" strokeWidth={2.5} />
            <Text style={styles.acceptCtaBtnText}>
              {t('acceptAndProceedToSplit')}
            </Text>
            <ArrowRight size={18} color="#FFFFFF" strokeWidth={2.5} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Add Item Modal */}
      <Modal
        visible={isAddModalOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setIsAddModalOpen(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={[
            styles.modalBackdrop,
            isWideWeb && styles.modalBackdropDesktop,
            { backgroundColor: colors.overlay },
          ]}
        >
          <View
            style={[
              styles.modalCard,
              isWideWeb && [styles.modalCardDesktop, SHADOWS.modal],
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleRow}>
                <PlusCircle size={20} color={colors.accent} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                  {t('addItemModalTitle')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsAddModalOpen(false)}
                style={[styles.closeIconBtn, { backgroundColor: colors.surfaceElevated }]}
              >
                <X size={18} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.modalBody}>
              <View style={styles.formGroup}>
                <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                  {t('itemNameLabel')}
                </Text>
                <TextInput
                  value={newItemName}
                  onChangeText={setNewItemName}
                  placeholder={t('itemNamePlaceholder')}
                  placeholderTextColor={colors.textTertiary}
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
                  <View style={styles.stepperInputRow}>
                    <TouchableOpacity
                      onPress={() => {
                        if (newItemQuantity > 1) setNewItemQuantity(newItemQuantity - 1);
                      }}
                      style={[styles.modalStepperBtn, { backgroundColor: colors.surfaceElevated }]}
                    >
                      <Minus size={14} color={colors.textPrimary} />
                    </TouchableOpacity>
                    <Text style={[styles.modalStepperText, { color: colors.textPrimary }]}>
                      {newItemQuantity}
                    </Text>
                    <TouchableOpacity
                      onPress={() => setNewItemQuantity(newItemQuantity + 1)}
                      style={[styles.modalStepperBtn, { backgroundColor: colors.surfaceElevated }]}
                    >
                      <Plus size={14} color={colors.textPrimary} />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={[styles.formGroup, { flex: 1.2 }]}>
                  <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                    {t('itemPriceLabel')}
                  </Text>
                  <TextInput
                    value={newItemPrice}
                    onChangeText={setNewItemPrice}
                    placeholder={t('exampleNumber', { value: '14.50' })}
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="decimal-pad"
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

              {/* Coperto Toggle (restaurant receipts only) */}
              {isRestaurantBill && (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => setNewItemIsCoperto(!newItemIsCoperto)}
                  style={[
                    styles.copertoToggleRow,
                    {
                      backgroundColor: newItemIsCoperto
                        ? 'rgba(255, 90, 31, 0.12)'
                        : colors.surfaceElevated,
                      borderColor: newItemIsCoperto ? colors.accent : colors.borderSubtle,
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
                    {newItemIsCoperto && <CheckCheck size={12} color="#FFFFFF" />}
                  </View>
                  <Text style={[styles.copertoToggleText, { color: colors.textPrimary }]}>
                    {t('isCopertoLabel')}
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={[styles.modalFooter, isWideWeb && { alignItems: 'flex-end' }]}>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={handleAddItem}
                style={[
                  styles.modalPrimaryBtn,
                  isWideWeb && { paddingHorizontal: SPACING.xxl },
                  { backgroundColor: colors.accent },
                ]}
              >
                <Text style={styles.modalPrimaryBtnText}>{t('addItemBtn')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Edit Item Modal */}
      <Modal
        visible={Boolean(editingItem)}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingItem(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={[
            styles.modalBackdrop,
            isWideWeb && styles.modalBackdropDesktop,
            { backgroundColor: colors.overlay },
          ]}
        >
          <View
            style={[
              styles.modalCard,
              isWideWeb && [styles.modalCardDesktop, SHADOWS.modal],
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={styles.modalTitleRow}>
                <Pencil size={20} color={colors.accent} />
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                  {t('editItemModalTitle')}
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setEditingItem(null)}
                style={[styles.closeIconBtn, { backgroundColor: colors.surfaceElevated }]}
              >
                <X size={18} color={colors.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.modalBody}>
              <View style={styles.formGroup}>
                <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                  {t('itemNameLabel')}
                </Text>
                <TextInput
                  value={editName}
                  onChangeText={setEditName}
                  placeholder={t('itemNamePlaceholder')}
                  placeholderTextColor={colors.textTertiary}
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
                  <View style={styles.stepperInputRow}>
                    <TouchableOpacity
                      onPress={() => {
                        if (editQuantity > 1) setEditQuantity(editQuantity - 1);
                      }}
                      style={[styles.modalStepperBtn, { backgroundColor: colors.surfaceElevated }]}
                    >
                      <Minus size={14} color={colors.textPrimary} />
                    </TouchableOpacity>
                    <Text style={[styles.modalStepperText, { color: colors.textPrimary }]}>
                      {editQuantity}
                    </Text>
                    <TouchableOpacity
                      onPress={() => setEditQuantity(editQuantity + 1)}
                      style={[styles.modalStepperBtn, { backgroundColor: colors.surfaceElevated }]}
                    >
                      <Plus size={14} color={colors.textPrimary} />
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={[styles.formGroup, { flex: 1.2 }]}>
                  <Text style={[styles.formLabel, { color: colors.textSecondary }]}>
                    {t('itemPriceLabel')}
                  </Text>
                  <TextInput
                    value={editPrice}
                    onChangeText={setEditPrice}
                    placeholder={t('exampleNumber', { value: '15.00' })}
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="decimal-pad"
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
            </View>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={handleSaveEdit}
                style={[styles.modalPrimaryBtn, { backgroundColor: colors.accent }]}
              >
                <Text style={styles.modalPrimaryBtnText}>{t('saveChanges')}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <CurrencySwitcherModal
        billId={billId}
        visible={isCurrencyModalOpen && bill.id === billId}
        currentCurrency={billCurrency}
        previewTotal={bill.taxSummary.grandTotal}
        onClose={() => setIsCurrencyModalOpen(false)}
        onChangeCurrencyOnly={(target) => {
          confirmVerificationEdit({ ...bill, currency: target }, () => {
            setBillCurrency(billId, target);
          });
        }}
        onConvertCurrency={(target, rate, from) => convertBillCurrency(billId, target, rate, from)}
      />
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  scrollContent: {
    padding: SPACING.lg,
    paddingBottom: 110,
  },
  bannerCard: {
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  bannerHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  bannerIconBox: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  bannerDesc: {
    fontSize: 12,
    lineHeight: 16,
  },
  overviewCard: {
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.lg,
    marginBottom: SPACING.lg,
  },
  overviewTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
  },
  overviewSublabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  overviewGrandTotal: {
    fontSize: 26,
    fontWeight: '700',
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    gap: 4,
  },
  badgePillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  metricsGrid: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: SPACING.sm,
  },
  metricItem: {
    flex: 1,
    alignItems: 'center',
  },
  metricLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  metricVal: {
    fontSize: 14,
    fontWeight: '600',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
    gap: 8,
  },
  sectionTitleCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    minWidth: 0,
    marginRight: 8,
    gap: 6,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  itemCountPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  itemCountPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  addItemBtn: {
    maxWidth: '60%',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    gap: 4,
    flexShrink: 0,
  },
  addItemBtnText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '600',
  },
  itemsList: {
    gap: SPACING.xs,
  },
  itemRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  itemMainInfo: {
    flex: 1,
    paddingRight: SPACING.sm,
  },
  itemNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 2,
  },
  itemNameText: {
    fontSize: 14,
    fontWeight: '600',
  },
  copertoTag: {
    backgroundColor: 'rgba(255, 90, 31, 0.15)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  copertoTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FF5A1F',
  },
  itemSubText: {
    fontSize: 12,
  },
  itemActionCol: {
    alignItems: 'flex-end',
    gap: 6,
  },
  itemTotalPriceText: {
    fontSize: 15,
    fontWeight: '700',
  },
  itemControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginRight: 4,
  },
  miniStepperBtn: {
    width: 24,
    height: 24,
    borderRadius: 4,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniStepperText: {
    fontSize: 12,
    fontWeight: '700',
    minWidth: 16,
    textAlign: 'center',
  },
  iconActionBtn: {
    width: 26,
    height: 26,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyItemsBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyItemsText: {
    fontSize: 13,
    textAlign: 'center',
  },

  /* Floating Bottom Bar */
  bottomStickyBar: {
    flexShrink: 0,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderTopWidth: 1,
    zIndex: 40,
    ...(Platform.OS === 'web'
      ? ({
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
        } as any)
      : {
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
        }),
  },
  bottomStickyBarDesktopWrap: {
    position: 'relative',
    alignItems: 'center',
  },
  bottomBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    width: '100%',
  },
  bottomBarInnerDesktop: {
    maxWidth: 960,
  },
  stackedFooter: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  bottomInfo: {
    flexShrink: 1,
    minWidth: 0,
  },
  bottomTotalLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  bottomGrandTotal: {
    fontSize: 20,
    fontWeight: '700',
  },
  acceptCtaBtn: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.md,
    borderRadius: RADIUS.full,
    gap: SPACING.xs,
  },
  acceptCtaBtnDesktop: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    paddingHorizontal: SPACING.xxl,
  },
  acceptCtaBtnText: {
    textAlign: 'center',
    fontSize: 13,
    fontWeight: '600',
    color: '#FFFFFF',
    flexShrink: 1,
  },

  /* Modals */
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalBackdropDesktop: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING.lg,
  },
  modalCard: {
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    paddingBottom: SPACING.xxxl,
  },
  modalCardDesktop: {
    maxWidth: 460,
    width: '100%',
    borderRadius: RADIUS.xl,
    paddingBottom: SPACING.xl,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.lg,
  },
  modalTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  closeIconBtn: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    gap: SPACING.md,
    marginBottom: SPACING.lg,
  },
  formGroup: {
    gap: SPACING.xs,
  },
  formRowTwoCol: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  formLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  formInput: {
    height: 46,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    fontSize: 14,
    fontWeight: '500',
  },
  stepperInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 46,
  },
  modalStepperBtn: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalStepperText: {
    fontSize: 16,
    fontWeight: '700',
    minWidth: 24,
    textAlign: 'center',
  },
  copertoToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    gap: SPACING.sm,
  },
  checkboxCircle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  copertoToggleText: {
    fontSize: 13,
    fontWeight: '600',
  },
  modalFooter: {
    marginTop: SPACING.xs,
  },
  modalPrimaryBtn: {
    minHeight: 48,
    paddingVertical: 12,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalPrimaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
    flexShrink: 1,
    textAlign: 'center',
  },
});

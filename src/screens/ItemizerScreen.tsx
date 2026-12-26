import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowRight,
  UserPlus,
  X,
  Share2,
  Utensils,
  ChevronDown,
  ChevronUp,
  Lock,
  Check,
  Users,
  Receipt,
} from 'lucide-react-native';
import { ReceiptCategory } from '../types/bill';
import {
  VALID_RECEIPT_CATEGORIES,
  resolveBillReceiptCategory,
} from '../utils/receiptEngine';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { formatAmount, formatCurrency } from '../utils/formatCurrency';
import { CurrencySwitcherModal } from '../components/common/CurrencySwitcherModal';
import { CurrencyConversionBanner } from '../components/common/CurrencyConversionBanner';
import { TipControlsCard } from '../components/bill/TipControlsCard';
import { showAppAlert } from '../store/useAlertStore';
import {
  findMatchingUserParticipant,
  getEffectiveBillDiscountTotal,
  isBillHost,
  isEqualSplitModeLocked,
  isOrganizerParticipant,
  isParticipantEffectivelySettled,
  shouldTriggerPaidParticipantWarning,
} from '../utils/settlementIntegrity';
import { Header } from '../components/common/Header';
import { Avatar } from '../components/common/Avatar';
import { AuthenticatedAccountMenu } from '../components/common/AuthenticatedAccountMenu';
import { ParticipantSelector } from '../components/itemizer/ParticipantSelector';
import { CopertoBanner } from '../components/itemizer/CopertoBanner';
import { LineItemRow } from '../components/itemizer/LineItemRow';
import { Button } from '../components/common/Button';
import { FloatingBottomModal } from '../components/common/FloatingBottomModal';
import { RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

interface ItemizerScreenProps {
  billId: string;
  onBack: () => void;
  onProceedToPayment: (billId: string, participantId: string) => void;
  onProceedToSummary?: (billId: string) => void;
  onOpenVerification?: (billId: string) => void;
  onNavigateToProfile?: () => void;
  onNavigateToHome?: () => void;
  onNavigateToBill?: (billId: string) => void;
}

type ItemFilter = 'all' | 'remaining' | 'mine';

export const ItemizerScreen: React.FC<ItemizerScreenProps> = ({
  billId,
  onBack,
  onProceedToPayment,
  onProceedToSummary,
  onOpenVerification,
  onNavigateToProfile,
  onNavigateToHome,
  onNavigateToBill,
}) => {
  const { colors } = useThemeStore();
  const { user } = useAuthStore();
  const { t } = useLanguageStore();
  const {
    bills,
    toggleItemAssignment,
    setItemClaimedQuantity,
    addParticipant,
    removeParticipant,
    getBillShareBreakdown,
    markParticipantPaid,
    setBillCurrency,
    convertBillCurrency,
    setSplitMode,
    toggleIncludedParticipant,
    setTipPercentage,
    setTipCustomAmount,
    setReceiptCategory,
  } = useBillStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, workspaceGutter } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const nativeBottomInset = Platform.OS === 'web' ? 0 : insets.bottom;

  const bill = bills.find((b) => b.id === billId) || bills[0];
  const isHost = isBillHost(bill, user, false);
  const myMatchedParticipant = findMatchingUserParticipant(bill, user);

  const [selectedParticipantId, setSelectedParticipantId] = useState<string>(
    (!isHost && myMatchedParticipant?.id) || bill?.participants[0]?.id || 'user_me'
  );

  // Keep selectedParticipantId valid (and locked to own seat for non-hosts)
  useEffect(() => {
    if (!bill?.participants?.length) return;
    if (!isHost && myMatchedParticipant) {
      if (selectedParticipantId !== myMatchedParticipant.id) {
        setSelectedParticipantId(myMatchedParticipant.id);
      }
      return;
    }
    if (!bill.participants.some((p) => p.id === selectedParticipantId)) {
      setSelectedParticipantId(bill.participants[0].id);
    }
  }, [bill?.id, bill?.participants, selectedParticipantId, isHost, myMatchedParticipant]);
  const [activeFilter, setActiveFilter] = useState<ItemFilter>('all');
  const [isProportionalFees, setIsProportionalFees] = useState(false);
  const [isAddDinerModalOpen, setIsAddDinerModalOpen] = useState(false);
  const [newDinerName, setNewDinerName] = useState('');
  const [newDinerPhone, setNewDinerPhone] = useState('');
  const [isCurrencyModalOpen, setIsCurrencyModalOpen] = useState(false);
  const [showEvenReadOnlyItems, setShowEvenReadOnlyItems] = useState(false);

  if (!bill) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <Header
          title={t('appName')}
          showBack={Platform.OS === 'web'}
          onBack={onBack}
          hideLanguageSelector={true}
          hideThemeToggle={true}
          rightAction={
            <AuthenticatedAccountMenu
              embedNotifications={true}
              onNavigateToProfile={onNavigateToProfile}
              onNavigateToIban={onNavigateToProfile}
              onNavigateToHome={onNavigateToHome || onBack}
              onNavigateToBill={onNavigateToBill}
            />
          }
        />
        <View style={styles.emptyContainer}>
          <Text style={{ color: colors.textPrimary }}>{t('noQuotasFound')}</Text>
        </View>
      </View>
    );
  }

  const selectedDiner =
    bill.participants.find((p) => p.id === selectedParticipantId) ||
    bill.participants[0];

  const isOrganizerSelected =
    Boolean(selectedDiner?.isOrganizer) ||
    selectedDiner?.id === bill.organizerId ||
    selectedDiner?.id === 'user_me';

  const shareBreakdown = getBillShareBreakdown(bill.id, selectedParticipantId);
  const grandTotal = bill.taxSummary.grandTotal;

  // Proportional fee / coperto / tip calculation based on claimed item subtotal
  const extraFeesTotal =
    (bill.taxSummary.copertoTotal || 0) +
    (bill.taxSummary.serviceCharge || 0);
  const totalNonCopertoSubtotal = bill.items.reduce(
    (sum, it) => (it.isCoperto ? sum : sum + it.totalPrice),
    0
  );
  const billCurrency = bill.currency || 'EUR';
  const effectiveCategory: ReceiptCategory = resolveBillReceiptCategory(bill);
  const isRestaurantBill = effectiveCategory === 'restaurant';
  const showTipControls =
    isHost &&
    (isRestaurantBill ||
      (bill.tipPercentage || 0) > 0 ||
      Boolean(bill.tipCustomAmount && bill.tipCustomAmount > 0));
  const categoryLabelMap: Record<ReceiptCategory, string> = {
    restaurant: t('categoryRestaurant'),
    grocery: t('categoryGrocery'),
    fuel_travel: t('categoryFuelTravel'),
    activity: t('categoryActivity'),
    retail: t('categoryRetail'),
    other: t('categoryOther'),
  };
  const splitMode = bill.splitMode || 'by_item';
  const includedIds =
    bill.includedParticipantIds && bill.includedParticipantIds.length > 0
      ? bill.includedParticipantIds
      : bill.participants.map((p) => p.id);

  const displayedCopertoShare =
    splitMode === 'by_item' && isRestaurantBill && isProportionalFees && totalNonCopertoSubtotal > 0 && extraFeesTotal > 0
      ? Math.round(extraFeesTotal * (shareBreakdown.itemsShare / totalNonCopertoSubtotal) * 100) / 100
      : isRestaurantBill
      ? shareBreakdown.copertoShare
      : 0;
  const myDiscountShare = Math.max(0, shareBreakdown.discountShare || 0);
  const displayedTotalDue = Math.max(
    0,
    splitMode === 'by_item' && isProportionalFees
      ? Math.round(
          (shareBreakdown.itemsShare +
            displayedCopertoShare -
            myDiscountShare +
            shareBreakdown.tipShare) *
            100
        ) / 100
      : shareBreakdown.totalDue
  );
  const showFooterCoperto = isRestaurantBill && displayedCopertoShare > 0;
  const effectiveBillDiscountTotal = getEffectiveBillDiscountTotal(bill);
  const equalSplitLocked = isEqualSplitModeLocked(bill);
  const selectedParticipantAliasIds = useMemo(() => {
    const ids = new Set<string>([selectedParticipantId]);
    if (isOrganizerSelected) {
      if (bill.organizerId) ids.add(bill.organizerId);
      const org = bill.participants.find(
        (p) => p.isOrganizer || p.id === bill.organizerId || p.id === 'user_me'
      );
      if (org) ids.add(org.id);
      ids.add('user_me');
    }
    return Array.from(ids);
  }, [selectedParticipantId, isOrganizerSelected, bill.organizerId, bill.participants]);
  const nonCopertoItems = useMemo(
    () => bill.items.filter((it) => !it.isCoperto),
    [bill.items]
  );

  // Organizer consumed share vs remaining to collect from table
  const organizerParticipant =
    bill.participants.find((p) => p.isOrganizer || p.id === 'user_me') ||
    bill.participants[0];
  const isOrganizerAlreadySettled = false;
  const organizerBreakdown = getBillShareBreakdown(
    bill.id,
    organizerParticipant?.id || ''
  );

  let friendsPaidTotal = 0;
  bill.participants.forEach((p) => {
    const isOrg =
      Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
    if (!isOrg && p.status === 'paid') {
      const breakdown = getBillShareBreakdown(bill.id, p.id);
      friendsPaidTotal += p.paidAmount || breakdown.totalDue;
    }
  });

  const remainingToCollectFromFriends = Math.max(
    Math.round((grandTotal - organizerBreakdown.totalDue - friendsPaidTotal) * 100) / 100,
    0
  );

  const handleConfirmStructuralEdit = (
    draftBill: typeof bill,
    runMutation: () => void
  ) => {
    const { shouldWarn, affectedParticipants: affected } = shouldTriggerPaidParticipantWarning(
      bill,
      draftBill
    );
    if (!shouldWarn) {
      runMutation();
      return;
    }
    const summaryNames = affected
      .map(
        (a) =>
          `${a.name} (${formatCurrency(a.previousPaidAmount, billCurrency)} → ${formatCurrency(a.newTotalDue, billCurrency)})`
      )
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
            runMutation();
            successNotification();
          },
        },
      ],
      'warning'
    );
  };

  const handleRemoveDiner = (participant: typeof bill.participants[number]) => {
    if (!isHost || isOrganizerParticipant(bill, participant)) return;
    const isSettledOrPending =
      isParticipantEffectivelySettled(participant) ||
      participant.status === 'pending_confirmation';
    const settledAmt =
      participant.paidAmount && participant.paidAmount > 0
        ? participant.paidAmount
        : getBillShareBreakdown(bill.id, participant.id).totalDue;
    showAppAlert(
      t('removeParticipantConfirmTitle', { name: participant.name }),
      isSettledOrPending
        ? t('removeParticipantSettledWarning', {
            name: participant.name,
            amount: settledAmt.toFixed(2),
          })
        : t('removeParticipantConfirmDesc', { name: participant.name }),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: t('confirmDelete'),
          style: 'destructive',
          onPress: () => {
            removeParticipant(bill.id, participant.id);
            successNotification();
          },
        },
      ],
      'warning'
    );
  };

  const handleAddDiner = () => {
    if (!isHost) {
      showAppAlert(t('appName'), t('hostOnlyEditNotice'), [{ text: t('acknowledge') }], 'info');
      return;
    }
    if (isOrganizerAlreadySettled) {
      showAppAlert(
        t('appName'),
        t('organizerCannotEditFriends'),
        [{ text: t('acknowledge') }],
        'info'
      );
      return;
    }
    if (!newDinerName.trim()) return;
    addParticipant(bill.id, {
      name: newDinerName.trim(),
      phone: newDinerPhone.trim() || undefined,
      isOrganizer: false,
    });
    successNotification();
    setNewDinerName('');
    setNewDinerPhone('');
    setIsAddDinerModalOpen(false);
  };

  // Organizer confirmation: proceed to summary & share WITHOUT prematurely locking organizer items as paid.
  // The organizer can explicitly confirm their settled share from SessionSummaryScreen once friends have joined.
  const handleOrganizerConfirmAndShare = () => {
    lightImpact();
    successNotification();

    if (onProceedToSummary) {
      onProceedToSummary(bill.id);
    } else {
      onProceedToPayment(bill.id, selectedParticipantId);
    }
  };

  // Filter items based on active tab:
  // - 'mine' is strictly a filtered view of items the current user has selected.
  // - 'remaining' keeps all unsettled/unlocked items visible so late joiners can share them.
  const filteredItems = useMemo(() => {
    if (activeFilter === 'mine') {
      return bill.items.filter((item) => {
        const qty =
          item.claimedQuantities?.[selectedParticipantId] ??
          (item.assignedParticipantIds.includes(selectedParticipantId) ? 1 : 0);
        return qty > 0;
      });
    }
    if (activeFilter === 'remaining') {
      return bill.items.filter((item) => {
        const paidClaimers = bill.participants.filter((p) => {
          if (p.status !== 'paid') return false;
          const q =
            item.claimedQuantities?.[p.id] ??
            (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
          return q > 0;
        });
        const totalPaidClaimed = paidClaimers.reduce((sum, p) => {
          const q =
            item.claimedQuantities?.[p.id] ??
            (item.assignedParticipantIds?.includes(p.id) ? 1 : 0);
          return sum + q;
        }, 0);
        const myQty =
          item.claimedQuantities?.[selectedParticipantId] ??
          (item.assignedParticipantIds.includes(selectedParticipantId) ? 1 : 0);
        const isLockedBySettled =
          item.quantity === 1
            ? myQty === 0 && paidClaimers.some((p) => p.id !== selectedParticipantId)
            : totalPaidClaimed >= item.quantity && myQty === 0;
        return !isLockedBySettled;
      });
    }
    return bill.items;
  }, [bill.items, bill.participants, activeFilter, selectedParticipantId]);

  const nonCopertoIndexById = useMemo(() => {
    const map = new Map<string, number>();
    let nonCopertoIdx = 0;
    for (const it of bill.items) {
      if (!it.isCoperto) {
        map.set(it.id, nonCopertoIdx);
        nonCopertoIdx += 1;
      }
    }
    return map;
  }, [bill.items]);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Header
        title={bill.restaurantName}
        subtitle={t('receiptTotalSubtitle', { total: formatCurrency(grandTotal, billCurrency) })}
        showBack={Platform.OS === 'web'}
        onBack={onBack}
        hideLanguageSelector={true}
        hideThemeToggle={true}
        rightAction={
          <AuthenticatedAccountMenu
            embedNotifications={true}
            onNavigateToProfile={onNavigateToProfile}
            onNavigateToIban={onNavigateToProfile}
            onNavigateToHome={onNavigateToHome || onBack}
            onNavigateToBill={onNavigateToBill}
          />
        }
      />

      <View
        style={[
          styles.workspaceInner,
          isWideWeb && [
            styles.workspaceInnerDesktop,
            { paddingHorizontal: workspaceGutter },
          ],
        ]}
      >
      {/* Non-host permission notice */}
      {!isHost && (
        <View
          testID="itemizer-non-host-banner"
          style={{
            marginHorizontal: SPACING.lg,
            marginBottom: 6,
            paddingHorizontal: 10,
            paddingVertical: 6,
            borderRadius: RADIUS.md,
            backgroundColor: colors.warningLight,
            borderWidth: 1,
            borderColor: colors.warning,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: colors.warning }}>
            {t('hostOnlyEditNotice')}
          </Text>
        </View>
      )}

      {/* Diners selector bar (pinned under header for quick switching) */}
      <ParticipantSelector
        participants={bill.participants}
        selectedParticipantId={selectedParticipantId}
        onSelectParticipant={(id) => {
          if (!isHost && myMatchedParticipant && id !== myMatchedParticipant.id) {
            showAppAlert(t('appName'), t('hostOnlyEditNotice'), [{ text: t('acknowledge') }], 'info');
            return;
          }
          if (isOrganizerAlreadySettled && id !== organizerParticipant?.id) {
            showAppAlert(
              t('appName'),
              t('organizerCannotEditFriends'),
              [{ text: t('acknowledge') }],
              'info'
            );
            return;
          }
          setSelectedParticipantId(id);
        }}
        onAddParticipant={() => {
          if (!isHost) {
            showAppAlert(t('appName'), t('hostOnlyEditNotice'), [{ text: t('acknowledge') }], 'info');
            return;
          }
          if (isOrganizerAlreadySettled) {
            showAppAlert(
              t('appName'),
              t('organizerCannotEditFriends'),
              [{ text: t('acknowledge') }],
              'info'
            );
            return;
          }
          setIsAddDinerModalOpen(true);
        }}
        canRemoveParticipant={isHost ? (p) => !isOrganizerParticipant(bill, p) : undefined}
        onRemoveParticipant={isHost ? handleRemoveDiner : undefined}
      />

      {/* Virtualized Line Items List (secondary controls scroll smoothly with items) */}
      <FlatList
        data={splitMode === 'even' ? [] : filteredItems}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[styles.itemsScroll, footerHeight > 0 && { paddingBottom: footerHeight + SPACING.xl }]}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== 'web'}
        ListHeaderComponent={
          <View>
            {/* Currency Conversion Info Banner */}
            <View style={{ marginHorizontal: SPACING.lg }}>
              <CurrencyConversionBanner
                originalCurrency={bill.originalCurrency}
                currency={billCurrency}
                exchangeRate={bill.exchangeRate}
                convertedAt={bill.convertedAt}
                compact
              />
            </View>

            {/* Receipt Controls Bar: Split Mode + Currency Switcher + Category Pills */}
            {isHost && (
              <View style={{ marginHorizontal: SPACING.lg, marginBottom: 6, gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  {/* Split Mode Selector: Itemized Split vs Split Evenly */}
                  <View
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      borderRadius: RADIUS.md,
                      backgroundColor: colors.surfaceElevated,
                      borderWidth: 1,
                      borderColor: colors.borderSubtle,
                      padding: 2,
                      gap: 4,
                    }}
                  >
                    <TouchableOpacity
                      testID="itemizer-split-by-item-btn"
                      activeOpacity={0.8}
                      onPress={() => {
                        if (splitMode === 'by_item') return;
                        lightImpact();
                        if (equalSplitLocked) {
                          showAppAlert(
                            t('equalSplitLockedTitle'),
                            t('equalSplitLockedDesc'),
                            [{ text: t('acknowledge') }],
                            'info'
                          );
                          return;
                        }
                        handleConfirmStructuralEdit(
                          { ...bill, splitMode: 'by_item' },
                          () => setSplitMode(bill.id, 'by_item')
                        );
                      }}
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                        height: 30,
                        borderRadius: RADIUS.sm,
                        backgroundColor: splitMode === 'by_item' ? colors.accent : 'transparent',
                        opacity: splitMode === 'even' && equalSplitLocked ? 0.65 : 1,
                      }}
                    >
                      {splitMode === 'even' && equalSplitLocked ? (
                        <Lock size={12} color={colors.textTertiary} />
                      ) : (
                        <Receipt size={13} color={splitMode === 'by_item' ? '#FFFFFF' : colors.textSecondary} />
                      )}
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color:
                            splitMode === 'by_item'
                              ? '#FFFFFF'
                              : splitMode === 'even' && equalSplitLocked
                              ? colors.textTertiary
                              : colors.textSecondary,
                        }}
                      >
                        {t('splitByItemMode')}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      testID="itemizer-split-even-btn"
                      activeOpacity={0.8}
                      onPress={() => {
                        if (splitMode === 'even') return;
                        lightImpact();
                        handleConfirmStructuralEdit(
                          { ...bill, splitMode: 'even' },
                          () => setSplitMode(bill.id, 'even')
                        );
                      }}
                      style={{
                        flex: 1,
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 5,
                        height: 30,
                        borderRadius: RADIUS.sm,
                        backgroundColor: splitMode === 'even' ? colors.accent : 'transparent',
                      }}
                    >
                      <Users size={13} color={splitMode === 'even' ? '#FFFFFF' : colors.textSecondary} />
                      <Text
                        numberOfLines={1}
                        style={{
                          fontSize: 12,
                          fontWeight: '700',
                          color: splitMode === 'even' ? '#FFFFFF' : colors.textSecondary,
                        }}
                      >
                        {t('splitEvenlyMode')}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    testID="itemizer-currency-btn"
                    activeOpacity={0.8}
                    onPress={() => {
                      lightImpact();
                      setIsCurrencyModalOpen(true);
                    }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 3,
                      height: 34,
                      paddingHorizontal: 10,
                      borderRadius: RADIUS.md,
                      backgroundColor: colors.surface,
                      borderWidth: 1,
                      borderColor: colors.border,
                      flexShrink: 0,
                    }}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.accent }}>
                      {billCurrency}
                    </Text>
                    <ChevronDown size={13} color={colors.accent} />
                  </TouchableOpacity>
                </View>

                {/* Receipt Category Selector Pills (Host can override detected category) */}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                >
                  {VALID_RECEIPT_CATEGORIES.map((cat) => {
                    const isSelected = effectiveCategory === cat;
                    return (
                      <TouchableOpacity
                        key={cat}
                        testID={`itemizer-category-${cat}`}
                        activeOpacity={0.8}
                        onPress={() => {
                          if (isSelected) return;
                          lightImpact();
                          setReceiptCategory(bill.id, cat);
                        }}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                          borderRadius: RADIUS.full,
                          backgroundColor: isSelected ? colors.accentLight : colors.surface,
                          borderWidth: 1,
                          borderColor: isSelected ? colors.accent : colors.borderSubtle,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: isSelected ? '700' : '600',
                            color: isSelected ? colors.accent : colors.textSecondary,
                          }}
                        >
                          {categoryLabelMap[cat]}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            )}

            {/* Automatic Coperto Rule Banner (Dining receipts with coperto > 0 only) */}
            {isRestaurantBill && (bill.taxSummary.copertoTotal || 0) > 0 && (
              <CopertoBanner
                totalCoperto={bill.taxSummary.copertoTotal}
                dinerCount={bill.participants.length}
                copertoPerPerson={bill.copertoPerPerson}
                currency={billCurrency}
              />
            )}

            {/* Bill-Wide Discount Info Banner (Tier B proportional distribution) */}
            {effectiveBillDiscountTotal > 0 && (
              <View
                testID="itemizer-bill-discount-banner"
                style={{
                  marginHorizontal: SPACING.lg,
                  marginBottom: 6,
                  paddingVertical: 7,
                  paddingHorizontal: 10,
                  borderRadius: RADIUS.md,
                  backgroundColor: colors.accentLight,
                  borderWidth: 1,
                  borderColor: colors.accent,
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.accent }}>
                  {t('billDiscountAppliedBanner', {
                    amount: `-${formatCurrency(effectiveBillDiscountTotal, billCurrency)}`,
                  })}
                </Text>
                {Array.isArray(bill.billDiscounts) && bill.billDiscounts.length > 0 && (
                  <Text
                    style={{ fontSize: 11.5, color: colors.textSecondary, marginTop: 1 }}
                    numberOfLines={2}
                  >
                    {bill.billDiscounts
                      .map((d) => `${d.label}: -${formatCurrency(d.amount, billCurrency)}`)
                      .join(' · ')}
                  </Text>
                )}
              </View>
            )}

            {/* Tip Controls Card (Dining receipts or when tip is active) */}
            {showTipControls && (
              <View style={{ marginHorizontal: SPACING.lg }}>
                <TipControlsCard
                  currency={billCurrency}
                  baseAmount={grandTotal}
                  tipPercentage={bill.tipPercentage || 0}
                  tipCustomAmount={bill.tipCustomAmount}
                  onChangeTipPercentage={(pct) => setTipPercentage(bill.id, pct)}
                  onChangeTipCustomAmount={(amt) => setTipCustomAmount(bill.id, amt)}
                  compact
                />
              </View>
            )}

            {/* Proportional vs Equal Fee Split Toggle */}
            {splitMode === 'by_item' && isRestaurantBill && extraFeesTotal > 0 && (
              <View style={[styles.feeToggleRow, { borderBottomColor: colors.borderSubtle }]}>
                <Text style={[styles.feeToggleLabel, { color: colors.textSecondary }]}>
                  {t('copertoAndFeesLabel', { total: formatCurrency(extraFeesTotal, billCurrency) })}
                </Text>
                <TouchableOpacity
                  testID="itemizer-proportional-fees-toggle"
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    setIsProportionalFees((prev) => !prev);
                  }}
                  style={[
                    styles.feeTogglePill,
                    {
                      backgroundColor: isProportionalFees ? colors.accent : colors.surfaceElevated,
                      borderColor: isProportionalFees ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.feeTogglePillText,
                      { color: isProportionalFees ? '#FFFFFF' : colors.textPrimary },
                    ]}
                  >
                    {isProportionalFees ? t('feeSplitProportional') : t('feeSplitEqual')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Filter Tabs (Itemized mode only; horizontally scrollable so pills never clip) */}
            {splitMode !== 'even' && (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={[styles.filterBarScroll, { borderBottomColor: colors.borderSubtle }]}
                contentContainerStyle={styles.filterBarContent}
              >
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => {
                    lightImpact();
                    setActiveFilter('all');
                  }}
                  style={[
                    styles.filterChip,
                    activeFilter === 'all' && [
                      styles.filterChipActive,
                      { backgroundColor: colors.accentLight, borderColor: colors.accent },
                    ],
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.filterChipText,
                      { color: activeFilter === 'all' ? colors.accent : colors.textSecondary },
                    ]}
                  >
                    {t('filterAll')} ({bill.items.length})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => {
                    lightImpact();
                    setActiveFilter('remaining');
                  }}
                  style={[
                    styles.filterChip,
                    activeFilter === 'remaining' && [
                      styles.filterChipActive,
                      { backgroundColor: colors.accentLight, borderColor: colors.accent },
                    ],
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.filterChipText,
                      { color: activeFilter === 'remaining' ? colors.accent : colors.textSecondary },
                    ]}
                  >
                    {t('filterRemaining')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => {
                    lightImpact();
                    setActiveFilter('mine');
                  }}
                  style={[
                    styles.filterChip,
                    activeFilter === 'mine' && [
                      styles.filterChipActive,
                      { backgroundColor: colors.accentLight, borderColor: colors.accent },
                    ],
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.filterChipText,
                      { color: activeFilter === 'mine' ? colors.accent : colors.textSecondary },
                    ]}
                  >
                    {t('filterMine')} ({shareBreakdown.claimedItemCount})
                  </Text>
                </TouchableOpacity>
              </ScrollView>
            )}

            {splitMode === 'even' ? (
              <View
                testID="itemizer-even-split-panel"
                style={{
                  marginHorizontal: SPACING.lg,
                  marginTop: 4,
                  marginBottom: SPACING.sm,
                  padding: SPACING.md,
                  borderRadius: RADIUS.lg,
                  backgroundColor: colors.surface,
                  borderWidth: 1,
                  borderColor: colors.border,
                  gap: 8,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: '700', color: colors.textPrimary, flex: 1 }}>
                    {t('evenSplitParticipantsTitle')}
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                      borderRadius: RADIUS.full,
                      backgroundColor: colors.accentLight,
                      borderWidth: 1,
                      borderColor: colors.accent,
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: colors.accent }}>
                      {includedIds.length}/{bill.participants.length}
                    </Text>
                  </View>
                </View>

                {bill.participants.map((p) => {
                  const isInc = includedIds.includes(p.id);
                  const pShare = getBillShareBreakdown(bill.id, p.id);
                  const isOrg = isOrganizerParticipant(bill, p);
                  return (
                    <TouchableOpacity
                      key={p.id}
                      activeOpacity={isHost ? 0.75 : 1}
                      onPress={() => {
                        if (!isHost) return;
                        lightImpact();
                        const nextInc = includedIds.includes(p.id)
                          ? includedIds.filter((id) => id !== p.id)
                          : [...includedIds, p.id];
                        handleConfirmStructuralEdit(
                          { ...bill, includedParticipantIds: nextInc },
                          () => toggleIncludedParticipant(bill.id, p.id)
                        );
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingVertical: 10,
                        paddingHorizontal: 12,
                        borderRadius: RADIUS.md,
                        backgroundColor: isInc ? colors.accentLight : colors.surfaceElevated,
                        borderWidth: 1,
                        borderColor: isInc ? colors.accent : colors.borderSubtle,
                        gap: 10,
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
                        <View
                          style={{
                            width: 20,
                            height: 20,
                            borderRadius: 6,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: isInc ? colors.accent : 'transparent',
                            borderWidth: 1.5,
                            borderColor: isInc ? colors.accent : colors.textTertiary,
                            flexShrink: 0,
                          }}
                        >
                          {isInc && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
                        </View>
                        <Avatar name={p.name} size={26} isSelected={isInc} status={p.status} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            numberOfLines={1}
                            style={{ fontSize: 14, fontWeight: '600', color: colors.textPrimary }}
                          >
                            {p.name}
                          </Text>
                          {isOrg && (
                            <Text style={{ fontSize: 10.5, fontWeight: '500', color: colors.textTertiary }}>
                              {t('organizerBadge')}
                            </Text>
                          )}
                        </View>
                      </View>
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: '700',
                          color: isInc ? colors.accent : colors.textTertiary,
                          flexShrink: 0,
                        }}
                      >
                        {formatCurrency(Math.max(0, pShare.totalDue), billCurrency)}
                      </Text>
                    </TouchableOpacity>
                  );
                })}

                {nonCopertoItems.length > 0 && (
                  <View style={{ marginTop: 4, borderTopWidth: 1, borderTopColor: colors.borderSubtle, paddingTop: 8 }}>
                    <TouchableOpacity
                      testID="itemizer-even-readonly-items-toggle"
                      activeOpacity={0.75}
                      onPress={() => {
                        lightImpact();
                        setShowEvenReadOnlyItems((prev) => !prev);
                      }}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        paddingVertical: 4,
                      }}
                    >
                      <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.textSecondary }}>
                        {showEvenReadOnlyItems
                          ? t('hideReceiptItemsReadOnly')
                          : t('showReceiptItemsReadOnly', { count: nonCopertoItems.length })}
                      </Text>
                      {showEvenReadOnlyItems ? (
                        <ChevronUp size={15} color={colors.textSecondary} />
                      ) : (
                        <ChevronDown size={15} color={colors.textSecondary} />
                      )}
                    </TouchableOpacity>

                    {showEvenReadOnlyItems && (
                      <View style={{ gap: 6, marginTop: 6 }}>
                        {nonCopertoItems.map((it) => (
                          <View
                            key={it.id}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              paddingVertical: 6,
                              paddingHorizontal: 10,
                              borderRadius: RADIUS.sm,
                              backgroundColor: colors.surfaceElevated,
                              gap: 8,
                            }}
                          >
                            <Text
                              numberOfLines={2}
                              style={{ flex: 1, fontSize: 12.5, fontWeight: '500', color: colors.textPrimary }}
                            >
                              {it.quantity > 1 ? `${it.quantity}x ` : ''}
                              {it.name}
                            </Text>
                            <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.textSecondary, flexShrink: 0 }}>
                              {formatCurrency(it.totalPrice, billCurrency)}
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                )}
              </View>
            ) : (
              <Text style={[styles.listHeader, { color: colors.textSecondary }]}>
                {t('tapToAssignPrompt', { name: selectedDiner?.name.split(' ')[0] || '' })}
              </Text>
            )}
          </View>
        }
        renderItem={({ item }) => {
          const nonCopertoIdx = item.isCoperto ? undefined : nonCopertoIndexById.get(item.id);
          return (
            <LineItemRow
              item={item}
              participants={bill.participants}
              selectedParticipantId={selectedParticipantId}
              selectedParticipantAliasIds={selectedParticipantAliasIds}
              currency={billCurrency}
              rowTestID={
                item.isCoperto
                  ? 'itemizer-coperto-row'
                  : nonCopertoIdx !== undefined
                  ? `itemizer-item-row-${nonCopertoIdx}`
                  : undefined
              }
              plusTestID={
                !item.isCoperto && nonCopertoIdx !== undefined
                  ? `itemizer-item-plus-${nonCopertoIdx}`
                  : undefined
              }
              minusTestID={
                !item.isCoperto && nonCopertoIdx !== undefined
                  ? `itemizer-item-minus-${nonCopertoIdx}`
                  : undefined
              }
              onToggleAssign={() => {
                if (isOrganizerAlreadySettled) {
                  showAppAlert(
                    t('appName'),
                    t('organizerCannotEditFriends'),
                    [{ text: t('acknowledge') }],
                    'info'
                  );
                  return;
                }
                const aliasSet = new Set(selectedParticipantAliasIds);
                const nextItems = bill.items.map((it) => {
                  if (it.id !== item.id) return it;
                  const exists = it.assignedParticipantIds.some((id) => aliasSet.has(id));
                  const claimed = { ...(it.claimedQuantities || {}) };
                  const hasClaim = selectedParticipantAliasIds.some((id) => (claimed[id] || 0) > 0);
                  const assignedNow = exists || hasClaim;
                  const newAssigned = assignedNow
                    ? it.assignedParticipantIds.filter((id) => !aliasSet.has(id))
                    : [...it.assignedParticipantIds, selectedParticipantId];
                  if (assignedNow) {
                    selectedParticipantAliasIds.forEach((id) => {
                      delete claimed[id];
                    });
                  } else if (!bill.isManual && it.quantity > 1 && !it.isCoperto) {
                    claimed[selectedParticipantId] = 1;
                  }
                  return { ...it, assignedParticipantIds: newAssigned, claimedQuantities: claimed };
                });
                handleConfirmStructuralEdit({ ...bill, items: nextItems }, () => {
                  toggleItemAssignment(bill.id, item.id, selectedParticipantId);
                });
              }}
              onChangeQuantity={(newQty) => {
                if (isOrganizerAlreadySettled) {
                  showAppAlert(
                    t('appName'),
                    t('organizerCannotEditFriends'),
                    [{ text: t('acknowledge') }],
                    'info'
                  );
                  return;
                }
                const nextItems = bill.items.map((it) => {
                  if (it.id !== item.id) return it;
                  const claimed = { ...(it.claimedQuantities || {}) };
                  let otherTotal = 0;
                  Object.entries(claimed).forEach(([pid, q]) => {
                    if (pid !== selectedParticipantId) otherTotal += q;
                  });
                  const validQty = Math.max(0, Math.min(newQty, Math.max(it.quantity - otherTotal, 0)));
                  if (validQty > 0) claimed[selectedParticipantId] = validQty;
                  else delete claimed[selectedParticipantId];
                  return {
                    ...it,
                    claimedQuantities: claimed,
                    assignedParticipantIds: Object.keys(claimed).filter((id) => (claimed[id] || 0) > 0),
                  };
                });
                handleConfirmStructuralEdit({ ...bill, items: nextItems }, () => {
                  setItemClaimedQuantity(bill.id, item.id, selectedParticipantId, newQty);
                });
              }}
            />
          );
        }}
        ListEmptyComponent={
          splitMode === 'even' ? undefined : (
            <View style={styles.emptyFilterContainer}>
              <Utensils size={32} color={colors.textTertiary} />
              <Text style={[styles.emptyFilterText, { color: colors.textSecondary }]}>
                {t('emptyFilterText')}
              </Text>
            </View>
          )
        }
      />

      {/* Floating Bottom Bar with Live Subtotal & Proceed CTA */}
      <View
        onLayout={({ nativeEvent }) => setFooterHeight(Math.ceil(nativeEvent.layout.height))}
        style={[
          styles.bottomBar,
          !isWideWeb && styles.stackedFooter,
          isWideWeb && [
            styles.bottomBarDesktop,
            SHADOWS.floating,
            { borderColor: colors.border },
          ],
          { backgroundColor: colors.surface, borderTopColor: colors.border },
          nativeBottomInset > 0
            ? { paddingBottom: 6 + nativeBottomInset, minHeight: 68 + nativeBottomInset }
            : undefined,
        ]}
      >
        <View style={styles.bottomInfo}>
          <Text
            style={[styles.bottomLabel, { color: colors.textSecondary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {isOrganizerSelected
              ? t('myConsumedShare')
              : t('dinerShareLabel', {
                  name: selectedDiner?.name.split(' ')[0] || '',
                })}
          </Text>
          <Text
            testID="itemizer-organizer-share"
            style={[styles.bottomPrice, { color: colors.accent }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {formatCurrency(displayedTotalDue, billCurrency)}
          </Text>
          {splitMode === 'even' ? (
            isOrganizerSelected ? (
              <Text style={[styles.bottomSubtext, { color: colors.textTertiary }]}>
                {t('remainingToCollect')}: {formatCurrency(remainingToCollectFromFriends, billCurrency)}
              </Text>
            ) : (
              <Text style={[styles.bottomSubtext, { color: colors.textTertiary }]}>
                {t('dividedEvenlySubtext')}
              </Text>
            )
          ) : showFooterCoperto && myDiscountShare > 0 ? (
            <Text style={[styles.bottomSubtext, { color: colors.accent }]}>
              {t('itemizerBreakdownFullSubtitle', {
                items: formatCurrency(shareBreakdown.itemsShare, billCurrency),
                coperto: formatCurrency(displayedCopertoShare, billCurrency),
                discount: formatCurrency(myDiscountShare, billCurrency),
              })}
            </Text>
          ) : showFooterCoperto ? (
            <Text style={[styles.bottomSubtext, { color: colors.accent }]}>
              {t('itemizerBreakdownSubtitle', {
                items: formatCurrency(shareBreakdown.itemsShare, billCurrency),
                coperto: formatCurrency(displayedCopertoShare, billCurrency),
              })}
            </Text>
          ) : myDiscountShare > 0 ? (
            <Text style={[styles.bottomSubtext, { color: colors.accent }]}>
              {t('itemizerBreakdownDiscountSubtitle', {
                items: formatCurrency(shareBreakdown.itemsShare, billCurrency),
                discount: formatCurrency(myDiscountShare, billCurrency),
              })}
            </Text>
          ) : isOrganizerSelected ? (
            <Text style={[styles.bottomSubtext, { color: colors.textTertiary }]}>
              {t('remainingToCollect')}: {formatCurrency(remainingToCollectFromFriends, billCurrency)}
            </Text>
          ) : null}
        </View>

        {isOrganizerAlreadySettled ? (
          /* Organizer already settled: Go to table summary & share */
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => {
              lightImpact();
              if (onProceedToSummary) {
                onProceedToSummary(bill.id);
              }
            }}
            style={[
              styles.organizerProceedBtn,
              isWideWeb && styles.proceedBtnDesktop,
              { backgroundColor: colors.accent },
            ]}
          >
            <Share2 size={18} color="#FFFFFF" strokeWidth={2.5} />
            <Text
              style={[styles.organizerProceedBtnText, { color: '#FFFFFF' }]}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {t('shareTableLink')}
            </Text>
          </TouchableOpacity>
        ) : isOrganizerSelected ? (
          /* Organizer CTA: Already paid, deduct share, share bill */
          <TouchableOpacity
            testID="itemizer-confirm-share-btn"
            activeOpacity={0.85}
            onPress={handleOrganizerConfirmAndShare}
            style={[
              styles.organizerProceedBtn,
              isWideWeb && styles.proceedBtnDesktop,
              { backgroundColor: colors.accent },
            ]}
          >
            <Share2 size={18} color="#FFFFFF" strokeWidth={2.5} />
            <Text
              style={styles.organizerProceedBtnText}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {t('iAlreadyPaidShare')}
            </Text>
          </TouchableOpacity>
        ) : (
          /* Other Diners CTA: Pay share */
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => {
              lightImpact();
              onProceedToPayment(bill.id, selectedParticipantId);
            }}
            style={[
              styles.payProceedBtn,
              isWideWeb && styles.proceedBtnDesktop,
              { backgroundColor: colors.accent },
            ]}
          >
            <Text
              style={styles.payProceedBtnText}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            >
              {t('payShareCta')}
            </Text>
            <ArrowRight size={18} color="#FFFFFF" strokeWidth={2.5} />
          </TouchableOpacity>
        )}
      </View>
      </View>

      {/* Add Diner Centered Floating Modal (matches Edit Details style) */}
      <FloatingBottomModal
        visible={isAddDinerModalOpen}
        onClose={() => setIsAddDinerModalOpen(false)}
        maxWidth={440}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={{ flexShrink: 1 }}
        >
          <View style={styles.modalHeader}>
            <View style={styles.modalTitleRow}>
              <UserPlus size={20} color={colors.accent} />
              <Text style={[styles.modalHeading, { color: colors.textPrimary }]}>
                {t('addDinerModalTitle')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setIsAddDinerModalOpen(false)}
              style={[styles.closeIcon, { backgroundColor: colors.surfaceElevated }]}
            >
              <X size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('dinerNameLabel')}
            </Text>
            <TextInput
              value={newDinerName}
              onChangeText={setNewDinerName}
              placeholder={t('dinerNamePlaceholder')}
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

          <View style={styles.inputGroup}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              {t('dinerPhoneLabel')}
            </Text>
            <TextInput
              value={newDinerPhone}
              onChangeText={setNewDinerPhone}
              placeholder="+39 340 1234567"
              placeholderTextColor={colors.textTertiary}
              keyboardType="phone-pad"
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

          <Button
            title={t('addToTableCta')}
            onPress={handleAddDiner}
            disabled={!newDinerName.trim()}
            style={{
              marginTop: SPACING.md,
              ...(isWideWeb ? { alignSelf: 'flex-end', paddingHorizontal: SPACING.xxl } : {}),
            }}
          />
        </ScrollView>
      </FloatingBottomModal>

      <CurrencySwitcherModal
        billId={billId}
        visible={isCurrencyModalOpen && bill.id === billId}
        currentCurrency={billCurrency}
        previewTotal={grandTotal}
        onClose={() => setIsCurrencyModalOpen(false)}
        onChangeCurrencyOnly={(target) => {
          setBillCurrency(billId, target);
        }}
        onConvertCurrency={(target, rate, from) => convertBillCurrency(billId, target, rate, from)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  workspaceInner: {
    flex: 1,
    position: 'relative',
    paddingTop: 6,
  },
  workspaceInnerDesktop: {
    maxWidth: 960,
    width: '100%',
    alignSelf: 'center',
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  organizerHintCard: {
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.xs,
    marginBottom: SPACING.sm,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  hintHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  hintBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  hintBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  remainingPill: {
    fontSize: 11,
    fontWeight: '700',
  },
  hintDescription: {
    fontSize: 12,
    lineHeight: 16,
  },
  filterBarScroll: {
    flexGrow: 0,
    marginBottom: 4,
  },
  filterBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.lg,
    paddingRight: SPACING.xl,
    paddingVertical: 2,
    gap: 6,
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    borderColor: 'transparent',
    flexShrink: 0,
  },
  filterChipActive: {
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  itemsScroll: {
    paddingBottom: 88,
  },
  listHeader: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginHorizontal: SPACING.lg,
    marginVertical: 2,
  },
  emptyFilterContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.xxl,
    gap: SPACING.sm,
  },
  emptyFilterText: {
    fontSize: 13,
    fontWeight: '500',
  },
  bottomBar: {
    flexShrink: 0,
    minHeight: 68,
    borderTopWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 6,
    gap: SPACING.sm,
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
  bottomBarDesktop: {
    left: SPACING.lg,
    right: SPACING.lg,
    bottom: SPACING.md,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    paddingHorizontal: SPACING.xl,
  },
  proceedBtnDesktop: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    paddingHorizontal: SPACING.xxl,
  },
  stackedFooter: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  bottomInfo: {
    justifyContent: 'center',
    flexShrink: 1,
    minWidth: 0,
  },
  bottomLabel: {
    fontSize: 11,
    fontWeight: '600',
  },
  bottomPrice: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  bottomSubtext: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 2,
  },
  organizerProceedBtn: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 42,
    paddingVertical: 8,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.md,
  },
  organizerProceedBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
  },
  payProceedBtn: {
    flexGrow: 1,
    flexShrink: 1,
    minHeight: 42,
    paddingVertical: 8,
    borderRadius: RADIUS.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: SPACING.md,
  },
  payProceedBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
  },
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
    borderTopWidth: 1,
    padding: SPACING.xl,
    paddingBottom: SPACING.xxxl,
  },
  modalCardDesktop: {
    maxWidth: 460,
    width: '100%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    paddingBottom: SPACING.xl,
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
  reverifyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    marginTop: 10,
  },
  reverifyBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  feeToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: 5,
    marginBottom: 4,
    borderBottomWidth: 1,
  },
  feeToggleLabel: {
    fontSize: 12,
    fontWeight: '500',
  },
  feeTogglePill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  feeTogglePillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
});

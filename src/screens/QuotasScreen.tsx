import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Pressable,
  TextInput,
  Modal,
  Platform,
  ActivityIndicator,
  Animated,
  Easing,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Search, X, Receipt, FolderPlus, Copy, Check, ArrowRight, Trash2 } from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { toLocaleLower, toLocaleUpper } from '../utils/localeText';
import { formatCurrency } from '../utils/formatCurrency';
import { showAppAlert } from '../store/useAlertStore';
import { isBillOwnedByUser } from '../services/sync/BillSyncService';
import {
  isOrganizerAutoSettled,
  isParticipantEffectivelySettled,
} from '../utils/settlementIntegrity';
import { AccountSyncService } from '../services/sync/AccountSyncService';
import { Header } from '../components/common/Header';
import { AuthenticatedAccountMenu } from '../components/common/AuthenticatedAccountMenu';
import { ActionTooltip } from '../components/common/ActionTooltip';
import { SupportedLanguage } from '../i18n/translations';
import { TableCard } from '../components/home/TableCard';
import { ReceiptContextMenuModal } from '../components/home/ReceiptContextMenuModal';
import {
  formatGroupDebtSummaryText,
  simplifyGroupDebts,
} from '../utils/debtSimplifier';
import { RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { BillGroup, BillSession } from '../types/bill';

const DELETE_ALL_COPY: Record<
  SupportedLanguage,
  {
    buttonLabel: string;
    confirmTitleOne: (category: string) => string;
    confirmTitleMany: (count: number, category: string) => string;
    confirmBodyOne: (category: string) => string;
    confirmBodyMany: (count: number, category: string) => string;
    confirmBodyGroupNote: string;
    confirmAction: (count: number) => string;
    countOne: string;
    countMany: (count: number) => string;
  }
> = {
  en: {
    buttonLabel: 'Delete All',
    confirmTitleOne: (cat) => `Delete all 1 quota in ${cat}?`,
    confirmTitleMany: (n, cat) => `Delete all ${n} quotas in ${cat}?`,
    confirmBodyOne: (cat) =>
      `This will permanently delete 1 quota in ${cat} and sync the removal across your devices.`,
    confirmBodyMany: (n, cat) =>
      `This will permanently delete all ${n} quotas in ${cat} and sync the removals across your devices.`,
    confirmBodyGroupNote: ' The group itself will remain.',
    confirmAction: (n) => (n === 1 ? 'Delete 1' : `Delete ${n}`),
    countOne: '1 quota',
    countMany: (n) => `${n} quotas`,
  },
  it: {
    buttonLabel: 'Elimina tutto',
    confirmTitleOne: (cat) => `Eliminare 1 conto in ${cat}?`,
    confirmTitleMany: (n, cat) => `Eliminare tutti i ${n} conti in ${cat}?`,
    confirmBodyOne: (cat) =>
      `Verrà eliminato definitivamente 1 conto in ${cat} con sincronizzazione su tutti i dispositivi.`,
    confirmBodyMany: (n, cat) =>
      `Verranno eliminati definitivamente tutti i ${n} conti in ${cat} con sincronizzazione su tutti i dispositivi.`,
    confirmBodyGroupNote: ' Il gruppo rimarrà intatto.',
    confirmAction: (n) => (n === 1 ? 'Elimina 1' : `Elimina ${n}`),
    countOne: '1 conto',
    countMany: (n) => `${n} conti`,
  },
  tr: {
    buttonLabel: 'Tümünü Sil',
    confirmTitleOne: (cat) => `${cat} içindeki 1 hesap silinsin mi?`,
    confirmTitleMany: (n, cat) => `${cat} içindeki tüm ${n} hesap silinsin mi?`,
    confirmBodyOne: (cat) =>
      `${cat} içindeki 1 hesap kalıcı olarak silinecek ve tüm cihazlarında senkronize edilecektir.`,
    confirmBodyMany: (n, cat) =>
      `${cat} içindeki tüm ${n} hesap kalıcı olarak silinecek ve tüm cihazlarında senkronize edilecektir.`,
    confirmBodyGroupNote: ' Grup korunacaktır.',
    confirmAction: (n) => `${n} sil`,
    countOne: '1 hesap',
    countMany: (n) => `${n} hesap`,
  },
  es: {
    buttonLabel: 'Eliminar todo',
    confirmTitleOne: (cat) => `¿Eliminar 1 cuenta en ${cat}?`,
    confirmTitleMany: (n, cat) => `¿Eliminar las ${n} cuentas en ${cat}?`,
    confirmBodyOne: (cat) =>
      `Se eliminará permanentemente 1 cuenta en ${cat} y se sincronizará en tus dispositivos.`,
    confirmBodyMany: (n, cat) =>
      `Se eliminarán permanentemente las ${n} cuentas en ${cat} y se sincronizará en tus dispositivos.`,
    confirmBodyGroupNote: ' El grupo se conservará.',
    confirmAction: (n) => (n === 1 ? 'Eliminar 1' : `Eliminar ${n}`),
    countOne: '1 cuenta',
    countMany: (n) => `${n} cuentas`,
  },
  de: {
    buttonLabel: 'Alle löschen',
    confirmTitleOne: (cat) => `1 Quota in ${cat} löschen?`,
    confirmTitleMany: (n, cat) => `Alle ${n} Quotas in ${cat} löschen?`,
    confirmBodyOne: (cat) =>
      `1 Quota in ${cat} wird dauerhaft gelöscht und auf allen Geräten synchronisiert.`,
    confirmBodyMany: (n, cat) =>
      `Alle ${n} Quotas in ${cat} werden dauerhaft gelöscht und auf allen Geräten synchronisiert.`,
    confirmBodyGroupNote: ' Die Gruppe bleibt erhalten.',
    confirmAction: (n) => `${n} löschen`,
    countOne: '1 Quota',
    countMany: (n) => `${n} Quotas`,
  },
  fr: {
    buttonLabel: 'Tout supprimer',
    confirmTitleOne: (cat) => `Supprimer 1 note dans ${cat} ?`,
    confirmTitleMany: (n, cat) => `Supprimer les ${n} notes dans ${cat} ?`,
    confirmBodyOne: (cat) =>
      `1 note dans ${cat} sera définitivement supprimée et synchronisée sur vos appareils.`,
    confirmBodyMany: (n, cat) =>
      `Les ${n} notes dans ${cat} seront définitivement supprimées et synchronisées sur vos appareils.`,
    confirmBodyGroupNote: ' Le groupe sera conservé.',
    confirmAction: (n) => `Supprimer ${n}`,
    countOne: '1 note',
    countMany: (n) => `${n} notes`,
  },
};

const WEB_ICON_BTN_TRANSITION =
  Platform.OS === 'web'
    ? ({
        transitionProperty: 'transform, background-color, border-color, opacity',
        transitionDuration: '160ms',
        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
      } as any)
    : undefined;

interface QuotasScreenProps {
  onOpenBillDetails: (billId: string) => void;
  onOpenScanner?: () => void;
  onOpenItemizer?: (billId: string) => void;
  onOpenManualBuilder?: (billId: string) => void;
  onOpenVerification?: (billId: string) => void;
  onOpenSettings?: () => void;
  onOpenIbanSetup?: () => void;
}

export const QuotasScreen: React.FC<QuotasScreenProps> = ({
  onOpenBillDetails,
  onOpenScanner,
  onOpenItemizer,
  onOpenManualBuilder,
  onOpenVerification,
  onOpenSettings,
  onOpenIbanSetup,
}) => {
  const { colors, isChristmasActive } = useThemeStore();
  const { bills, groups, setActiveBill, deleteBill, getBillShareBreakdown, createGroup, deleteGroup } = useBillStore();
  const { user } = useAuthStore();
  const { t, language } = useLanguageStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();

  const deleteGroupColor = isChristmasActive ? colors.accent : colors.danger;
  const deleteGroupBg = isChristmasActive ? colors.accentLight : colors.dangerLight;

  const [refreshing, setRefreshing] = useState(false);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [isDeleteAllHovered, setIsDeleteAllHovered] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'settled'>('all');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [isNewGroupModalOpen, setIsNewGroupModalOpen] = useState(false);
  const [isNewGroupModalRendered, setIsNewGroupModalRendered] = useState(false);
  const isNewGroupModalRenderedRef = useRef(false);
  const newGroupModalAnim = useRef(new Animated.Value(0)).current;
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupEmoji, setNewGroupEmoji] = useState('');
  const [groupSummaryCopied, setGroupSummaryCopied] = useState(false);
  const [isCopyHovered, setIsCopyHovered] = useState(false);
  const [isDeleteGroupHovered, setIsDeleteGroupHovered] = useState(false);

  useEffect(() => {
    if (isNewGroupModalOpen) {
      isNewGroupModalRenderedRef.current = true;
      setIsNewGroupModalRendered(true);
      newGroupModalAnim.stopAnimation();
      newGroupModalAnim.setValue(0);
      Animated.spring(newGroupModalAnim, {
        toValue: 1,
        friction: 8,
        tension: 85,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    } else if (isNewGroupModalRenderedRef.current) {
      newGroupModalAnim.stopAnimation();
      Animated.timing(newGroupModalAnim, {
        toValue: 0,
        duration: 150,
        easing: Easing.bezier(0.32, 0, 0.67, 0),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (finished) {
          isNewGroupModalRenderedRef.current = false;
          setIsNewGroupModalRendered(false);
        }
      });
    }
  }, [isNewGroupModalOpen, newGroupModalAnim]);

  // Context Menu state
  const [selectedBillForMenu, setSelectedBillForMenu] = useState<BillSession | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Filter out ghost empty drafts and any bills not belonging to the active user
  const validBills = useMemo(() => {
    return bills.filter(
      (b) =>
        (!user?.id || isBillOwnedByUser(b, user.id, user.email)) &&
        (b.isManual ||
          (b.items && b.items.length > 0) ||
          (b.taxSummary && b.taxSummary.grandTotal > 0) ||
          (b.manualTotalAmount && b.manualTotalAmount > 0) ||
          b.status !== 'draft')
    );
  }, [bills, user?.id, user?.email]);

  const onRefresh = useCallback(async () => {
    lightImpact();
    setRefreshing(true);
    try {
      await AccountSyncService.syncBillsOnlyFromCloud({ force: true });
    } finally {
      setRefreshing(false);
    }
  }, [lightImpact]);

  // Filter and search
  const filteredBills = useMemo(() => {
    return validBills.filter((bill) => {
      // 0. Group filter
      if (selectedGroupId && bill.groupId !== selectedGroupId) {
        return false;
      }

      // 1. Text search
      const q = toLocaleLower(searchQuery.trim(), language);
      const matchesSearch =
        !q ||
        toLocaleLower(bill.restaurantName, language).includes(q) ||
        toLocaleLower(bill.title, language).includes(q);

      if (!matchesSearch) return false;

      // 2. Status filter
      const grandTotal = bill.taxSummary.grandTotal;
      const totalPaidAmount = bill.participants.reduce((sum, p) => {
        const isOrg = Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
        const isSettled =
          !p.needsAdjustment &&
          (isParticipantEffectivelySettled(p) || isOrganizerAutoSettled(bill, p));
        if (isSettled) {
          const due = getBillShareBreakdown(bill.id, p.id).totalDue;
          return sum + (isOrg ? (bill.isManual ? (due > 0 ? due : (p.paidAmount || 0)) : due) : (p.paidAmount || due));
        }
        return sum;
      }, 0);
      const paidCount = bill.participants.filter(
        (p) =>
          !p.needsAdjustment &&
          (isParticipantEffectivelySettled(p) || isOrganizerAutoSettled(bill, p))
      ).length;
      const totalCount = bill.participants.length;

      const isSettled =
        (bill.status === 'settled' || (paidCount === totalCount && totalCount > 0)) &&
        grandTotal > 0 &&
        Math.round(totalPaidAmount * 100) >= Math.round(grandTotal * 100) - 5;

      if (filterMode === 'active') return !isSettled;
      if (filterMode === 'settled') return isSettled;
      return true;
    });
  }, [validBills, selectedGroupId, searchQuery, language, filterMode, getBillShareBreakdown]);

  const selectedGroup = useMemo(
    () => (selectedGroupId ? (groups || []).find((g) => g.id === selectedGroupId) || null : null),
    [groups, selectedGroupId]
  );

  const selectedGroupBills = useMemo(
    () => (selectedGroupId ? validBills.filter((b) => b.groupId === selectedGroupId) : []),
    [validBills, selectedGroupId]
  );

  const groupDebtSummary = useMemo(() => {
    if (!selectedGroup) return null;
    return simplifyGroupDebts(selectedGroupBills, (bill, pId) =>
      getBillShareBreakdown(bill.id, pId).totalDue
    );
  }, [selectedGroup, selectedGroupBills, getBillShareBreakdown]);

  const handleCopyGroupSummary = async () => {
    if (!selectedGroup || !groupDebtSummary) return;
    successNotification();
    const text = formatGroupDebtSummaryText(
      selectedGroup.emoji ? `${selectedGroup.emoji} ${selectedGroup.name}` : selectedGroup.name,
      groupDebtSummary,
      selectedGroupBills.length,
      language
    );
    await Clipboard.setStringAsync(text);
    setGroupSummaryCopied(true);
    setTimeout(() => setGroupSummaryCopied(false), 2400);
  };

  const handleCreateGroup = () => {
    if (!newGroupName.trim()) return;
    lightImpact();
    const id = createGroup(newGroupName.trim(), newGroupEmoji.trim() || undefined);
    setNewGroupName('');
    setNewGroupEmoji('');
    setIsNewGroupModalOpen(false);
    setSelectedGroupId(id);
  };

  // Clear selectedGroupId if the group was deleted locally or on another device
  useEffect(() => {
    if (selectedGroupId && !(groups || []).some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(null);
    }
  }, [groups, selectedGroupId]);

  const confirmDeleteGroup = useCallback(
    (grp: BillGroup) => {
      if (!grp || deletingGroupId) return;
      lightImpact();
      const linkedCount = validBills.filter((b) => b.groupId === grp.id).length;
      const displayName = grp.emoji ? `${grp.emoji} ${grp.name}` : grp.name;
      const message =
        linkedCount === 0
          ? t('deleteGroupConfirmEmpty')
          : linkedCount === 1
          ? t('deleteGroupConfirmSingle')
          : t('deleteGroupConfirmMultiple', { count: linkedCount });
      showAppAlert(
        t('deleteGroupConfirmTitle', { name: displayName }),
        message,
        [
          {
            text: t('cancel'),
            style: 'cancel',
          },
          {
            text: t('deleteGroupConfirmAction'),
            style: 'destructive',
            onPress: async () => {
              if (deletingGroupId) return;
              setDeletingGroupId(grp.id);
              try {
                const res = await deleteGroup(grp.id);
                setSelectedGroupId((prev) => (prev === grp.id ? null : prev));
                if (!res.success && !res.queued) {
                  showAppAlert(
                    t('deleteGroupBtn'),
                    t('deleteGroupSyncError'),
                    [{ text: 'OK' }],
                    'warning'
                  );
                } else {
                  successNotification();
                }
              } finally {
                setDeletingGroupId(null);
              }
            },
          },
        ],
        'danger'
      );
    },
    [deletingGroupId, lightImpact, validBills, t, deleteGroup, successNotification]
  );

  const activeCount = useMemo(() => {
    return validBills.filter((bill) => {
      const grandTotal = bill.taxSummary.grandTotal;
      const totalPaidAmount = bill.participants.reduce((sum, p) => {
        const isOrg = Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
        const isSettled =
          !p.needsAdjustment &&
          (isParticipantEffectivelySettled(p) || isOrganizerAutoSettled(bill, p));
        if (isSettled) {
          const due = getBillShareBreakdown(bill.id, p.id).totalDue;
          return sum + (isOrg ? (bill.isManual ? (due > 0 ? due : (p.paidAmount || 0)) : due) : (p.paidAmount || due));
        }
        return sum;
      }, 0);
      const paidCount = bill.participants.filter(
        (p) =>
          !p.needsAdjustment &&
          (isParticipantEffectivelySettled(p) || isOrganizerAutoSettled(bill, p))
      ).length;
      const totalCount = bill.participants.length;
      const isSettled =
        (bill.status === 'settled' || (paidCount === totalCount && totalCount > 0)) &&
        grandTotal > 0 &&
        Math.round(totalPaidAmount * 100) >= Math.round(grandTotal * 100) - 5;
      return !isSettled;
    }).length;
  }, [validBills, getBillShareBreakdown]);

  const settledCount = validBills.length - activeCount;

  const deleteAllCopy = DELETE_ALL_COPY[language] || DELETE_ALL_COPY.en;

  const activeCategoryLabel = useMemo(() => {
    const statusLabel =
      filterMode === 'active'
        ? t('filterActiveQuotas')
        : filterMode === 'settled'
        ? t('filterSettledQuotas')
        : t('filterAllQuotas');
    let base: string;
    if (selectedGroup) {
      const groupDisplay = selectedGroup.emoji
        ? `${selectedGroup.emoji} ${selectedGroup.name}`
        : selectedGroup.name;
      base = filterMode === 'all' ? groupDisplay : `${groupDisplay} · ${statusLabel}`;
    } else {
      base = statusLabel;
    }
    const trimmedSearch = searchQuery.trim();
    return trimmedSearch ? `${base} ("${trimmedSearch}")` : base;
  }, [filterMode, selectedGroup, searchQuery, t]);

  const confirmDeleteAllInCategory = useCallback(() => {
    if (isDeletingAll || filteredBills.length === 0) return;
    lightImpact();
    const idsToDelete = filteredBills.map((b) => b.id);
    const count = idsToDelete.length;
    const categoryLabel = activeCategoryLabel;
    const isInGroup = Boolean(selectedGroup);

    const title =
      count === 1
        ? deleteAllCopy.confirmTitleOne(categoryLabel)
        : deleteAllCopy.confirmTitleMany(count, categoryLabel);
    const body =
      (count === 1
        ? deleteAllCopy.confirmBodyOne(categoryLabel)
        : deleteAllCopy.confirmBodyMany(count, categoryLabel)) +
      (isInGroup ? deleteAllCopy.confirmBodyGroupNote : '');

    showAppAlert(
      title,
      body,
      [
        {
          text: t('cancel'),
          style: 'cancel',
        },
        {
          text: deleteAllCopy.confirmAction(count),
          style: 'destructive',
          onPress: () => {
            setIsDeletingAll(true);
            try {
              idsToDelete.forEach((id) => {
                deleteBill(id);
              });
              successNotification();
            } finally {
              setIsDeletingAll(false);
            }
          },
        },
      ],
      'danger'
    );
  }, [
    isDeletingAll,
    filteredBills,
    lightImpact,
    activeCategoryLabel,
    selectedGroup,
    deleteAllCopy,
    t,
    deleteBill,
    successNotification,
  ]);

  const renderBillItem = useCallback(
    ({ item: bill }: { item: BillSession }) => (
      <View
        style={[
          styles.cardItemWrapper,
          isDesktopWeb && { flex: 1, minWidth: 0, maxWidth: '49%' },
        ]}
      >
        <TableCard
          bill={bill}
          onPress={() => {
            setActiveBill(bill.id);
            onOpenBillDetails(bill.id);
          }}
          onLongPress={() => {
            setSelectedBillForMenu(bill);
            setIsMenuOpen(true);
          }}
        />
      </View>
    ),
    [setActiveBill, onOpenBillDetails, isDesktopWeb]
  );

  const keyExtractor = useCallback((item: BillSession) => item.id, []);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Brand Header */}
      <Header
        title={t('allQuotasTitle')}
        subtitle={t('allQuotasSubtitle', { count: validBills.length })}
        hideLanguageSelector={true}
        hideThemeToggle={true}
        rightAction={
          <AuthenticatedAccountMenu
            embedNotifications={true}
            onNavigateToIban={onOpenIbanSetup || onOpenSettings}
            onNavigateToProfile={onOpenSettings}
            onNavigateToBill={(id) => {
              setActiveBill(id);
              onOpenBillDetails(id);
            }}
          />
        }
      />

      <FlatList
        key={isDesktopWeb ? 'quotas-grid-2' : 'quotas-list-1'}
        numColumns={isDesktopWeb ? 2 : 1}
        columnWrapperStyle={isDesktopWeb ? styles.desktopColumnWrapper : undefined}
        data={filteredBills}
        keyExtractor={keyExtractor}
        renderItem={renderBillItem}
        style={[
          { flex: 1, width: '100%' },
          Platform.OS === 'web' && ({ minHeight: 0, overflowY: 'auto' } as any),
        ]}
        contentContainerStyle={[
          styles.scrollContent,
          isWideWeb && {
            maxWidth: workspaceMaxWidth,
            width: '100%',
            alignSelf: 'center',
            paddingHorizontal: workspaceGutter,
            paddingTop: SPACING.xl,
            paddingBottom: 24,
          },
        ]}
        showsVerticalScrollIndicator={Platform.OS === 'web'}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
          />
        }
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== 'web'}
        ListHeaderComponent={
          <View>
            <View style={[isWideWeb && styles.desktopToolbarRow]}>
              {/* Search Bar */}
              <View
                style={[
                  styles.searchBar,
                  SHADOWS.card,
                  isWideWeb && styles.searchBarDesktop,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <Search size={18} color={colors.textSecondary} style={styles.searchIcon} />
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={t('searchQuotasPlaceholder')}
                  placeholderTextColor={colors.textTertiary}
                  style={[styles.searchInput, { color: colors.textPrimary }]}
                  clearButtonMode="while-editing"
                />
                {searchQuery.length > 0 && (
                  <TouchableOpacity onPress={() => setSearchQuery('')} style={styles.clearBtn}>
                    <X size={16} color={colors.textSecondary} />
                  </TouchableOpacity>
                )}
              </View>

              {/* Pill Filters */}
              <View style={[styles.filterRow, isWideWeb && styles.filterRowDesktop]}>
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    setFilterMode('all');
                  }}
                  style={[
                    styles.filterPill,
                    isWideWeb && styles.filterPillDesktop,
                    {
                      backgroundColor:
                        filterMode === 'all' ? colors.accentLight : colors.surface,
                      borderColor: filterMode === 'all' ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    style={[
                      styles.filterPillText,
                      { color: filterMode === 'all' ? colors.accent : colors.textSecondary },
                    ]}
                  >
                    {t('filterAllQuotas')} ({validBills.length})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    setFilterMode('active');
                  }}
                  style={[
                    styles.filterPill,
                    isWideWeb && styles.filterPillDesktop,
                    {
                      backgroundColor:
                        filterMode === 'active' ? colors.accentLight : colors.surface,
                      borderColor: filterMode === 'active' ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    style={[
                      styles.filterPillText,
                      { color: filterMode === 'active' ? colors.accent : colors.textSecondary },
                    ]}
                  >
                    {t('filterActiveQuotas')} ({activeCount})
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    setFilterMode('settled');
                  }}
                  style={[
                    styles.filterPill,
                    isWideWeb && styles.filterPillDesktop,
                    {
                      backgroundColor:
                        filterMode === 'settled' ? colors.accentLight : colors.surface,
                      borderColor: filterMode === 'settled' ? colors.accent : colors.border,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.78}
                    style={[
                      styles.filterPillText,
                      { color: filterMode === 'settled' ? colors.accent : colors.textSecondary },
                    ]}
                  >
                    {t('filterSettledQuotas')} ({settledCount})
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Subtle Horizontal Group Pill Row */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.groupPillsRow}
            >
              <TouchableOpacity
                testID="quotas-group-all-pill"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setSelectedGroupId(null);
                }}
                style={[
                  styles.groupPill,
                  {
                    backgroundColor: !selectedGroupId ? colors.accentLight : colors.surface,
                    borderColor: !selectedGroupId ? colors.accent : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.groupPillText,
                    { color: !selectedGroupId ? colors.accent : colors.textSecondary },
                  ]}
                >
                  {t('groupAllBills', 'All Bills')}
                </Text>
              </TouchableOpacity>

              {(groups || []).map((grp) => {
                const isSelected = selectedGroupId === grp.id;
                return (
                  <TouchableOpacity
                    key={grp.id}
                    testID={`quotas-group-pill-${grp.id}`}
                    activeOpacity={0.8}
                    onPress={() => {
                      lightImpact();
                      setSelectedGroupId(isSelected ? null : grp.id);
                    }}
                    onLongPress={() => confirmDeleteGroup(grp)}
                    delayLongPress={380}
                    style={[
                      styles.groupPill,
                      {
                        backgroundColor: isSelected ? colors.accentLight : colors.surface,
                        borderColor: isSelected ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.groupPillText,
                        { color: isSelected ? colors.accent : colors.textSecondary },
                      ]}
                    >
                      {grp.emoji ? `${grp.emoji} ${grp.name}` : grp.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <TouchableOpacity
                testID="quotas-new-group-btn"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setIsNewGroupModalOpen(true);
                }}
                style={[
                  styles.groupPill,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.borderSubtle,
                    borderStyle: 'dashed',
                  },
                ]}
              >
                <FolderPlus size={13} color={colors.accent} />
                <Text style={[styles.groupPillText, { color: colors.accent }]}>
                  {t('newGroupChip', '+ New Group')}
                </Text>
              </TouchableOpacity>
            </ScrollView>

            {/* Group Net Settlement Card (when a specific group is selected) */}
            {selectedGroup && groupDebtSummary && (
              <View
                testID="quotas-group-settlement-card"
                style={[
                  styles.groupSettlementCard,
                  SHADOWS.card,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                {/* Top Row: single-line header + icon-only copy button in top-right */}
                <View style={styles.groupSettlementTopRow}>
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.82}
                    style={[styles.groupSettlementKicker, { color: colors.accent }]}
                  >
                    {toLocaleUpper(t('groupNetSettlementTitle', 'GROUP NET SETTLEMENT'), language)}
                  </Text>

                  <ActionTooltip
                    label={
                      groupSummaryCopied
                        ? t('groupSummaryCopied', 'Group summary copied!')
                        : t('copyGroupSummaryBtn', 'Copy Group Summary')
                    }
                  >
                    <Pressable
                      testID="quotas-copy-group-summary-btn"
                      onPress={handleCopyGroupSummary}
                      onHoverIn={() => setIsCopyHovered(true)}
                      onHoverOut={() => setIsCopyHovered(false)}
                      accessibilityRole="button"
                      accessibilityLabel={
                        groupSummaryCopied
                          ? t('groupSummaryCopied', 'Group summary copied!')
                          : t('copyGroupSummaryBtn', 'Copy Group Summary')
                      }
                      {...(Platform.OS === 'web'
                        ? ({
                            title: groupSummaryCopied
                              ? t('groupSummaryCopied', 'Group summary copied!')
                              : t('copyGroupSummaryBtn'),
                          } as any)
                        : {})}
                      style={({ pressed }) => [
                        styles.groupActionIconBtn,
                        WEB_ICON_BTN_TRANSITION,
                        {
                          backgroundColor: groupSummaryCopied
                            ? colors.accentLight
                            : isCopyHovered || pressed
                            ? colors.surfaceMuted
                            : colors.surfaceElevated,
                          borderColor: groupSummaryCopied
                            ? colors.accent
                            : isCopyHovered || pressed
                            ? colors.border
                            : colors.borderSubtle,
                        },
                        pressed
                          ? { transform: [{ scale: 0.96 }], opacity: 0.85 }
                          : isCopyHovered && Platform.OS === 'web'
                          ? { transform: [{ translateY: -1 }] }
                          : undefined,
                      ]}
                    >
                      {({ pressed }) =>
                        groupSummaryCopied ? (
                          <Check size={14} color={colors.accent} />
                        ) : (
                          <Copy
                            size={14}
                            color={
                              isCopyHovered || pressed
                                ? colors.textPrimary
                                : colors.textSecondary
                            }
                          />
                        )
                      }
                    </Pressable>
                  </ActionTooltip>
                </View>

                {/* Group Name & Total Settlement with compact vertical rhythm */}
                <View style={styles.groupSettlementInfo}>
                  <Text
                    style={[styles.groupSettlementTitle, { color: colors.textPrimary }]}
                    numberOfLines={1}
                  >
                    {selectedGroup.emoji ? `${selectedGroup.emoji} ` : ''}
                    {selectedGroup.name}
                  </Text>
                  <Text
                    style={[styles.groupSettlementSpend, { color: colors.textSecondary }]}
                    numberOfLines={1}
                  >
                    {t('groupTotalSpendLabel', 'Total Spend')}
                    {' · '}
                    <Text style={[styles.groupSettlementSpendValue, { color: colors.textPrimary }]}>
                      {formatCurrency(groupDebtSummary.totalSpend, 'EUR')}
                    </Text>
                  </Text>
                </View>

                {groupDebtSummary.transfers.length > 0 && (
                  <View style={styles.transfersList}>
                    {groupDebtSummary.transfers.map((tr, idx) => (
                      <View
                        key={`${tr.from}_${tr.to}_${idx}`}
                        style={[
                          styles.transferRow,
                          { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle },
                        ]}
                      >
                        <Text style={[styles.transferNames, { color: colors.textPrimary }]} numberOfLines={1}>
                          {tr.from}{' '}
                          <ArrowRight size={11} color={colors.textTertiary} />{' '}
                          {tr.to}
                        </Text>
                        <Text style={[styles.transferAmount, { color: colors.accent }]}>
                          {formatCurrency(tr.amount, 'EUR')}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                {/* Footer Row: settled status (if applicable) + red trash button in bottom-right */}
                <View style={styles.groupSettlementFooter}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    {groupDebtSummary.transfers.length === 0 ? (
                      <Text
                        style={[styles.groupAllSettledText, { color: colors.accent }]}
                        numberOfLines={1}
                      >
                        ✓ {t('groupAllSettled', 'All settled! No transfers needed.')}
                      </Text>
                    ) : null}
                  </View>

                  <ActionTooltip label={t('deleteGroupBtn', 'Delete group')}>
                    <Pressable
                      testID="quotas-delete-group-btn"
                      disabled={deletingGroupId === selectedGroup.id}
                      onPress={() => confirmDeleteGroup(selectedGroup)}
                      onHoverIn={() => setIsDeleteGroupHovered(true)}
                      onHoverOut={() => setIsDeleteGroupHovered(false)}
                      accessibilityRole="button"
                      accessibilityLabel={t('deleteGroupBtn', 'Delete group')}
                      {...(Platform.OS === 'web'
                        ? ({ title: t('deleteGroupBtn', 'Delete group') } as any)
                        : {})}
                      style={({ pressed }) => [
                        styles.groupActionIconBtn,
                        WEB_ICON_BTN_TRANSITION,
                        {
                          backgroundColor: deleteGroupBg,
                          borderColor: deleteGroupColor,
                          opacity: deletingGroupId === selectedGroup.id ? 0.6 : 1,
                        },
                        pressed
                          ? { transform: [{ scale: 0.96 }], opacity: 0.82 }
                          : isDeleteGroupHovered && Platform.OS === 'web'
                          ? { transform: [{ translateY: -1 }], opacity: 0.92 }
                          : undefined,
                      ]}
                    >
                      {deletingGroupId === selectedGroup.id ? (
                        <ActivityIndicator size="small" color={deleteGroupColor} />
                      ) : (
                        <Trash2 size={14} color={deleteGroupColor} />
                      )}
                    </Pressable>
                  </ActionTooltip>
                </View>
              </View>
            )}

            {/* Category-scoped count & Delete All bar (hidden when 0 quotas in current view) */}
            {filteredBills.length > 0 && (
              <View style={styles.categoryActionsBar}>
                <Text
                  numberOfLines={1}
                  style={[styles.categoryCountLabel, { color: colors.textSecondary }]}
                >
                  {filteredBills.length === 1
                    ? deleteAllCopy.countOne
                    : deleteAllCopy.countMany(filteredBills.length)}
                  {' · '}
                  {activeCategoryLabel}
                </Text>

                <Pressable
                  testID="quotas-delete-all-btn"
                  disabled={isDeletingAll}
                  onPress={confirmDeleteAllInCategory}
                  onHoverIn={() => setIsDeleteAllHovered(true)}
                  onHoverOut={() => setIsDeleteAllHovered(false)}
                  accessibilityRole="button"
                  accessibilityLabel={`${deleteAllCopy.buttonLabel} (${filteredBills.length})`}
                  style={({ pressed }) => [
                    styles.deleteAllBtn,
                    WEB_ICON_BTN_TRANSITION,
                    {
                      backgroundColor: deleteGroupBg,
                      borderColor: deleteGroupColor,
                      opacity: isDeletingAll ? 0.6 : 1,
                    },
                    pressed
                      ? { transform: [{ scale: 0.97 }], opacity: 0.82 }
                      : isDeleteAllHovered && Platform.OS === 'web'
                      ? { transform: [{ translateY: -1 }], opacity: 0.92 }
                      : undefined,
                  ]}
                >
                  {isDeletingAll ? (
                    <ActivityIndicator size="small" color={deleteGroupColor} />
                  ) : (
                    <Trash2 size={13} color={deleteGroupColor} />
                  )}
                  <Text
                    numberOfLines={1}
                    style={[styles.deleteAllBtnText, { color: deleteGroupColor }]}
                  >
                    {deleteAllCopy.buttonLabel}
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          <View
            style={[
              styles.emptyBox,
              SHADOWS.card,
              isWideWeb && { maxWidth: 480, width: '100%', alignSelf: 'center' },
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={[styles.emptyIconCircle, { backgroundColor: colors.accentLight }]}>
              <Receipt size={28} color={colors.accent} />
            </View>
            <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
              {t('noQuotasFound')}
            </Text>
            <Text style={[styles.emptyDesc, { color: colors.textSecondary }]}>
              {t('noQuotasFoundDesc')}
            </Text>
          </View>
        }
      />

      {/* Floating Context Menu */}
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
          const target = validBills.find((b) => b.id === id);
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

      {/* Create New Group Modal */}
      {isNewGroupModalRendered && (
        <Modal
          visible={isNewGroupModalRendered}
          transparent
          animationType="none"
          statusBarTranslucent
          onRequestClose={() => setIsNewGroupModalOpen(false)}
        >
          <Animated.View
            style={[
              styles.modalBackdrop,
              {
                backgroundColor: colors.overlay,
                opacity: newGroupModalAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, 1],
                  extrapolate: 'clamp',
                }),
              },
              Platform.OS === 'web' && ({
                backdropFilter: 'blur(6px)',
                WebkitBackdropFilter: 'blur(6px)',
              } as any),
            ]}
          >
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={() => setIsNewGroupModalOpen(false)}
            />
            <Animated.View
              style={[
                styles.modalCard,
                SHADOWS.modal,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  opacity: newGroupModalAnim.interpolate({
                    inputRange: [0, 0.4, 1],
                    outputRange: [0, 0.8, 1],
                    extrapolate: 'clamp',
                  }),
                  transform: [
                    {
                      scale: newGroupModalAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.94, 1],
                        extrapolate: 'clamp',
                      }),
                    },
                  ],
                },
              ]}
            >
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                  {t('createGroupTitle', 'New Multi-Receipt Group')}
                </Text>
                <TouchableOpacity
                  onPress={() => setIsNewGroupModalOpen(false)}
                  style={[styles.modalCloseBtn, { backgroundColor: colors.surfaceElevated }]}
                >
                  <X size={16} color={colors.textPrimary} />
                </TouchableOpacity>
              </View>

              <TextInput
                value={newGroupName}
                onChangeText={setNewGroupName}
                placeholder={t('groupNamePlaceholder', 'e.g. Rome Trip, Housemates')}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />

              <TextInput
                value={newGroupEmoji}
                onChangeText={setNewGroupEmoji}
                placeholder={t('groupEmojiPlaceholder', 'Emoji (optional, e.g. 🍕)')}
                placeholderTextColor={colors.textTertiary}
                style={[
                  styles.modalInput,
                  {
                    backgroundColor: colors.surfaceElevated,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />

              <TouchableOpacity
                testID="quotas-create-group-submit"
                activeOpacity={0.85}
                onPress={handleCreateGroup}
                disabled={!newGroupName.trim()}
                style={[
                  styles.modalSubmitBtn,
                  {
                    backgroundColor: colors.accent,
                    opacity: newGroupName.trim() ? 1 : 0.5,
                  },
                ]}
              >
                <Text style={[styles.modalSubmitText, { color: colors.onAccent }]}>
                  {t('save', 'Save')}
                </Text>
              </TouchableOpacity>
            </Animated.View>
          </Animated.View>
        </Modal>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxxl,
  },
  desktopToolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACING.md,
    marginBottom: SPACING.xl,
  },
  desktopColumnWrapper: {
    gap: SPACING.lg,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingVertical: 4,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    paddingHorizontal: SPACING.md,
    marginBottom: SPACING.md,
  },
  searchBarDesktop: {
    flex: 1,
    maxWidth: 420,
    minWidth: 260,
    marginBottom: 0,
  },
  searchIcon: {
    marginRight: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
  },
  clearBtn: {
    padding: 4,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: SPACING.lg,
  },
  filterRowDesktop: {
    marginBottom: 0,
    flexWrap: 'wrap',
  },
  filterPill: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  filterPillDesktop: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: 'auto',
    minHeight: 38,
    paddingHorizontal: SPACING.lg,
  },
  filterPillText: {
    fontSize: 12,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  receiptListContainer: {
    gap: SPACING.sm,
  },
  cardItemWrapper: {
    marginBottom: SPACING.sm,
  },
  emptyBox: {
    padding: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    alignItems: 'center',
    marginTop: SPACING.lg,
  },
  emptyIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  emptyTitle: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '800',
    marginBottom: 4,
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  groupPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: SPACING.md,
  },
  groupPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  groupPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  groupSettlementCard: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    marginBottom: SPACING.sm + 2,
  },
  groupSettlementTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  groupSettlementKicker: {
    flex: 1,
    minWidth: 0,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.65,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  groupSettlementInfo: {
    marginTop: 2,
    gap: 1,
  },
  groupSettlementTitle: {
    fontSize: 16,
    lineHeight: 20,
    fontWeight: '800',
    letterSpacing: -0.25,
  },
  groupSettlementSpend: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: '600',
  },
  groupSettlementSpendValue: {
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  groupActionIconBtn: {
    width: 30,
    height: 30,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  groupSettlementFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 6,
  },
  groupAllSettledText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  transfersList: {
    marginTop: 6,
    gap: 4,
  },
  transferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  transferNames: {
    fontSize: 12.5,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  transferAmount: {
    fontSize: 13,
    fontWeight: '900',
    fontVariant: ['tabular-nums'],
  },
  categoryActionsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.sm + 2,
  },
  categoryCountLabel: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: '700',
  },
  deleteAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
  },
  deleteAllBtnText: {
    fontSize: 12,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  modalBackdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  modalCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  modalCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalInput: {
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  modalSubmitBtn: {
    borderRadius: RADIUS.full,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  modalSubmitText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
});

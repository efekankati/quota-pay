import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  TextInput,
  Modal,
  Platform,
  ActivityIndicator,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Search, X, Receipt, FolderPlus, Copy, Check, ArrowRight, Trash2 } from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { showAppAlert } from '../store/useAlertStore';
import { isBillOwnedByUser } from '../services/sync/BillSyncService';
import { AccountSyncService } from '../services/sync/AccountSyncService';
import { Header } from '../components/common/Header';
import { NotificationBell } from '../components/common/NotificationBell';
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
  const { colors } = useThemeStore();
  const { bills, groups, setActiveBill, deleteBill, getBillShareBreakdown, createGroup, deleteGroup, syncFromCloud } = useBillStore();
  const { user, refreshProfileFromCloud } = useAuthStore();
  const { t, language } = useLanguageStore();
  const { lightImpact, successNotification } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();

  const [refreshing, setRefreshing] = useState(false);
  const [deletingGroupId, setDeletingGroupId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'settled'>('all');
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [isNewGroupModalOpen, setIsNewGroupModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupEmoji, setNewGroupEmoji] = useState('');
  const [groupSummaryCopied, setGroupSummaryCopied] = useState(false);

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
      await AccountSyncService.syncAllFromCloud({ force: true });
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
      const q = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !q ||
        bill.restaurantName.toLowerCase().includes(q) ||
        bill.title.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      // 2. Status filter
      const grandTotal = bill.taxSummary.grandTotal;
      const totalPaidAmount = bill.participants.reduce((sum, p) => {
        const isOrg = Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
        if (isOrg || p.status === 'paid') {
          const due = getBillShareBreakdown(bill.id, p.id).totalDue;
          return sum + (isOrg ? (bill.isManual ? (due > 0 ? due : (p.paidAmount || 0)) : due) : (p.paidAmount || due));
        }
        return sum;
      }, 0);
      const paidCount = bill.participants.filter(
        (p) => Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId || p.status === 'paid'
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
  }, [validBills, selectedGroupId, searchQuery, filterMode, getBillShareBreakdown]);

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
        if (isOrg || p.status === 'paid') {
          const due = getBillShareBreakdown(bill.id, p.id).totalDue;
          return sum + (isOrg ? (bill.isManual ? (due > 0 ? due : (p.paidAmount || 0)) : due) : (p.paidAmount || due));
        }
        return sum;
      }, 0);
      const paidCount = bill.participants.filter(
        (p) => Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId || p.status === 'paid'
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
        rightAction={
          <NotificationBell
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
                <View style={styles.groupSettlementHeader}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.groupSettlementKicker, { color: colors.accent }]}>
                      {t('groupNetSettlementTitle', 'GROUP NET SETTLEMENT')}
                    </Text>
                    <Text style={[styles.groupSettlementTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                      {selectedGroup.emoji ? `${selectedGroup.emoji} ` : ''}
                      {selectedGroup.name} · {t('groupTotalSpendLabel', 'Total Spend')} €{groupDebtSummary.totalSpend.toFixed(2)}
                    </Text>
                  </View>

                  <View style={styles.groupHeaderActions}>
                    <TouchableOpacity
                      testID="quotas-copy-group-summary-btn"
                      activeOpacity={0.85}
                      onPress={handleCopyGroupSummary}
                      style={[
                        styles.copyGroupBtn,
                        {
                          backgroundColor: groupSummaryCopied ? colors.accentLight : colors.surfaceElevated,
                          borderColor: groupSummaryCopied ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      {groupSummaryCopied ? (
                        <Check size={13} color={colors.accent} />
                      ) : (
                        <Copy size={13} color={colors.textPrimary} />
                      )}
                      <Text
                        style={[
                          styles.copyGroupBtnText,
                          { color: groupSummaryCopied ? colors.accent : colors.textPrimary },
                        ]}
                      >
                        {groupSummaryCopied
                          ? t('groupSummaryCopied')
                          : t('copyGroupSummaryBtn')}
                      </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      testID="quotas-delete-group-btn"
                      activeOpacity={0.85}
                      disabled={deletingGroupId === selectedGroup.id}
                      onPress={() => confirmDeleteGroup(selectedGroup)}
                      accessibilityRole="button"
                      accessibilityLabel={t('deleteGroupBtn')}
                      style={[
                        styles.deleteGroupBtn,
                        {
                          backgroundColor: colors.dangerLight,
                          borderColor: colors.danger,
                          opacity: deletingGroupId === selectedGroup.id ? 0.6 : 1,
                        },
                      ]}
                    >
                      {deletingGroupId === selectedGroup.id ? (
                        <ActivityIndicator size="small" color={colors.danger} />
                      ) : (
                        <Trash2 size={14} color={colors.danger} />
                      )}
                    </TouchableOpacity>
                  </View>
                </View>

                {groupDebtSummary.transfers.length === 0 ? (
                  <Text style={[styles.groupAllSettledText, { color: colors.accent }]}>
                    ✓ {t('groupAllSettled', 'All settled! No transfers needed.')}
                  </Text>
                ) : (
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
                          <ArrowRight size={12} color={colors.textTertiary} />{' '}
                          {tr.to}
                        </Text>
                        <Text style={[styles.transferAmount, { color: colors.accent }]}>
                          €{tr.amount.toFixed(2)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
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
      <Modal
        visible={isNewGroupModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsNewGroupModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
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
              <Text style={styles.modalSubmitText}>{t('save', 'Save')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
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
    padding: SPACING.md,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  groupSettlementHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: SPACING.sm,
    flexWrap: 'wrap',
  },
  groupSettlementKicker: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
    marginBottom: 2,
  },
  groupSettlementTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  copyGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  copyGroupBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
  groupHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  deleteGroupBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  groupAllSettledText: {
    fontSize: 13,
    fontWeight: '700',
  },
  transfersList: {
    gap: 6,
  },
  transferRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  transferNames: {
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  transferAmount: {
    fontSize: 14,
    fontWeight: '900',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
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

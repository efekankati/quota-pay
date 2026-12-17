import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  Platform,
} from 'react-native';
import { Search, X, Receipt } from 'lucide-react-native';
import { useThemeStore } from '../store/useThemeStore';
import { useBillStore } from '../store/useBillStore';
import { useAuthStore } from '../store/useAuthStore';
import { useLanguageStore } from '../store/useLanguageStore';
import { isBillOwnedByUser } from '../services/sync/BillSyncService';
import { Header } from '../components/common/Header';
import { NotificationBell } from '../components/common/NotificationBell';
import { TableCard } from '../components/home/TableCard';
import { ReceiptContextMenuModal } from '../components/home/ReceiptContextMenuModal';
import { RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../config/theme';
import { useHaptics } from '../hooks/useHaptics';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import { BillSession } from '../types/bill';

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
  const { bills, setActiveBill, deleteBill, getBillShareBreakdown } = useBillStore();
  const { user } = useAuthStore();
  const { t } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const { isWideWeb, isDesktopWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'active' | 'settled'>('all');

  // Context Menu state
  const [selectedBillForMenu, setSelectedBillForMenu] = useState<BillSession | null>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Filter out ghost empty drafts and any bills not belonging to the active user
  const validBills = useMemo(() => {
    return bills.filter(
      (b) =>
        (!user?.id || isBillOwnedByUser(b, user.id)) &&
        (b.isManual ||
          (b.items && b.items.length > 0) ||
          (b.taxSummary && b.taxSummary.grandTotal > 0) ||
          (b.manualTotalAmount && b.manualTotalAmount > 0) ||
          b.status !== 'draft')
    );
  }, [bills, user?.id]);

  // Filter and search
  const filteredBills = useMemo(() => {
    return validBills.filter((bill) => {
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
  }, [validBills, searchQuery, filterMode, getBillShareBreakdown]);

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
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        removeClippedSubviews={Platform.OS !== 'web'}
        ListHeaderComponent={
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
});

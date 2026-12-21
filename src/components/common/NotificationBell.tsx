import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  StatusBar,
} from 'react-native';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  X,
} from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useBillStore } from '../../store/useBillStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useNotificationStore } from '../../store/useNotificationStore';
import { useHaptics } from '../../hooks/useHaptics';
import { ActionTooltip } from './ActionTooltip';
import { formatAmount } from '../../utils/formatCurrency';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface NotificationBellProps {
  onNavigateToIban?: () => void;
  onNavigateToProfile?: () => void;
  onNavigateToBill?: (billId: string) => void;
}

export interface SetupAlertItem {
  id: string;
  kind: 'setup';
  title: string;
  description: string;
  actionType: 'iban' | 'profile';
}

export interface ActivityNotificationItem {
  id: string;
  kind: 'settled' | 'paid' | 'pending';
  billId: string;
  title: string;
  description: string;
  isRead: boolean;
  timestampMs: number;
}

export function useNotificationSummary() {
  const { user } = useAuthStore();
  const { bills, getBillShareBreakdown } = useBillStore();
  const { t } = useLanguageStore();
  const { readIds, markAsRead, markAllAsRead } = useNotificationStore();

  const setupAlerts = useMemo<SetupAlertItem[]>(() => {
    const items: SetupAlertItem[] = [];
    const iban = user?.bankAccount?.iban?.trim() || '';
    if (iban.length < 10) {
      items.push({
        id: 'setup_missing_iban',
        kind: 'setup',
        title: t('notifMissingIbanTitle', 'IBAN / Payout not configured'),
        description: t(
          'notifMissingIbanDesc',
          'Add your IBAN so friends can settle their share via SEPA transfer.'
        ),
        actionType: 'iban',
      });
    }
    const fullName = user?.fullName?.trim() || '';
    if (fullName.length < 2) {
      items.push({
        id: 'setup_missing_name',
        kind: 'setup',
        title: t('notifMissingNameTitle', 'Complete your profile name'),
        description: t(
          'notifMissingNameDesc',
          'Add your name so guests recognize you as the table organizer.'
        ),
        actionType: 'profile',
      });
    }
    return items;
  }, [user?.bankAccount?.iban, user?.fullName, t]);

  const activityItems = useMemo<ActivityNotificationItem[]>(() => {
    const list: ActivityNotificationItem[] = [];
    const validBills = bills.filter(
      (b) =>
        (b.items && b.items.length > 0) ||
        (b.taxSummary && b.taxSummary.grandTotal > 0) ||
        (b.manualTotalAmount && b.manualTotalAmount > 0)
    );

    for (const bill of validBills) {
      const restaurant = bill.restaurantName || bill.title || 'Quota Pay';
      const grandTotal = bill.taxSummary?.grandTotal || bill.manualTotalAmount || 0;
      const baseTime = new Date(bill.createdAt || 0).getTime() || 0;

      const nonOrgParticipants = bill.participants.filter(
        (p) => !p.isOrganizer && p.id !== 'user_me' && p.id !== bill.organizerId
      );

      let unpaidCount = 0;
      let paidSum = 0;

      for (const p of bill.participants) {
        const isOrg =
          Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
        const due = getBillShareBreakdown(bill.id, p.id).totalDue;
        if (isOrg || p.status === 'paid') {
          paidSum += isOrg
            ? bill.isManual
              ? due > 0
                ? due
                : p.paidAmount || 0
              : due
            : p.paidAmount || due;
        }
        if (!isOrg) {
          if (p.status === 'paid') {
            const paidAmount = p.paidAmount || due;
            const paidId = `paid_${bill.id}_${p.id}`;
            list.push({
              id: paidId,
              kind: 'paid',
              billId: bill.id,
              title: t('notifParticipantPaidTitle', '{name} settled their share', {
                name: p.name,
              }),
              description: t('notifParticipantPaidDesc', '{restaurant} · €{amount}', {
                restaurant,
                amount: formatAmount(paidAmount),
              }),
              isRead: readIds.includes(paidId),
              timestampMs: new Date(p.paidAt || bill.createdAt || 0).getTime() || baseTime,
            });
          } else {
            unpaidCount += 1;
          }
        }
      }

      const allMoneyCovered =
        grandTotal > 0 && Math.round(paidSum * 100) >= Math.round(grandTotal * 100) - 5;
      const isSettled =
        (bill.status === 'settled' ||
          (nonOrgParticipants.length > 0 && unpaidCount === 0)) &&
        allMoneyCovered;

      if (isSettled) {
        const settledId = `settled_${bill.id}`;
        list.push({
          id: settledId,
          kind: 'settled',
          billId: bill.id,
          title: t('notifBillSettledTitle', 'Bill fully settled'),
          description: t('notifBillSettledDesc', '{restaurant} · €{amount}', {
            restaurant,
            amount: formatAmount(grandTotal),
          }),
          isRead: readIds.includes(settledId),
          timestampMs: baseTime + 1,
        });
      } else if (unpaidCount > 0 && grandTotal - paidSum > 0.01) {
        const remaining = Math.max(0, grandTotal - paidSum);
        const pendingId = `pending_${bill.id}`;
        list.push({
          id: pendingId,
          kind: 'pending',
          billId: bill.id,
          title: t('notifPendingBalanceTitle', '€{amount} pending to collect', {
            amount: formatAmount(remaining),
          }),
          description: t(
            'notifPendingBalanceDesc',
            '{restaurant} · {count} pending participant(s)',
            { restaurant, count: unpaidCount }
          ),
          isRead: readIds.includes(pendingId),
          timestampMs: baseTime,
        });
      }
    }

    return list.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 12);
  }, [bills, getBillShareBreakdown, readIds, t]);

  const unreadActivityIds = useMemo(
    () => activityItems.filter((item) => !item.isRead).map((item) => item.id),
    [activityItems]
  );

  const unreadCount = setupAlerts.length + unreadActivityIds.length;
  const hasSetupAlerts = setupAlerts.length > 0;

  return {
    setupAlerts,
    activityItems,
    unreadActivityIds,
    unreadCount,
    hasSetupAlerts,
    markAsRead,
    markAllAsRead,
  };
}

interface NotificationsModalProps {
  visible: boolean;
  onClose: () => void;
  onNavigateToIban?: () => void;
  onNavigateToProfile?: () => void;
  onNavigateToBill?: (billId: string) => void;
}

export const NotificationsModal: React.FC<NotificationsModalProps> = ({
  visible,
  onClose,
  onNavigateToIban,
  onNavigateToProfile,
  onNavigateToBill,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const {
    setupAlerts,
    activityItems,
    unreadActivityIds,
    unreadCount,
    markAsRead,
    markAllAsRead,
  } = useNotificationSummary();

  const [isMounted, setIsMounted] = useState(visible);
  const isMountedRef = useRef(visible);
  const animProgress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    animProgress.stopAnimation();
    if (visible) {
      isMountedRef.current = true;
      setIsMounted(true);
      Animated.spring(animProgress, {
        toValue: 1,
        friction: 8,
        tension: 64,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    } else if (isMountedRef.current) {
      Animated.timing(animProgress, {
        toValue: 0,
        duration: 150,
        easing: Easing.bezier(0.25, 0.1, 0.25, 1),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (finished) {
          isMountedRef.current = false;
          setIsMounted(false);
        }
      });
    }
  }, [visible, animProgress]);

  const handleClose = () => {
    onClose();
  };

  const handleSetupPress = (item: SetupAlertItem) => {
    lightImpact();
    onClose();
    if (item.actionType === 'iban') {
      onNavigateToIban?.();
    } else {
      onNavigateToProfile?.();
    }
  };

  const handleActivityPress = (item: ActivityNotificationItem) => {
    lightImpact();
    markAsRead(item.id);
    onClose();
    onNavigateToBill?.(item.billId);
  };

  const handleMarkAllRead = () => {
    if (unreadActivityIds.length === 0) return;
    lightImpact();
    markAllAsRead(unreadActivityIds);
  };

  const backdropOpacity = animProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const drawerTranslateY = animProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [-12, 0],
    extrapolate: 'clamp',
  });

  const drawerScale = animProgress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.96, 1],
    extrapolate: 'clamp',
  });

  if (!isMounted && !visible) {
    return null;
  }

  return (
    <Modal
      visible={isMounted || visible}
      transparent
      animationType="none"
      onRequestClose={handleClose}
    >
      <Animated.View
        style={[
          styles.backdrop,
          { backgroundColor: colors.overlay, opacity: backdropOpacity },
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={handleClose}
        />
        <Animated.View
          style={[
            styles.drawer,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              opacity: backdropOpacity,
              transform: [
                { translateY: drawerTranslateY },
                { scale: drawerScale },
              ],
            },
          ]}
        >
          {/* Header */}
          <View style={[styles.drawerHeader, { borderBottomColor: colors.borderSubtle }]}>
            <View style={styles.drawerTitleRow}>
              <Bell size={18} color={colors.accent} aria-hidden={true} />
              <Text style={[styles.drawerTitle, { color: colors.textPrimary }]}>
                {t('notificationsTitle', 'Notifications')}
              </Text>
              {unreadCount > 0 && (
                <View style={[styles.countPill, { backgroundColor: colors.surfaceElevated }]}>
                  <Text style={[styles.countPillText, { color: colors.textSecondary }]}>
                    {unreadCount}
                  </Text>
                </View>
              )}
            </View>

            <View style={styles.drawerHeaderActions}>
              {unreadActivityIds.length > 0 && (
                <TouchableOpacity
                  testID="notification-mark-all-read"
                  onPress={handleMarkAllRead}
                  accessibilityRole="button"
                  accessibilityLabel={t('markAllAsRead', 'Mark all as read')}
                  style={[
                    styles.markAllBtn,
                    { backgroundColor: colors.accentLight },
                  ]}
                >
                  <CheckCheck size={13} color={colors.accent} aria-hidden={true} />
                  <Text style={[styles.markAllText, { color: colors.accent }]}>
                    {t('markAllAsRead', 'Mark all as read')}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                onPress={handleClose}
                accessibilityRole="button"
                accessibilityLabel={t('close', 'Close')}
                style={[styles.closeBtn, { backgroundColor: colors.surfaceElevated }]}
              >
                <X size={16} color={colors.textPrimary} aria-hidden={true} />
              </TouchableOpacity>
            </View>
          </View>

          <ScrollView
            style={styles.listScroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Group 1: Setup / Missing Info Alerts */}
            {setupAlerts.length > 0 && (
              <View style={styles.section}>
                <Text style={[styles.sectionLabel, { color: colors.amber }]}>
                  {t('notifSectionSetup', 'SETUP ALERTS')}
                </Text>
                {setupAlerts.map((item) => (
                  <TouchableOpacity
                    key={item.id}
                    testID={`notif-item-${item.id}`}
                    activeOpacity={0.8}
                    onPress={() => handleSetupPress(item)}
                    style={[
                      styles.itemRow,
                      {
                        backgroundColor: colors.amberLight,
                        borderColor: 'rgba(245, 158, 11, 0.35)',
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.itemIconWrap,
                        { backgroundColor: 'rgba(245, 158, 11, 0.2)' },
                      ]}
                    >
                      <AlertTriangle size={16} color={colors.amber} aria-hidden={true} />
                    </View>
                    <View style={styles.itemBody}>
                      <Text style={[styles.itemTitle, { color: colors.textPrimary }]}>
                        {item.title}
                      </Text>
                      <Text style={[styles.itemDesc, { color: colors.textSecondary }]}>
                        {item.description}
                      </Text>
                      <Text style={[styles.itemActionText, { color: colors.amber }]}>
                        {t('notifSetupAction', 'Configure now')} →
                      </Text>
                    </View>
                    <ChevronRight size={16} color={colors.amber} aria-hidden={true} />
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Group 2: Payments & Settlements */}
            {activityItems.length > 0 && (
              <View style={styles.section}>
                <Text style={[styles.sectionLabel, { color: colors.textSecondary }]}>
                  {t('notifSectionActivity', 'PAYMENTS & SETTLEMENTS')}
                </Text>
                {activityItems.map((item) => {
                  const isPositive = item.kind === 'settled' || item.kind === 'paid';
                  const iconColor = isPositive ? colors.success : colors.warning;
                  const iconBg = isPositive ? colors.successLight : colors.warningLight;
                  return (
                    <TouchableOpacity
                      key={item.id}
                      testID={`notif-item-${item.id}`}
                      activeOpacity={0.8}
                      onPress={() => handleActivityPress(item)}
                      style={[
                        styles.itemRow,
                        {
                          backgroundColor: item.isRead
                            ? colors.background
                            : colors.surfaceElevated,
                          borderColor: item.isRead
                            ? colors.borderSubtle
                            : colors.border,
                          opacity: item.isRead ? 0.72 : 1,
                        },
                      ]}
                    >
                      <View style={[styles.itemIconWrap, { backgroundColor: iconBg }]}>
                        {isPositive ? (
                          <CheckCircle2 size={16} color={iconColor} aria-hidden={true} />
                        ) : (
                          <Clock size={16} color={iconColor} aria-hidden={true} />
                        )}
                      </View>
                      <View style={styles.itemBody}>
                        <View style={styles.itemTitleRow}>
                          <Text
                            style={[styles.itemTitle, { color: colors.textPrimary }]}
                            numberOfLines={1}
                          >
                            {item.title}
                          </Text>
                          {!item.isRead && (
                            <View
                              style={[
                                styles.unreadDot,
                                { backgroundColor: colors.accent },
                              ]}
                            />
                          )}
                        </View>
                        <Text
                          style={[styles.itemDesc, { color: colors.textSecondary }]}
                          numberOfLines={2}
                        >
                          {item.description}
                        </Text>
                      </View>
                      <ChevronRight
                        size={16}
                        color={colors.textTertiary}
                        aria-hidden={true}
                      />
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}

            {/* Empty State */}
            {setupAlerts.length === 0 && activityItems.length === 0 && (
              <View style={styles.emptyBox}>
                <View
                  style={[
                    styles.emptyIconCircle,
                    { backgroundColor: colors.accentLight },
                  ]}
                >
                  <Bell size={22} color={colors.accent} aria-hidden={true} />
                </View>
                <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                  {t('notifEmptyTitle', 'All caught up')}
                </Text>
                <Text style={[styles.emptyDesc, { color: colors.textSecondary }]}>
                  {t('notifEmptyDesc', 'No new payment or settlement updates.')}
                </Text>
              </View>
            )}
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
};

export const NotificationBell: React.FC<NotificationBellProps> = ({
  onNavigateToIban,
  onNavigateToProfile,
  onNavigateToBill,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const { unreadCount, hasSetupAlerts } = useNotificationSummary();

  const [isOpen, setIsOpen] = useState(false);

  const badgeLabel = unreadCount > 9 ? '9+' : String(unreadCount);

  return (
    <>
      <ActionTooltip label={t('notificationsTitle', 'Notifications')} placement="bottom">
        <TouchableOpacity
          testID="header-notification-bell"
          onPress={() => {
            lightImpact();
            setIsOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={
            unreadCount > 0
              ? `${t('notificationsTitle', 'Notifications')} (${unreadCount})`
              : t('notificationsTitle', 'Notifications')
          }
          style={[
            styles.bellButton,
            { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
          ]}
        >
          <Bell size={18} color={colors.textPrimary} aria-hidden={true} />
          {unreadCount > 0 && (
            <View
              testID="notification-bell-badge"
              style={[
                styles.badge,
                {
                  backgroundColor: hasSetupAlerts ? colors.amber : colors.accent,
                  borderColor: colors.background,
                },
              ]}
            >
              <Text style={styles.badgeText}>{badgeLabel}</Text>
            </View>
          )}
        </TouchableOpacity>
      </ActionTooltip>

      <NotificationsModal
        visible={isOpen}
        onClose={() => setIsOpen(false)}
        onNavigateToIban={onNavigateToIban}
        onNavigateToProfile={onNavigateToProfile}
        onNavigateToBill={onNavigateToBill}
      />
    </>
  );
};

const topOffset =
  Platform.OS === 'ios'
    ? 96
    : Platform.OS === 'web'
      ? 64
      : (StatusBar.currentHeight || 24) + 56;

const styles = StyleSheet.create({
  bellButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    position: 'relative',
    overflow: 'visible',
  },
  badge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '900',
  },
  backdrop: {
    flex: 1,
    alignItems: Platform.OS === 'web' ? 'flex-end' : 'center',
    justifyContent: 'flex-start',
    paddingTop: topOffset,
    paddingHorizontal: SPACING.md,
  },
  drawer: {
    width: '100%',
    maxWidth: 380,
    maxHeight: '72%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
    ...SHADOWS.modal,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    gap: SPACING.sm,
  },
  drawerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  drawerTitle: {
    fontSize: 16,
    fontWeight: '800',
  },
  countPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
  },
  countPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  drawerHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  markAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.full,
    flexShrink: 0,
  },
  markAllText: {
    fontSize: 11,
    fontWeight: '700',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listScroll: {
    maxHeight: 440,
  },
  listContent: {
    padding: SPACING.md,
    gap: SPACING.md,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    paddingHorizontal: 4,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
  },
  itemIconWrap: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  itemTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemTitle: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  itemDesc: {
    fontSize: 12,
    lineHeight: 17,
  },
  itemActionText: {
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: SPACING.xxl,
    paddingHorizontal: SPACING.lg,
    gap: 8,
  },
  emptyIconCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  emptyDesc: {
    fontSize: 13,
    textAlign: 'center',
  },
});

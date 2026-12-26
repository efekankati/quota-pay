import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Pressable, Platform } from 'react-native';
import { ChevronRight, Users, UtensilsCrossed, Share2, QrCode, Trash2 } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useBillStore } from '../../store/useBillStore';
import {
  calculateBillAllocation,
  isBillHost,
  isOrganizerAutoSettled,
  isParticipantSettledInCurrency,
} from '../../utils/settlementIntegrity';
import { showAppAlert } from '../../store/useAlertStore';
import { BillSession } from '../../types/bill';
import { Avatar } from '../common/Avatar';
import { Badge } from '../common/Badge';
import { QrShareModal } from '../common/QrShareModal';
import { ActionTooltip } from '../common/ActionTooltip';
import { RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { DeepLinkService } from '../../services/deepLink/DeepLinkService';
import { ShareService } from '../../services/share/ShareService';
import { formatCurrency, fromScaledMinorUnits, toScaledMinorUnits } from '../../utils/formatCurrency';

function normalizeLabel(value?: string): string {
  if (!value) return '';
  return value
    .trim()
    .replace(/^(bill|conto|hesap|cuenta|rechnung|addition)\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

const WEB_BUTTON_TRANSITION =
  Platform.OS === 'web'
    ? ({
        transitionProperty: 'transform, background-color, border-color, opacity',
        transitionDuration: '160ms',
        transitionTimingFunction: 'cubic-bezier(0.22, 1, 0.36, 1)',
      } as any)
    : undefined;

interface TableCardProps {
  bill: BillSession;
  onPress: () => void;
  onLongPress?: () => void;
}

export const TableCard: React.FC<TableCardProps> = ({ bill, onPress, onLongPress }) => {
  const { colors, isChristmasActive } = useThemeStore();
  const { user } = useAuthStore();
  const { t } = useLanguageStore();
  const { getBillShareBreakdown, deleteBill } = useBillStore();
  const { lightImpact, mediumImpact, heavyImpact } = useHaptics();
  const { isWideWeb } = useResponsiveLayout();
  const isHost = isBillHost(bill, user, false);
  const [isQrModalOpen, setIsQrModalOpen] = useState(false);
  const [isShareHovered, setIsShareHovered] = useState(false);
  const [isQrHovered, setIsQrHovered] = useState(false);
  const [isDeleteHovered, setIsDeleteHovered] = useState(false);

  const deleteColor = isChristmasActive ? colors.accent : colors.danger;
  const deleteBg = isChristmasActive ? colors.accentLight : colors.dangerLight;

  const normalizedRestaurant = normalizeLabel(bill.restaurantName);
  const rawTitle = (bill.title || '').trim();
  const normalizedTitle = normalizeLabel(rawTitle);
  const hasDistinctTitle =
    Boolean(rawTitle) &&
    normalizedTitle !== normalizedRestaurant &&
    normalizedTitle !== 'new restaurant bill';

  const formattedDate = (() => {
    if (!bill.createdAt) return '';
    const d = new Date(bill.createdAt);
    if (Number.isNaN(d.getTime())) return '';
    try {
      return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    } catch {
      return '';
    }
  })();
  const itemCount = Array.isArray(bill.items) ? bill.items.length : 0;
  const metaParts: string[] = [];
  if (formattedDate) metaParts.push(formattedDate);
  if (itemCount > 0) metaParts.push(t('itemsCount', { count: itemCount }));
  const subtitleText = hasDistinctTitle ? rawTitle : metaParts.join(' · ');

  const billCurrency = bill.currency || 'EUR';
  const allocation = calculateBillAllocation(bill);
  const grandTotal = allocation.payableTotal;
  const totalPaidMinor = bill.participants.reduce((sum, p) => {
    const isOrg = Boolean(p.isOrganizer) || p.id === 'user_me' || p.id === bill.organizerId;
    const isSettled =
      !p.needsAdjustment &&
      (isParticipantSettledInCurrency(p, billCurrency) || isOrganizerAutoSettled(bill, p));
    if (isSettled) {
      const dueMinor = allocation.byParticipantId[p.id]?.totalDueMinor ?? 0;
      const recordedMinor =
        p.paidAmount !== undefined ? toScaledMinorUnits(p.paidAmount, billCurrency) : dueMinor;
      return sum + (isOrg ? (bill.isManual ? (dueMinor > 0 ? dueMinor : recordedMinor) : dueMinor) : recordedMinor);
    }
    return sum;
  }, 0);
  const totalPaidAmount = fromScaledMinorUnits(totalPaidMinor, billCurrency);
  const paidCount = bill.participants.filter(
    (p) =>
      !p.needsAdjustment &&
      (isParticipantSettledInCurrency(p, billCurrency) || isOrganizerAutoSettled(bill, p))
  ).length;
  const totalCount = bill.participants.length;

  // F16: Exact minor-unit comparison (no 5-cent grace tolerance)
  const allMoneyCovered =
    allocation.payableTotalMinor > 0 && totalPaidMinor >= allocation.payableTotalMinor;
  const isSettled =
    (bill.status === 'settled' || (paidCount === totalCount && totalCount > 0)) &&
    allMoneyCovered;

  const progressRatio =
    allocation.payableTotalMinor > 0
      ? Math.min(totalPaidMinor / allocation.payableTotalMinor, 1)
      : 0;

  const handlePress = () => {
    lightImpact();
    onPress();
  };

  const handleLongPress = () => {
    if (onLongPress) {
      mediumImpact();
      onLongPress();
    }
  };

  const handleShareLink = async (e: any) => {
    if (e && e.stopPropagation) {
      e.stopPropagation();
    }
    lightImpact();
    const devUrl = DeepLinkService.getBrowserDevUrl(bill);
    await ShareService.shareTableLink(bill, devUrl);
  };

  const handleOpenQr = (e: any) => {
    if (e && e.stopPropagation) {
      e.stopPropagation();
    }
    lightImpact();
    setIsQrModalOpen(true);
  };

  const handleDeletePress = (e: any) => {
    if (e && e.stopPropagation) {
      e.stopPropagation();
    }
    heavyImpact();
    showAppAlert(
      isHost ? t('confirmDeleteTitle') : t('leaveTableConfirmTitle'),
      isHost ? t('confirmDeleteDesc') : t('leaveTableConfirmDesc'),
      [
        { text: t('cancel'), style: 'cancel' },
        {
          text: isHost ? t('confirmDelete') : t('leaveTableBtn'),
          onPress: () => {
            deleteBill(bill.id);
          },
        },
      ],
      'warning'
    );
  };

  return (
    <>
      <TouchableOpacity
      activeOpacity={0.8}
      onPress={handlePress}
      onLongPress={handleLongPress}
      delayLongPress={350}
      style={[
        styles.cardContainer,
        SHADOWS.card,
        {
          backgroundColor: colors.surface,
          borderColor: isSettled ? colors.borderSubtle : colors.border,
        },
      ]}
    >
      {/* Header Row */}
      <View style={styles.topRow}>
        <View style={styles.titleArea}>
          <View style={styles.restaurantRow}>
            <UtensilsCrossed size={16} color={colors.accent} style={styles.restaurantIcon} />
            <Text style={[styles.restaurantName, { color: colors.textPrimary }]} numberOfLines={2}>
              {bill.restaurantName}
            </Text>
          </View>
          {subtitleText ? (
            <Text style={[styles.billTitle, { color: colors.textSecondary }]} numberOfLines={1}>
              {subtitleText}
            </Text>
          ) : null}
        </View>

        <View style={styles.priceArea}>
          <Text
            style={[styles.grandTotal, { color: colors.textPrimary }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {formatCurrency(grandTotal, billCurrency)}
          </Text>
          <Badge
            label={isSettled ? t('statusSettled') : t('statusInCourse')}
            variant={isSettled ? 'accent' : 'amber'}
            style={styles.badge}
          />
        </View>
      </View>

      {/* Progress Bar & Explicit Status Label */}
      <View style={styles.progressSection}>
        <View style={[styles.progressTrack, { backgroundColor: colors.surfaceMuted }]}>
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: colors.accent,
                width: `${Math.round(progressRatio * 100)}%`,
              },
            ]}
          />
        </View>
        <View style={styles.progressLabelRow}>
          <Text
            numberOfLines={1}
            style={[styles.progressLabelText, { color: colors.textSecondary }]}
          >
            {isSettled
              ? `${paidCount} of ${totalCount} settled · 100%`
              : `${Math.round(progressRatio * 100)}% collected · ${formatCurrency(totalPaidAmount, billCurrency)} / ${formatCurrency(grandTotal, billCurrency)}`}
          </Text>
        </View>
      </View>

      {/* Footer: Diners & Stats */}
      <View style={styles.footerRow}>
        <View style={styles.avatarStack}>
          {bill.participants.slice(0, 4).map((participant, index) => (
            <View
              key={participant.id}
              style={[
                styles.stackedAvatar,
                {
                  marginLeft: index === 0 ? 0 : -10,
                  zIndex: 10 - index,
                },
              ]}
            >
              <Avatar
                name={participant.name}
                size={30}
                status={
                  participant.isOrganizer || participant.id === 'user_me' || participant.id === bill.organizerId
                    ? 'paid'
                    : participant.status
                }
              />
            </View>
          ))}
          {totalCount > 4 && (
            <View
              style={[
                styles.overflowAvatar,
                {
                  backgroundColor: colors.surfaceMuted,
                  borderColor: colors.surface,
                },
              ]}
            >
              <Text style={[styles.overflowText, { color: colors.textSecondary }]}>
                +{totalCount - 4}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.statusSnippet}>
          <Users size={14} color={colors.textSecondary} style={{ flexShrink: 0 }} />
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            style={[styles.statusText, { color: colors.textSecondary }]}
          >
            {!isSettled && totalCount <= 1
              ? `${Math.round(progressRatio * 100)}% • ${t('statusInCourse')}`
              : t('dinersSettledRatio', { paid: paidCount, total: totalCount })}
          </Text>
          <ChevronRight size={16} color={colors.textTertiary} style={{ flexShrink: 0 }} />
        </View>
      </View>

      {/* Action Row at the bottom of the receipt card */}
      <View style={styles.cardActionsRow}>
        <View style={[styles.leftActionsGroup, !isWideWeb && { flex: 1 }]}>
          <ActionTooltip
            label={t('shareLinkCardBtn')}
            style={!isWideWeb ? { flex: 1 } : undefined}
          >
            <Pressable
              onPress={handleShareLink}
              onHoverIn={() => setIsShareHovered(true)}
              onHoverOut={() => setIsShareHovered(false)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.shareLinkBtn,
                WEB_BUTTON_TRANSITION,
                isWideWeb && { flexGrow: 0, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: SPACING.lg },
                {
                  backgroundColor: isShareHovered || pressed ? colors.surfaceMuted : colors.surfaceElevated,
                  borderColor: isShareHovered || pressed ? colors.border : colors.borderSubtle,
                },
                pressed
                  ? { transform: [{ scale: 0.97 }], opacity: 0.85 }
                  : isShareHovered && Platform.OS === 'web'
                  ? { transform: [{ translateY: -1 }] }
                  : undefined,
              ]}
            >
              {({ pressed }) => {
                const active = isShareHovered || pressed;
                const iconAndTextColor = active ? colors.textPrimary : colors.textSecondary;
                return (
                  <>
                    <Share2 size={13} color={iconAndTextColor} style={{ flexShrink: 0 }} />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                      style={[styles.shareLinkText, { color: iconAndTextColor }]}
                    >
                      {t('shareLinkCardBtn')}
                    </Text>
                  </>
                );
              }}
            </Pressable>
          </ActionTooltip>

          <ActionTooltip label={t('qrCodeTooltip')}>
            <Pressable
              onPress={handleOpenQr}
              onHoverIn={() => setIsQrHovered(true)}
              onHoverOut={() => setIsQrHovered(false)}
              style={({ pressed }) => [
                styles.qrBtn,
                WEB_BUTTON_TRANSITION,
                {
                  backgroundColor: isQrHovered || pressed ? colors.surfaceMuted : colors.surfaceElevated,
                  borderColor: isQrHovered || pressed ? colors.border : colors.borderSubtle,
                },
                pressed
                  ? { transform: [{ scale: 0.97 }], opacity: 0.85 }
                  : isQrHovered && Platform.OS === 'web'
                  ? { transform: [{ translateY: -1 }] }
                  : undefined,
              ]}
              accessibilityRole="button"
              accessibilityLabel={t('tooltipQrCode')}
            >
              {({ pressed }) => (
                <QrCode
                  size={16}
                  color={isQrHovered || pressed ? colors.textPrimary : colors.textSecondary}
                />
              )}
            </Pressable>
          </ActionTooltip>
        </View>

        <ActionTooltip label={t('deleteReceipt')}>
          <Pressable
            testID={`table-card-delete-${bill.id}`}
            onPress={handleDeletePress}
            onHoverIn={() => setIsDeleteHovered(true)}
            onHoverOut={() => setIsDeleteHovered(false)}
            accessibilityRole="button"
            accessibilityLabel={t('deleteReceipt')}
            style={({ pressed }) => [
              styles.qrBtn,
              WEB_BUTTON_TRANSITION,
              {
                backgroundColor: deleteBg,
                borderColor: deleteColor,
              },
              pressed
                ? { transform: [{ scale: 0.96 }], opacity: 0.82 }
                : isDeleteHovered && Platform.OS === 'web'
                ? { transform: [{ translateY: -1 }], opacity: 0.92 }
                : undefined,
            ]}
          >
            <Trash2 size={16} color={deleteColor} />
          </Pressable>
        </ActionTooltip>
      </View>
    </TouchableOpacity>

    <QrShareModal
      visible={isQrModalOpen}
      bill={bill}
      onClose={() => setIsQrModalOpen(false)}
    />
  </>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    borderWidth: 1,
    marginBottom: SPACING.md,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  titleArea: {
    flex: 1,
    minWidth: 0,
  },
  restaurantRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  restaurantIcon: {
    marginTop: 3,
    flexShrink: 0,
  },
  restaurantName: {
    ...TYPOGRAPHY.titleMedium,
    fontSize: 16.5,
    lineHeight: 21,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
  },
  billTitle: {
    ...TYPOGRAPHY.bodyMedium,
    fontSize: 12.5,
    lineHeight: 17,
    marginTop: 3,
    flexShrink: 1,
  },
  priceArea: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  grandTotal: {
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  badge: {
    marginTop: 4,
  },
  progressSection: {
    marginBottom: SPACING.md,
    gap: 6,
  },
  progressTrack: {
    height: 5,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
    ...(Platform.OS === 'web'
      ? ({ transition: 'width 320ms cubic-bezier(0.22, 1, 0.36, 1)' } as any)
      : {}),
  },
  progressLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  progressLabelText: {
    fontSize: 12,
    fontWeight: '600',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  avatarStack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  stackedAvatar: {
    borderRadius: 15,
  },
  overflowAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 2,
    marginLeft: -10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overflowText: {
    fontSize: 11,
    fontWeight: '700',
  },
  statusSnippet: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 1,
    minWidth: 0,
    marginLeft: SPACING.sm,
  },
  statusText: {
    fontSize: 12.5,
    fontWeight: '500',
    flexShrink: 1,
  },
  cardActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: SPACING.md,
  },
  leftActionsGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  shareLinkBtn: {
    flex: 1,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  shareLinkText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: -0.2,
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  qrBtn: {
    width: 36,
    minHeight: 36,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

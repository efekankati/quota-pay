import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { Send } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { BillSession, Participant } from '../../types/bill';
import { useBillStore } from '../../store/useBillStore';
import {
  isOrganizerAutoSettled,
  isOrganizerParticipant,
  isParticipantEffectivelySettled,
  isParticipantSettledInCurrency,
} from '../../utils/settlementIntegrity';
import { Trash2 } from 'lucide-react-native';
import { Avatar } from '../common/Avatar';
import { Badge } from '../common/Badge';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { toLocaleUpper } from '../../utils/localeText';
import { formatCurrency, fromScaledMinorUnits, toScaledMinorUnits } from '../../utils/formatCurrency';

interface LiveStatusDeckProps {
  bill: BillSession;
  onNudgeParticipant: (participant: Participant) => void;
  canRemoveParticipant?: (participant: Participant) => boolean;
  onRemoveParticipant?: (participant: Participant) => void;
  noHorizontalMargin?: boolean;
  isDesktopCard?: boolean;
}

export const LiveStatusDeck: React.FC<LiveStatusDeckProps> = ({
  bill,
  onNudgeParticipant,
  canRemoveParticipant,
  onRemoveParticipant,
  noHorizontalMargin = false,
  isDesktopCard = false,
}) => {
  const { colors } = useThemeStore();
  const { t, language } = useLanguageStore();
  const { getBillShareBreakdown } = useBillStore();
  const { lightImpact } = useHaptics();

  const billCurrency = bill.currency || 'EUR';
  const totalParticipants = bill.participants.length;
  const settledCount = bill.participants.filter((participant) => {
    return (
      !participant.needsAdjustment &&
      (isParticipantSettledInCurrency(participant, billCurrency) ||
        isOrganizerAutoSettled(bill, participant))
    );
  }).length;
  const allParticipantsSettled = totalParticipants > 0 && settledCount === totalParticipants;

  return (
    <View
      style={[
        styles.container,
        !isDesktopCard && styles.mobileTopSpacing,
        noHorizontalMargin && { marginHorizontal: 0 },
        isDesktopCard && [
          styles.desktopCardShell,
          SHADOWS.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ],
      ]}
    >
      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textMuted }]} numberOfLines={1}>
          {toLocaleUpper(t('settlementRealTimeHeader'), language)}
        </Text>
        <Text
          style={[
            styles.settledSummaryCount,
            { color: allParticipantsSettled ? colors.success : colors.textMuted },
          ]}
          numberOfLines={1}
        >
          {t('settledRatioSummary', `${settledCount} of ${totalParticipants} settled`, {
            paid: settledCount,
            total: totalParticipants,
          })}
        </Text>
      </View>

      <View style={styles.list}>
        {bill.participants.map((participant, idx) => {
          const breakdown = getBillShareBreakdown(bill.id, participant.id);
          const isOrg = isOrganizerParticipant(bill, participant);
          const isNeedsAdjustment = Boolean(participant.needsAdjustment);
          const isPaid =
            !isNeedsAdjustment &&
            (isParticipantSettledInCurrency(participant, billCurrency) ||
              isOrganizerAutoSettled(bill, participant));
          const isPendingVerification =
            !isPaid && !isNeedsAdjustment && participant.status === 'pending_confirmation';
          const methodTag = toLocaleUpper(
            (
              participant.paymentMethodUsed ||
              participant.paymentMethod ||
              ''
            )
              .toString()
              .replace('_', ' ')
              .trim(),
            language
          );
          const displayAmount = isOrg
            ? bill.isManual
              ? isPaid && participant.paidAmount !== undefined
                ? participant.paidAmount
                : breakdown.totalDue > 0
                ? breakdown.totalDue
                : participant.owedAmount ?? participant.paidAmount ?? 0
              : breakdown.totalDue
            : isPaid && participant.paidAmount !== undefined && !bill.isManual
            ? participant.paidAmount
            : breakdown.totalDue;
          const prevPaid = participant.previouslyPaidAmount || 0;
          const prevPaidCurrency = (participant.previouslyPaidCurrency || billCurrency).toUpperCase();
          const sameCurrencyAsBill = prevPaidCurrency === billCurrency.toUpperCase();
          const adjustmentDeltaMinor =
            isNeedsAdjustment && sameCurrencyAsBill
              ? toScaledMinorUnits(displayAmount, billCurrency) - toScaledMinorUnits(prevPaid, billCurrency)
              : 0;
          const adjustmentDelta = fromScaledMinorUnits(adjustmentDeltaMinor, billCurrency);
          const showRemoveBtn = Boolean(
            onRemoveParticipant &&
              !isOrg &&
              (!canRemoveParticipant || canRemoveParticipant(participant))
          );

          return (
            <View
              key={participant.id}
              testID={`summary-participant-row-${idx}`}
              style={[
                styles.participantRow,
                !isDesktopCard && SHADOWS.card,
                {
                  backgroundColor: isDesktopCard ? colors.surfaceElevated : colors.surface,
                  borderColor: isPaid
                    ? colors.borderSubtle
                    : isPendingVerification
                    ? colors.warning
                    : colors.border,
                },
              ]}
            >
              {/* Avatar + Name */}
              <View style={styles.leftInfo}>
                <Avatar
                  name={participant.name}
                  size={40}
                  status={isPaid ? 'paid' : participant.status}
                />
                <View style={styles.nameBlock}>
                  <Text
                    testID={`summary-participant-name-${idx}`}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                    style={[styles.nameText, { color: colors.textPrimary }]}
                  >
                    {participant.name}
                  </Text>
                  <View testID={`summary-participant-status-${idx}`} style={styles.statusSnippet}>
                    {isPaid ? (
                      <Badge
                        label={
                          isOrg || !methodTag
                            ? t('paidStatus')
                            : `${t('paidStatus')} · ${methodTag}`
                        }
                        variant="success"
                      />
                    ) : isNeedsAdjustment ? (
                      <Badge
                        label={t('needsAdjustmentBadge')}
                        variant="warning"
                      />
                    ) : isPendingVerification ? (
                      <Badge
                        label={t('pendingVerificationStatus')}
                        variant="warning"
                      />
                    ) : (
                      <Badge label={t('pendingStatus')} variant="muted" />
                    )}
                  </View>
                  {isNeedsAdjustment && prevPaid > 0 && (
                    <Text
                      testID={`summary-participant-prev-paid-${idx}`}
                      style={[styles.adjustmentNote, { color: colors.warning }]}
                      numberOfLines={1}
                    >
                      {t('previouslyPaidNote', {
                        amount: formatCurrency(prevPaid, prevPaidCurrency),
                      })}{' '}
                      {sameCurrencyAsBill
                        ? `(${adjustmentDeltaMinor >= 0 ? `+${formatCurrency(adjustmentDelta, billCurrency)}` : `-${formatCurrency(Math.abs(adjustmentDelta), billCurrency)}`})`
                        : `→ ${formatCurrency(displayAmount, billCurrency)}`}
                    </Text>
                  )}
                </View>
              </View>

              {/* Amount & Nudge / Remove CTA */}
              <View style={styles.rightActions}>
                <Text
                  testID={`summary-participant-amount-${idx}`}
                  style={[styles.amountText, { color: colors.textPrimary }]}
                >
                  {formatCurrency(displayAmount, billCurrency)}
                </Text>

                <View style={styles.actionButtonsRow}>
                  {!isPaid && !isPendingVerification && !isOrg && (
                    <TouchableOpacity
                      activeOpacity={0.8}
                      onPress={() => {
                        lightImpact();
                        onNudgeParticipant(participant);
                      }}
                      style={[
                        styles.nudgeBtn,
                        { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
                      ]}
                      accessibilityLabel={t('nudgeDrawerTitle', { name: participant.name })}
                    >
                      <Send size={12} color={colors.textSecondary} style={{ flexShrink: 0 }} />
                      <Text
                        numberOfLines={1}
                        style={[styles.nudgeText, { color: colors.textPrimary }]}
                      >
                        {t('nudgeButton')}
                      </Text>
                    </TouchableOpacity>
                  )}
                  {showRemoveBtn && (
                    <TouchableOpacity
                      testID={`summary-remove-participant-${idx}`}
                      activeOpacity={0.8}
                      onPress={() => {
                        lightImpact();
                        onRemoveParticipant?.(participant);
                      }}
                      style={[
                        styles.removeParticipantBtn,
                        { backgroundColor: colors.dangerLight, borderColor: colors.danger },
                      ]}
                      accessibilityLabel={t('removeParticipantTooltip')}
                    >
                      <Trash2 size={12} color={colors.danger} />
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xl,
    ...(Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as any) : {}),
  },
  mobileTopSpacing: {
    marginTop: 24,
  },
  desktopCardShell: {
    padding: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
    flex: 1,
  },
  settledSummaryCount: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  list: {
    gap: SPACING.sm + 2,
    ...(Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as any) : {}),
  },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    ...(Platform.OS === 'web' ? ({ touchAction: 'pan-y' } as any) : {}),
  },
  leftInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    flex: 1,
    minWidth: 0,
    paddingRight: SPACING.sm,
  },
  nameBlock: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  nameText: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
    flexShrink: 1,
  },
  statusSnippet: {
    flexDirection: 'row',
  },
  adjustmentNote: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 3,
    fontVariant: ['tabular-nums'],
  },
  rightActions: {
    alignItems: 'flex-end',
    gap: 4,
  },
  actionButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  removeParticipantBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountText: {
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  nudgeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  nudgeText: {
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
});

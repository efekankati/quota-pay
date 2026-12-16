import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import { Send } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { BillSession, Participant } from '../../types/bill';
import { useBillStore } from '../../store/useBillStore';
import { Avatar } from '../common/Avatar';
import { Badge } from '../common/Badge';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

interface LiveStatusDeckProps {
  bill: BillSession;
  onNudgeParticipant: (participant: Participant) => void;
  noHorizontalMargin?: boolean;
  isDesktopCard?: boolean;
}

export const LiveStatusDeck: React.FC<LiveStatusDeckProps> = ({
  bill,
  onNudgeParticipant,
  noHorizontalMargin = false,
  isDesktopCard = false,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { getBillShareBreakdown } = useBillStore();
  const { lightImpact } = useHaptics();

  return (
    <View
      style={[
        styles.container,
        noHorizontalMargin && { marginHorizontal: 0 },
        isDesktopCard && [
          styles.desktopCardShell,
          SHADOWS.card,
          { backgroundColor: colors.surface, borderColor: colors.border },
        ],
      ]}
    >
      <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
        {t('settlementRealTimeHeader')}
      </Text>

      <View style={styles.list}>
        {bill.participants.map((participant, idx) => {
          const breakdown = getBillShareBreakdown(bill.id, participant.id);
          const isOrg =
            Boolean(participant.isOrganizer) ||
            participant.id === 'user_me' ||
            participant.id === bill.organizerId;
          const isPaid = bill.isManual
            ? participant.status === 'paid'
            : isOrg || participant.status === 'paid';
          const displayAmount = isOrg
            ? bill.isManual
              ? participant.status === 'paid' && participant.paidAmount !== undefined
                ? participant.paidAmount
                : breakdown.totalDue > 0
                ? breakdown.totalDue
                : participant.paidAmount || 0
              : breakdown.totalDue
            : participant.status === 'paid' && participant.paidAmount !== undefined
            ? participant.paidAmount
            : breakdown.totalDue;

          return (
            <View
              key={participant.id}
              testID={`summary-participant-row-${idx}`}
              style={[
                styles.participantRow,
                SHADOWS.card,
                {
                  backgroundColor: colors.surface,
                  borderColor: isPaid ? colors.borderSubtle : colors.border,
                },
              ]}
            >
              {/* Avatar + Name */}
              <View style={styles.leftInfo}>
                <Avatar
                  name={participant.name}
                  size={42}
                  status={isPaid ? 'paid' : participant.status}
                />
                <View style={styles.nameBlock}>
                  <Text
                    testID={`summary-participant-name-${idx}`}
                    numberOfLines={1}
                    style={[styles.nameText, { color: colors.textPrimary }]}
                  >
                    {participant.name}
                  </Text>
                  <View testID={`summary-participant-status-${idx}`} style={styles.statusSnippet}>
                    {isPaid ? (
                      <Badge
                        label={
                          isOrg
                            ? t('paidStatus')
                            : `${t('paidStatus')} • ${participant.paymentMethod?.replace('_', ' ').toUpperCase() || 'PAY'}`
                        }
                        variant="accent"
                      />
                    ) : (
                      <Badge label={t('pendingStatus')} variant="amber" />
                    )}
                  </View>
                </View>
              </View>

              {/* Amount & Nudge CTA */}
              <View style={styles.rightActions}>
                <Text testID={`summary-participant-amount-${idx}`} style={[styles.amountText, { color: isPaid ? colors.accent : colors.amber }]}>
                  €{displayAmount.toFixed(2)}
                </Text>

                {!isPaid && !isOrg && (
                  <TouchableOpacity
                    activeOpacity={0.8}
                    onPress={() => {
                      lightImpact();
                      onNudgeParticipant(participant);
                    }}
                    style={[
                      styles.nudgeBtn,
                      { backgroundColor: colors.accentLight, borderColor: colors.accent },
                    ]}
                    accessibilityLabel={t('nudgeDrawerTitle', { name: participant.name })}
                  >
                    <Send size={13} color={colors.accent} style={{ flexShrink: 0 }} />
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.8}
                      style={[styles.nudgeText, { color: colors.accent }]}
                    >
                      {t('nudgeButton')}
                    </Text>
                  </TouchableOpacity>
                )}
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
  desktopCardShell: {
    padding: SPACING.xl,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: SPACING.md,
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
  rightActions: {
    alignItems: 'flex-end',
    gap: 4,
  },
  amountText: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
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

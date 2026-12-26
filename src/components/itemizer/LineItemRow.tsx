import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Check, Plus, Minus } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { LineItem, Participant } from '../../types/bill';
import { Avatar } from '../common/Avatar';
import { RADIUS, SPACING } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { formatCurrency } from '../../utils/formatCurrency';

interface LineItemRowProps {
  item: LineItem;
  participants: Participant[];
  selectedParticipantId: string;
  selectedParticipantAliasIds?: string[];
  currency?: string;
  allocatedShare?: number;
  onToggleAssign: () => void;
  onChangeQuantity?: (newQuantity: number) => void;
  rowTestID?: string;
  plusTestID?: string;
  minusTestID?: string;
}

export const LineItemRow: React.FC<LineItemRowProps> = ({
  item,
  participants,
  selectedParticipantId,
  selectedParticipantAliasIds,
  currency = 'EUR',
  allocatedShare,
  onToggleAssign,
  onChangeQuantity,
  rowTestID,
  plusTestID,
  minusTestID,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact } = useHaptics();

  const isMultiple = item.quantity > 1 && !item.isCoperto;

  const aliasIds =
    selectedParticipantAliasIds && selectedParticipantAliasIds.length > 0
      ? selectedParticipantAliasIds
      : [selectedParticipantId];
  const aliasSet = new Set(aliasIds);

  // Claimed quantity for current selected participant (including organizer aliases)
  let myClaimedCount = 0;
  let hasExplicitMyClaim = false;
  if (item.claimedQuantities) {
    for (const id of aliasIds) {
      const q = item.claimedQuantities[id];
      if (typeof q === 'number' && q > 0) {
        myClaimedCount = q;
        hasExplicitMyClaim = true;
        break;
      }
    }
  }
  if (!hasExplicitMyClaim && item.assignedParticipantIds.some((id) => aliasSet.has(id))) {
    myClaimedCount = 1;
  }

  const isClaimedBySelected = myClaimedCount > 0;

  // Calculate total claimed across all diners
  let totalClaimedAcrossDiners = 0;
  if (item.claimedQuantities) {
    Object.values(item.claimedQuantities).forEach((q) => {
      totalClaimedAcrossDiners += q;
    });
  } else {
    totalClaimedAcrossDiners = item.assignedParticipantIds.length;
  }

  const otherDinersClaimed = Math.max(totalClaimedAcrossDiners - myClaimedCount, 0);
  const remainingAvailableToClaim = Math.max(item.quantity - otherDinersClaimed, 0);
  const unassignedRemaining = Math.max(item.quantity - totalClaimedAcrossDiners, 0);

  const canIncrement = myClaimedCount < remainingAvailableToClaim;
  const canDecrement = myClaimedCount > 0;

  // List of participants assigned to this dish with their claimed count
  const assignedParticipants = participants.filter((p) =>
    item.assignedParticipantIds.includes(p.id) ||
    ((item.claimedQuantities?.[p.id] || 0) > 0)
  );

  const handleIncrement = () => {
    if (!canIncrement) return;
    lightImpact();
    if (onChangeQuantity) {
      onChangeQuantity(myClaimedCount + 1);
    } else {
      onToggleAssign();
    }
  };

  const handleDecrement = () => {
    if (!canDecrement) return;
    lightImpact();
    if (onChangeQuantity) {
      onChangeQuantity(myClaimedCount - 1);
    } else {
      onToggleAssign();
    }
  };

  return (
    <TouchableOpacity
      testID={rowTestID}
      activeOpacity={0.8}
      onPress={() => {
        lightImpact();
        onToggleAssign();
      }}
      style={[
        styles.rowCard,
        {
          backgroundColor: isClaimedBySelected ? colors.surfaceElevated : colors.surface,
          borderColor: isClaimedBySelected ? colors.accent : colors.border,
        },
      ]}
    >
      {/* Checkbox / Badge Indicator on Left */}
      {isMultiple ? (
        <View
          style={[
            styles.qtyIndicatorBadge,
            {
              backgroundColor: isClaimedBySelected ? colors.accentLight : colors.surfaceMuted,
              borderColor: isClaimedBySelected ? colors.accent : colors.borderSubtle,
            },
          ]}
        >
          <Text
            style={[
              styles.qtyIndicatorText,
              { color: isClaimedBySelected ? colors.accent : colors.textTertiary },
            ]}
          >
            {myClaimedCount > 0 ? `${myClaimedCount}x` : `${item.quantity}x`}
          </Text>
        </View>
      ) : (
        <View
          style={[
            styles.checkbox,
            {
              backgroundColor: isClaimedBySelected ? colors.accent : 'transparent',
              borderColor: isClaimedBySelected ? colors.accent : colors.border,
            },
          ]}
        >
          {isClaimedBySelected && (
            <Check size={14} color="#FFFFFF" strokeWidth={3} />
          )}
        </View>
      )}

      {/* Main Item Content */}
      <View style={styles.itemMain}>
        <View style={styles.titleRow}>
          <Text
            style={[styles.itemName, { color: colors.textPrimary }]}
            numberOfLines={2}
          >
            {item.name}
          </Text>
        </View>

        {/* Counter Stepper for Multiple-Quantity Items */}
        {isMultiple && (
          <View style={styles.counterRow}>
            <View
              style={[
                styles.stepperContainer,
                {
                  backgroundColor: colors.surfaceMuted,
                  borderColor: isClaimedBySelected ? colors.accent : colors.borderSubtle,
                },
              ]}
            >
              {/* Decrement Button */}
              <TouchableOpacity
                testID={minusTestID}
                activeOpacity={0.7}
                disabled={!canDecrement}
                onPress={handleDecrement}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={[
                  styles.stepperBtn,
                  {
                    backgroundColor: canDecrement ? colors.surfaceElevated : 'transparent',
                    opacity: canDecrement ? 1 : 0.35,
                  },
                ]}
              >
                <Minus
                  size={14}
                  color={canDecrement ? colors.textPrimary : colors.textTertiary}
                  strokeWidth={2.5}
                />
              </TouchableOpacity>

              {/* Counter Display Badge */}
              <View style={styles.stepperValueContainer}>
                <Text
                  style={[
                    styles.stepperCount,
                    { color: isClaimedBySelected ? colors.accent : colors.textPrimary },
                  ]}
                >
                  {myClaimedCount}
                  <Text style={[styles.stepperTotal, { color: colors.textTertiary }]}>
                    /{item.quantity}
                  </Text>
                </Text>
              </View>

              {/* Increment Button */}
              <TouchableOpacity
                testID={plusTestID}
                activeOpacity={0.7}
                disabled={!canIncrement}
                onPress={handleIncrement}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                style={[
                  styles.stepperBtn,
                  {
                    backgroundColor: canIncrement ? colors.accent : 'transparent',
                    opacity: canIncrement ? 1 : 0.35,
                  },
                ]}
              >
                <Plus
                  size={14}
                  color={canIncrement ? '#FFFFFF' : colors.textTertiary}
                  strokeWidth={2.5}
                />
              </TouchableOpacity>
            </View>

            {unassignedRemaining > 0 && (
              <Text style={[styles.remainingUnassignedText, { color: colors.amber }]}>
                {t('availableRemaining', { count: unassignedRemaining })}
              </Text>
            )}
          </View>
        )}

        {/* Assigned Avatar Chips */}
        <View style={styles.avatarRow}>
          {assignedParticipants.length === 0 ? (
            <Text style={[styles.unclaimedHint, { color: colors.textTertiary }]}>
              {t('nobodyAssignedHint')}
            </Text>
          ) : (
            <View style={styles.avatarChipsContainer}>
              {assignedParticipants.map((p) => {
                const count =
                  item.claimedQuantities?.[p.id] ??
                  (item.assignedParticipantIds.includes(p.id) ? 1 : 0);
                if (count <= 0 && isMultiple) return null;

                const isMe = aliasSet.has(p.id);
                return (
                  <View
                    key={p.id}
                    style={[
                      styles.dinerChip,
                      {
                        backgroundColor: isMe
                          ? colors.accentLight
                          : colors.surfaceMuted,
                        borderColor: isMe ? colors.accent : colors.borderSubtle,
                      },
                    ]}
                  >
                    <Avatar name={p.name} size={16} />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.chipName,
                        { color: isMe ? colors.accent : colors.textSecondary },
                      ]}
                    >
                      {p.name.split(' ')[0]}
                      {isMultiple && count > 0 ? ` (${count}x)` : ''}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </View>

      {/* Pricing block */}
      <View style={styles.pricingBlock}>
        {isMultiple && myClaimedCount > 0 ? (
          <>
            <Text style={[styles.itemTotal, { color: colors.accent }]}>
              {formatCurrency(
                allocatedShare !== undefined ? allocatedShare : myClaimedCount * item.unitPrice,
                currency
              )}
            </Text>
            <Text style={[styles.splitShareText, { color: colors.textSecondary }]}>
              {myClaimedCount}x {formatCurrency(item.unitPrice, currency)}
            </Text>
            {item.discountAmount !== undefined && item.discountAmount > 0 && (
              <View
                style={[
                  styles.discountBadge,
                  { backgroundColor: colors.accentLight, borderColor: colors.accent },
                ]}
              >
                <Text style={[styles.discountBadgeText, { color: colors.accent }]}>
                  -{formatCurrency(item.discountAmount, currency)}
                </Text>
              </View>
            )}
          </>
        ) : (
          <>
            {item.originalPrice !== undefined &&
              item.discountAmount !== undefined &&
              item.discountAmount > 0 &&
              item.originalPrice > item.totalPrice && (
                <Text
                  style={[styles.originalPriceStrike, { color: colors.textTertiary }]}
                >
                  {formatCurrency(item.originalPrice, currency)}
                </Text>
              )}
            <Text style={[styles.itemTotal, { color: colors.textPrimary }]}>
              {formatCurrency(item.totalPrice, currency)}
            </Text>
            {item.discountAmount !== undefined && item.discountAmount > 0 && (
              <View
                style={[
                  styles.discountBadge,
                  { backgroundColor: colors.accentLight, borderColor: colors.accent },
                ]}
              >
                <Text style={[styles.discountBadgeText, { color: colors.accent }]}>
                  -{formatCurrency(item.discountAmount, currency)}
                </Text>
              </View>
            )}
            {item.quantity > 1 ? (
              <Text style={[styles.unitPriceText, { color: colors.textTertiary }]}>
                {formatCurrency(item.unitPrice, currency)} {t('eachUnit')}
              </Text>
            ) : item.assignedParticipantIds.length > 1 ? (
              <Text style={[styles.splitShareText, { color: colors.accent }]}>
                (1/{item.assignedParticipantIds.length}:{' '}
                {formatCurrency(
                  item.totalPrice / Math.max(item.assignedParticipantIds.length, 1),
                  currency
                )}
                )
              </Text>
            ) : null}
          </>
        )}
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  rowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.sm,
    gap: SPACING.md,
  },
  checkbox: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyIndicatorBadge: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyIndicatorText: {
    fontSize: 12,
    fontWeight: '800',
  },
  itemMain: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemName: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '700',
    flexShrink: 1,
  },
  counterRow: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginVertical: 2,
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    padding: 2,
  },
  stepperBtn: {
    width: 28,
    height: 26,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperValueContainer: {
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperCount: {
    fontSize: 13,
    fontWeight: '800',
  },
  stepperTotal: {
    fontSize: 11,
    fontWeight: '600',
  },
  remainingUnassignedText: {
    fontSize: 11,
    fontWeight: '700',
  },
  avatarRow: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },
  unclaimedHint: {
    fontSize: 11,
    fontStyle: 'italic',
  },
  avatarChipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  dinerChip: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
    borderWidth: 1,
  },
  chipName: {
    flexShrink: 1,
    fontSize: 10,
    fontWeight: '700',
  },
  pricingBlock: {
    maxWidth: '42%',
    alignItems: 'flex-end',
    justifyContent: 'center',
    flexShrink: 0,
    minWidth: 68,
  },
  itemTotal: {
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  splitShareText: {
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },
  unitPriceText: {
    fontSize: 10,
    fontWeight: '600',
    marginTop: 2,
  },
  originalPriceStrike: {
    fontSize: 11,
    fontWeight: '600',
    textDecorationLine: 'line-through',
    marginBottom: 1,
  },
  discountBadge: {
    marginTop: 2,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: RADIUS.xs,
    borderWidth: 1,
  },
  discountBadgeText: {
    fontSize: 10,
    fontWeight: '700',
  },
});

import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Linking,
} from 'react-native';
import {
  Globe,
  Lock,
  Copy,
  ExternalLink,
  X,
  CheckCircle2,
  Users,
  UtensilsCrossed,
  MessageCircle,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { BillSession } from '../../types/bill';
import { formatCurrency, fromScaledMinorUnits } from '../../utils/formatCurrency';
import {
  calculateBillAllocation,
  isOrganizerParticipant,
  isParticipantSettledInCurrency,
} from '../../utils/settlementIntegrity';
import { DeepLinkService } from '../../services/deepLink/DeepLinkService';
import { ShareService } from '../../services/share/ShareService';
import { RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';

interface BrowserMockupModalProps {
  visible: boolean;
  bill: BillSession | null;
  onClose: () => void;
}

export const BrowserMockupModal: React.FC<BrowserMockupModalProps> = ({
  visible,
  bill,
  onClose,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact, successNotification } = useHaptics();

  if (!bill) return null;

  const billCurrency = bill.currency || 'EUR';
  const allocation = calculateBillAllocation(bill);
  const devUrl = DeepLinkService.getBrowserDevUrl(bill);
  const organizer = bill.participants.find((p) => isOrganizerParticipant(bill, p)) || bill.participants[0];
  const organizerPaidAmount = organizer
    ? allocation.byParticipantId[organizer.id]?.totalDue ?? organizer.paidAmount ?? 0
    : 0;
  const grandTotal = allocation.payableTotal;
  let friendsUnpaidMinor = 0;
  bill.participants.forEach((p) => {
    if (isOrganizerParticipant(bill, p)) return;
    if (!p.needsAdjustment && isParticipantSettledInCurrency(p, billCurrency)) return;
    friendsUnpaidMinor += allocation.byParticipantId[p.id]?.totalDueMinor ?? 0;
  });
  const remainingForFriends = Math.max(
    0,
    fromScaledMinorUnits(friendsUnpaidMinor + allocation.unallocatedPreTipMinor, billCurrency)
  );

  const [copied, setCopied] = React.useState(false);

  const handleCopy = async () => {
    lightImpact();
    try {
      await Clipboard.setStringAsync(devUrl);
      setCopied(true);
      successNotification();
      setTimeout(() => setCopied(false), 2200);
    } catch {
      await ShareService.shareTableLink(bill, devUrl);
    }
  };

  const handleOpenBrowser = async () => {
    lightImpact();
    try {
      await Linking.openURL(devUrl);
    } catch {
      await ShareService.shareTableLink(bill, devUrl);
    }
  };

  const handleShareWhatsApp = async () => {
    lightImpact();
    const msg = [bill.restaurantName, t('totalLabel'), formatCurrency(grandTotal, billCurrency), t('remainingForTable'), formatCurrency(remainingForFriends, billCurrency), devUrl].join(' · ');
    const url = `whatsapp://send?text=${encodeURIComponent(msg)}`;
    try {
      await Linking.openURL(url);
    } catch {
      await ShareService.shareTableLink(bill, devUrl, msg);
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={[styles.backdrop, { backgroundColor: colors.overlay }]}>
        <View
          style={[
            styles.containerCard,
            SHADOWS.floating,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderSubtle,
            },
          ]}
        >
          {/* Simulated Browser Chrome / Titlebar */}
          <View style={[styles.browserBar, { backgroundColor: colors.darkBand, borderBottomColor: colors.darkBandBorder }]}>
            <View style={styles.windowDots}>
              <View style={[styles.dot, { backgroundColor: colors.crimson }]} />
              <View style={[styles.dot, { backgroundColor: colors.amber }]} />
              <View style={[styles.dot, { backgroundColor: colors.accent }]} />
            </View>

            {/* Address Bar */}
            <View style={[styles.addressBar, { backgroundColor: colors.surfaceElevated }]}>
              <Lock size={12} color={colors.accent} />
              <Text style={[styles.addressText, { color: colors.textSecondary }]} numberOfLines={1}>
                {devUrl}
              </Text>
              <TouchableOpacity onPress={handleCopy} style={styles.miniCopyBtn}>
                {copied ? (
                  <CheckCircle2 size={12} color={colors.accent} />
                ) : (
                  <Copy size={12} color={colors.textTertiary} />
                )}
              </TouchableOpacity>
            </View>

            <TouchableOpacity onPress={onClose} style={styles.closeWindowBtn}>
              <X size={16} color={colors.textTertiary} />
            </TouchableOpacity>
          </View>

          {/* Browser Content Viewport */}
          <ScrollView contentContainerStyle={styles.browserContent}>
            {/* Visual Web Banner */}
            <View style={[styles.webHeader, { backgroundColor: colors.surfaceElevated, borderColor: colors.borderSubtle }]}>
              <View style={styles.brandRow}>
                <View style={[styles.logoCircle, { backgroundColor: colors.accentLight }]}>
                  <UtensilsCrossed size={16} color={colors.accent} />
                </View>
                <Text style={[styles.brandTitle, { color: colors.textPrimary }]}>
                  Quota Web • {bill.restaurantName}
                </Text>
              </View>

              <Text style={[styles.receiptTotalLabel, { color: colors.textSecondary }]}>
                {t('totalReceiptLabel')}
              </Text>
              <Text style={[styles.receiptTotalValue, { color: colors.textPrimary }]}>
                {formatCurrency(grandTotal, billCurrency)}
              </Text>

              {/* Organizer Covered Badge */}
              <View style={[styles.organizerCoveredBox, { backgroundColor: colors.accentSoft, borderColor: colors.accent }]}>
                <CheckCircle2 size={16} color={colors.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.organizerCoveredTitle, { color: colors.accentSoftInk }]}>
                    {t('previewPaid', { name: organizer.name })}
                  </Text>
                  <Text style={[styles.organizerCoveredDesc, { color: colors.textSecondary }]}>
                    {t('previewAmount', { amount: formatCurrency(organizerPaidAmount, billCurrency) })}
                  </Text>
                </View>
              </View>

              {/* Remaining for Friends */}
              <View style={[styles.remainingBox, { backgroundColor: colors.background, borderColor: colors.borderSubtle }]}>
                <Text style={[styles.remainingLabel, { color: colors.textSecondary }]}>
                  {t('remainingToCollectFull')}
                </Text>
                <Text style={[styles.remainingAmount, { color: colors.accent }]}>
                  {formatCurrency(remainingForFriends, billCurrency)}
                </Text>
              </View>
            </View>

            {/* Simulated Web Viewport: Diner Name & Items Claiming */}
            <View style={styles.itemsPreviewSection}>
              {/* Guest Enter Name Hint Card */}
              <View
                style={[
                  styles.itemRowMock,
                  {
                    backgroundColor: colors.accentLight,
                    borderColor: colors.accent,
                    marginBottom: SPACING.md,
                  },
                ]}
              >
                <Users size={18} color={colors.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.itemMockName, { color: colors.accent }]}>
                    {t('previewGuest')}
                  </Text>
                  <Text style={[styles.itemMockSub, { color: colors.textSecondary }]}>
                    {t('previewHint')}
                  </Text>
                </View>
              </View>

              <Text style={[styles.sectionHeading, { color: colors.textSecondary }]}>
                {t('pdfSectionItems')} ({bill.items.length})
              </Text>

              {bill.items.map((item) => {
                const organizerQty =
                  item.claimedQuantities?.[organizer.id] ??
                  (item.assignedParticipantIds.includes(organizer.id) ? 1 : 0);
                const isClaimedByOrganizer = organizerQty > 0;
                return (
                  <View
                    key={item.id}
                    style={[
                      styles.itemRowMock,
                      {
                        backgroundColor: isClaimedByOrganizer
                          ? colors.accentLight
                          : colors.surfaceElevated,
                        borderColor: isClaimedByOrganizer
                          ? colors.accent
                          : colors.borderSubtle,
                      },
                    ]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.itemMockName, { color: colors.textPrimary }]}>
                        {item.quantity > 1 ? `${item.quantity}x ` : ''}{item.name}
                      </Text>
                      <Text style={[styles.itemMockSub, { color: isClaimedByOrganizer ? colors.accentSoftInk : colors.textTertiary }]}>
                        {isClaimedByOrganizer
                          ? `🔒 Already paid by organizer (${organizer.name})`
                          : '✓ Available to claim'}
                      </Text>
                    </View>

                    <Text style={[styles.itemMockPrice, { color: colors.textPrimary }]}>
                      {formatCurrency(item.totalPrice, billCurrency)}
                    </Text>
                  </View>
                );
              })}
            </View>
          </ScrollView>

          {/* Action Footer Buttons */}
          <View style={[styles.modalFooter, { backgroundColor: colors.surface, borderTopColor: colors.borderSubtle }]}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={handleOpenBrowser}
              style={[styles.openBrowserBtn, { backgroundColor: colors.accent }]}
            >
              <Globe size={18} color="#FFFFFF" />
              <Text style={styles.openBrowserBtnText}>
                {t('previewOpen')}
              </Text>
              <ExternalLink size={15} color="#FFFFFF" />
            </TouchableOpacity>

            <View style={styles.secondaryBtnRow}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleCopy}
                style={[
                  styles.footerBtn,
                  {
                    backgroundColor: copied ? colors.accent : colors.surfaceElevated,
                    borderColor: copied ? colors.accent : colors.borderSubtle,
                  },
                ]}
              >
                {copied ? (
                  <>
                    <CheckCircle2 size={16} color="#FFFFFF" />
                    <Text style={[styles.footerBtnText, { color: '#FFFFFF' }]}>
                      {t('linkCopiedTitle')}
                    </Text>
                  </>
                ) : (
                  <>
                    <Copy size={16} color={colors.textPrimary} />
                    <Text style={[styles.footerBtnText, { color: colors.textPrimary }]}>
                      {t('previewCopy')}
                    </Text>
                  </>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleShareWhatsApp}
                style={[styles.footerBtn, { backgroundColor: '#25D366' }]}
              >
                <MessageCircle size={16} color="#FFFFFF" />
                <Text style={[styles.footerBtnText, { color: '#FFFFFF' }]}>
                  {t('previewSend')}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: SPACING.md,
  },
  containerCard: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '88%',
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  browserBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm + 2,
    borderBottomWidth: 1,
    gap: SPACING.sm,
  },
  windowDots: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  addressBar: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: SPACING.sm + 2,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
  },
  addressText: {
    flex: 1,
    fontSize: 11,
    fontFamily: 'monospace',
  },
  miniCopyBtn: {
    padding: 2,
  },
  closeWindowBtn: {
    padding: 4,
  },
  browserContent: {
    padding: SPACING.md,
  },
  webHeader: {
    padding: SPACING.lg,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    marginBottom: SPACING.lg,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: SPACING.md,
  },
  logoCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    ...TYPOGRAPHY.titleMedium,
    fontWeight: '800',
  },
  receiptTotalLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  receiptTotalValue: {
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: -0.5,
    marginBottom: SPACING.md,
  },
  organizerCoveredBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: SPACING.sm,
  },
  organizerCoveredTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  organizerCoveredDesc: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 1,
  },
  remainingBox: {
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  remainingLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  remainingAmount: {
    fontSize: 20,
    fontWeight: '900',
    marginTop: 2,
  },
  itemsPreviewSection: {
    gap: SPACING.xs,
  },
  sectionHeading: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    marginBottom: SPACING.xs,
  },
  itemRowMock: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: SPACING.md,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    marginBottom: 4,
  },
  itemMockName: {
    fontSize: 14,
    fontWeight: '600',
  },
  itemMockSub: {
    fontSize: 11,
    fontWeight: '500',
    marginTop: 2,
  },
  itemMockPrice: {
    fontSize: 14,
    fontWeight: '700',
  },
  modalFooter: {
    padding: SPACING.md,
    borderTopWidth: 1,
    gap: SPACING.sm,
  },
  openBrowserBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    paddingVertical: 10,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.lg,
  },
  openBrowserBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    flexShrink: 1,
  },
  secondaryBtnRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  footerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 40,
    paddingVertical: 8,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  footerBtnText: {
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
});

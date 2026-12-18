import React from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { DownloadCloud } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING, TYPOGRAPHY } from '../../config/theme';

interface OtaUpdateModalProps {
  visible: boolean;
  isDownloading: boolean;
  onApprove: () => void;
  onDismiss: () => void;
}

export const OtaUpdateModal: React.FC<OtaUpdateModalProps> = ({
  visible,
  isDownloading,
  onApprove,
  onDismiss,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (!isDownloading) onDismiss();
      }}
    >
      <View style={[styles.backdrop, { backgroundColor: colors.overlay }]}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
            SHADOWS.floating,
          ]}
        >
          <View style={styles.tagRow}>
            <View
              style={[
                styles.iconBadge,
                { backgroundColor: colors.accentLight, borderColor: 'rgba(255, 90, 31, 0.35)' },
              ]}
            >
              <DownloadCloud size={15} color={colors.accent} strokeWidth={2.3} />
            </View>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              style={[styles.tagText, { color: colors.accent }]}
            >
              {t('otaUpdateBadge')}
            </Text>
          </View>

          <Text style={[styles.title, { color: colors.textPrimary }]}>
            {t('otaUpdateTitle')}
          </Text>

          <Text style={[styles.description, { color: colors.textSecondary }]}>
            {t('otaUpdateDesc')}
          </Text>

          <View style={styles.actionsRow}>
            <TouchableOpacity
              testID="ota-modal-later-btn"
              activeOpacity={0.75}
              disabled={isDownloading}
              onPress={onDismiss}
              style={[
                styles.laterBtn,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                  opacity: isDownloading ? 0.5 : 1,
                },
              ]}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[styles.laterBtnText, { color: colors.textPrimary }]}
              >
                {t('otaLaterBtn')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              testID="ota-modal-approve-btn"
              activeOpacity={0.85}
              disabled={isDownloading}
              onPress={onApprove}
              style={[
                styles.approveBtn,
                {
                  backgroundColor: colors.accent,
                  opacity: isDownloading ? 0.85 : 1,
                },
              ]}
            >
              {isDownloading ? (
                <View style={styles.loadingRow}>
                  <ActivityIndicator size="small" color="#FFFFFF" />
                  <Text
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.8}
                    style={styles.approveBtnText}
                  >
                    {t('otaDownloading')}
                  </Text>
                </View>
              ) : (
                <Text
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                  style={styles.approveBtnText}
                >
                  {t('otaDownloadBtn')}
                </Text>
              )}
            </TouchableOpacity>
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
    paddingHorizontal: SPACING.xl,
  },
  card: {
    width: '100%',
    maxWidth: 392,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    padding: SPACING.xl,
  },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  iconBadge: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.xs + 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagText: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
    flexShrink: 1,
  },
  title: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: -0.3,
    marginBottom: SPACING.xs + 2,
  },
  description: {
    ...TYPOGRAPHY.bodyMedium,
    lineHeight: 20,
    marginBottom: SPACING.xl,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  laterBtn: {
    flex: 1,
    minHeight: 46,
    paddingVertical: 10,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  laterBtnText: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  approveBtn: {
    flex: 1.45,
    minHeight: 46,
    paddingVertical: 10,
    borderRadius: RADIUS.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  approveBtnText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
});

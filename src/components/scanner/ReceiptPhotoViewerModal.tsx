import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { FileText, X } from 'lucide-react-native';
import { FloatingBottomModal } from '../common/FloatingBottomModal';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { RADIUS, SPACING } from '../../config/theme';
import { useReceiptBlobUrl } from '../../utils/imageMemoryManager';

interface ReceiptPhotoViewerModalProps {
  visible: boolean;
  onClose: () => void;
  imageUrl?: string | null;
  aspectRatio?: number;
  title?: string;
}

export const ReceiptPhotoViewerModal: React.FC<ReceiptPhotoViewerModalProps> = ({
  visible,
  onClose,
  imageUrl,
  aspectRatio,
  title,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { height: windowHeight } = useWindowDimensions();
  const resolvedUrl = useReceiptBlobUrl(imageUrl || undefined);
  const [isLoading, setIsLoading] = useState(false);
  const [hasError, setHasError] = useState(false);

  const maxImgHeight = Math.max(260, Math.min(560, Math.round(windowHeight * 0.68)));
  const safeRatio =
    typeof aspectRatio === 'number' && Number.isFinite(aspectRatio) && aspectRatio > 0.1 && aspectRatio < 5
      ? aspectRatio
      : undefined;

  return (
    <FloatingBottomModal visible={visible} onClose={onClose} maxWidth={460}>
      <View style={styles.headerRow}>
        <View style={styles.titleCluster}>
          <View style={[styles.iconBadge, { backgroundColor: colors.accentLight }]}>
            <FileText size={16} color={colors.accent} />
          </View>
          <Text
            numberOfLines={1}
            style={[styles.titleText, { color: colors.textPrimary }]}
          >
            {title || t('billPhotoTitle', 'Receipt Photo')}
          </Text>
        </View>
        <TouchableOpacity
          testID="receipt-viewer-close-btn"
          onPress={onClose}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={[
            styles.closeBtn,
            { backgroundColor: colors.surfaceElevated, borderColor: colors.border },
          ]}
          accessibilityLabel={t('close', 'Close')}
        >
          <X size={16} color={colors.textPrimary} />
        </TouchableOpacity>
      </View>

      <View
        style={[
          styles.imageFrame,
          {
            backgroundColor: colors.background,
            borderColor: colors.borderSubtle,
            maxHeight: maxImgHeight,
          },
        ]}
      >
        {resolvedUrl && !hasError ? (
          <>
            <Image
              source={{ uri: resolvedUrl }}
              style={[
                styles.receiptImage,
                safeRatio
                  ? { aspectRatio: safeRatio, maxHeight: maxImgHeight - 8 }
                  : { height: Math.min(440, maxImgHeight - 8) },
              ]}
              resizeMode="contain"
              onLoadStart={() => {
                setHasError(false);
                setIsLoading(true);
              }}
              onLoadEnd={() => setIsLoading(false)}
              onError={() => {
                setIsLoading(false);
                setHasError(true);
              }}
            />
            {isLoading && (
              <View style={styles.loadingOverlay} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.accent} />
              </View>
            )}
          </>
        ) : (
          <View style={styles.fallbackBox}>
            <FileText size={28} color={colors.textMuted} />
            <Text style={[styles.fallbackText, { color: colors.textSecondary }]}>
              {hasError ? 'Could not load receipt photo.' : 'No receipt photo attached.'}
            </Text>
          </View>
        )}
      </View>
    </FloatingBottomModal>
  );
};

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: SPACING.md,
  },
  titleCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  titleText: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  imageFrame: {
    width: '100%',
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    position: 'relative',
  },
  receiptImage: {
    width: '100%',
    borderRadius: RADIUS.md,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackBox: {
    paddingVertical: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  fallbackText: {
    fontSize: 13,
    fontWeight: '500',
  },
});

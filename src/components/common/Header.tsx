import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  StatusBar,
} from 'react-native';
import { ChevronLeft } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { AuthenticatedAccountMenu } from './AuthenticatedAccountMenu';
import { FONT_FAMILIES, SPACING, TYPOGRAPHY } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';

interface HeaderProps {
  title: string;
  subtitle?: string;
  titleLeading?: React.ReactNode;
  hideTitle?: boolean;
  subtitleNode?: React.ReactNode;
  /** Zero-shift overlay anchored strictly underneath the title text (excludes titleLeading logo). */
  titleOverlayNode?: React.ReactNode;
  showBack?: boolean;
  onBack?: () => void;
  rightAction?: React.ReactNode;
  /** @deprecated Standalone language selector removed from header; kept for backwards compatibility. */
  hideLanguageSelector?: boolean;
  /** @deprecated Standalone theme toggle removed from header; kept for backwards compatibility. */
  hideThemeToggle?: boolean;
  /** Set true on screens (e.g. Profile) that render their own minimal rightAction without the account menu. */
  hideAccountMenu?: boolean;
  onNavigateToProfile?: () => void;
  onNavigateToHome?: () => void;
  onNavigateToIban?: () => void;
  onNavigateToBill?: (billId: string) => void;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  subtitle,
  titleLeading,
  hideTitle = false,
  subtitleNode,
  titleOverlayNode,
  showBack = false,
  onBack,
  rightAction,
  hideAccountMenu = false,
  onNavigateToProfile,
  onNavigateToHome,
  onNavigateToIban,
  onNavigateToBill,
}) => {
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const { isWideWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();

  const resolvedRightAction =
    rightAction !== undefined
      ? rightAction
      : !hideAccountMenu
      ? (
        <AuthenticatedAccountMenu
          embedNotifications
          onNavigateToProfile={onNavigateToProfile}
          onNavigateToHome={onNavigateToHome}
          onNavigateToIban={onNavigateToIban}
          onNavigateToBill={onNavigateToBill}
        />
      )
      : null;

  return (
    <View
      {...(Platform.OS === 'web' ? ({ role: 'banner' } as any) : {})}
      style={[
        styles.headerContainer,
        {
          backgroundColor: colors.background,
          borderBottomColor: colors.borderSubtle,
          paddingHorizontal: isWideWeb ? workspaceGutter : 16,
        },
        Platform.OS === 'web' && ({
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + 10px)',
          paddingBottom: isWideWeb ? SPACING.md : SPACING.sm + 2,
          zIndex: 50,
          width: '100%',
          maxWidth: '100%',
        } as any),
      ]}
    >
      <View
        style={[
          styles.contentRow,
          isWideWeb && { maxWidth: workspaceMaxWidth, width: '100%', alignSelf: 'center' },
        ]}
      >
        {showBack && onBack ? (
          <View style={styles.leftSlot}>
            <TouchableOpacity
              onPress={() => {
                lightImpact();
                onBack();
              }}
              style={[styles.iconButton, { backgroundColor: colors.glass, borderColor: colors.border }]}
              accessibilityRole="button"
              accessibilityLabel={t('backButtonLabel', 'Back')}
            >
              <ChevronLeft size={22} color={colors.textPrimary} aria-hidden={true} />
            </TouchableOpacity>
          </View>
        ) : null}

        <View
          style={[
            styles.titleCenter,
            showBack
              ? { alignItems: 'flex-start', paddingLeft: SPACING.xs, paddingRight: SPACING.sm }
              : { alignItems: 'flex-start', paddingHorizontal: 0, paddingRight: SPACING.sm },
          ]}
        >
          {!hideTitle ? (
            <View style={styles.titleRow}>
              {titleLeading ? (
                <View style={styles.titleLeading}>{titleLeading}</View>
              ) : null}
              <View style={styles.titleTextCol}>
                <Text
                  accessibilityRole="header"
                  style={[styles.titleText, { color: colors.textPrimary }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {title}
                </Text>
                {titleOverlayNode ? (
                  <View pointerEvents="none" style={styles.titleOverlayAnchor}>
                    {titleOverlayNode}
                  </View>
                ) : null}
              </View>
            </View>
          ) : titleOverlayNode ? (
            <View pointerEvents="none" style={styles.hiddenTitleOverlayAnchor}>
              {titleOverlayNode}
            </View>
          ) : null}
          {subtitleNode ? (
            subtitleNode
          ) : subtitle ? (
            <Text
              style={[styles.subtitleText, { color: colors.textSecondary }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {subtitle}
            </Text>
          ) : null}
        </View>

        <View style={styles.rightSlot}>
          <View style={styles.rightActionsRow}>
            {resolvedRightAction}
          </View>
        </View>
      </View>
    </View>
  );
};

const statusBarHeight = Platform.OS === 'ios' ? 44 : Platform.OS === 'web' ? 12 : (StatusBar.currentHeight || 24);

const styles = StyleSheet.create({
  headerContainer: {
    width: '100%',
    maxWidth: '100%',
    paddingTop: statusBarHeight + SPACING.xs + 2,
    paddingBottom: SPACING.md,
    paddingHorizontal: SPACING.lg,
    borderBottomWidth: 1,
    zIndex: 50,
    overflow: 'visible',
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 46,
    gap: SPACING.xs,
    overflow: 'visible',
  },
  leftSlot: {
    width: 40,
    alignItems: 'flex-start',
    flexShrink: 0,
  },
  titleCenter: {
    flex: 1,
    minWidth: 0,
    position: 'relative',
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
    overflow: 'visible',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '100%',
    overflow: 'visible',
  },
  titleLeading: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleTextCol: {
    position: 'relative',
    flexShrink: 1,
    minWidth: 0,
    overflow: 'visible',
  },
  titleOverlayAnchor: {
    position: 'absolute',
    top: '100%',
    left: 0,
    paddingTop: 1,
    width: 240,
    zIndex: 60,
    overflow: 'visible',
  },
  hiddenTitleOverlayAnchor: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    justifyContent: 'center',
    zIndex: 60,
    overflow: 'visible',
  },
  titleText: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '700',
    letterSpacing: -0.4,
    flexShrink: 1,
    maxWidth: '100%',
  },
  subtitleText: {
    ...TYPOGRAPHY.kicker,
    marginTop: 2,
    maxWidth: '100%',
  },
  rightSlot: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'visible',
  },
  rightActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs + 2,
    paddingTop: 2,
    paddingRight: 2,
    overflow: 'visible',
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
});

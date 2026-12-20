import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Platform,
  StatusBar,
} from 'react-native';
import { ChevronLeft, Moon, Sun } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { LanguageSelectorModal } from './LanguageSelectorModal';
import { FlagIcon } from './FlagIcon';
import { ActionTooltip } from './ActionTooltip';
import { FONT_FAMILIES, RADIUS, SPACING, TYPOGRAPHY } from '../../config/theme';
import { useHaptics } from '../../hooks/useHaptics';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';

interface HeaderProps {
  title: string;
  subtitle?: string;
  titleLeading?: React.ReactNode;
  hideTitle?: boolean;
  subtitleNode?: React.ReactNode;
  showBack?: boolean;
  onBack?: () => void;
  rightAction?: React.ReactNode;
  hideLanguageSelector?: boolean;
  hideThemeToggle?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
  title,
  subtitle,
  titleLeading,
  hideTitle = false,
  subtitleNode,
  showBack = false,
  onBack,
  rightAction,
  hideLanguageSelector = false,
  hideThemeToggle = false,
}) => {
  const { colors, mode, toggleTheme } = useThemeStore();
  const { currentLanguageInfo, t } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const { isWideWeb, workspaceMaxWidth, workspaceGutter } = useResponsiveLayout();
  const [isLangModalVisible, setIsLangModalVisible] = useState(false);

  const handleToggleTheme = () => {
    lightImpact();
    toggleTheme();
  };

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
          {!hideTitle && (
            <View style={styles.titleRow}>
              {titleLeading ? (
                <View style={styles.titleLeading}>{titleLeading}</View>
              ) : null}
              <Text
                accessibilityRole="header"
                style={[styles.titleText, { color: colors.textPrimary }]}
                numberOfLines={1}
                ellipsizeMode="tail"
              >
                {title}
              </Text>
            </View>
          )}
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
            {!hideLanguageSelector && (
              <ActionTooltip label={t('selectLanguageLabel', 'Change language')} placement="bottom">
                <TouchableOpacity
                  onPress={() => {
                    lightImpact();
                    setIsLangModalVisible(true);
                  }}
                  style={[styles.langPillButton, { backgroundColor: colors.glass, borderColor: colors.border }]}
                  accessibilityRole="button"
                  accessibilityLabel={t('selectLanguageLabel', 'Select Language')}
                >
                  <FlagIcon code={currentLanguageInfo().code} size={18} />
                  <Text style={[styles.langPillCode, { color: colors.textPrimary }]}>
                    {currentLanguageInfo().code.toUpperCase()}
                  </Text>
                </TouchableOpacity>
              </ActionTooltip>
            )}

            {!hideThemeToggle && (
              <ActionTooltip
                label={
                  mode === 'dark'
                    ? t('switchToLightMode', 'Switch to light mode')
                    : t('switchToDarkMode', 'Switch to dark mode')
                }
                placement="bottom"
              >
                <TouchableOpacity
                  onPress={handleToggleTheme}
                  style={[styles.iconButton, { backgroundColor: colors.glass, borderColor: colors.border }]}
                  accessibilityRole="button"
                  accessibilityLabel={mode === 'dark' ? t('switchToLightMode', 'Switch to light mode') : t('switchToDarkMode', 'Switch to dark mode')}
                >
                  {mode === 'dark' ? (
                    <Sun size={18} color={colors.amber} aria-hidden={true} />
                  ) : (
                    <Moon size={18} color={colors.blue} aria-hidden={true} />
                  )}
                </TouchableOpacity>
              </ActionTooltip>
            )}

            {rightAction}
          </View>
        </View>
      </View>

      <LanguageSelectorModal
        visible={isLangModalVisible}
        onClose={() => setIsLangModalVisible(false)}
      />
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
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: '100%',
  },
  titleLeading: {
    flexShrink: 0,
    alignItems: 'center',
    justifyContent: 'center',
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
  langPillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingVertical: 6,
    paddingHorizontal: SPACING.sm + 2,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  langPillFlag: {
    fontSize: 16,
  },
  langPillCode: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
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

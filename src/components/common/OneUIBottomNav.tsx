import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Home } from 'lucide-react-native';
import { QuotaLogo } from './QuotaLogo';
import { useThemeStore } from '../../store/useThemeStore';
import { useAuthStore } from '../../store/useAuthStore';
import { toLocaleInitials } from '../../utils/localeText';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useHaptics } from '../../hooks/useHaptics';
import { FONT_FAMILIES, SHADOWS } from '../../config/theme';

export type MainTabType = 'home' | 'quotas' | 'profile';

interface OneUIBottomNavProps {
  activeTab: MainTabType;
  onTabChange: (tab: MainTabType) => void;
}

/**
 * Clean bottom navigation bar with crisp highlighting:
 * - Highlights only the icon/logo and label (no background rectangle box)
 * - Quotas tab with official Q logo
 * - Profile tab with initials avatar
 */
export const OneUIBottomNav: React.FC<OneUIBottomNavProps> = ({
  activeTab,
  onTabChange,
}) => {
  const { colors } = useThemeStore();
  const { user } = useAuthStore();
  const { t, language } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const insets = useSafeAreaInsets();
  const nativeBottomPad =
    Platform.OS === 'web'
      ? undefined
      : Math.max(insets.bottom, Platform.OS === 'ios' ? 18 : 10);

  const handlePress = (tab: MainTabType) => {
    if (activeTab !== tab) {
      lightImpact();
      onTabChange(tab);
    }
  };

  const initials = toLocaleInitials(user?.fullName, language);

  return (
    <View
      {...(Platform.OS === 'web' ? ({ role: 'navigation', 'aria-label': t('mainNavigationLabel', 'Primary Navigation') } as any) : {})}
      style={[
        styles.container,
        {
          backgroundColor: colors.surface,
          borderTopColor: colors.borderSubtle,
        },
        Platform.OS !== 'web' && nativeBottomPad !== undefined
          ? {
              paddingBottom: nativeBottomPad,
              minHeight: 58 + nativeBottomPad,
            }
          : undefined,
      ]}
    >
      {/* Tab 1: Home */}
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => handlePress('home')}
        accessibilityRole="tab"
        accessibilityState={{ selected: activeTab === 'home' }}
        accessibilityLabel={t('homeNav')}
        style={styles.tabButton}
      >
        <View style={styles.iconContainer}>
          <Home
            size={24}
            color={activeTab === 'home' ? colors.accent : colors.textTertiary}
            strokeWidth={activeTab === 'home' ? 2.6 : 2}
            aria-hidden={true}
          />
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[
            styles.tabLabel,
            {
              color: activeTab === 'home' ? colors.accent : colors.textTertiary,
              fontWeight: activeTab === 'home' ? '800' : '600',
            },
          ]}
        >
          {t('homeNav')}
        </Text>
      </TouchableOpacity>

      {/* Tab 2: Quotas (App "Q" Logo) */}
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => handlePress('quotas')}
        accessibilityRole="tab"
        accessibilityState={{ selected: activeTab === 'quotas' }}
        accessibilityLabel={t('quotasNav')}
        style={styles.tabButton}
      >
        <View style={styles.iconContainer}>
          <QuotaLogo
            size={24}
            color={activeTab === 'quotas' ? colors.accent : colors.textTertiary}
            strokeWidth={activeTab === 'quotas' ? 3.2 : 2.5}
          />
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[
            styles.tabLabel,
            {
              color: activeTab === 'quotas' ? colors.accent : colors.textTertiary,
              fontWeight: activeTab === 'quotas' ? '800' : '600',
            },
          ]}
        >
          {t('quotasNav')}
        </Text>
      </TouchableOpacity>

      {/* Tab 3: Profile (Initials Avatar) */}
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={() => handlePress('profile')}
        accessibilityRole="tab"
        accessibilityState={{ selected: activeTab === 'profile' }}
        accessibilityLabel={t('profileNav')}
        style={styles.tabButton}
      >
        <View style={styles.iconContainer}>
          <View
            style={[
              styles.avatarCircle,
              {
                backgroundColor: colors.surfaceElevated,
                borderColor:
                  activeTab === 'profile' ? colors.accent : colors.border,
                borderWidth: activeTab === 'profile' ? 2 : 1,
                overflow: 'hidden',
              },
            ]}
          >
            {user?.avatarUrl ? (
              <Image
                key={user.avatarUrl}
                source={{ uri: user.avatarUrl }}
                style={{ width: 26, height: 26, borderRadius: 13 }}
                resizeMode="cover"
                accessibilityLabel={user?.fullName || t('profileNav')}
              />
            ) : (
              <Text
                style={[
                  styles.avatarInitials,
                  {
                    color: activeTab === 'profile' ? colors.accent : colors.textSecondary,
                    fontWeight: activeTab === 'profile' ? '900' : '700',
                  },
                ]}
              >
                {initials}
              </Text>
            )}
          </View>
        </View>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
          style={[
            styles.tabLabel,
            {
              color: activeTab === 'profile' ? colors.accent : colors.textTertiary,
              fontWeight: activeTab === 'profile' ? '800' : '600',
            },
          ]}
        >
          {t('profileNav')}
        </Text>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    minHeight: Platform.OS === 'ios' ? 80 : 66,
    paddingBottom: Platform.OS === 'ios' ? 18 : 8,
    paddingTop: 6,
    borderTopWidth: 1,
    alignItems: 'center',
    justifyContent: 'space-around',
    shadowColor: SHADOWS.card.shadowColor,
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 10,
    ...(Platform.OS === 'web'
      ? ({
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 80,
        height: 'auto',
        minHeight: 62,
        paddingTop: 8,
        paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
      } as any)
      : {}),
  },
  tabButton: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  iconContainer: {
    width: 32,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  tabLabel: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 11,
    letterSpacing: -0.1,
    flexShrink: 1,
    textAlign: 'center',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  qLogoBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  qLogoImage: {
    width: 22,
    height: 22,
  },
  avatarCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarInitials: {
    fontSize: 10,
  },
});

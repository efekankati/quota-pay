import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Pressable, Image, Platform } from 'react-native';
import { Home, Receipt, Plus } from 'lucide-react-native';
import { QuotaLogo } from './QuotaLogo';
import { MainTabType } from './OneUIBottomNav';
import { useThemeStore } from '../../store/useThemeStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useBillStore } from '../../store/useBillStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { FONT_FAMILIES, RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface DesktopSidebarNavProps {
  activeTab: MainTabType;
  isCompact?: boolean;
  onTabChange: (tab: MainTabType) => void;
  onNewSplit?: () => void;
}

export const DesktopSidebarNav: React.FC<DesktopSidebarNavProps> = ({
  activeTab,
  isCompact = false,
  onTabChange,
  onNewSplit,
}) => {
  const { colors, shadows, isChristmasActive, isDark } = useThemeStore();
  const { user } = useAuthStore();
  const [isNewSplitHovered, setIsNewSplitHovered] = useState(false);
  const { bills } = useBillStore();
  const { t } = useLanguageStore();

  const validBillCount = bills.filter(
    (b) =>
      b.isManual ||
      (b.items && b.items.length > 0) ||
      (b.taxSummary && b.taxSummary.grandTotal > 0) ||
      (b.manualTotalAmount && b.manualTotalAmount > 0)
  ).length;

  const initials = user?.fullName?.slice(0, 2).toUpperCase() || 'QU';

  const navItems: Array<{
    id: MainTabType;
    label: string;
    Icon: typeof Home;
    badge?: number;
  }> = [
    { id: 'home', label: t('homeNav', 'Home'), Icon: Home },
    {
      id: 'quotas',
      label: t('quotasNav', 'Quotas'),
      Icon: Receipt,
      badge: validBillCount > 0 ? validBillCount : undefined,
    },
  ];

  return (
    <View
      {...(Platform.OS === 'web'
        ? ({ role: 'navigation', 'aria-label': 'Workspace Navigation' } as any)
        : {})}
      style={[
        styles.sidebar,
        {
          width: isCompact ? 216 : 248,
          backgroundColor: colors.surface,
          borderRightColor: colors.borderSubtle,
        },
      ]}
    >
      {/* Top Brand Header */}
      <TouchableOpacity
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="Quota Pay Dashboard"
        onPress={() => onTabChange('home')}
        style={styles.brandRow}
      >
        <QuotaLogo variant="badge" size={34} />
        <View style={styles.brandTextRow}>
          <Text numberOfLines={1} style={[styles.brandWordQuota, { color: colors.textPrimary }]}>
            Quota
          </Text>
          <Text
            numberOfLines={1}
            style={[
              styles.brandWordPay,
              { color: isChristmasActive ? (isDark ? '#E8C574' : '#C82D3D') : colors.accent },
            ]}
          >
            Pay
          </Text>
        </View>
      </TouchableOpacity>

      {/* Primary New Split Trigger */}
      {onNewSplit && (
        <Pressable
          testID="desktop-sidebar-new-split-btn"
          accessibilityRole="button"
          accessibilityLabel={t('newBill', 'New Bill')}
          onPress={onNewSplit}
          onHoverIn={() => setIsNewSplitHovered(true)}
          onHoverOut={() => setIsNewSplitHovered(false)}
          style={({ pressed }) => [
            styles.newSplitBtn,
            shadows.glowAccent,
            { backgroundColor: colors.accent },
            pressed
              ? { transform: [{ scale: 0.97 }], opacity: 0.9 }
              : isNewSplitHovered && Platform.OS === 'web'
              ? { transform: [{ translateY: -1 }] }
              : undefined,
          ]}
        >
          <Plus size={17} color={colors.onAccent} strokeWidth={2.6} />
          <Text
            numberOfLines={1}
            style={[styles.newSplitBtnText, { color: colors.onAccent }]}
          >
            {t('newBill', 'New Bill')}
          </Text>
        </Pressable>
      )}

      {/* Navigation Links */}
      <View style={styles.navList}>
        {navItems.map(({ id, label, Icon, badge }) => {
          const isActive = activeTab === id;
          return (
            <TouchableOpacity
              key={id}
              testID={`desktop-nav-${id}`}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
              accessibilityLabel={label}
              onPress={() => onTabChange(id)}
              style={[
                styles.navItem,
                {
                  backgroundColor: isActive ? colors.accentSoft : 'transparent',
                  borderColor: isActive ? colors.accent : 'transparent',
                },
              ]}
            >
              <Icon
                size={18}
                color={isActive ? colors.accent : colors.textSecondary}
                strokeWidth={isActive ? 2.5 : 2}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.navItemLabel,
                  {
                    color: isActive ? colors.textPrimary : colors.textSecondary,
                    fontWeight: isActive ? '700' : '500',
                  },
                ]}
              >
                {label}
              </Text>
              {badge !== undefined && (
                <View
                  style={[
                    styles.navBadge,
                    {
                      backgroundColor: isActive ? colors.accent : colors.surfaceElevated,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.navBadgeText,
                      { color: isActive ? colors.onAccent : colors.textSecondary },
                    ]}
                  >
                    {badge}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Bottom User Identity Footer */}
      <View style={[styles.footerCardWrap, { borderTopColor: colors.borderSubtle }]}>
        <TouchableOpacity
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={user?.fullName || t('profileNav', 'Profile')}
          onPress={() => onTabChange('profile')}
          style={[
            styles.userCard,
            {
              backgroundColor:
                activeTab === 'profile' ? colors.accentSoft : 'transparent',
              borderColor: activeTab === 'profile' ? colors.accent : 'transparent',
            },
          ]}
        >
          <View
            style={[
              styles.avatarCircle,
              { backgroundColor: colors.accentLight, borderColor: colors.accent },
            ]}
          >
            {user?.avatarUrl ? (
              <Image
                source={{ uri: user.avatarUrl }}
                style={styles.avatarImg}
                resizeMode="cover"
              />
            ) : (
              <Text style={[styles.avatarInitials, { color: colors.accent }]}>
                {initials}
              </Text>
            )}
          </View>
          <View style={styles.userTextCol}>
            <Text
              numberOfLines={1}
              style={[styles.userName, { color: colors.textPrimary }]}
            >
              {user?.fullName || 'Quota Organizer'}
            </Text>
            {user?.email ? (
              <Text
                numberOfLines={1}
                style={[styles.userEmail, { color: colors.textTertiary }]}
              >
                {user.email}
              </Text>
            ) : null}
          </View>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  sidebar: {
    height: '100%',
    borderRightWidth: 1,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.md,
    justifyContent: 'space-between',
    flexShrink: 0,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: SPACING.xs,
    marginBottom: SPACING.lg,
  },
  brandTextRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  brandWordQuota: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  brandWordPay: {
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  newSplitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.full,
    marginBottom: SPACING.lg,
  },
  newSplitBtnText: {
    fontFamily: FONT_FAMILIES.sansMedium,
    fontSize: 13.5,
    fontWeight: '600',
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  navList: {
    flex: 1,
    gap: 6,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    minHeight: 42,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  navItemLabel: {
    flex: 1,
    minWidth: 0,
    fontFamily: FONT_FAMILIES.sans,
    fontSize: 14,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  navBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.full,
    minWidth: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  footerCardWrap: {
    paddingTop: SPACING.md,
    borderTopWidth: 1,
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  avatarCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  avatarImg: {
    width: 34,
    height: 34,
    borderRadius: 17,
  },
  avatarInitials: {
    fontSize: 12,
    fontWeight: '800',
  },
  userTextCol: {
    flex: 1,
    minWidth: 0,
  },
  userName: {
    fontSize: 13,
    fontWeight: '700',
  },
  userEmail: {
    fontSize: 11.5,
    marginTop: 1,
  },
});

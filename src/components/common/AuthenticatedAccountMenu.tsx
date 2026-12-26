import React, { useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Bell, ChevronDown, LayoutDashboard, LogOut, User } from 'lucide-react-native';
import { showAppAlert } from '../../store/useAlertStore';
import { useAuthStore } from '../../store/useAuthStore';
import { useThemeStore } from '../../store/useThemeStore';
import { toLocaleInitials } from '../../utils/localeText';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useHaptics } from '../../hooks/useHaptics';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { NotificationsModal, useNotificationSummary } from './NotificationBell';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface AuthenticatedAccountMenuProps {
  onNavigateToProfile?: () => void;
  onNavigateToHome?: () => void;
  onNavigateToIban?: () => void;
  onNavigateToBill?: (billId: string) => void;
  embedNotifications?: boolean;
}

export const AuthenticatedAccountMenu: React.FC<AuthenticatedAccountMenuProps> = ({
  onNavigateToProfile,
  onNavigateToHome,
  onNavigateToIban,
  onNavigateToBill,
  embedNotifications = false,
}) => {
  const { isAuthenticated, user, logout } = useAuthStore();
  const { colors } = useThemeStore();
  const { t, language } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const { isWideWeb } = useResponsiveLayout();
  const { unreadCount, hasSetupAlerts } = useNotificationSummary();

  const [isOpen, setIsOpen] = useState(false);
  const [isMenuMounted, setIsMenuMounted] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const triggerRef = useRef<any>(null);
  const menuAnim = useRef(new Animated.Value(0)).current;

  if (!isAuthenticated || !user) {
    return null;
  }

  const displayName =
    user.fullName?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    t('profileNav');
  const initials = toLocaleInitials(displayName, language);
  const showAvatarBadge = embedNotifications && unreadCount > 0;
  const badgeLabel = unreadCount > 9 ? '9+' : String(unreadCount);

  const openMenu = () => {
    menuAnim.stopAnimation();
    setIsMenuMounted(true);
    setIsOpen(true);
    Animated.spring(menuAnim, {
      toValue: 1,
      friction: 8,
      tension: 68,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  };

  const closeMenu = (onComplete?: () => void) => {
    if (!isOpen && !isMenuMounted) {
      onComplete?.();
      return;
    }
    menuAnim.stopAnimation();
    setIsOpen(false);
    Animated.timing(menuAnim, {
      toValue: 0,
      duration: 120,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1),
      useNativeDriver: Platform.OS !== 'web',
    }).start(() => {
      setIsMenuMounted(false);
      if (onComplete) {
        requestAnimationFrame(onComplete);
      }
    });
  };

  const closeMenuImmediately = (onComplete?: () => void) => {
    menuAnim.stopAnimation();
    menuAnim.setValue(0);
    setIsOpen(false);
    setIsMenuMounted(false);
    if (onComplete) {
      requestAnimationFrame(onComplete);
    }
  };

  const handleToggleMenu = () => {
    lightImpact();
    if (isOpen) {
      closeMenu();
      return;
    }
    if (triggerRef.current?.measureInWindow) {
      triggerRef.current.measureInWindow(
        (x: number, y: number, width: number, height: number) => {
          setAnchorRect({ x, y, width, height });
          openMenu();
        }
      );
    } else {
      openMenu();
    }
  };

  const menuOpacity = menuAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const menuTranslateY = menuAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-8, 0],
    extrapolate: 'clamp',
  });

  const menuScale = menuAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1],
    extrapolate: 'clamp',
  });

  return (
    <>
      <TouchableOpacity
        ref={triggerRef}
        testID="header-account-menu-btn"
        activeOpacity={0.82}
        onPress={handleToggleMenu}
        accessibilityRole="button"
        accessibilityLabel={
          showAvatarBadge
            ? `${displayName} (${unreadCount} ${t('notificationsTitle')})`
            : displayName
        }
        style={[
          styles.triggerPill,
          {
            backgroundColor: colors.glass,
            borderColor: isOpen ? colors.accent : colors.border,
          },
          Platform.OS === 'web'
            ? ({
                transition: 'border-color 160ms ease, background-color 160ms ease',
                cursor: 'pointer',
              } as any)
            : undefined,
        ]}
      >
        <View style={styles.avatarWrapper}>
          <View
            style={[
              styles.avatarCircle,
              {
                backgroundColor: colors.accentLight,
                borderColor: colors.accent,
              },
            ]}
          >
            {user.avatarUrl ? (
              <Image
                key={user.avatarUrl}
                source={{ uri: user.avatarUrl }}
                style={styles.avatarImage}
                resizeMode="cover"
              />
            ) : (
              <Text style={[styles.avatarInitials, { color: colors.accent }]}>
                {initials}
              </Text>
            )}
          </View>
          {showAvatarBadge && (
            <View
              testID="account-menu-notif-badge"
              style={[
                styles.avatarNotifBadge,
                {
                  backgroundColor: hasSetupAlerts ? colors.amber : colors.accent,
                  borderColor: colors.background,
                },
              ]}
            >
              <Text style={styles.avatarNotifBadgeText}>{badgeLabel}</Text>
            </View>
          )}
        </View>
        {isWideWeb && (
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[styles.handleText, { color: colors.textPrimary }]}
          >
            {displayName}
          </Text>
        )}
        <ChevronDown size={14} color={colors.textSecondary} aria-hidden={true} />
      </TouchableOpacity>

      {isMenuMounted && (
        <Modal
          visible={isMenuMounted}
          transparent
          animationType="none"
          onRequestClose={() => closeMenu()}
        >
          <Pressable
            style={styles.backdrop}
            onPress={() => closeMenu()}
          >
            <Animated.View
              style={[
                styles.dropdownMenu,
                SHADOWS.floating,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  top: anchorRect ? anchorRect.y + anchorRect.height + 8 : 64,
                  right: 16,
                  opacity: menuOpacity,
                  transform: [
                    { translateY: menuTranslateY },
                    { scale: menuScale },
                  ],
                },
                Platform.OS === 'web' && anchorRect
                  ? ({
                      right: Math.max(
                        16,
                        (typeof window !== 'undefined' ? window.innerWidth : 1200) -
                          (anchorRect.x + anchorRect.width)
                      ),
                    } as any)
                  : null,
              ]}
            >
              <View
                style={[
                  styles.menuHeader,
                  { borderBottomColor: colors.borderSubtle },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.menuUserName, { color: colors.textPrimary }]}
                >
                  {displayName}
                </Text>
                {user.email ? (
                  <Text
                    numberOfLines={1}
                    style={[styles.menuUserEmail, { color: colors.textTertiary }]}
                  >
                    {user.email}
                  </Text>
                ) : null}
              </View>

              {embedNotifications && (
                <TouchableOpacity
                  testID="account-menu-notifications"
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    closeMenuImmediately(() => {
                      setIsNotificationsOpen(true);
                    });
                  }}
                  style={styles.menuItem}
                  accessibilityRole="menuitem"
                >
                  <Bell
                    size={15}
                    color={hasSetupAlerts ? colors.amber : colors.accent}
                    aria-hidden={true}
                  />
                  <Text style={[styles.menuItemText, { color: colors.textPrimary, flex: 1 }]}>
                    {t('notificationsTitle')}
                  </Text>
                  {unreadCount > 0 && (
                    <View
                      style={[
                        styles.menuCountBadge,
                        {
                          backgroundColor: hasSetupAlerts ? colors.amber : colors.accent,
                        },
                      ]}
                    >
                      <Text style={styles.menuCountBadgeText}>{badgeLabel}</Text>
                    </View>
                  )}
                </TouchableOpacity>
              )}

              {onNavigateToProfile && (
                <TouchableOpacity
                  testID="account-menu-profile"
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    closeMenu(onNavigateToProfile);
                  }}
                  style={styles.menuItem}
                  accessibilityRole="menuitem"
                >
                  <User size={15} color={colors.accent} aria-hidden={true} />
                  <Text style={[styles.menuItemText, { color: colors.textPrimary }]}>
                    {t('profileNav')}
                  </Text>
                </TouchableOpacity>
              )}

              {onNavigateToHome && (
                <TouchableOpacity
                  testID="account-menu-bills"
                  activeOpacity={0.8}
                  onPress={() => {
                    lightImpact();
                    closeMenu(onNavigateToHome);
                  }}
                  style={styles.menuItem}
                  accessibilityRole="menuitem"
                >
                  <LayoutDashboard size={15} color={colors.textSecondary} aria-hidden={true} />
                  <Text style={[styles.menuItemText, { color: colors.textPrimary }]}>
                    {t('myBillsNav')}
                  </Text>
                </TouchableOpacity>
              )}

              <TouchableOpacity
                testID="account-menu-logout"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  closeMenu(async () => {
                    try { await logout(); } catch { showAppAlert(t('appName'), t('logOutFailed')); }
                  });
                }}
                style={[
                  styles.menuItem,
                  styles.logoutItem,
                  { borderTopColor: colors.borderSubtle },
                ]}
                accessibilityRole="menuitem"
              >
                <LogOut size={15} color={colors.danger} aria-hidden={true} />
                <Text style={[styles.menuItemText, { color: colors.danger }]}>
                  {t('signOutNav')}
                </Text>
              </TouchableOpacity>
            </Animated.View>
          </Pressable>
        </Modal>
      )}

      {embedNotifications && (
        <NotificationsModal
          visible={isNotificationsOpen}
          onClose={() => setIsNotificationsOpen(false)}
          onNavigateToIban={onNavigateToIban || onNavigateToProfile}
          onNavigateToProfile={onNavigateToProfile}
          onNavigateToBill={onNavigateToBill}
        />
      )}
    </>
  );
};

const styles = StyleSheet.create({
  triggerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: 8,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
    overflow: 'visible',
  },
  avatarWrapper: {
    position: 'relative',
    overflow: 'visible',
  },
  avatarCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 26,
    height: 26,
    borderRadius: 13,
  },
  avatarNotifBadge: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 17,
    height: 17,
    borderRadius: 8.5,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
    elevation: 2,
  },
  avatarNotifBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '900',
    lineHeight: 11,
  },
  avatarInitials: {
    fontSize: 10,
    fontWeight: '800',
  },
  menuCountBadge: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuCountBadgeText: {
    color: '#FFFFFF',
    fontSize: 10.5,
    fontWeight: '800',
  },
  handleText: {
    fontSize: 12.5,
    fontWeight: '700',
    maxWidth: 110,
    ...(Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as any) : {}),
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  dropdownMenu: {
    position: 'absolute',
    minWidth: 196,
    maxWidth: 240,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    overflow: 'hidden',
  },
  menuHeader: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  menuUserName: {
    fontSize: 13,
    fontWeight: '700',
  },
  menuUserEmail: {
    fontSize: 11,
    marginTop: 2,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
  },
  menuItemText: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  logoutItem: {
    borderTopWidth: 1,
  },
});

import React, { useRef, useState } from 'react';
import {
  Image,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { ChevronDown, LayoutDashboard, LogOut, User } from 'lucide-react-native';
import { useAuthStore } from '../../store/useAuthStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { useHaptics } from '../../hooks/useHaptics';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { RADIUS, SHADOWS, SPACING } from '../../config/theme';

interface AuthenticatedAccountMenuProps {
  onNavigateToProfile?: () => void;
  onNavigateToHome?: () => void;
}

export const AuthenticatedAccountMenu: React.FC<AuthenticatedAccountMenuProps> = ({
  onNavigateToProfile,
  onNavigateToHome,
}) => {
  const { isAuthenticated, user, logout } = useAuthStore();
  const { colors } = useThemeStore();
  const { t } = useLanguageStore();
  const { lightImpact } = useHaptics();
  const { isWideWeb } = useResponsiveLayout();

  const [isOpen, setIsOpen] = useState(false);
  const [anchorRect, setAnchorRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const triggerRef = useRef<any>(null);

  if (!isAuthenticated || !user) {
    return null;
  }

  const displayName =
    user.fullName?.trim() ||
    user.email?.split('@')[0]?.trim() ||
    t('profileNav', 'Profile');
  const initials = displayName.slice(0, 2).toUpperCase();

  const openMenu = () => {
    lightImpact();
    if (isOpen) {
      setIsOpen(false);
      return;
    }
    if (triggerRef.current?.measureInWindow) {
      triggerRef.current.measureInWindow(
        (x: number, y: number, width: number, height: number) => {
          setAnchorRect({ x, y, width, height });
          setIsOpen(true);
        }
      );
    } else {
      setIsOpen(true);
    }
  };

  return (
    <>
      <TouchableOpacity
        ref={triggerRef}
        testID="header-account-menu-btn"
        activeOpacity={0.82}
        onPress={openMenu}
        accessibilityRole="button"
        accessibilityLabel={displayName}
        style={[
          styles.triggerPill,
          {
            backgroundColor: colors.glass,
            borderColor: isOpen ? colors.accent : colors.border,
          },
        ]}
      >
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

      <Modal
        visible={isOpen}
        transparent
        animationType="none"
        onRequestClose={() => setIsOpen(false)}
      >
        <Pressable
          style={styles.backdrop}
          onPress={() => setIsOpen(false)}
        >
          <View
            style={[
              styles.dropdownMenu,
              SHADOWS.floating,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                top: anchorRect ? anchorRect.y + anchorRect.height + 8 : 64,
                right: 16,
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

            {onNavigateToProfile && (
              <TouchableOpacity
                testID="account-menu-profile"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setIsOpen(false);
                  onNavigateToProfile();
                }}
                style={styles.menuItem}
                accessibilityRole="menuitem"
              >
                <User size={15} color={colors.accent} aria-hidden={true} />
                <Text style={[styles.menuItemText, { color: colors.textPrimary }]}>
                  {t('profileNav', 'Profile')}
                </Text>
              </TouchableOpacity>
            )}

            {onNavigateToHome && (
              <TouchableOpacity
                testID="account-menu-bills"
                activeOpacity={0.8}
                onPress={() => {
                  lightImpact();
                  setIsOpen(false);
                  onNavigateToHome();
                }}
                style={styles.menuItem}
                accessibilityRole="menuitem"
              >
                <LayoutDashboard size={15} color={colors.textSecondary} aria-hidden={true} />
                <Text style={[styles.menuItemText, { color: colors.textPrimary }]}>
                  {t('myBillsNav', 'My Bills')}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              testID="account-menu-logout"
              activeOpacity={0.8}
              onPress={() => {
                lightImpact();
                setIsOpen(false);
                void logout();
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
                {t('signOutNav', 'Sign Out')}
              </Text>
            </TouchableOpacity>
          </View>
        </Pressable>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  triggerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 8,
    borderRadius: RADIUS.full,
    borderWidth: 1,
    flexShrink: 0,
  },
  avatarCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImage: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  avatarInitials: {
    fontSize: 10,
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

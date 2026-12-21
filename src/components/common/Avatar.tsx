import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Image } from 'react-native';
import { Check, Clock } from 'lucide-react-native';
import { useThemeStore } from '../../store/useThemeStore';
import { useLanguageStore } from '../../store/useLanguageStore';
import { toLocaleInitials } from '../../utils/localeText';
import { isTransientAvatarUri } from '../../utils/avatarUtils';
import { ParticipantPaymentStatus } from '../../types/bill';

interface AvatarProps {
  name?: string | null;
  avatarUrl?: string;
  size?: number;
  status?: ParticipantPaymentStatus;
  isSelected?: boolean;
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  avatarUrl,
  size = 44,
  status,
  isSelected = false,
}) => {
  const { colors } = useThemeStore();
  const { language } = useLanguageStore();
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const showImage = Boolean(avatarUrl && !imageFailed && !isTransientAvatarUri(avatarUrl));
  const initials = toLocaleInitials(name, language);

  const badgeSize = Math.max(Math.round(size * 0.4), 16);

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      <View
        style={[
          styles.circle,
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: colors.surfaceMuted,
            borderColor: isSelected ? colors.accent : colors.border,
            borderWidth: isSelected ? 2 : 1,
          },
        ]}
      >
        {showImage ? (
          <Image
            key={avatarUrl}
            source={{ uri: avatarUrl }}
            onError={() => setImageFailed(true)}
            style={{ width: size, height: size, borderRadius: size / 2 }}
          />
        ) : (
          <Text
            style={[
              styles.initials,
              {
                color: isSelected ? colors.accent : colors.textPrimary,
                fontSize: size * 0.36,
              },
            ]}
          >
            {initials}
          </Text>
        )}
      </View>

      {status && (
        <View
          style={[
            styles.statusBadge,
            {
              width: badgeSize,
              height: badgeSize,
              borderRadius: badgeSize / 2,
              backgroundColor: status === 'paid' ? colors.accent : colors.amber,
              borderColor: colors.surface,
            },
          ]}
        >
          {status === 'paid' ? (
            <Check size={badgeSize * 0.65} color="#FFFFFF" strokeWidth={3} />
          ) : (
            <Clock size={badgeSize * 0.65} color="#FFFFFF" strokeWidth={2.5} />
          )}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initials: {
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  statusBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

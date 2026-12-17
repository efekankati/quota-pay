import React from 'react';
import { EffectiveThemePalette } from '../../config/theme';
import { QuotaLogo } from './QuotaLogo';

interface QuotaBrandIconProps {
  size?: number;
  palette?: EffectiveThemePalette;
  color?: string;
  strokeWidth?: number;
}

/**
 * Canonical QuotaPay Brand Icon.
 * Delegates to <QuotaLogo /> using the real palette-tinted Q emblem.
 */
export const QuotaBrandIcon: React.FC<QuotaBrandIconProps> = ({
  size = 24,
  palette,
  color,
  strokeWidth = 3,
}) => {
  return (
    <QuotaLogo
      size={size}
      palette={palette}
      color={color}
      strokeWidth={strokeWidth}
    />
  );
};

import React from 'react';
import { QuotaLogo } from './QuotaLogo';

interface QuotaBrandIconProps {
  size?: number;
  color?: string;
  cutColor?: string;
  strokeWidth?: number;
}

/**
 * Backward-compatible alias for the canonical <QuotaLogo /> component.
 */
export const QuotaBrandIcon: React.FC<QuotaBrandIconProps> = ({
  size = 24,
  color,
  cutColor = '#FF5A1F',
  strokeWidth = 2.2,
}) => {
  return (
    <QuotaLogo
      size={size}
      color={color}
      cutColor={cutColor}
      strokeWidth={strokeWidth}
    />
  );
};

import React from 'react';
import { QuotaLogo } from './QuotaLogo';

interface QuotaBrandIconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

/**
 * Backward-compatible alias for the canonical <QuotaLogo /> component.
 */
export const QuotaBrandIcon: React.FC<QuotaBrandIconProps> = ({
  size = 24,
  color,
  strokeWidth = 3,
}) => {
  return (
    <QuotaLogo
      size={size}
      color={color}
      strokeWidth={strokeWidth}
    />
  );
};

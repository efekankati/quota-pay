import React from 'react';
import Svg, { Circle, Path } from 'react-native-svg';
import { QuotaLogo } from './QuotaLogo';

interface QuotaBrandIconProps {
  size?: number;
  color?: string;
  strokeWidth?: number;
}

/**
 * Canonical QuotaPay Brand Icon.
 * When `color` is provided, renders a crisp hue-tinted vector "Q" mark;
 * otherwise delegates to <QuotaLogo />.
 */
export const QuotaBrandIcon: React.FC<QuotaBrandIconProps> = ({
  size = 24,
  color,
  strokeWidth = 3,
}) => {
  if (color) {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle
          cx="11.5"
          cy="11.5"
          r="7.25"
          stroke={color}
          strokeWidth={strokeWidth}
        />
        <Path
          d="M14.5 14.5L20.5 20.5"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      </Svg>
    );
  }

  return (
    <QuotaLogo
      size={size}
      color={color}
      strokeWidth={strokeWidth}
    />
  );
};

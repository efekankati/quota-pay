import React from 'react';
import Svg, { Path } from 'react-native-svg';

interface QuotaBrandIconProps {
  size?: number;
  color?: string;
  cutColor?: string;
  strokeWidth?: number;
}

/**
 * Canonical QuotaPay Brand Icon (quotapay.me)
 * Serrated receipt ticket with a diagonal vermilion-orange split slash.
 */
export const QuotaBrandIcon: React.FC<QuotaBrandIconProps> = ({
  size = 24,
  color = '#0F1115',
  cutColor = '#FF5A1F',
  strokeWidth = 2.2,
}) => {
  const height = Math.round(size * 1.1);
  return (
    <Svg width={size} height={height} viewBox="0 0 20 22" fill="none">
      <Path
        d="M3 1.5C3 0.67 3.67 0 4.5 0H15.5C16.33 0 17 0.67 17 1.5V19.6L14.5 18L12 19.6L10 18.2L8 19.6L5.5 18L3 19.6V1.5Z"
        fill={color}
        opacity={0.95}
      />
      <Path
        d="M4.2 14.8L15.8 5.2"
        stroke={cutColor}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
    </Svg>
  );
};

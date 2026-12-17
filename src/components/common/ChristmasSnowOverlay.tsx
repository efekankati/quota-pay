import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Dimensions,
  Easing,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { useThemeStore } from '../../store/useThemeStore';

interface FlakeSpec {
  id: number;
  xRatio: number;
  size: number;
  opacity: number;
  duration: number;
  delay: number;
  drift: number;
  isGold: boolean;
}

const NATIVE_FLAKES: FlakeSpec[] = Array.from({ length: 20 }, (_, i) => ({
  id: i,
  xRatio: ((i * 37 + 13) % 97) / 100,
  size: 3 + (i % 3) * 1.1,
  opacity: 0.18 + ((i * 7) % 20) / 100,
  duration: 9500 + (i % 5) * 2200,
  delay: (i * 530) % 7000,
  drift: (i % 2 === 0 ? 1 : -1) * (8 + (i % 4) * 4),
  isGold: i % 9 === 0,
}));

const NativeSnowflake: React.FC<{
  spec: FlakeSpec;
  screenWidth: number;
  screenHeight: number;
  isDark: boolean;
}> = ({ spec, screenWidth, screenHeight, isDark }) => {
  const fall = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.delay(spec.delay),
        Animated.timing(fall, {
          toValue: 1,
          duration: spec.duration,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
      fall.stopAnimation();
    };
  }, [fall, spec.delay, spec.duration]);

  const translateY = fall.interpolate({
    inputRange: [0, 1],
    outputRange: [-12, screenHeight + 12],
  });

  const translateX = fall.interpolate({
    inputRange: [0, 0.5, 1],
    outputRange: [0, spec.drift, 0],
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: spec.xRatio * screenWidth,
        top: 0,
        width: spec.size,
        height: spec.size,
        borderRadius: 999,
        backgroundColor: spec.isGold
          ? isDark
            ? '#E8C574'
            : '#C69A3D'
          : isDark
          ? '#FFFFFF'
          : spec.id % 2 === 0
          ? '#7DA3BC'
          : '#9AB9CE',
        opacity: spec.isGold
          ? isDark
            ? 0.15
            : 0.24
          : isDark
          ? spec.opacity
          : Math.min(0.52, spec.opacity + 0.14),
        transform: [{ translateY }, { translateX }],
      }}
    />
  );
};

export const ChristmasSnowOverlay: React.FC = () => {
  const isChristmasActive = useThemeStore((s) => s.isChristmasActive);
  const isDark = useThemeStore((s) => s.isDark);
  const [reduceMotion, setReduceMotion] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      setReduceMotion(mq.matches);
      const onChange = (e: MediaQueryListEvent) => setReduceMotion(e.matches);
      mq.addEventListener?.('change', onChange);
      return () => mq.removeEventListener?.('change', onChange);
    }
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web' || !isChristmasActive || reduceMotion) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const flakes = Array.from({ length: 32 }, (_, i) => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.2 + Math.random() * 2.0,
      vy: 0.25 + Math.random() * 0.5,
      phase: Math.random() * Math.PI * 2,
      swayAmp: 0.22 + Math.random() * 0.35,
      alpha: isDark ? 0.14 + Math.random() * 0.28 : 0.26 + Math.random() * 0.26,
      isGold: i % 11 === 0,
      isIceAlt: i % 2 === 0,
    }));

    let rafId = 0;
    let paused = document.hidden;

    const tick = () => {
      if (!paused) {
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < flakes.length; i++) {
          const f = flakes[i];
          f.y += f.vy;
          f.phase += 0.014;
          f.x += Math.sin(f.phase) * f.swayAmp;

          if (f.y > height + 6) {
            f.y = -6;
            f.x = Math.random() * width;
          }
          if (f.x < -6) f.x = width + 6;
          if (f.x > width + 6) f.x = -6;

          ctx.beginPath();
          ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
          if (f.isGold) {
            ctx.fillStyle = isDark
              ? 'rgba(232, 197, 116, 0.15)'
              : 'rgba(198, 154, 61, 0.24)';
          } else if (isDark) {
            ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha.toFixed(2)})`;
          } else {
            ctx.fillStyle = f.isIceAlt
              ? `rgba(125, 163, 188, ${f.alpha.toFixed(2)})`
              : `rgba(154, 185, 206, ${f.alpha.toFixed(2)})`;
          }
          ctx.fill();
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      paused = document.hidden;
    };

    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);
    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isChristmasActive, isDark, reduceMotion]);

  const { width: screenWidth, height: screenHeight } = useMemo(
    () => Dimensions.get('window'),
    []
  );

  if (!isChristmasActive || reduceMotion) {
    return null;
  }

  if (Platform.OS === 'web') {
    return (
      <View
        pointerEvents="none"
        style={styles.webOverlay}
        aria-hidden={true}
      >
        <canvas
          ref={canvasRef as any}
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            pointerEvents: 'none',
          }}
        />
      </View>
    );
  }

  return (
    <View pointerEvents="none" style={styles.nativeOverlay}>
      {NATIVE_FLAKES.map((spec) => (
        <NativeSnowflake
          key={spec.id}
          spec={spec}
          screenWidth={screenWidth}
          screenHeight={screenHeight}
          isDark={isDark}
        />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  webOverlay: {
    position: 'fixed' as any,
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9990,
    pointerEvents: 'none',
  },
  nativeOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9990,
    overflow: 'hidden',
  },
});

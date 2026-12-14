import React, { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withRepeat,
  withSequence,
  withSpring,
  cancelAnimation,
  useReducedMotion,
  ReduceMotion,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { EASE_OUT, EASE_IN_OUT, SPRING_SETTLE } from '../theme/tokens';

const ORB_SIZE = 148;
const STAGE_SIZE = 228;
const BAR_WEIGHTS = [0.55, 0.85, 1.0, 0.78, 0.48];

function WaveformBar({ index, levelSv, active, color, reducedMotion }) {
  const weight = BAR_WEIGHTS[index] || 0.7;

  const barStyle = useAnimatedStyle(() => {
    const lvl = levelSv.get();
    const targetScale = active
      ? Math.max(0.28, Math.min(1, 0.26 + lvl * weight * 0.82))
      : 0.28;
    return {
      transform: [{ scaleY: reducedMotion ? (active ? 0.65 : 0.28) : targetScale }],
      opacity: active ? 0.95 : 0.35,
    };
  }, [active, reducedMotion, weight]);

  return (
    <Animated.View
      style={[
        styles.waveBar,
        { backgroundColor: color },
        barStyle,
      ]}
    />
  );
}

export default function VoiceOrb({
  state = 'idle',
  metering = 0,
  onPress,
  onCancel,
  isUsingGemma = false,
  theme,
}) {
  const reducedMotion = useReducedMotion();

  const pressScale = useSharedValue(1);
  const outerRingScale = useSharedValue(1);
  const outerRingOpacity = useSharedValue(0.14);
  const midRingScale = useSharedValue(1);
  const midRingOpacity = useSharedValue(0.2);
  const corePulseScale = useSharedValue(1);
  const meterLevel = useSharedValue(0.15);

  // React to live audio metering when listening
  useEffect(() => {
    const clamped = Math.max(0, Math.min(1, Number(metering) || 0));
    if (state === 'listening') {
      meterLevel.set(
        withTiming(Math.max(0.18, clamped), {
          duration: 110,
          easing: EASE_OUT,
          reduceMotion: ReduceMotion.System,
        })
      );
      if (!reducedMotion) {
        outerRingScale.set(
          withTiming(1.12 + clamped * 0.34, {
            duration: 120,
            easing: EASE_OUT,
          })
        );
        outerRingOpacity.set(
          withTiming(0.14 + clamped * 0.24, {
            duration: 120,
            easing: EASE_OUT,
          })
        );
        midRingScale.set(
          withTiming(1.04 + clamped * 0.2, {
            duration: 110,
            easing: EASE_OUT,
          })
        );
        midRingOpacity.set(
          withTiming(0.24 + clamped * 0.28, {
            duration: 110,
            easing: EASE_OUT,
          })
        );
      }
    }
  }, [metering, state, reducedMotion, meterLevel, outerRingScale, outerRingOpacity, midRingScale, midRingOpacity]);

  // State-driven loops & transitions
  useEffect(() => {
    cancelAnimation(outerRingScale);
    cancelAnimation(outerRingOpacity);
    cancelAnimation(midRingScale);
    cancelAnimation(midRingOpacity);
    cancelAnimation(corePulseScale);

    if (state === 'idle') {
      meterLevel.set(withTiming(0.15, { duration: 180, easing: EASE_OUT }));
      corePulseScale.set(withTiming(1, { duration: 220, easing: EASE_OUT }));

      if (reducedMotion) {
        outerRingScale.set(1.06);
        outerRingOpacity.set(0.12);
        midRingScale.set(1.02);
        midRingOpacity.set(0.16);
      } else {
        outerRingScale.set(
          withRepeat(
            withSequence(
              withTiming(1.13, { duration: 2200, easing: EASE_IN_OUT }),
              withTiming(1.02, { duration: 2200, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
        outerRingOpacity.set(
          withRepeat(
            withSequence(
              withTiming(0.16, { duration: 2200, easing: EASE_IN_OUT }),
              withTiming(0.06, { duration: 2200, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
        midRingScale.set(
          withRepeat(
            withSequence(
              withTiming(1.06, { duration: 2200, easing: EASE_IN_OUT }),
              withTiming(1.0, { duration: 2200, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
        midRingOpacity.set(
          withRepeat(
            withSequence(
              withTiming(0.22, { duration: 2200, easing: EASE_IN_OUT }),
              withTiming(0.1, { duration: 2200, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
      }
      return;
    }

    if (state === 'listening') {
      corePulseScale.set(withTiming(1.02, { duration: 180, easing: EASE_OUT }));
      if (reducedMotion) {
        outerRingScale.set(1.16);
        outerRingOpacity.set(0.22);
        midRingScale.set(1.08);
        midRingOpacity.set(0.32);
      }
      return;
    }

    if (state === 'thinking') {
      meterLevel.set(withTiming(0.2, { duration: 160, easing: EASE_OUT }));
      if (reducedMotion) {
        outerRingScale.set(1.1);
        outerRingOpacity.set(0.24);
        midRingScale.set(1.05);
        midRingOpacity.set(0.28);
        corePulseScale.set(1);
      } else {
        outerRingScale.set(
          withRepeat(
            withSequence(
              withTiming(1.22, { duration: 750, easing: EASE_IN_OUT }),
              withTiming(1.05, { duration: 750, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
        outerRingOpacity.set(
          withRepeat(
            withSequence(
              withTiming(0.28, { duration: 750, easing: EASE_IN_OUT }),
              withTiming(0.08, { duration: 750, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
        midRingScale.set(
          withRepeat(
            withSequence(
              withTiming(1.04, { duration: 750, easing: EASE_IN_OUT }),
              withTiming(1.14, { duration: 750, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
        midRingOpacity.set(
          withRepeat(
            withSequence(
              withTiming(0.14, { duration: 750, easing: EASE_IN_OUT }),
              withTiming(0.32, { duration: 750, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
        corePulseScale.set(
          withRepeat(
            withSequence(
              withTiming(0.97, { duration: 750, easing: EASE_IN_OUT }),
              withTiming(1.01, { duration: 750, easing: EASE_IN_OUT })
            ),
            -1,
            false
          )
        );
      }
      return;
    }

    if (state === 'success') {
      outerRingScale.set(withTiming(1.18, { duration: 260, easing: EASE_OUT }));
      outerRingOpacity.set(withTiming(0.24, { duration: 260, easing: EASE_OUT }));
      midRingScale.set(withTiming(1.08, { duration: 240, easing: EASE_OUT }));
      midRingOpacity.set(withTiming(0.3, { duration: 240, easing: EASE_OUT }));
      if (!reducedMotion) {
        corePulseScale.set(0.95);
        corePulseScale.set(withSpring(1, SPRING_SETTLE));
      } else {
        corePulseScale.set(1);
      }
    }
  }, [
    state,
    reducedMotion,
    outerRingScale,
    outerRingOpacity,
    midRingScale,
    midRingOpacity,
    corePulseScale,
    meterLevel,
  ]);

  const outerRingStyle = useAnimatedStyle(() => ({
    transform: [{ scale: outerRingScale.get() }],
    opacity: outerRingOpacity.get(),
  }));

  const midRingStyle = useAnimatedStyle(() => ({
    transform: [{ scale: midRingScale.get() }],
    opacity: midRingOpacity.get(),
  }));

  const coreStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.get() * corePulseScale.get() }],
  }));

  const handlePressIn = () => {
    if (reducedMotion) return;
    pressScale.set(withTiming(0.97, { duration: 110, easing: EASE_OUT }));
  };

  const handlePressOut = () => {
    if (reducedMotion) return;
    pressScale.set(withTiming(1, { duration: 140, easing: EASE_OUT }));
  };

  const haloColor =
    state === 'thinking'
      ? theme.orbThinking
      : state === 'listening' || state === 'success'
      ? theme.orbListening
      : theme.orbHalo;

  const coreBg =
    state === 'listening' || state === 'success'
      ? theme.accent
      : state === 'thinking'
      ? theme.amber
      : theme.orbCore;

  const coreIconColor =
    state === 'listening' || state === 'success'
      ? theme.accentInk
      : state === 'thinking'
      ? '#FFFFFF'
      : theme.orbCoreInk;

  const statusLabel =
    state === 'listening'
      ? 'Listening… tap to send'
      : state === 'thinking'
      ? isUsingGemma
        ? 'Waking Gemma…'
        : 'Processing locally…'
      : state === 'success'
      ? 'Ready'
      : 'Tap to speak';

  const accessibilityLabel =
    state === 'listening'
      ? 'Stop listening and send voice command'
      : state === 'thinking'
      ? 'Processing voice command'
      : 'Start speaking a command to Cadence';

  return (
    <View style={styles.wrapper}>
      <View style={styles.stage}>
        {/* Outer concentric halo */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ringOuter,
            {
              borderColor: haloColor,
              backgroundColor: haloColor,
            },
            outerRingStyle,
          ]}
        />

        {/* Middle sculptural halo */}
        <Animated.View
          pointerEvents="none"
          style={[
            styles.ringMid,
            {
              borderColor: haloColor,
              backgroundColor: haloColor,
            },
            midRingStyle,
          ]}
        />

        {/* Interactive Core Orb (148x148 touch target) */}
        <Pressable
          onPress={onPress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          disabled={state === 'thinking'}
          hitSlop={12}
          pressRetentionOffset={24}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          accessibilityState={{ busy: state === 'thinking' }}
          style={styles.orbTouch}
        >
          <Animated.View
            style={[
              styles.orbCore,
              {
                backgroundColor: coreBg,
                borderColor:
                  state === 'idle'
                    ? theme.mode === 'dark'
                      ? 'rgba(255,255,255,0.16)'
                      : 'rgba(255,255,255,0.18)'
                    : 'rgba(255,255,255,0.28)',
              },
              coreStyle,
            ]}
          >
            {state === 'listening' ? (
              <View style={styles.waveformRow}>
                {BAR_WEIGHTS.map((_, idx) => (
                  <WaveformBar
                    key={idx}
                    index={idx}
                    levelSv={meterLevel}
                    active={state === 'listening'}
                    color={coreIconColor}
                    reducedMotion={reducedMotion}
                  />
                ))}
              </View>
            ) : state === 'thinking' ? (
              <Ionicons name="sparkles" size={38} color={coreIconColor} />
            ) : state === 'success' ? (
              <Ionicons name="checkmark" size={44} color={coreIconColor} />
            ) : (
              <Ionicons name="mic" size={40} color={coreIconColor} />
            )}
          </Animated.View>
        </Pressable>
      </View>

      <Text
        style={[
          styles.statusText,
          {
            color:
              state === 'listening'
                ? theme.accent
                : state === 'thinking'
                ? theme.amber
                : theme.inkSecondary,
          },
        ]}
      >
        {statusLabel}
      </Text>

      {state === 'listening' && typeof onCancel === 'function' ? (
        <Pressable
          onPress={onCancel}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Cancel voice recording"
          style={({ pressed }) => [
            styles.cancelPill,
            {
              backgroundColor: theme.surfaceAlt,
              borderColor: theme.border,
              transform: [{ scale: pressed ? 0.97 : 1 }],
            },
          ]}
        >
          <Ionicons name="close" size={16} color={theme.inkSecondary} />
          <Text style={[styles.cancelText, { color: theme.inkSecondary }]}>
            Cancel
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  stage: {
    width: STAGE_SIZE,
    height: STAGE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringOuter: {
    position: 'absolute',
    width: ORB_SIZE + 44,
    height: ORB_SIZE + 44,
    borderRadius: (ORB_SIZE + 44) / 2,
    borderWidth: 1,
  },
  ringMid: {
    position: 'absolute',
    width: ORB_SIZE + 20,
    height: ORB_SIZE + 20,
    borderRadius: (ORB_SIZE + 20) / 2,
    borderWidth: 1,
  },
  orbTouch: {
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: ORB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  orbCore: {
    width: ORB_SIZE,
    height: ORB_SIZE,
    borderRadius: ORB_SIZE / 2,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveformRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
  },
  waveBar: {
    width: 5,
    height: 42,
    borderRadius: 3,
  },
  statusText: {
    marginTop: 8,
    fontSize: 15,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  cancelPill: {
    marginTop: 12,
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cancelText: {
    fontSize: 14,
    fontWeight: '600',
  },
});

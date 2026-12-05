// Эффект «Glass» из Figma (карточки, круглые кнопки, микрофон): на iOS 26 — родное жидкое стекло
// (UIGlassEffect через expo-glass-effect), на старых iOS — полупрозрачная заливка с бликом по краю.
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';

const LIQUID = isLiquidGlassAvailable();

type Props = {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** заливка из макета поверх стекла (rgba) */
  tint?: string;
  /** круг/таблетка или карточка — нужен для формы стекла */
  radius: number;
  /** стекло реагирует на касание (кнопки) */
  interactive?: boolean;
};

export function Glass({ children, style, tint, radius, interactive }: Props) {
  if (LIQUID) {
    return (
      <GlassView
        glassEffectStyle="regular"
        colorScheme="dark"
        tintColor={tint}
        isInteractive={interactive}
        style={[{ borderRadius: radius, overflow: 'hidden' }, style]}
      >
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[{ borderRadius: radius, backgroundColor: tint }, s.fallback, style]}>
      {children}
    </View>
  );
}

const s = StyleSheet.create({
  // свет в макете падает слева сверху (−45°): светлее верх и левый край
  fallback: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.08)',
    borderTopColor: 'rgba(255,255,255,0.22)',
    borderLeftColor: 'rgba(255,255,255,0.16)',
  },
});

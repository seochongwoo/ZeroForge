import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useColors } from '@/lib/theme';

/**
 * 고를 수 있는 색. 여덟 갈래 × 짙은·가운데·옅은 세 줄. 채도를 낮춰 종이·잉크 바탕과 어울리게 했다.
 * 이름을 붙이지 않는다: "기쁨=노랑" 같은 뜻은 내가 정한다 (P2). 화면에서도 색 이름을 보이지 않는다.
 * 순서를 바꾸거나 색을 빼도 옛 기록의 색은 서버에 #RRGGBB로 그대로 남는다.
 */
export const PALETTE: string[][] = [
  ['#8C2F2B', '#9A5420', '#8F7420', '#3F6B3A', '#2D6B6A', '#2F4E7A', '#5B3F78', '#3B3833'],
  ['#C8574F', '#D98A45', '#D6B84A', '#74A06A', '#5AA3A0', '#5F86BF', '#8E70B5', '#7A746B'],
  ['#EDB1A9', '#F2C79E', '#F1E0A0', '#B9D6AE', '#A9D6D2', '#AFC6E6', '#CDBDE3', '#C9C3B8'],
];

/** 색 하나. 옅은 색도 바탕에서 보이게 가는 테두리를 두른다. 불씨색처럼 글이나 선에는 쓰지 않고, 이 동그라미로만 보인다 */
export function ColorDot({ color, size = 8, style }: { color: string; size?: number; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <View
      accessibilityLabel="고른 색"
      style={[
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color, borderColor: c.rule },
        styles.dotEdge,
        style,
      ]}
    />
  );
}

/** 입력칸 옆 작은 동그라미. 비어 있으면 아직 고르지 않은 것 */
export function ColorButton({ color, open, onPress }: { color: string | null; open: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="색 고르기"
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      hitSlop={10}
      style={({ pressed }) => [
        styles.button,
        { borderColor: open ? c.ink : c.muted, opacity: pressed ? 0.6 : 1 },
        color ? { backgroundColor: color, borderColor: open ? c.ink : c.rule } : null,
      ]}
    />
  );
}

/** 펼친 팔레트. 고르면 접힌다. 고른 색을 다시 누르면 비운다 */
export function ColorPicker({ value, onChange }: { value: string | null; onChange: (color: string | null) => void }) {
  const c = useColors();
  return (
    <View style={styles.picker} accessibilityLabel="색">
      {PALETTE.map((row, i) => (
        <View key={i} style={styles.pickerRow}>
          {row.map((color) => {
            const selected = color === value;
            return (
              <Pressable
                key={color}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={selected ? '고른 색 비우기' : '이 색 고르기'}
                onPress={() => onChange(selected ? null : color)}
                hitSlop={2}
                style={({ pressed }) => [
                  styles.swatch,
                  { borderColor: selected ? c.ink : 'transparent', opacity: pressed ? 0.7 : 1 },
                ]}>
                <ColorDot color={color} size={24} />
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  dotEdge: { borderWidth: StyleSheet.hairlineWidth },
  button: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5 },
  // 동그라미 테두리(4)만큼 당겨, 색이 입력칸·버튼 가장자리와 줄을 맞추게
  picker: { gap: 6, paddingTop: 10, marginLeft: -4 },
  pickerRow: { flexDirection: 'row', gap: 6 },
  swatch: { width: 32, height: 32, borderRadius: 16, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
});

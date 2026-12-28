import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useColors } from '@/lib/theme';

type Place = 'write' | 'past';

/** 두 자리를 오가는 작은 글자: 쓰는 곳과 돌아보는 곳 (UI_CONCEPT §3-3). 새 기록 표시나 개수는 두지 않는다 (P4) */
export function TopBar({ current }: { current: Place }) {
  const c = useColors();

  const place = (key: Place, label: string, go: () => void) => (
    <Pressable
      accessibilityRole="link"
      accessibilityState={{ selected: current === key }}
      onPress={() => current !== key && go()}
      hitSlop={12}>
      <Text style={[styles.link, current === key ? [styles.current, { color: c.ink }] : { color: c.muted }]}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <View style={styles.bar}>
      <View style={styles.places}>
        {place('write', '쓰기', () => router.dismissTo('/'))}
        {place('past', '지난 기록', () => router.push('/past'))}
      </View>
      <Pressable accessibilityRole="button" onPress={() => router.push('/settings')} hitSlop={12}>
        <Text style={[styles.link, { color: c.muted }]}>설정</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 12 },
  places: { flexDirection: 'row', gap: 24 },
  link: { fontSize: 13 },
  current: { fontWeight: '600' },
});

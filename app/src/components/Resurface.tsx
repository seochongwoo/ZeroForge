import { Pressable, StyleSheet, Text, View } from 'react-native';

import { QuotedEntry } from '@/components/EntryItem';
import type { EntryRef, Resurfaced } from '@/lib/api';
import { useColors } from '@/lib/theme';

const WHEN: Record<number, string> = { 7: '1주 전', 30: '한 달 전', 90: '석 달 전', 365: '1년 전' };

type Props = {
  item: Resurfaced;
  onContinue: (entry: EntryRef) => void;
  /** 오늘은 그만 보기 */
  onHide: () => void;
};

/**
 * 이맘때 기록 (UI_CONCEPT §4-2). 쓰는 칸 아래, 흐름 맨 앞에 하나만 조용히.
 * 질문이나 안내를 붙이지 않는다: 내 옛 말 그대로. 이어 쓰거나, 거두면 오늘은 다시 보이지 않는다.
 */
export function ResurfaceCard({ item, onContinue, onHide }: Props) {
  const c = useColors();
  return (
    // 흐름의 기록들과 구분되게, 입력칸과 같은 종이색 바탕 + 가는 테두리. 불씨색은 쓰지 않는다 (서기·열린 질문 전용, §5)
    <View style={[styles.wrap, { backgroundColor: c.surface, borderColor: c.rule }]} accessibilityLabel="이맘때 기록">
      <View style={styles.head}>
        <Text style={[styles.label, styles.when, { color: c.ink }]}>{WHEN[item.days_ago] ?? '예전'} 이맘때</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="오늘은 그만 보기" onPress={onHide} hitSlop={10}>
          <Text style={[styles.label, { color: c.muted }]}>×</Text>
        </Pressable>
      </View>
      <QuotedEntry entry={item.entry} />
      <Pressable
        accessibilityRole="button"
        accessibilityHint="이 기록에 이어서 새 기록 쓰기"
        onPress={() => onContinue(item.entry)}
        hitSlop={8}
        style={styles.continueButton}>
        <Text style={[styles.continueText, { color: c.muted }]}>이어 쓰기</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8, marginTop: 12, marginBottom: 4, padding: 14, borderWidth: 1, borderRadius: 8 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { fontSize: 13 },
  when: { fontWeight: '600' },
  continueButton: { alignSelf: 'flex-start' },
  continueText: { fontSize: 14, textDecorationLine: 'underline' },
});

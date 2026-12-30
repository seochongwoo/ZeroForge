import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import {
  attachNaming,
  detachNaming,
  getRelated,
  namingErrorMessage,
  type Entry,
  type EntryRef,
  type Naming,
  type NamingRef,
  type NewEntry,
  type Source,
} from '@/lib/api';
import { ColorDot } from '@/components/Color';
import { shortDate } from '@/components/Stream';
import { useColorOn } from '@/lib/prefs';
import type { ServerSettings } from '@/lib/settings';
import { finePointer, fonts, noOutline, useColors, useLayout } from '@/lib/theme';

/** 화면에 보이는 기록 하나: 서버에 있는 기록, 또는 아직 기기에만 있는 기록 */
export type Row = Omit<NewEntry, 'continues'> & {
  created_at?: string;
  namings?: NamingRef[];
  continues?: EntryRef[];
  continued_by?: EntryRef[];
  pending: boolean;
};

const SOURCE_LABEL: Record<Source, string> = {
  web: '웹',
  ios: 'iPhone',
  android: 'Android',
};

/** 시각은 기록을 펼쳤을 때만 (UI_CONCEPT §4-2) */
export function formatClock(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 비어 있지 않은 첫 줄 */
function firstLine(text: string): string {
  return text.trim().split('\n', 1)[0].trim();
}

type Props = {
  item: Row;
  expanded: boolean;
  onToggle: () => void;
  /** 자동완성용. 이미 있는 이름 */
  namings: Naming[];
  getSettings: () => ServerSettings | null;
  /** 이름을 붙이거나 뗀 뒤의 기록 */
  onEntryChange: (entry: Entry) => void;
  /** 새 이름이 생겼을 수 있으니 이름 목록을 다시 읽으라는 신호 */
  onNamingsChange?: () => void;
  /** 이 기록에 이어 쓰기. 쓰는 칸이 있는 화면에서만 준다 */
  onContinue?: (item: Row) => void;
};

/** 옛 기록을 그 자리에 조용히 놓는다: 날짜 + 내용, 왼쪽 가는 선 */
export function QuotedEntry({ entry }: { entry: EntryRef }) {
  const c = useColors();
  const layout = useLayout();
  const colorOn = useColorOn();
  // 색만 남긴 기록은 설정과 상관없이 색을 보인다: 그게 기록의 전부라서
  const showColor = entry.color && (colorOn || !entry.content);
  return (
    <View style={[styles.relatedItem, { borderLeftColor: c.rule }]}>
      <View style={styles.relatedHead}>
        <Text style={[styles.relatedDate, { color: c.muted }]}>{shortDate(entry.written_at)}</Text>
        {showColor && <ColorDot color={entry.color!} size={entry.content ? 8 : 16} />}
      </View>
      {!!entry.content && (
        <Text
          style={[
            layout.desktop ? styles.relatedTextDesktop : styles.relatedText,
            { color: c.ink, fontFamily: fonts.serif },
          ]}>
          {entry.content}
        </Text>
      )}
    </View>
  );
}

/** 기록 하나. 누르면 그 자리에서 펼쳐진다. 이름 칸은 "이름"을 눌렀을 때만 나온다 (UI_CONCEPT §4-3, §4-4). */
export function EntryItem({
  item,
  expanded,
  onToggle,
  namings,
  getSettings,
  onEntryChange,
  onNamingsChange,
  onContinue,
}: Props) {
  const c = useColors();
  const layout = useLayout();
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // 이름 칸은 부를 때만. 접었다 다시 펼치면 닫힌 채로 시작한다
  const [namingOpen, setNamingOpen] = useState(false);
  if (!expanded && namingOpen) setNamingOpen(false);
  const nameInputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const attached = useMemo(() => item.namings ?? [], [item.namings]);
  const continues = item.continues ?? [];
  const continuedBy = item.continued_by ?? [];
  // 이어지는 기록: 처음 펼칠 때 한 번 불러온다. 못 불러오면(오프라인, 키 없음) 조용히 아무것도 보이지 않는다
  const [related, setRelated] = useState<Entry[] | null>(null);
  // getSettings는 렌더마다 새 함수라, 불러오는 도중에 요청이 다시 나가지 않게 ref로 둔다
  const getSettingsRef = useRef(getSettings);
  useEffect(() => {
    getSettingsRef.current = getSettings;
  }, [getSettings]);
  useEffect(() => {
    if (!expanded || item.pending || related !== null) return;
    const s = getSettingsRef.current();
    if (!s) return;
    let active = true;
    getRelated(s, item.id)
      .then((items) => active && setRelated(items.map((r) => r.entry)))
      .catch(() => active && setRelated([]));
    return () => {
      active = false;
    };
  }, [expanded, item.pending, item.id, related]);

  const relatedShown = useMemo(() => {
    const linked = new Set([...(item.continues ?? []), ...(item.continued_by ?? [])].map((r) => r.id));
    return (related ?? []).filter((r) => !linked.has(r.id));
  }, [related, item.continues, item.continued_by]);

  // 이미 쓴 이름을 고를 수 있게. AI가 아니라 단순한 글자 비교다 (P2)
  const suggestions = useMemo(() => {
    const q = label.trim().toLowerCase();
    const taken = new Set(attached.map((n) => n.id));
    return namings
      .filter((n) => !taken.has(n.id) && (!q || n.label.toLowerCase().includes(q)))
      .filter((n) => n.label.toLowerCase() !== q)
      .slice(0, 5);
  }, [label, namings, attached]);

  async function run(action: (s: ServerSettings) => Promise<Entry>) {
    const s = getSettings();
    if (!s || busy) return false;
    setBusy(true);
    setMessage(null);
    try {
      onEntryChange(await action(s));
      onNamingsChange?.();
      return true;
    } catch (e) {
      setMessage(namingErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function attach(value: string) {
    const v = value.trim();
    if (!v) return;
    if (await run((s) => attachNaming(s, item.id, v))) setLabel('');
    // 고른 이름을 누르면 커서가 빠진다. 이어서 또 붙일 수 있게 되돌린다 (데스크톱만)
    if (finePointer) nameInputRef.current?.focus();
  }

  // 웹: Esc로 이름 칸 닫기
  function onNameKeyPress(e: { nativeEvent: { key: string } }) {
    if (e.nativeEvent.key === 'Escape') setNamingOpen(false);
  }

  const colorOn = useColorOn();
  const pendingMark = item.pending && (
    // ○ = 아직 기기에만 있음. 경고색 없이 조용히 (§4-2)
    <Text style={{ color: c.muted }} accessibilityLabel="아직 기기에만 있음">
      {'○ '}
    </Text>
  );

  const nameStyle = [styles.name, { color: c.ink, fontSize: layout.name, fontFamily: fonts.sans }];

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityHint={expanded ? '접기' : '펼치기'}
        onPress={onToggle}>
        {expanded && (
          <Text style={[styles.meta, { color: c.muted }]}>
            {formatClock(item.written_at)} · {SOURCE_LABEL[item.source]}
          </Text>
        )}
        {/* 이어 쓴 기록이면, 무엇에 이어서인지 조용히. 날짜만으로는 떠오르지 않아서 옛 기록의 첫 줄을 함께 둔다.
            펼치면 옛 기록 전체가 아래에 놓이므로 날짜만 남긴다 */}
        {continues.map((r) => (
          <Text key={r.id} numberOfLines={1} style={[styles.meta, { color: c.muted }]}>
            ↳ {shortDate(r.written_at)}
            {expanded ? (
              ' 기록에 이어서'
            ) : r.content ? (
              <Text style={{ fontFamily: fonts.serif }}> · {firstLine(r.content)}</Text>
            ) : (
              r.color && (
                <>
                  {' '}
                  <ColorDot color={r.color} />
                </>
              )
            )}
          </Text>
        ))}
        {item.content ? (
          <Text style={[styles.content, layout.body, { color: c.ink, fontFamily: fonts.serif }]}>
            {pendingMark}
            {/* 글과 함께 고른 색은 첫 줄 앞에 작은 점 하나로 (○와 같은 자리) */}
            {colorOn && item.color && (
              <>
                <ColorDot color={item.color} size={MARK_DOT} style={styles.inlineDot} />
                {'  '}
              </>
            )}
            {item.content}
          </Text>
        ) : (
          // 색만 남긴 기록: 글 한 줄 높이에 색 하나
          <View style={[styles.colorOnly, { height: layout.body.lineHeight }]}>
            {item.pending && <Text style={[layout.body, { color: c.muted }]}>{'○ '}</Text>}
            {item.color && <ColorDot color={item.color} size={20} />}
          </View>
        )}
      </Pressable>

      {attached.length > 0 && (
        <View style={styles.names}>
          {attached.map((n) => (
            <View key={n.id} style={styles.nameChip}>
              <Pressable
                accessibilityRole="link"
                accessibilityHint="이 이름의 기록 모아 보기"
                onPress={() => router.push({ pathname: '/names/[id]', params: { id: n.id } })}
                hitSlop={6}>
                <Text style={nameStyle}>{n.label}</Text>
              </Pressable>
              {expanded && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${n.label} 떼기`}
                  onPress={() => run((s) => detachNaming(s, item.id, n.id))}
                  hitSlop={8}>
                  <Text style={[styles.detach, { color: c.muted }]}>×</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}

      {/* 펼치는 건 다시 읽으려는 것. 할 수 있는 일은 작은 글자로만 두고 먼저 묻지 않는다 */}
      {expanded && (
        <View style={styles.actions}>
          {!item.pending && onContinue && (
            <Pressable
              accessibilityRole="button"
              accessibilityHint="이 기록에 이어서 새 기록 쓰기"
              onPress={() => onContinue(item)}
              hitSlop={8}>
              <Text style={[styles.actionText, { color: c.muted }]}>이어 쓰기</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: namingOpen }}
            accessibilityHint={namingOpen ? '이름 칸 닫기' : '이 기록에 이름 붙이기'}
            onPress={() => setNamingOpen((o) => !o)}
            hitSlop={8}>
            <Text style={[styles.actionText, { color: c.muted }]}>이름</Text>
          </Pressable>
        </View>
      )}

      {expanded &&
        namingOpen &&
        (item.pending ? (
          <Text style={[styles.hint, { color: c.muted }]}>서버에 올라간 뒤에 이름을 붙일 수 있어요.</Text>
        ) : (
          <View style={styles.namer}>
            <TextInput
              ref={nameInputRef}
              // "이름"을 눌러 연 것이니 바로 쓸 수 있게
              autoFocus
              onKeyPress={onNameKeyPress}
              // 붙인 뒤에도 커서를 그대로 둔다: 이름을 연달아 붙일 수 있게
              submitBehavior="submit"
              style={[
                styles.nameInput,
                noOutline,
                {
                  color: c.ink,
                  borderColor: focused ? c.muted : c.rule,
                  backgroundColor: c.surface,
                },
              ]}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              value={label}
              onChangeText={(v) => {
                setLabel(v);
                setMessage(null);
              }}
              onSubmitEditing={() => attach(label)}
              placeholder="이름"
              placeholderTextColor={c.muted}
              accessibilityLabel="이 기록에 붙일 이름"
              maxLength={80}
              returnKeyType="done"
            />
            {suggestions.length > 0 && (
              <View style={styles.suggestions}>
                {suggestions.map((n) => (
                  <Pressable
                    key={n.id}
                    accessibilityRole="button"
                    accessibilityLabel={`${n.label} 붙이기`}
                    onPress={() => attach(n.label)}
                    hitSlop={4}>
                    <Text style={[styles.suggestionText, { color: c.muted }]}>{n.label}</Text>
                  </Pressable>
                ))}
              </View>
            )}
            {message && <Text style={[styles.hint, { color: c.muted }]}>{message}</Text>}
          </View>
        ))}

      {/* 내가 직접 이은 기록 (EntryLink). 닮은 기록보다 먼저, 내가 만든 연결이니까 */}
      {expanded && continues.length > 0 && (
        <View style={styles.related} accessibilityLabel="이어 쓴 옛 기록">
          <Text style={[styles.relatedHeading, { color: c.muted }]}>이어 쓴 옛 기록</Text>
          {continues.map((r) => (
            <QuotedEntry key={r.id} entry={r} />
          ))}
        </View>
      )}
      {expanded && continuedBy.length > 0 && (
        <View style={styles.related} accessibilityLabel="이 기록에 이어 쓴 것">
          <Text style={[styles.relatedHeading, { color: c.muted }]}>이 기록에 이어 쓴 것</Text>
          {continuedBy.map((r) => (
            <QuotedEntry key={r.id} entry={r} />
          ))}
        </View>
      )}

      {/* 의미가 닮은 옛 기록을 옆에 놓는다. 이미 이은 기록은 빼고, 점수·개수는 보여주지 않는다 (P1, P4) */}
      {expanded && relatedShown.length > 0 && (
        <View style={styles.related} accessibilityLabel="닮은 기록">
          <Text style={[styles.relatedHeading, { color: c.muted }]}>닮은 기록</Text>
          {relatedShown.map((r) => (
            <QuotedEntry key={r.id} entry={r} />
          ))}
        </View>
      )}
    </View>
  );
}

const MARK_DOT = 9;

const styles = StyleSheet.create({
  // 글자 가운데 높이에 맞춘다
  inlineDot: { marginBottom: 2 },
  colorOnly: { flexDirection: 'row', alignItems: 'center' },
  relatedHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  row: { paddingVertical: 12, gap: 6 },
  meta: { fontSize: 13, marginBottom: 4 },
  content: {},
  names: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 4 },
  nameChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { fontWeight: '500' },
  detach: { fontSize: 16, lineHeight: 18, paddingHorizontal: 2 },
  namer: { gap: 8, marginTop: 4 },
  nameInput: {
    borderWidth: 1,
    borderRadius: 6,
    paddingVertical: 8,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  suggestions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 14,
    rowGap: 6,
  },
  suggestionText: { fontSize: 14, textDecorationLine: 'underline' },
  hint: { fontSize: 13 },
  actions: { flexDirection: 'row', columnGap: 18, marginTop: 2 },
  actionText: { fontSize: 14, textDecorationLine: 'underline' },
  related: { gap: 10, marginTop: 10 },
  relatedHeading: { fontSize: 13 },
  relatedItem: { borderLeftWidth: 2, paddingLeft: 12, gap: 2 },
  relatedDate: { fontSize: 12 },
  // 지금 기록보다 한 단계 작게: 주인은 지금 펼친 기록이다
  relatedText: { fontSize: 15, lineHeight: 26 },
  relatedTextDesktop: { fontSize: 16, lineHeight: 28 },
});

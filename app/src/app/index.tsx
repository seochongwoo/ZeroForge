import NetInfo from '@react-native-community/netinfo';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ColorButton, ColorDot, ColorPicker } from '@/components/Color';
import { EntryItem, type Row } from '@/components/EntryItem';
import { NameIndex } from '@/components/NameIndex';
import { ResurfaceCard } from '@/components/Resurface';
import { DateDivider, shortDate, toStream, type StreamItem } from '@/components/Stream';
import {
  getResurface,
  listEntries,
  listNamings,
  type Entry,
  type EntryRef,
  type Naming,
  type NewEntry,
  type Resurfaced,
} from '@/lib/api';
import { enqueue, flushOutbox, loadDraft, loadOutbox, nowWithOffset, saveDraft } from '@/lib/outbox';
import { hideToday, isHiddenToday, loadResurfaceOn, useColorOn } from '@/lib/prefs';
import { loadSettings, type ServerSettings } from '@/lib/settings';
import { COLUMN_MAX, fonts, noOutline, useColors, useLayout } from '@/lib/theme';

export default function WriteScreen() {
  const c = useColors();
  const layout = useLayout();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const typedRef = useRef(false);
  const settingsRef = useRef<ServerSettings | null>(null);

  const [text, setText] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [pending, setPending] = useState<NewEntry[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [namings, setNamings] = useState<Naming[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // 이어 쓰기: 지금 쓰는 글이 이어질 옛 기록
  const [continuing, setContinuing] = useState<EntryRef | null>(null);
  const listRef = useRef<FlatList<StreamItem>>(null);
  // 이맘때 기록 하나 (없으면 null)
  const [then, setThen] = useState<Resurfaced | null>(null);
  // 색 남기기 (설정에서 켰을 때만)
  const colorOn = useColorOn();
  const [color, setColor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const chosenColor = colorOn ? color : null;
  const loadingMore = useRef(false);
  const expandedRef = useRef<string | null>(null);
  useEffect(() => {
    expandedRef.current = expandedId;
  }, [expandedId]);

  // 작성 중이던 내용 복원. 이미 타이핑을 시작했다면 덮어쓰지 않는다.
  useEffect(() => {
    loadDraft().then((d) => {
      if (!typedRef.current && d) setText(d);
    });
  }, []);

  const refreshPending = useCallback(async () => setPending(await loadOutbox()), []);

  const reloadFirstPage = useCallback(async () => {
    const s = settingsRef.current;
    if (!s) return;
    try {
      const page = await listEntries(s);
      setEntries(page.items);
      setCursor(page.next_cursor);
    } catch {
      // 오프라인이어도 쓰기는 계속된다. 안내는 sync가 맡는다.
    }
  }, []);

  const reloadNamings = useCallback(async () => {
    const s = settingsRef.current;
    if (!s) return;
    try {
      setNamings(await listNamings(s));
    } catch {
      // 자동완성이 없어도 이름은 붙일 수 있다
    }
  }, []);

  const reloadThen = useCallback(async () => {
    const s = settingsRef.current;
    if (!s) return;
    try {
      const found = (await loadResurfaceOn()) ? (await getResurface(s, nowWithOffset()))[0] : undefined;
      setThen(found && !(await isHiddenToday(found.entry.id)) ? found : null);
    } catch {
      // 못 불러오면 조용히 없는 것으로. 쓰기에는 영향이 없다
    }
  }, []);

  const sync = useCallback(async () => {
    const s = settingsRef.current;
    if (!s) return;
    const result = await flushOutbox(s);
    setNotice(result.error ?? null);
    await refreshPending();
    await reloadFirstPage();
    await reloadNamings();
    await reloadThen();
  }, [refreshPending, reloadFirstPage, reloadNamings, reloadThen]);

  // 설정 화면에서 돌아올 때마다 설정을 다시 읽는다
  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        await refreshPending();
        const s = await loadSettings();
        if (!active) return;
        settingsRef.current = s;
        if (!s) {
          router.push('/settings');
          return;
        }
        // 설정 화면에서 돌아왔을 때도 바로 쓸 수 있게 (autoFocus는 첫 마운트에만 동작한다).
        // 기록을 펼쳐 이름을 붙이던 중이면(이름 화면에서 돌아온 경우) 그대로 둔다
        if (!expandedRef.current) inputRef.current?.focus();
        await sync();
      })();
      return () => {
        active = false;
      };
    }, [refreshPending, sync]),
  );

  // 재시도 시점: 앱이 다시 열릴 때, 네트워크가 돌아왔을 때 (그리고 다음 저장 때)
  useEffect(() => {
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    const netUnsub = NetInfo.addEventListener((state) => {
      if (state.isConnected) sync();
    });
    return () => {
      appSub.remove();
      netUnsub();
    };
  }, [sync]);

  function onChangeText(value: string) {
    typedRef.current = true;
    setText(value);
    saveDraft(value);
  }

  async function onSave() {
    // 글이 없어도 색을 골랐으면 남긴다
    if (!text.trim() && !chosenColor) return;
    const content = text.trim() ? text : '';
    const continues = continuing ? [continuing.id] : [];
    const picked = chosenColor;
    setText('');
    setContinuing(null);
    setColor(null);
    setPickerOpen(false);
    await enqueue(content, continues, picked);
    await refreshPending();
    inputRef.current?.focus();
    sync();
  }

  async function loadMore() {
    const s = settingsRef.current;
    if (!s || !cursor || loadingMore.current) return;
    loadingMore.current = true;
    try {
      const page = await listEntries(s, cursor);
      setEntries((prev) => [...prev, ...page.items.filter((e) => !prev.some((p) => p.id === e.id))]);
      setCursor(page.next_cursor);
    } catch {
      // 다음 스크롤 때 다시 시도
    } finally {
      loadingMore.current = false;
    }
  }

  // 펼친 기록에서 "이어 쓰기": 쓰는 칸으로 올라가 그 기록에 이어서 쓴다. 쓰던 글은 그대로 둔다
  const startContinue = useCallback((row: EntryRef) => {
    setContinuing({ id: row.id, content: row.content, color: row.color, written_at: row.written_at });
    setExpandedId(null);
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

  const replaceEntry = useCallback((updated: Entry) => {
    setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
  }, []);

  // 서버 기록 + 아직 outbox에 있는 기록을 함께 보여준다
  const rows: Row[] = useMemo(() => {
    const serverIds = new Set(entries.map((e) => e.id));
    // 아직 기기에만 있는 기록도 무엇에 이어 썼는지 보이게, 이은 기록을 찾아 붙인다
    const known = new Map<string, EntryRef>([...entries, ...pending].map((e) => [e.id, e]));
    const local = pending
      .filter((p) => !serverIds.has(p.id))
      .map(({ continues, ...p }) => ({
        ...p,
        continues: (continues ?? []).flatMap((id) => {
          const ref = known.get(id);
          return ref ? [{ id: ref.id, content: ref.content, color: ref.color, written_at: ref.written_at }] : [];
        }),
        pending: true,
      }));
    const remote = entries.map((e) => ({ ...e, pending: false }));
    return [...local.reverse(), ...remote];
  }, [entries, pending]);

  const canSave = text.trim().length > 0 || chosenColor !== null;
  const stream = useMemo(() => toStream(rows), [rows]);

  // 웹: Ctrl/⌘ + Enter로 남기기 (§4-1)
  function onKeyPress(e: { nativeEvent: { key: string; ctrlKey?: boolean; metaKey?: boolean } }) {
    const { key, ctrlKey, metaKey } = e.nativeEvent;
    if (key === 'Enter' && (ctrlKey || metaKey)) {
      (e as unknown as { preventDefault?: () => void }).preventDefault?.();
      onSave();
    }
  }

  const writeBox = (
    <>
      {continuing && (
        <View style={[styles.continuing, { borderLeftColor: c.rule }]} accessibilityLabel="이어 쓰는 기록">
          <View style={styles.continuingHead}>
            <Text style={[styles.continuingLabel, { color: c.muted }]}>
              {shortDate(continuing.written_at)} 기록에 이어서
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="이어 쓰기 그만두기"
              onPress={() => setContinuing(null)}
              hitSlop={10}>
              <Text style={[styles.continuingLabel, { color: c.muted }]}>×</Text>
            </Pressable>
          </View>
          {continuing.content ? (
            <Text numberOfLines={2} style={[styles.continuingText, { color: c.ink, fontFamily: fonts.serif }]}>
              {continuing.content}
            </Text>
          ) : (
            continuing.color && <ColorDot color={continuing.color} size={16} style={styles.continuingDot} />
          )}
        </View>
      )}
      <TextInput
        ref={inputRef}
        style={[
          styles.input,
          layout.body,
          noOutline,
          {
            color: c.ink,
            borderColor: focused ? c.muted : c.rule,
            backgroundColor: c.surface,
            fontFamily: fonts.serif,
          },
        ]}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        value={text}
        onChangeText={onChangeText}
        onKeyPress={onKeyPress}
        // 무엇을 쓸지는 내가 정한다: 질문·안내 문구를 띄우지 않는다 (§4-1)
        accessibilityLabel="쓰기"
        multiline
        autoFocus
        textAlignVertical="top"
      />
      {colorOn && pickerOpen && (
        <ColorPicker
          value={color}
          onChange={(v) => {
            setColor(v);
            setPickerOpen(false);
          }}
        />
      )}
      <View style={styles.actions}>
        <View style={styles.actionsLeft}>
          {colorOn && <ColorButton color={color} open={pickerOpen} onPress={() => setPickerOpen((o) => !o)} />}
          {notice && <Text style={[styles.notice, { color: c.muted }]}>{notice}</Text>}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityHint={Platform.OS === 'web' ? 'Ctrl 또는 ⌘ + Enter' : undefined}
          onPress={onSave}
          disabled={!canSave}
          style={({ pressed }) => [
            styles.button,
            { backgroundColor: c.ink, opacity: !canSave ? 0.3 : pressed ? 0.7 : 1 },
          ]}>
          <Text style={[styles.buttonText, { color: c.paper }]}>남기기</Text>
        </Pressable>
      </View>
    </>
  );

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.paper }]}>
      <View style={[styles.frame, layout.sideNames && styles.framePadded]}>
        {/* 768px 이상: 왼쪽 칸에 이름. 오른쪽은 Step 8의 여백 주석 자리라 지금은 비워 둔다 */}
        {layout.sideNames && (
          <View style={{ width: layout.asideWidth }}>
            <NameIndex namings={namings} variant="column" />
          </View>
        )}
        <View style={styles.column}>
          <View style={styles.topBar}>
            <Pressable accessibilityRole="button" onPress={() => router.push('/settings')} hitSlop={12}>
              <Text style={[styles.link, { color: c.muted }]}>설정</Text>
            </Pressable>
          </View>

          <FlatList
            ref={listRef}
            style={styles.list}
            // 흐름 옆의 스크롤 막대는 숨긴다. 휠·터치 스크롤은 그대로
            showsVerticalScrollIndicator={false}
            data={stream}
            keyExtractor={(s) => s.key}
            ListHeaderComponent={
              <View>
                {writeBox}
                {!layout.sideNames && <NameIndex namings={namings} variant="row" />}
                {then && (
                  <ResurfaceCard
                    item={then}
                    onContinue={startContinue}
                    onHide={() => {
                      hideToday(then.entry.id);
                      setThen(null);
                    }}
                  />
                )}
              </View>
            }
            onEndReached={loadMore}
            onEndReachedThreshold={0.5}
            keyboardShouldPersistTaps="handled"
            extraData={[expandedId, namings, layout.sideNames]}
            renderItem={({ item: s }) =>
              s.kind === 'date' ? (
                <DateDivider label={s.label} />
              ) : (
                <EntryItem
                  item={s.row}
                  expanded={expandedId === s.row.id}
                  onToggle={() => setExpandedId((cur) => (cur === s.row.id ? null : s.row.id))}
                  namings={namings}
                  getSettings={() => settingsRef.current}
                  onEntryChange={replaceEntry}
                  onNamingsChange={reloadNamings}
                  onContinue={startContinue}
                />
              )
            }
          />
        </View>
        {/* 데스크톱에서만 오른쪽도 같은 너비로 비워 본문을 화면 가운데에 둔다. 태블릿 폭에서는 본문에 자리를 준다 */}
        {layout.desktop && <View style={{ width: layout.asideWidth }} />}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  frame: { flex: 1, flexDirection: 'row', justifyContent: 'center', gap: 32 },
  framePadded: { paddingLeft: 16 },
  column: { flex: 1, maxWidth: COLUMN_MAX, paddingHorizontal: 16 },
  topBar: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', paddingVertical: 12 },
  link: { fontSize: 13 },
  input: {
    minHeight: 120,
    maxHeight: 320,
    borderWidth: 1,
    borderRadius: 8,
    padding: 14,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  actionsLeft: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 },
  notice: { flex: 1, fontSize: 13 },
  button: { borderRadius: 6, paddingVertical: 9, paddingHorizontal: 20 },
  buttonText: { fontSize: 15, fontWeight: '600' },
  list: { flex: 1 },
  continuing: { borderLeftWidth: 2, paddingLeft: 12, marginBottom: 10, gap: 2 },
  continuingHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  continuingLabel: { fontSize: 13 },
  continuingText: { fontSize: 15, lineHeight: 24 },
  continuingDot: { marginVertical: 4 },
});

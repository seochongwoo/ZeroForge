import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EntryItem, type Row } from '@/components/EntryItem';
import { NameIndex } from '@/components/NameIndex';
import { DateDivider, toStream } from '@/components/Stream';
import { TopBar } from '@/components/TopBar';
import { listEntries, listNamings, type Entry, type EntryRef, type Naming, type NewEntry } from '@/lib/api';
import { carryToWrite } from '@/lib/continuing';
import { flushOutbox, loadOutbox } from '@/lib/outbox';
import { loadSettings, type ServerSettings } from '@/lib/settings';
import { COLUMN_MAX, useColors, useLayout } from '@/lib/theme';
import { useSyncTriggers } from '@/lib/useSyncTriggers';

// 쓰는 화면에 다녀와도 빈 화면부터 다시 시작하지 않게, 마지막으로 본 것을 앱이 열려 있는 동안만 기억한다
let last: { entries: Entry[]; cursor: string | null; namings: Naming[] } = { entries: [], cursor: null, namings: [] };

/** 지난 기록: 흐름과 이름 (UI_CONCEPT §3-3, §4-2). 내킬 때 들르는 곳이라, 앱을 열었을 때는 보이지 않는다 */
export default function PastScreen() {
  const c = useColors();
  const layout = useLayout();
  const settingsRef = useRef<ServerSettings | null>(null);

  const [entries, setEntries] = useState<Entry[]>(last.entries);
  const [cursor, setCursor] = useState<string | null>(last.cursor);
  const [namings, setNamings] = useState<Naming[]>(last.namings);
  const [pending, setPending] = useState<NewEntry[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const loadingMore = useRef(false);

  useEffect(() => {
    last = { entries, cursor, namings };
  }, [entries, cursor, namings]);

  const refreshPending = useCallback(async () => setPending(await loadOutbox()), []);

  const reloadFirstPage = useCallback(async () => {
    const s = settingsRef.current;
    if (!s) return;
    try {
      const page = await listEntries(s);
      setEntries(page.items);
      setCursor(page.next_cursor);
    } catch {
      setNotice((prev) => prev ?? '지난 기록을 불러오지 못했어요. 연결되면 다시 불러올게요.');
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

  const sync = useCallback(async () => {
    const s = settingsRef.current;
    if (!s) return;
    // 방금 남긴 기록이 아직 올라가는 중일 수 있다
    const result = await flushOutbox(s);
    setNotice(result.error ?? null);
    await Promise.all([reloadFirstPage(), reloadNamings()]);
    // 올라간 기록이 목록에 들어온 뒤에 비운다: 그 사이 기록이 사라져 보이지 않게
    await refreshPending();
  }, [refreshPending, reloadFirstPage, reloadNamings]);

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
        await sync();
      })();
      return () => {
        active = false;
      };
    }, [refreshPending, sync]),
  );

  useSyncTriggers(sync);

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

  const replaceEntry = useCallback((updated: Entry) => {
    setEntries((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
  }, []);

  // 펼친 기록에서 "이어 쓰기": 그 기록 하나만 들고 쓰는 화면으로 간다
  const startContinue = useCallback((row: EntryRef) => {
    carryToWrite(row);
    router.dismissTo('/');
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

  const stream = useMemo(() => toStream(rows), [rows]);

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.paper }]}>
      <View style={[styles.frame, layout.sideNames && styles.framePadded, layout.desktop && styles.frameCentered]}>
        {/* 768px 이상: 왼쪽 칸에 이름. 오른쪽은 Step 8의 여백 주석 자리라 지금은 비워 둔다 */}
        {layout.sideNames && (
          <View style={{ width: layout.asideWidth }}>
            <NameIndex namings={namings} variant="column" />
          </View>
        )}
        <View style={styles.column}>
          <TopBar current="past" />
          <FlatList
            style={styles.list}
            // 흐름 옆의 스크롤 막대는 숨긴다. 휠·터치 스크롤은 그대로
            showsVerticalScrollIndicator={false}
            data={stream}
            keyExtractor={(s) => s.key}
            ListHeaderComponent={
              <View>
                {!layout.sideNames && <NameIndex namings={namings} variant="row" />}
                {notice && <Text style={[styles.notice, { color: c.muted }]}>{notice}</Text>}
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
  // 양쪽 여백을 같게: 쓰기 화면과 본문 위치가 어긋나지 않게
  frameCentered: { paddingRight: 16 },
  column: { flex: 1, maxWidth: COLUMN_MAX, paddingHorizontal: 16 },
  list: { flex: 1 },
  notice: { fontSize: 13, paddingTop: 12 },
});

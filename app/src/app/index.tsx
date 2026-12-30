import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ColorButton, ColorDot, ColorPicker } from '@/components/Color';
import { ResurfaceCard } from '@/components/Resurface';
import { shortDate } from '@/components/Stream';
import { TopBar } from '@/components/TopBar';
import { getResurface, type EntryRef, type Resurfaced } from '@/lib/api';
import { takeCarried } from '@/lib/continuing';
import { enqueue, flushOutbox, loadDraft, MAX_CONTENT_LENGTH, nowWithOffset, saveDraft } from '@/lib/outbox';
import { hideToday, isHiddenToday, loadResurfaceOn, useColorOn } from '@/lib/prefs';
import { loadSettings, type ServerSettings } from '@/lib/settings';
import { COLUMN_MAX, fonts, noOutline, useColors, useLayout } from '@/lib/theme';
import { useSyncTriggers } from '@/lib/useSyncTriggers';

/** 쓰는 곳. 앱을 열면 여기다. 쌓인 기록은 보이지 않고, 지난 기록 화면에 있다 (UI_CONCEPT §3-3) */
export default function WriteScreen() {
  const c = useColors();
  const layout = useLayout();
  const inputRef = useRef<React.ComponentRef<typeof TextInput>>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const typedRef = useRef(false);
  const settingsRef = useRef<ServerSettings | null>(null);

  const [text, setText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // 이어 쓰기: 지금 쓰는 글이 이어질 옛 기록
  const [continuing, setContinuing] = useState<EntryRef | null>(null);
  // 이맘때 기록 하나 (없으면 null)
  const [then, setThen] = useState<Resurfaced | null>(null);
  // 색 남기기 (설정에서 켰을 때만)
  const colorOn = useColorOn();
  const [color, setColor] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const chosenColor = colorOn ? color : null;

  // 작성 중이던 내용 복원. 이미 타이핑을 시작했다면 덮어쓰지 않는다.
  useEffect(() => {
    loadDraft().then((d) => {
      if (!typedRef.current && d) setText(d);
    });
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
    await reloadThen();
  }, [reloadThen]);

  // 다른 화면에서 돌아올 때마다 설정을 다시 읽는다
  useFocusEffect(
    useCallback(() => {
      let active = true;
      // 지난 기록에서 "이어 쓰기"를 눌러 왔으면 그 기록에 이어서 쓴다. 쓰던 글은 그대로 둔다
      const carried = takeCarried();
      if (carried) setContinuing(carried);
      (async () => {
        const s = await loadSettings();
        if (!active) return;
        settingsRef.current = s;
        if (!s) {
          router.push('/settings');
          return;
        }
        // 돌아왔을 때도 바로 쓸 수 있게 (autoFocus는 첫 마운트에만 동작한다)
        inputRef.current?.focus();
        await sync();
      })();
      return () => {
        active = false;
      };
    }, [sync]),
  );

  useSyncTriggers(sync);

  function onChangeText(value: string) {
    typedRef.current = true;
    setText(value);
    saveDraft(value);
  }

  // 너무 긴 글은 자르지 않고 남기기만 멈춘다. 쓴 글은 입력칸에 그대로 있다
  const tooLong = text.length > MAX_CONTENT_LENGTH;
  const canSave = !tooLong && (text.trim().length > 0 || chosenColor !== null);
  const shownNotice = tooLong ? '한 번에 1만 자까지 남길 수 있어요. 나눠서 남겨 주세요.' : notice;

  async function onSave() {
    // 글이 없어도 색을 골랐으면 남긴다
    if (!canSave) return;
    const content = text.trim() ? text : '';
    const continues = continuing ? [continuing.id] : [];
    const picked = chosenColor;
    setText('');
    setContinuing(null);
    setColor(null);
    setPickerOpen(false);
    await enqueue(content, continues, picked);
    inputRef.current?.focus();
    sync();
  }

  // 이맘때 기록에서 "이어 쓰기". 쓰던 글은 그대로 둔다
  const startContinue = useCallback((row: EntryRef) => {
    setContinuing({ id: row.id, content: row.content, color: row.color, written_at: row.written_at });
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    setTimeout(() => inputRef.current?.focus(), 50);
  }, []);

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
          {shownNotice && <Text style={[styles.notice, { color: c.muted }]}>{shownNotice}</Text>}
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
      <View style={styles.column}>
        <TopBar current="write" />
        <ScrollView
          ref={scrollRef}
          style={styles.list}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled">
          {writeBox}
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
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  column: { flex: 1, width: '100%', maxWidth: COLUMN_MAX, alignSelf: 'center', paddingHorizontal: 16 },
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

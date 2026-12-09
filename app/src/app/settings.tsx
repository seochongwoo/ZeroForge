import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { listEntries } from '@/lib/api';
import { loadColorOn, loadResurfaceOn, saveColorOn, saveResurfaceOn } from '@/lib/prefs';
import { loadSettings, normalizeUrl, saveSettings } from '@/lib/settings';
import { useColors } from '@/lib/theme';

// 한 번만 입력하는 화면: 서버 주소와 토큰
export default function SettingsScreen() {
  const c = useColors();
  const [serverUrl, setServerUrl] = useState('');
  const [token, setToken] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resurfaceOn, setResurfaceOn] = useState(true);
  const [colorOn, setColorOn] = useState(false);

  useEffect(() => {
    loadResurfaceOn().then(setResurfaceOn);
    loadColorOn().then(setColorOn);
  }, []);

  const switchColors = {
    trackColor: { false: c.rule, true: c.muted },
    thumbColor: c.paper,
    // 웹(react-native-web)은 켜진 손잡이에 청록색 기본값을 쓴다. 거의 흑백으로 맞춘다 (§5)
    ...(Platform.OS === 'web' && ({ activeThumbColor: c.ink } as object)),
  };

  useEffect(() => {
    loadSettings().then((s) => {
      if (s) {
        setServerUrl(s.serverUrl);
        setToken(s.token);
      } else if (Platform.OS === 'web' && !__DEV__) {
        // 배포된 웹은 API와 같은 주소에서 서빙된다 (ADR 0003). 토큰만 넣으면 된다.
        setServerUrl(window.location.origin);
      }
    });
  }, []);

  async function onSave() {
    const settings = { serverUrl: normalizeUrl(serverUrl), token: token.trim() };
    if (!/^https?:\/\//.test(settings.serverUrl) || !settings.token) {
      setMessage('서버 주소(http:// 또는 https://로 시작)와 토큰을 모두 적어 주세요.');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      await listEntries(settings);
    } catch {
      setBusy(false);
      setMessage('서버에 연결하지 못했어요. 주소와 토큰을 확인해 주세요.');
      return;
    }
    await saveSettings(settings);
    setBusy(false);
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }

  const inputStyle = [styles.input, { color: c.ink, borderColor: c.rule, backgroundColor: c.surface }];

  return (
    <ScrollView style={{ backgroundColor: c.paper }} contentContainerStyle={styles.container}>
      <View style={styles.field}>
        <Text style={[styles.label, { color: c.muted }]}>서버 주소</Text>
        <TextInput
          style={inputStyle}
          value={serverUrl}
          onChangeText={setServerUrl}
          placeholder="http://192.168.0.10:8000"
          placeholderTextColor={c.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
      </View>
      <View style={styles.field}>
        <Text style={[styles.label, { color: c.muted }]}>토큰</Text>
        <TextInput
          style={inputStyle}
          value={token}
          onChangeText={setToken}
          placeholder=".env의 ZF_TOKEN"
          placeholderTextColor={c.muted}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
        />
      </View>
      {message && <Text style={[styles.message, { color: c.muted }]}>{message}</Text>}
      <Pressable
        accessibilityRole="button"
        onPress={onSave}
        disabled={busy}
        style={({ pressed }) => [styles.button, { backgroundColor: c.ink, opacity: busy || pressed ? 0.6 : 1 }]}>
        <Text style={[styles.buttonText, { color: c.paper }]}>{busy ? '확인 중…' : '저장'}</Text>
      </Pressable>

      {/* 이 기기에서만 쓰는 화면 설정. 저장 버튼 없이 바로 반영된다 */}
      <View style={[styles.toggle, { borderTopColor: c.rule }]}>
        <View style={styles.toggleText}>
          <Text style={[styles.toggleLabel, { color: c.ink }]}>이맘때 기록</Text>
          <Text style={[styles.message, { color: c.muted }]}>
            앱을 열면 1주·한 달 전 이맘때 쓴 기록 하나를 쓰는 칸 아래에 보여 줘요.
          </Text>
        </View>
        <Switch
          accessibilityLabel="이맘때 기록 보이기"
          value={resurfaceOn}
          onValueChange={(on) => {
            setResurfaceOn(on);
            saveResurfaceOn(on);
          }}
          {...switchColors}
        />
      </View>
      {/* 같은 묶음이라 구분선 없이 이어 둔다 */}
      <View style={[styles.toggle, styles.toggleNext]}>
        <View style={styles.toggleText}>
          <Text style={[styles.toggleLabel, { color: c.ink }]}>색 남기기</Text>
          <Text style={[styles.message, { color: c.muted }]}>
            쓰는 칸 옆 동그라미로 지금과 가까운 색을 골라요. 글 없이 색만 남겨도 돼요. 끄면 색이 흐름에서 숨고, 색만
            남긴 기록은 그대로 보여요.
          </Text>
        </View>
        <Switch
          accessibilityLabel="색 남기기 켜기"
          value={colorOn}
          onValueChange={(on) => {
            setColorOn(on);
            saveColorOn(on);
          }}
          {...switchColors}
        />
      </View>

      {/* ZeroForge 이름은 여기에만 작게 (UI_CONCEPT §3-3) */}
      <Text style={[styles.brand, { color: c.muted }]}>ZeroForge</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 16, maxWidth: 640, width: '100%', alignSelf: 'center' },
  field: { gap: 6 },
  label: { fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  message: { fontSize: 14 },
  button: { borderRadius: 8, paddingVertical: 12, alignItems: 'center' },
  buttonText: { fontSize: 16, fontWeight: '600' },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 20,
    marginTop: 8,
  },
  toggleNext: { borderTopWidth: 0, paddingTop: 0, marginTop: 0 },
  toggleText: { flex: 1, gap: 4 },
  toggleLabel: { fontSize: 15 },
  brand: { fontSize: 12, letterSpacing: 0.5, textAlign: 'center', marginTop: 24 },
});

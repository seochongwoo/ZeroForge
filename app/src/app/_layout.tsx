import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { Stack } from 'expo-router/stack';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

export default function RootLayout() {
  const scheme = useColorScheme();
  return (
    <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
      <StatusBar style="auto" />
      <Stack>
        {/* 첫 화면 = 입력창. 헤더도 없다 */}
        <Stack.Screen name="index" options={{ headerShown: false, title: 'ZeroForge' }} />
        {/* 나란한 두 자리를 오가는 것이라, 화면이 밀려 들어오는 움직임은 두지 않는다 */}
        <Stack.Screen name="past" options={{ headerShown: false, title: '지난 기록', animation: 'none' }} />
        <Stack.Screen name="settings" options={{ title: '설정' }} />
        <Stack.Screen name="names/[id]" options={{ title: '이름' }} />
      </Stack>
    </ThemeProvider>
  );
}

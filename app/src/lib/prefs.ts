import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

// 이 기기에서만 쓰는 화면 설정. 서버에는 보내지 않는다.

const RESURFACE_KEY = 'zf:resurface';
const HIDDEN_KEY = 'zf:resurface-hidden';

/** 이맘때 기록을 보일지. 기본은 보인다. 설정에서 끌 수 있다 */
export async function loadResurfaceOn(): Promise<boolean> {
  return (await AsyncStorage.getItem(RESURFACE_KEY)) !== 'off';
}

export async function saveResurfaceOn(on: boolean): Promise<void> {
  if (on) await AsyncStorage.removeItem(RESURFACE_KEY);
  else await AsyncStorage.setItem(RESURFACE_KEY, 'off');
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** ×로 거둔 이맘때 기록은 오늘 하루 다시 보이지 않는다 */
export async function isHiddenToday(entryId: string): Promise<boolean> {
  return (await AsyncStorage.getItem(HIDDEN_KEY)) === `${today()}:${entryId}`;
}

export async function hideToday(entryId: string): Promise<void> {
  await AsyncStorage.setItem(HIDDEN_KEY, `${today()}:${entryId}`);
}

// ---- 색 남기기 (실험). 기본은 꺼져 있다. 끄면 고르는 칸과 흐름의 색 점이 사라진다 ----

const COLOR_KEY = 'zf:color';
let colorOn: boolean | null = null;
const colorListeners = new Set<(on: boolean) => void>();

export async function loadColorOn(): Promise<boolean> {
  if (colorOn === null) colorOn = (await AsyncStorage.getItem(COLOR_KEY)) === 'on';
  return colorOn;
}

export async function saveColorOn(on: boolean): Promise<void> {
  colorOn = on;
  colorListeners.forEach((l) => l(on));
  if (on) await AsyncStorage.setItem(COLOR_KEY, 'on');
  else await AsyncStorage.removeItem(COLOR_KEY);
}

/** 설정에서 바꾸면 열려 있는 화면에도 바로 반영된다 */
export function useColorOn(): boolean {
  const [on, setOn] = useState(colorOn ?? false);
  useEffect(() => {
    let active = true;
    loadColorOn().then((v) => active && setOn(v));
    colorListeners.add(setOn);
    return () => {
      active = false;
      colorListeners.delete(setOn);
    };
  }, []);
  return on;
}

import NetInfo from '@react-native-community/netinfo';
import { useEffect } from 'react';
import { AppState } from 'react-native';

/** 재시도 시점: 앱이 다시 열릴 때, 네트워크가 돌아왔을 때 (그리고 다음 저장 때) */
export function useSyncTriggers(sync: () => void): void {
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
}

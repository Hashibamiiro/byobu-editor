import { useCallback, useEffect, useState } from 'react';
import { inferTargetAddressSpace, queryLnaPermission } from '../core/lnaPermission';
import { ttsClient } from '../core/ttsClient';
import type { LnaPermissionState } from '../types/tts';

export function useTtsPermission(endpointUrl: string) {
  const [permState, setPermState] = useState<LnaPermissionState>('prompt');
  const [testing, setTesting] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const space = inferTargetAddressSpace(endpointUrl);

  const refreshPermission = useCallback(async () => {
    if (!space) {
      // HTTPS トンネルURL等の場合は LNA 権限不要
      setPermState('granted');
      return;
    }
    const { state, statusObj } = await queryLnaPermission(space);
    setPermState(state);

    if (statusObj) {
      statusObj.onchange = () => {
        setPermState(statusObj.state as LnaPermissionState);
      };
    }
  }, [space]);

  useEffect(() => {
    void refreshPermission();
  }, [refreshPermission]);

  /**
   * 失敗した理由を返す（つながれば null）。必ずボタンクリック等のユーザー操作起点で呼び出す（初回 LNA プロンプト発火用）
   */
  const requestAndTest = useCallback(async () => {
    setTesting(true);
    setLastError(null);
    const res = await ttsClient.testConnection();
    if (!res.ok) {
      setLastError(res.error ?? '接続に失敗しました');
    }
    await refreshPermission();
    setTesting(false);
    return res.ok ? null : res.error || '接続に失敗しました';
  }, [refreshPermission]);

  return {
    permState,
    needsLnaPrompt: Boolean(space) && permState === 'prompt',
    isDenied: Boolean(space) && permState === 'denied',
    testing,
    lastError,
    requestAndTest,
    refreshPermission,
  };
}

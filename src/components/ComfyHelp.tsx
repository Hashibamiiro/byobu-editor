import React from 'react';
import { COMFY_URL } from '../core/comfy';
import { letIn } from '../core/reach';
import { t, useLanguage } from '../i18n/runtime';

/** What ComfyUI has to be started with, for this very page to reach it. */
export const ComfyHelp: React.FC = () => {
  const lang = useLanguage();
  if (COMFY_URL.startsWith('/')) return null; // passed on by the development server
  return (
    <span className="llm-settings-help" data-comfy-help data-i18n-ignore>
      {t('このページからComfyUIを使うには、ComfyUIの起動オプションに次を加えて、起動し直してください。', [], lang)}{' '}
      <code style={{ overflowWrap: 'anywhere', userSelect: 'all' }}>{letIn('comfyui', location.origin)}</code>
    </span>
  );
};

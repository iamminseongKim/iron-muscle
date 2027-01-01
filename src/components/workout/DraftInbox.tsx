import React, { useCallback, useEffect, useState } from 'react';
import { Bot } from 'lucide-react';
import { EXERCISES_DATABASE } from '../../data/exercises';
import { getLanguage, t } from '../../i18n';
import { loadDrafts, loadServerLink, resolveDraft, ServerDraft, SYNC_CHANGE } from '../../services/sync/serverSync';
import type { WorkoutSession } from '../../types/workout';
import { loadCustomExercises } from '../../utils/storage';
import { notifyAiEvent } from '../../utils/aiNotifications';
import { RoutinePreviewModal } from './RoutinePreviewModal';

/** Workouts sent by connected AI apps. Nothing starts until the user has reviewed the preview. */
export function DraftInbox({ onStart }: { onStart: (session: WorkoutSession) => void }) {
  const [token, setToken] = useState(() => loadServerLink()?.token);
  const [drafts, setDrafts] = useState<ServerDraft[]>([]);
  const [opened, setOpened] = useState<ServerDraft | null>(null);
  const [custom, setCustom] = useState(loadCustomExercises);

  useEffect(() => {
    const refresh = () => setToken(loadServerLink()?.token);
    window.addEventListener(SYNC_CHANGE, refresh);
    return () => window.removeEventListener(SYNC_CHANGE, refresh);
  }, []);

  useEffect(() => {
    setDrafts([]);
    if (!token) return;
    let active = true;
    // Offline is normal here: the start screen works without the server.
    const load = () => {
      if (document.hidden) return;
      void loadDrafts().then(items => {
        if (!active) return;
        items.forEach(draft => {
          void notifyAiEvent(
            `draft:${draft.id}`,
            t('AI 운동 초안 도착'),
            `${draft.source} · ${draft.workout.title}`,
            `iron-ai-draft-${draft.id}`,
          );
        });
        setDrafts(items);
      }).catch(() => {});
    };
    load();
    document.addEventListener('visibilitychange', load);
    return () => { active = false; document.removeEventListener('visibilitychange', load); };
  }, [token]);

  const close = useCallback(() => setOpened(null), []);
  const resolve = (id: string, status: 'accepted' | 'dismissed', sessionId?: string) => {
    resolveDraft(id, status, sessionId);
    setDrafts(items => items.filter(item => item.id !== id));
  };

  if (!drafts.length && !opened) return null;
  const catalog = [...custom, ...EXERCISES_DATABASE.filter(item => !custom.some(entry => entry.id === item.id))];

  return (
    <section data-draft-inbox className="tds-card p-4 space-y-3" aria-labelledby="draft-inbox-title">
      <h3 id="draft-inbox-title" className="flex items-center gap-2 text-sm font-bold text-ink-primary"><Bot size={16} aria-hidden="true" />{t('AI가 보낸 운동')}</h3>
      {drafts.map(draft => (
        <article key={draft.id} className="space-y-3 rounded-2xl bg-surface-muted p-4">
          <div>
            <p className="break-words font-bold text-ink-primary">{draft.workout.title}</p>
            <p className="mt-0.5 break-words text-xs text-ink-secondary">{draft.source} · {new Date(draft.createdAt).toLocaleString(getLanguage())} · {t('종목')} {draft.workout.exercises.length}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" className="tds-pressable min-h-[44px] flex-1 rounded-[12px] bg-accent px-3 text-sm font-bold text-white" onClick={() => setOpened(draft)}>{t('확인하고 시작')}</button>
            <button type="button" className="tds-pressable min-h-[44px] rounded-[12px] px-3 text-sm font-semibold text-ink-secondary" aria-label={`${draft.workout.title} ${t('삭제')}`} onClick={() => resolve(draft.id, 'dismissed')}>{t('삭제')}</button>
          </div>
        </article>
      ))}
      {opened && <div className="!mt-0">
        <RoutinePreviewModal
          isOpen draft={opened.workout} catalog={catalog} onClose={close}
          onStart={session => { onStart(session); resolve(opened.id, 'accepted', session.id); setOpened(null); }}
          onUpdateDraft={workout => setOpened({ ...opened, workout })}
          onCustomExerciseCreated={() => setCustom(loadCustomExercises())}
        />
      </div>}
    </section>
  );
}

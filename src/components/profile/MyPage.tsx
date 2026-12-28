import { countGymEquipment } from '../../utils/gymStorage';
import { AppUpdates } from './AppUpdates';
import { AdaptiveSettings } from './AdaptiveSettings';
import { AiConnection } from './AiConnection';
import { Capacitor } from '@capacitor/core';
import { RoutineLibrary } from '../library/RoutineLibrary';
import { RecoveryPanel } from '../library/RecoveryPanel';
import React, { useEffect, useState } from 'react';
import { Heart, User, Settings, Shield, Dumbbell, ChevronRight, Sparkles } from 'lucide-react';
import { t, getLanguage } from '../../i18n';
import { LanguageSettings } from '../common/LanguageSettings';
import { BackupPanel } from '../history/BackupPanel';
import { HEALTH_CHANGE, loadHealthPreferences, loadExportJobs, saveManualWeight, updateHealthPreferences } from '../../services/health/healthStore';
import { enableHealthFeature, healthPlatform, healthStatus, openHealthSettings, syncWeight, flushWorkoutExports } from '../../services/health/healthService';
import { loadGymProfile, loadGymState, switchActiveGym, GYM_EQUIPMENT_CHANGE_EVENT, GymEquipmentProfile, MultiGymState } from '../../utils/gymStorage';
import { GymEquipmentModal } from './GymEquipmentModal';
import { checkExactAlarmStatus, openExactAlarmSettings, checkRestNotificationPermission, enableRestNotifications, openRestCountdownSettings, type NotificationAccess } from '../../utils/restNotifications';
import {
  getSavedPushSubscription,
  getWebPushConfig,
  isWebPushSupported,
  subscribeWebPush,
  unsubscribeWebPush,
  type WebPushConfig,
} from '../../utils/webPush';
import { showToast } from '../common/Toast';
import type { WeightUnit } from '../../types/workout';
import packageJson from '../../../package.json';

export function MyPage({ isDark, onToggleTheme, accentTheme, onAccentThemeChange, weightUnit, onToggleWeightUnit }: {
  isDark: boolean; onToggleTheme: () => void; accentTheme: 'blue' | 'green' | 'purple'; onAccentThemeChange: (theme: 'blue' | 'green' | 'purple') => void;
  weightUnit: WeightUnit; onToggleWeightUnit: () => void;
}) {
  const [gymState, setGymState] = useState<MultiGymState>(() => loadGymState());
  const [gymProfile, setGymProfile] = useState<GymEquipmentProfile>(() => loadGymProfile());
  const [isGymModalOpen, setIsGymModalOpen] = useState(false);
  const [exactAlarmStatus, setExactAlarmStatus] = useState<NotificationAccess>('unknown');
  const [notificationPermission, setNotificationPermission] = useState<NotificationAccess>('unknown');
  const [notificationBusy, setNotificationBusy] = useState(false);
  const [webPushConfig, setWebPushConfig] = useState<WebPushConfig | null>(null);
  const [webPushSubscribed, setWebPushSubscribed] = useState<boolean>(() => Boolean(getSavedPushSubscription()));
  const [webPushBusy, setWebPushBusy] = useState(false);

  useEffect(() => {
    if (!isWebPushSupported()) return;
    void getWebPushConfig().then(setWebPushConfig);
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let active = true;
    const check = () => {
      void Promise.all([checkRestNotificationPermission(), checkExactAlarmStatus()]).then(([permission, exact]) => {
        if (active) { setNotificationPermission(permission); setExactAlarmStatus(exact); }
      });
    };
    check();
    const onVis = () => { if (!document.hidden) check(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', check);
    return () => { active = false; document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', check); };
  }, []);
  const [preferences, setPreferences] = useState(loadHealthPreferences);
  const [jobs, setJobs] = useState(loadExportJobs);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [weightInput, setWeightInput] = useState('');
  const platform = healthPlatform();
  const provider = platform === 'ios' ? 'Apple Health' : 'Health Connect';
  const unitFactor = weightUnit === 'lbs' ? 2.2046226218 : 1;
  useEffect(() => {
    let active = true;
    const read = () => {
      setPreferences(loadHealthPreferences());
      setJobs(loadExportJobs());
      setGymState(loadGymState());
      setGymProfile(loadGymProfile());
    };
    const check = () => { if (!document.hidden) healthStatus().then(s => { if (active) setAvailable(s.available); }).catch(() => { if (active) setAvailable(false); }); };
    check();
    window.addEventListener(HEALTH_CHANGE, read);
    window.addEventListener(GYM_EQUIPMENT_CHANGE_EVENT, read);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.removeEventListener(HEALTH_CHANGE, read);
      window.removeEventListener(GYM_EQUIPMENT_CHANGE_EVENT, read);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  const action = async (fn: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await fn(); } catch { setMessage('처리하지 못했습니다. 저장 공간과 건강 앱 권한을 확인해 주세요.'); }
    finally { setBusy(false); }
  };
  const toggle = (feature: 'autoWeight' | 'autoExport') => action(async () => {
    if (preferences[feature]) updateHealthPreferences({ [feature]: false });
    else {
      const imported = await enableHealthFeature(feature);
      setMessage(feature === 'autoWeight' ? (imported ? '체중을 가져왔습니다.' : '최근 29일의 체중을 확인할 수 없습니다. 건강 앱의 데이터와 읽기 권한을 확인하세요.') : '앞으로 완료하는 운동을 건강 앱으로 보냅니다.');
    }
  });
  const updateNotificationAccess = async (enable: () => Promise<void>) => {
    setNotificationBusy(true);
    try {
      await enable();
      setNotificationPermission(await checkRestNotificationPermission());
      setExactAlarmStatus(await checkExactAlarmStatus());
    } catch {
      showToast(t('알림 설정을 열 수 없습니다. 시스템 설정에서 앱 알림 권한을 확인해 주세요.'));
    } finally { setNotificationBusy(false); }
  };
  const pending = jobs.filter(j => j.state !== 'sent').length;
  const lastSent = jobs.filter(j => j.state === 'sent').sort((a,b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const section = 'tds-card p-5 space-y-4';
  const button = 'tds-pressable rounded-[14px] px-4 py-3 bg-accent text-white text-sm font-bold disabled:opacity-40';
  return <div className="max-w-lg mx-auto px-4 pt-4 pb-32 space-y-4">
    <h2 className="app-page-title">{t('마이')}</h2>
    <AdaptiveSettings />
    <AiConnection />
    {Capacitor.isNativePlatform() && (
      <section className={section}>
        <h3 className="font-bold text-ink-primary">{t('휴식 타이머 정시 알림')}</h3>
        <p className="text-xs text-ink-secondary leading-relaxed">{t('휴식 완료 알림은 시스템 알림으로 전달됩니다. 무음 모드, 집중 모드 및 배터리 설정에 따라 소리나 전달이 제한될 수 있습니다.')}</p>
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm">{t('알림 권한')} · {t(notificationPermission === 'granted' ? '허용됨' : notificationPermission === 'unknown' ? '확인할 수 없음' : '허용 필요')}</span>
          {notificationPermission !== 'granted' && <button type="button" disabled={notificationBusy} className={button} onClick={() => void updateNotificationAccess(enableRestNotifications)}>{t('허용하기')}</button>}
        </div>
        {Capacitor.getPlatform() === 'android' && <button type="button" disabled={notificationBusy}
          onClick={() => void updateNotificationAccess(openRestCountdownSettings)}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 border-t border-line-subtle text-left text-sm font-semibold text-ink-primary">
          {t('휴식 카운트다운')}
          <ChevronRight size={16} className="shrink-0 text-ink-tertiary" aria-hidden="true" />
        </button>}
        {Capacitor.getPlatform() === 'android' && <div className="flex items-center justify-between gap-3">
          <span className="text-sm">{t('알람 및 리마인더')} · {t(exactAlarmStatus === 'granted' ? '허용됨' : exactAlarmStatus === 'unknown' ? '확인할 수 없음' : '허용 필요')}</span>
          {exactAlarmStatus !== 'granted' && <button type="button" disabled={notificationBusy} className={button} onClick={() => void updateNotificationAccess(openExactAlarmSettings)}>{t('허용하기')}</button>}
        </div>}
      </section>
    )}
    <section className={section}>
      <h3 className="font-bold flex items-center gap-2"><User size={18}/>{t('내 신체 정보')}</h3>
      <div><span className="tds-num text-3xl font-black text-ink-primary">{preferences.weight ? (preferences.weight.kg * unitFactor).toFixed(1) : '—'}</span><span className="ml-2 text-ink-secondary">{weightUnit}</span></div>
      {preferences.weight && <p className="text-xs text-gray-500">{t(preferences.weight.source === 'manual' ? '직접 입력' : '건강 앱에서 가져옴')} · {new Date(preferences.weight.measuredAt).toLocaleString(getLanguage())}</p>}
      <form onSubmit={e => { e.preventDefault(); void action(async () => {
        const value = Number(weightInput) / unitFactor;
        if (!weightInput.trim() || !Number.isFinite(value) || value < 1 || value > 500) { setMessage('체중은 1~500kg 범위로 입력하세요.'); return; }
        saveManualWeight(value); setWeightInput(''); setMessage('체중을 저장했습니다. 자동 가져오기는 꺼졌습니다.');
      }); }} className="flex gap-2">
        <input aria-label={`${t('체중')} (${weightUnit})`} inputMode="decimal" type="number" min={unitFactor} max={500 * unitFactor} step="any" placeholder={`${t('체중')} (${weightUnit})`} value={weightInput} onChange={e => setWeightInput(e.target.value)} className="min-w-0 flex-1 rounded-xl border border-gray-200 dark:border-white/10 bg-transparent p-3"/>
        <button disabled={busy} className={button}>{t('저장')}</button>
      </form>
      <p className="text-xs text-gray-500 leading-relaxed">{t('체중은 새 운동을 시작할 때 기록됩니다. 과거 기록과 기존 볼륨·1RM 계산은 바뀌지 않습니다.')}</p>
    </section>
    <section className={section}>
      <h3 className="font-bold flex items-center gap-2"><Heart size={18}/>{t('건강 앱 연결')}</h3>
      <p className="text-sm font-semibold">{platform === 'web' ? t('모바일 앱에서 연결할 수 있습니다.') : provider}</p>
      {platform !== 'web' && !available && <p className="text-xs text-gray-500">{t('이 기기에서 건강 연결을 사용할 수 없습니다. 지원 여부와 설치 상태를 확인하세요.')}</p>}
      {platform === 'android' && <p className="text-xs text-gray-500">{t('삼성 헬스에서도 Health Connect 공유 권한을 켜 주세요. 연결은 Android 9 이상에서 지원합니다.')}</p>}
      {platform === 'ios' && <p className="text-xs text-gray-500">{t('권한 변경은 Apple 건강의 앱 및 서비스에서 Iron Muscle을 선택하세요.')}</p>}
      {(['autoExport', 'autoWeight'] as const).map(feature => <label key={feature} className="flex items-center justify-between gap-4 py-2 text-sm">
        <span>{t(feature === 'autoExport' ? '완료한 운동 자동 보내기' : '최근 체중 자동 가져오기')}</span>
        <span className="relative inline-flex w-11 h-6 shrink-0">
          <input type="checkbox" role="switch" checked={preferences[feature]} disabled={busy || (!available && !preferences[feature])} onChange={() => void toggle(feature)} className="peer sr-only"/>
          <span className="absolute inset-0 rounded-full bg-gray-200 dark:bg-white/15 peer-checked:bg-accent peer-disabled:opacity-40 peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2"/>
          <span className="absolute left-1 top-1 w-4 h-4 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5 peer-disabled:opacity-60"/>
        </span>
      </label>)}
      <p className="text-xs text-gray-500">{t('운동 시간만 전송합니다. 칼로리는 추정하지 않으며, 워치의 같은 운동과 중복될 수 있습니다.')}</p>
      {preferences.lastWeightSync && <p className="text-xs text-gray-500">{t('마지막 체중 가져오기')} · {new Date(preferences.lastWeightSync).toLocaleString(getLanguage())}</p>}
      {lastSent && <p className="text-xs text-gray-500">{t('마지막 운동 전송')} · {new Date(lastSent.updatedAt).toLocaleString(getLanguage())}</p>}
      <p className="text-sm">{t('전송 대기·실패')} · {pending}</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy || !available || !preferences.autoWeight} onClick={() => void action(async () => { setMessage(await syncWeight() ? '체중을 가져왔습니다.' : '최근 29일의 체중을 확인할 수 없습니다. 건강 앱의 데이터와 읽기 권한을 확인하세요.'); })}>{t('체중 가져오기')}</button>
        <button className={button} disabled={busy || !available || !preferences.autoExport || pending === 0} onClick={() => void action(async () => { await flushWorkoutExports(); setMessage(loadExportJobs().some(j => j.state !== 'sent') ? '전송하지 못한 운동이 남아 있습니다. 건강 앱 권한을 확인하고 다시 시도하세요.' : '운동 전송을 완료했습니다.'); })}>{t('전송 다시 시도')}</button>
        {platform !== 'web' && <button className="text-sm underline px-2 py-3" disabled={busy} onClick={() => void action(openHealthSettings)}>{t('연결 설정 열기')}</button>}
      </div>
      <p className="text-xs text-gray-500">{t('스위치를 끄면 이후 동기화가 중단됩니다. 이미 전송한 운동은 건강 앱에서 직접 삭제할 수 있습니다.')}</p>
    </section>
    {message && <p role="status" className="rounded-2xl bg-accent/10 p-4 text-sm">{t(message)}</p>}
    <section className={section}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h3 className="font-bold flex items-center gap-2"><Dumbbell size={18}/>{t('내 헬스장 기구 관리')}</h3>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-gray-100 dark:bg-white/10 text-gray-500 font-bold">
            {gymState.gyms.length}/3
          </span>
        </div>
        <button
          onClick={() => setIsGymModalOpen(true)}
          className="text-xs font-bold text-accent dark:text-accent-light flex items-center hover:underline"
        >
          {t('기구 편집')} <ChevronRight size={14} />
        </button>
      </div>

      {/* 등록된 헬스장 빠른 전환 칩 (2개 이상일 때) */}
      {gymState.gyms.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          {gymState.gyms.map(gym => {
            const isActive = gym.id === gymState.activeGymId;
            return (
              <button
                key={gym.id}
                type="button"
                onClick={() => {
                  switchActiveGym(gym.id);
                  setGymState(loadGymState());
                  setGymProfile(loadGymProfile());
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition flex items-center gap-1.5 shrink-0 ${
                  isActive
                    ? 'bg-accent text-white shadow-sm'
                    : 'bg-[#F2F2F7] dark:bg-[#252528] text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10'
                }`}
              >
                <span>{gym.name}</span>
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${isActive ? 'bg-white/20 text-white' : 'bg-black/5 dark:bg-white/10 text-gray-500'}`}>
                  {countGymEquipment(gym)}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="bg-[#F2F2F7] dark:bg-[#252528] rounded-2xl p-3.5 space-y-1.5 cursor-pointer hover:opacity-90 transition" onClick={() => setIsGymModalOpen(true)}>
        <div className="flex justify-between items-center">
          <div className="flex items-center gap-2">
            <span className="font-bold text-sm text-[#1D1D1F] dark:text-white">{gymProfile.name}</span>
            <span className="text-[10px] px-2 py-0.5 rounded-md bg-accent/10 text-accent dark:text-accent-light font-bold">
              {t('선택됨')}
            </span>
          </div>
          <span className="text-xs px-2.5 py-0.5 rounded-full bg-accent/15 text-accent dark:text-accent-light font-bold">
            {t('장비')} {countGymEquipment(gymProfile)}{t('개 등록')}
          </span>
        </div>
        <p className="text-xs text-gray-500">
          {gymProfile.includeFreeWeights ? t('바벨·덤벨·맨몸 운동 포함') : t('머신 및 등록 기구만')} · {t('운동 선택 시 최상단 우선 노출')}
        </p>
      </div>
    </section>
    <section data-guide-my-settings className={section}>
      <h3 className="font-bold flex items-center gap-2"><Settings size={18}/>{t('앱 설정')}</h3>
      <LanguageSettings />
      <div className="flex justify-between items-center text-sm min-h-[44px]"><span className="font-medium text-ink-primary">{t('테마')}</span><button onClick={onToggleTheme} className="tds-pressable px-3.5 py-2 rounded-[12px] bg-surface-muted text-ink-primary font-semibold">{t(isDark ? '다크' : '라이트')}</button></div>
      <div className="space-y-2 text-sm">
        <span className="block font-medium text-ink-primary">{t('강조 색상')}</span>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t('강조 색상')}>
          {(['blue', 'green', 'purple'] as const).map(theme => <button key={theme} type="button" aria-pressed={accentTheme === theme}
            onClick={() => onAccentThemeChange(theme)}
            className={`tds-pressable flex items-center gap-2 rounded-[12px] px-3 py-2 font-semibold border transition ${accentTheme === theme ? 'border-accent bg-accent/10 text-accent' : 'border-transparent bg-surface-muted text-ink-secondary'}`}>
            <span className={`h-3 w-3 rounded-full ${theme === 'blue' ? 'bg-[#3182F6]' : theme === 'green' ? 'bg-[#0F766E]' : 'bg-[#6D28D9]'}`} aria-hidden="true" />
            {t(theme === 'blue' ? '파란색' : theme === 'green' ? '초록색' : '보라색')}
          </button>)}
        </div>
      </div>
      <div className="flex justify-between items-center text-sm min-h-[44px]"><span className="font-medium text-ink-primary">{t('표시 무게 단위')}</span><button onClick={() => { onToggleWeightUnit(); setWeightInput(''); }} className="tds-pressable tds-num px-3.5 py-2 rounded-[12px] bg-surface-muted text-ink-primary font-semibold">{weightUnit}</button></div>
      <button
        type="button"
        onClick={() => window.dispatchEvent(new Event('iron_open_guide'))}
        className="tds-pressable w-full flex justify-between items-center text-sm min-h-[44px] pt-2 border-t border-line-subtle"
      >
        <span className="font-medium text-ink-primary flex items-center gap-2">
          <Sparkles size={15} className="text-accent" />
          {t('앱 사용 가이드')}
        </span>
        <ChevronRight size={16} className="text-ink-tertiary" />
      </button>
    </section>
    {Capacitor.getPlatform() === 'web' && isWebPushSupported() && (
      <section className={section}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-bold text-ink-primary">{t('백그라운드 휴식 알림 (PWA 푸시)')}</h3>
            <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
              {webPushConfig?.configured
                ? t('홈 화면에 추가한 앱에서 잠금 화면으로도 휴식 종료 알림을 받을 수 있습니다.')
                : t('Vercel 서버에 VAPID 키와 QStash 환경 변수가 설정되면 활성화됩니다.')}
            </p>
          </div>
          {webPushConfig?.configured && webPushConfig.publicKey && (
            <button
              type="button"
              disabled={webPushBusy}
              onClick={() => void (async () => {
                setWebPushBusy(true);
                try {
                  if (webPushSubscribed) {
                    await unsubscribeWebPush();
                    setWebPushSubscribed(false);
                    showToast(t('백그라운드 푸시 알림이 꺼졌습니다.'), 'info');
                  } else {
                    const sub = await subscribeWebPush(webPushConfig.publicKey!);
                    setWebPushSubscribed(Boolean(sub));
                    showToast(
                      sub ? t('백그라운드 푸시 알림이 켜졌습니다.') : t('브라우저 알림 권한을 허용해 주세요.'),
                      sub ? 'success' : 'warning'
                    );
                  }
                } finally {
                  setWebPushBusy(false);
                }
              })()}
              className={`tds-pressable shrink-0 px-3.5 py-2 rounded-[12px] text-xs font-bold ${
                webPushSubscribed ? 'bg-surface-muted text-ink-primary' : 'bg-accent text-white'
              }`}
            >
              {webPushSubscribed ? t('푸시 끄기') : t('푸시 켜기')}
            </button>
          )}
        </div>
      </section>
    )}
    {Capacitor.getPlatform() === 'android' && <AppUpdates />}
    <RoutineLibrary />
    <details className={section}>
      <summary className="font-bold cursor-pointer flex items-center justify-between">
        <span>{t('복구함')} · {t('백업')}</span>
        <ChevronRight size={16} className="text-ink-tertiary" />
      </summary>
      <div className="pt-3 space-y-4">
        <RecoveryPanel />
        <BackupPanel onRestored={() => {}}/>
      </div>
    </details>
    <details className={section}>
      <summary className="font-bold cursor-pointer"><Shield size={18} className="inline mr-2"/>{t('건강 데이터 개인정보 안내')}</summary>
      <p className="text-sm leading-relaxed">{t('허용한 경우에만 최근 체중을 읽고 완료한 운동을 건강 앱에 저장합니다. Iron Muscle은 건강 데이터를 외부 서버로 보내거나 광고에 사용하지 않습니다. 건강 앱 자체의 동기화 설정은 별도로 적용됩니다.')}</p>
      <p className="text-sm leading-relaxed">{t('체중과 연결 설정은 이 기기에 저장됩니다. 운동 당시 체중은 운동 백업에 포함되지만, 현재 체중·연결 권한·전송 상태는 백업하거나 복원하지 않습니다.')}</p>
      <button className="text-sm underline py-2" disabled={busy} onClick={() => void action(async () => { updateHealthPreferences({ autoWeight: false, weight: undefined, lastWeightSync: undefined }); setMessage('현재 체중을 지웠습니다. 운동 당시 체중은 기존 기록에 보존됩니다.'); })}>{t('현재 체중 지우기')}</button>
    </details>
    <p className="text-center text-xs text-gray-400">Iron Muscle · v{packageJson.version}</p>
    {isGymModalOpen && (
      <GymEquipmentModal
        isOpen={isGymModalOpen}
        onClose={() => setIsGymModalOpen(false)}
        onSaved={() => setGymProfile(loadGymProfile())}
      />
    )}
  </div>;
}

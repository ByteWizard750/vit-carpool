import React, { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_STORAGE_KEY = 'vit_pwa_install_dismissed_at';
const DISMISS_COUNT_KEY = 'vit_pwa_install_dismiss_count';
const FIRST_DISMISS_TTL_MS = 24 * 60 * 60 * 1000; // 1 day after first dismiss
const REPEAT_DISMISS_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days after subsequent dismisses

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return true;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true
  );
}

function isIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) && !(window as any).MSStream;
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  return isIos && isSafari;
}

function wasRecentlyDismissed(): boolean {
  try {
    const raw = localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    const count = Number(localStorage.getItem(DISMISS_COUNT_KEY) || '1');
    const ttl = count <= 1 ? FIRST_DISMISS_TTL_MS : REPEAT_DISMISS_TTL_MS;
    return Number.isFinite(ts) && Date.now() - ts < ttl;
  } catch {
    return false;
  }
}

export const PwaInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosTip, setShowIosTip] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isRunningStandalone() || wasRecentlyDismissed()) return;

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setVisible(true);
    };

    const handleAppInstalled = () => {
      setVisible(false);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    let iosTimer: number | undefined;
    if (isIosSafari()) {
      iosTimer = window.setTimeout(() => {
        if (!isRunningStandalone() && !wasRecentlyDismissed()) {
          setShowIosTip(true);
          setVisible(true);
        }
      }, 2500);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if (iosTimer) window.clearTimeout(iosTimer);
    };
  }, []);

  const handleDismiss = () => {
    setVisible(false);
    try {
      const prevCount = Number(localStorage.getItem(DISMISS_COUNT_KEY) || '0');
      localStorage.setItem(DISMISS_COUNT_KEY, String(prevCount + 1));
      localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage errors
    }
  };

  const handleInstallClick = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setVisible(false);
    }
    setDeferredPrompt(null);
  };

  if (!visible || (!deferredPrompt && !showIosTip)) return null;

  return (
    <div
      id="pwa-install-banner"
      role="region"
      aria-label="Install VIT Carpool App"
      style={{
        position: 'fixed',
        left: '12px',
        right: '12px',
        bottom: 'calc(var(--bottom-nav-height, 64px) + 12px + env(safe-area-inset-bottom, 0px))',
        zIndex: 950,
        maxWidth: '460px',
        margin: '0 auto',
        background: 'rgba(15, 23, 42, 0.94)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
        color: '#ffffff',
        borderRadius: '16px',
        padding: '10px 12px',
        boxShadow: '0 12px 30px rgba(15, 23, 42, 0.28)',
        border: '1px solid rgba(255, 255, 255, 0.12)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
        <img
          src="/icon-192.png"
          alt="VIT Carpool"
          style={{ width: '34px', height: '34px', borderRadius: '9px', flexShrink: 0 }}
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: '13px', fontWeight: 700, lineHeight: 1.2 }}>
            Install VIT Carpool App
          </div>
          <div style={{ fontSize: '11px', color: '#cbd5e1', lineHeight: 1.3, marginTop: '2px' }}>
            {showIosTip ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                Tap <Share size={12} color="#60a5fa" /> then <strong>Add to Home Screen</strong>
              </span>
            ) : (
              'Quick access from your home screen'
            )}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
        {deferredPrompt && (
          <button
            type="button"
            id="btn-pwa-install"
            onClick={handleInstallClick}
            style={{
              background: '#2563eb',
              color: '#ffffff',
              border: 'none',
              borderRadius: '10px',
              padding: '7px 12px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
            }}
          >
            <Download size={13} />
            Install
          </button>
        )}
        <button
          type="button"
          id="btn-pwa-dismiss"
          onClick={handleDismiss}
          aria-label="Dismiss install prompt"
          style={{
            background: 'rgba(255, 255, 255, 0.1)',
            color: '#cbd5e1',
            border: 'none',
            borderRadius: '9px',
            width: '28px',
            height: '28px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            cursor: 'pointer',
          }}
        >
          <X size={15} />
        </button>
      </div>
    </div>
  );
};

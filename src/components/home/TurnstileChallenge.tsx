import { useEffect, useRef, useState } from 'react';

interface Turnstile {
  render(element: HTMLElement, options: {
    sitekey: string;
    action: 'newsletter';
    size: 'flexible';
    callback: (token: string) => void;
    'error-callback': () => void;
    'expired-callback': () => void;
  }): string;
  remove(id: string): void;
}

const browser = window as Window & { turnstile?: Turnstile };
let loading: Promise<Turnstile> | undefined;

function loadTurnstile() {
  if (browser.turnstile) return Promise.resolve(browser.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    function failed() {
      script.remove();
      loading = undefined;
      reject(new Error('Verification failed to load'));
    }
    script.onload = () => browser.turnstile ? resolve(browser.turnstile) : failed();
    script.onerror = failed;
    document.head.append(script);
  });
  return loading;
}

export default function TurnstileChallenge({ siteKey, onToken }: { siteKey: string; onToken: (value: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let remove: (() => void) | undefined;
    function fail() {
      if (cancelled) return;
      onToken('');
      setFailed(true);
    }

    void loadTurnstile().then((turnstile) => {
      if (cancelled || !container.current) return;
      const id = turnstile.render(container.current, {
        sitekey: siteKey,
        action: 'newsletter',
        size: 'flexible',
        callback: (token) => {
          if (!cancelled) {
            setFailed(false);
            onToken(token);
          }
        },
        'error-callback': fail,
        'expired-callback': () => {
          if (!cancelled) onToken('');
        },
      });
      remove = () => turnstile.remove(id);
    }).catch(fail);

    return () => {
      cancelled = true;
      remove?.();
    };
  }, [siteKey, onToken, attempt]);

  return (
    <div className="mt-3">
      <div ref={container} />
      {failed && <button type="button" className="text-sm underline underline-offset-4" onClick={() => {
        setFailed(false);
        setAttempt((value) => value + 1);
      }}>Retry verification</button>}
    </div>
  );
}

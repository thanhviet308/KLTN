let context: AudioContext | undefined;

function audioContext() {
  if (typeof window === 'undefined') return undefined;
  const AudioContextCtor =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextCtor) return undefined;
  if (context && context.state === 'closed') {
    context = undefined;
  }
  context ??= new AudioContextCtor();
  return context;
}

async function readyContext() {
  const audio = audioContext();
  if (!audio) return undefined;
  const state = audio.state as AudioContextState | 'interrupted';
  if (state === 'suspended' || state === 'interrupted') {
    try {
      await audio.resume();
    } catch {
      return undefined;
    }
  }
  return audio.state === 'running' ? audio : undefined;
}

function tone(
  audio: AudioContext,
  frequency: number,
  startsIn: number,
  duration: number,
  volume: number,
) {
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const startsAt = audio.currentTime + startsIn;
  const endsAt = startsAt + duration;
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, startsAt);
  gain.gain.setValueAtTime(0.0001, startsAt);
  gain.gain.exponentialRampToValueAtTime(volume, startsAt + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, endsAt);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(startsAt);
  oscillator.stop(endsAt + 0.02);
}

export function installAudioUnlock() {
  if (typeof window === 'undefined') return () => {};
  let hasInteracted = false;

  const unlock = () => {
    hasInteracted = true;
    if (context && context.state === 'running') return;
    void readyContext();
  };

  const onVisibilityChange = () => {
    if (
      typeof document === 'undefined' ||
      document.visibilityState !== 'visible' ||
      !hasInteracted
    ) {
      return;
    }
    if (context && context.state !== 'running') {
      void readyContext();
    }
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('touchend', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('touchend', unlock);
    window.removeEventListener('keydown', unlock);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  };
}

interface DesktopWindowHook {
  flashWindow?: () => void;
  revealForIncomingCall?: () => void;
}

function desktopHook(): DesktopWindowHook | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as { pingpongDesktop?: DesktopWindowHook }).pingpongDesktop;
}

export async function playMessageSound() {
  desktopHook()?.flashWindow?.();
  const audio = await readyContext();
  if (!audio) return;
  tone(audio, 660, 0, 0.09, 0.07);
  tone(audio, 880, 0.08, 0.12, 0.06);
}

export function startIncomingCallRingtone() {
  desktopHook()?.revealForIncomingCall?.();
  let stopped = false;
  const ring = async () => {
    const audio = await readyContext();
    if (!audio || stopped) return;
    tone(audio, 440, 0, 0.3, 0.08);
    tone(audio, 554, 0.34, 0.3, 0.08);
    tone(audio, 659, 0.68, 0.38, 0.08);
  };
  void ring();
  const timer = window.setInterval(() => void ring(), 2400);
  return () => {
    stopped = true;
    window.clearInterval(timer);
  };
}

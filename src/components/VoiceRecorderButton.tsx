import { useEffect, useRef, useState } from 'react';
import { Mic, Square } from 'lucide-react';

const MAX_SECONDS = 60;

// Records a short encrypted voice note in the browser. The recording stays on the device
// until the caller encrypts it with the message envelope.
export function VoiceRecorderButton({
  onRecorded,
  disabled = false,
  onError,
}: {
  onRecorded: (file: File) => void;
  disabled?: boolean;
  onError?: (message: string) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const cancelledRef = useRef(false);

  function stopTracks() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (timerRef.current) { window.clearInterval(timerRef.current); timerRef.current = null; }
  }

  useEffect(() => () => {
    cancelledRef.current = true;
    try { recorderRef.current?.stop(); } catch { /* already stopped */ }
    stopTracks();
  }, []);

  async function start() {
    if (disabled || recording) return;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onError?.('Voice recording is not supported in this browser. Use a recent Chrome, Edge, or Safari.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = preferred.find((type) => MediaRecorder.isTypeSupported(type)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      cancelledRef.current = false;
      recorder.ondataavailable = (event) => { if (event.data && event.data.size > 0) chunksRef.current.push(event.data); };
      recorder.onstop = () => {
        stopTracks();
        setRecording(false);
        setSeconds(0);
        const stoppedByUser = !cancelledRef.current;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (!stoppedByUser || blob.size === 0) return;
        if (blob.size > 2.5 * 1024 * 1024) { onError?.('That voice note is too large. Keep it under one minute.'); return; }
        const extension = (recorder.mimeType || 'audio/webm').includes('mp4') ? 'm4a' : 'webm';
        onRecorded(new File([blob], `voice-note-${Date.now()}.${extension}`, { type: (recorder.mimeType || 'audio/webm').split(';')[0] }));
      };
      recorder.start();
      setRecording(true);
      setSeconds(0);
      timerRef.current = window.setInterval(() => {
        setSeconds((value) => {
          if (value + 1 >= MAX_SECONDS) {
            try { recorder.stop(); } catch { /* ignore */ }
            return 0;
          }
          return value + 1;
        });
      }, 1000);
    } catch (err) {
      stopTracks();
      const message = err instanceof Error && /denied|NotAllowed/i.test(err.name) ? 'Microphone access was blocked. Allow the microphone in your browser to record a voice note.' : 'Could not start voice recording. Check your microphone and try again.';
      onError?.(message);
    }
  }

  function stop() {
    try { recorderRef.current?.stop(); } catch { /* ignore */ }
  }

  return (
    <button
      type="button"
      onClick={() => (recording ? stop() : void start())}
      disabled={disabled}
      className={`inline-flex h-[46px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[11px] font-extrabold transition disabled:opacity-40 ${recording ? 'border-danger-border bg-danger-bg text-danger-fg' : 'border-ink/10 bg-white text-ink/60 hover:border-ink/25 hover:text-ink'}`}
      aria-label={recording ? 'Stop recording voice note' : 'Record a voice note'}
      title={recording ? `Stop recording (${MAX_SECONDS - seconds}s left)` : 'Record a voice note'}
    >
      {recording ? <Square size={13} /> : <Mic size={14} />}
      {recording ? `${MAX_SECONDS - seconds}s` : 'Voice'}
    </button>
  );
}

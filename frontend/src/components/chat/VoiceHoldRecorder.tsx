import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { api } from "../../lib/api";

type Props = {
  onSendUrl: (audioUrlWithDur: string) => void; // url|DUR=xx
};

const MAX_SECONDS = 300;
const CANCEL_PX = 120; // slide left this far to throw the clip away
const LOCK_PX = 80; // slide up this far to keep recording hands-free
const TAP_MS = 350; // a shorter press locks instead of sending

type Phase = "idle" | "recording" | "sending";
type PendingAction = "send" | "lock" | "cancel";

export default function VoiceHoldRecorder({ onSendUrl }: Props) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [locked, setLocked] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");
  const [dragX, setDragX] = useState(0);
  const [dragY, setDragY] = useState(0);

  const secondsRef = useRef(0);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const downAtRef = useRef(0);
  const readyRef = useRef(false);
  const lockedRef = useRef(false);
  const cancelledRef = useRef(false);
  const pendingRef = useRef<PendingAction | null>(null);
  const stopTimerRef = useRef<number | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const formatDuration = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  };

  const releaseStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  };

  const clearClock = () => {
    if (stopTimerRef.current) {
      window.clearInterval(stopTimerRef.current);
      stopTimerRef.current = null;
    }
  };

  const reset = () => {
    clearClock();
    releaseStream();
    mediaRecorderRef.current = null;
    chunksRef.current = [];
    secondsRef.current = 0;
    readyRef.current = false;
    lockedRef.current = false;
    cancelledRef.current = false;
    pendingRef.current = null;
    setSeconds(0);
    setLocked(false);
    setDragX(0);
    setDragY(0);
    setPhase("idle");
  };

  const upload = async (blob: Blob, duration: number) => {
    setPhase("sending");
    try {
      const ext = blob.type.includes("mp4") ? "mp4" : "webm";
      const formData = new FormData();
      formData.append("file", blob, `voice-${Date.now()}.${ext}`);

      const res = await api.post("/api/upload", formData);
      const finalUrl = res.data?.file?.url;

      if (!finalUrl) {
        setError("Could not send the voice note. Please try again.");
        setPhase("idle");
        return;
      }

      onSendUrl(`${finalUrl}|DUR=${duration}`);
      setPhase("idle");
    } catch (err) {
      console.log(err);
      setError("Could not send the voice note. Please try again.");
      setPhase("idle");
    }
  };

  const stopRecording = () => {
    clearClock();
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== "inactive") rec.stop();
    else if (pendingRef.current === "cancel") reset();
  };

  const lockNow = () => {
    lockedRef.current = true;
    setLocked(true);
    setDragX(0);
    setDragY(0);
  };

  const applyPending = () => {
    const action = pendingRef.current;
    if (!action) return;
    pendingRef.current = null;
    if (action === "lock") lockNow();
    if (action === "send") stopRecording();
    if (action === "cancel") {
      cancelledRef.current = true;
      stopRecording();
    }
  };

  const startRecording = async () => {
    try {
      setError("");
      chunksRef.current = [];
      cancelledRef.current = false;

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
        ? "audio/webm"
        : MediaRecorder.isTypeSupported("audio/mp4")
        ? "audio/mp4"
        : "";

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };

      recorder.onstop = () => {
        clearClock();
        const duration = secondsRef.current;
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        const failed = chunksRef.current.length === 0;
        const wasCancelled = cancelledRef.current;

        releaseStream();
        setPhase("idle");
        setLocked(false);
        lockedRef.current = false;
        readyRef.current = false;
        setDragX(0);
        setDragY(0);
        setSeconds(0);
        secondsRef.current = 0;
        chunksRef.current = [];

        if (wasCancelled) return;

        if (failed) {
          setError("Recording failed — check your microphone and try again");
          return;
        }

        void upload(blob, duration);
      };

      recorder.start();
      readyRef.current = true;
      setPhase("recording");

      setSeconds(0);
      secondsRef.current = 0;
      stopTimerRef.current = window.setInterval(() => {
        secondsRef.current += 1;
        setSeconds(secondsRef.current);
        if (secondsRef.current >= MAX_SECONDS) stopRecording();
      }, 1000);

      applyPending();
    } catch (err) {
      console.log(err);
      setError("Microphone permission is required to record a voice note");
      reset();
    }
  };

  const onDrag = (x: number, y: number) => {
    if (!readyRef.current || lockedRef.current) return;

    const dx = x - startXRef.current;
    const dy = y - startYRef.current;

    setDragX(Math.max(0, dx));
    setDragY(Math.min(0, dy));

    if (dy < -LOCK_PX) {
      lockNow();
      return;
    }

    if (dx < -CANCEL_PX) {
      cancelledRef.current = true;
      pendingRef.current = null;
      stopRecording();
    }
  };

  /* Release sends the clip, like WhatsApp. A short tap keeps recording. */
  const onRelease = () => {
    if (lockedRef.current) return;
    if (cancelledRef.current) return;

    const held = Date.now() - downAtRef.current;
    const action: PendingAction = held < TAP_MS ? "lock" : "send";

    if (!readyRef.current) {
      pendingRef.current = action;
      return;
    }

    if (action === "lock") lockNow();
    else stopRecording();
  };

  const beginHold = (e: ReactPointerEvent) => {
    if (phase !== "idle") return;

    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    downAtRef.current = Date.now();
    pendingRef.current = null;
    void startRecording();

    const move = (ev: PointerEvent) => onDrag(ev.clientX, ev.clientY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      onRelease();
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const stopAndSend = () => {
    pendingRef.current = null;
    stopRecording();
  };

  const discard = () => {
    cancelledRef.current = true;
    stopRecording();
  };

  /* ---------------- sending ---------------- */
  if (phase === "sending") {
    return (
      <div className="voice-panel">
        <div className="voice-live">
          <span className="voice-spinner" aria-hidden="true" />
          <span className="voice-timer quiet">Sending…</span>
          <span className="voice-grow" />
          <span className="voice-hint">Voice note</span>
        </div>
      </div>
    );
  }

  /* ---------------- recording ---------------- */
  if (phase === "recording") {
    return (
      <div className="voice-panel">
        <div className={`voice-live${locked ? " locked" : ""}`}>
          <button
            type="button"
            className="voice-live-btn"
            onClick={() => (locked ? stopAndSend() : lockNow())}
            style={{ transform: `translate(${dragX}px, ${dragY}px)` }}
            aria-label={locked ? "Send voice note" : "Recording"}
          >
            {locked ? "■" : "●"}
          </button>

          <span className="voice-timer">{formatDuration(seconds)}</span>

          <div className="voice-bars" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>

          <span className="voice-grow" />

          {locked ? (
            <>
              <button
                type="button"
                className="voice-mini"
                onClick={discard}
                aria-label="Discard recording"
              >
                ✕
              </button>
              <button
                type="button"
                className="voice-mini send"
                onClick={stopAndSend}
                aria-label="Send voice note"
              >
                ➤
              </button>
            </>
          ) : (
            <>
              <span className="voice-hint">◀ Slide to cancel</span>
              <button
                type="button"
                className="voice-mini"
                onClick={lockNow}
                aria-label="Lock recording"
              >
                🔒
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  /* ---------------- idle ---------------- */
  return (
    <>
      <button
        type="button"
        className="voice-mic"
        onPointerDown={beginHold}
        aria-label="Hold to record a voice note"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
          <path
            fill="currentColor"
            d="M12 14a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v5a3 3 0 0 0 3 3Zm5-3a1 1 0 1 0-2 0 3 3 0 0 1-6 0 1 1 0 1 0-2 0 5 5 0 0 0 4 4.9V19H9a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-3.1A5 5 0 0 0 17 11Z"
          />
        </svg>
      </button>

      {error && (
        <div className="voice-panel">
          <span className="voice-error">{error}</span>
        </div>
      )}
    </>
  );
}

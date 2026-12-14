import { useEffect, useMemo, useRef, useState } from "react";
import Icon from "../Icon";
import { mediaUrl } from "../../lib/api";

type Props = {
  url: string; // url|DUR=12
  self: boolean;
};

export default function VoiceMessageBubble({ url }: Props) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);

  const parts = url.split("|DUR=");
  const audioUrl = mediaUrl(parts[0]);
  const msgDur = parts[1] ? parseInt(parts[1]) : 0;

  // Bars come from the file url, so the same voice note always looks the same
  // and nothing random runs while React renders.
  const bars = useMemo(() => {
    let seed = 7;
    for (let i = 0; i < url.length; i++) {
      seed = (seed * 31 + url.charCodeAt(i)) % 100000;
    }

    const heights: number[] = [];
    for (let i = 0; i < 24; i++) {
      seed = (seed * 9301 + 49297) % 233280;
      heights.push(6 + (seed % 20));
    }
    return heights;
  }, [url]);

  const format = (sec: number) => {
    if (!isFinite(sec) || isNaN(sec)) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  };

  const safeDuration =
    msgDur > 0 ? msgDur : isFinite(duration) && !isNaN(duration) ? duration : 0;
  const safeCurrent = isFinite(current) && !isNaN(current) ? current : 0;
  const progress = safeDuration > 0 ? (safeCurrent / safeDuration) * 100 : 0;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onLoaded = () => {
      const d = audio.duration;
      if (isFinite(d) && !isNaN(d)) setDuration(d || 0);
    };

    const onTime = () => setCurrent(audio.currentTime || 0);

    const onEnd = () => {
      setIsPlaying(false);
      setCurrent(0);
    };

    audio.addEventListener("loadedmetadata", onLoaded);
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("ended", onEnd);

    return () => {
      audio.removeEventListener("loadedmetadata", onLoaded);
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("ended", onEnd);
    };
  }, [audioUrl]);

  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
      return;
    }

    try {
      await audio.play();
      setIsPlaying(true);
    } catch (e) {
      console.log("Audio play blocked:", e);
    }
  };

  return (
    <div className="voice-bubble">
      <audio ref={audioRef} src={audioUrl} preload="metadata" />

      <button
        type="button"
        className="voice-play"
        onClick={toggle}
        aria-label={isPlaying ? "Pause voice note" : "Play voice note"}
      >
        {isPlaying ? (
          <Icon name="pause" size={14} />
        ) : (
          <Icon name="play" size={14} />
        )}
      </button>

      <div className="voice-bubble-body">
        <div className="voice-bubble-bars">
          {bars.map((h, i) => {
            const barPos = (i / bars.length) * 100;
            return (
              <span
                key={i}
                className={barPos <= progress ? "on" : ""}
                style={{ height: h }}
              />
            );
          })}
        </div>

        <div className="voice-meta">
          <span>{format(safeCurrent)}</span>
          <span>{format(safeDuration)}</span>
        </div>
      </div>
    </div>
  );
}

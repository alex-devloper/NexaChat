import { useEffect, useRef, useState } from "react";

import Icon from "../Icon";
import { getIceServers, STUN_SERVERS } from "../../lib/ice";
import type { Socket } from "socket.io-client";

export type CallMode = "audio" | "video";

type Props = {
  socket: Socket;
  callId: string;
  peerId: string;
  peerName: string;
  peerProfilePic?: string;
  mode: CallMode;
  direction: "outgoing" | "incoming";
  incomingOffer?: RTCSessionDescriptionInit | null;
  onClose: () => void;
};

type Status = "preparing" | "ringing" | "connecting" | "active" | "ended";

/** Payload of every call socket event this overlay listens to. */
type CallEvent = {
  callId?: string;
  candidate?: RTCIceCandidateInit & { type?: string };
  answer?: RTCSessionDescriptionInit;
  offer?: RTCSessionDescriptionInit;
  reason?: string;
  ringing?: boolean;
};

const MEDIA_TIMEOUT_MS = 25_000;
const ACK_TIMEOUT_MS = 8_000;
const RING_TIMEOUT_MS = 55_000;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** getUserMedia can hang on an unanswered permission prompt. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) =>
      window.setTimeout(() => reject(new Error("media-timeout")), ms)
    ),
  ]);
}

const formatDuration = (total: number) => {
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
};

const reasonText = (reason?: string) => {
  switch (reason) {
    case "declined":
      return "Call declined";
    case "no-answer":
      return "No answer";
    case "busy":
      return "User is on another call";
    case "disconnected":
      return "Call dropped";
    default:
      return "Call ended";
  }
};

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

export default function CallOverlay({
  socket,
  callId,
  peerId,
  peerName,
  peerProfilePic,
  mode,
  direction,
  incomingOffer,
  onClose,
}: Props) {
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const endedRef = useRef(false);
  const dropTimerRef = useRef<number | null>(null);
  const restartAttemptsRef = useRef(0);

  const [status, setStatus] = useState<Status>("preparing");
  const [message, setMessage] = useState("");
  // Shown under the status when a call fails, so a screenshot says what the
  // network actually offered instead of us guessing.
  const [diagnostic, setDiagnostic] = useState("");
  const localTypesRef = useRef<Set<string>>(new Set());
  const remoteTypesRef = useRef<Set<string>>(new Set());
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(mode !== "video");
  const [speakerOn, setSpeakerOn] = useState(true);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [remoteRinging, setRemoteRinging] = useState(false);
  const [seconds, setSeconds] = useState(0);
  // Relay state comes from the backend right before the call starts.
  const turnRef = useRef(false);

  /** Show a final line, then close the overlay. Runs at most once. */
  const finish = (text: string) => {
    if (endedRef.current) return;
    endedRef.current = true;
    try {
      const native = (window as any).NexaChatNative;
      if (native && typeof native.stopCallService === "function") {
        native.stopCallService();
      }
    } catch {
      // ignore
    }
    setMessage(text);
    setStatus("ended");
    window.setTimeout(() => onClose(), 2200);
  };

  // Timeout effects below run on status changes only. A ref lets them call the
  // latest finish without putting it in the dependency list, which would
  // restart the timers on every render.
  const finishRef = useRef(finish);
  useEffect(() => {
    finishRef.current = finish;
  });

  useEffect(() => {
    let cancelled = false;

    // Peer connection is created after ICE servers are fetched, so the relay
    // (TURN) is configured at construction time instead of via setConfiguration.
    let pc!: RTCPeerConnection;

    // One stream for everything the peer sends: audio and video arrive as
    // separate tracks, and a <video> only renders tracks present in the
    // stream it is bound to.
    const remoteStream = new MediaStream();
    remoteStreamRef.current = remoteStream;

    const matches = (data: CallEvent) => String(data?.callId || "") === callId;

    const playRemote = () => {
      void remoteVideoRef.current?.play().catch(() => {});
      void remoteAudioRef.current?.play().catch(() => {});
    };

    const attachRemoteTrack = (track: MediaStreamTrack) => {
      if (!remoteStream.getTracks().some((t) => t.id === track.id)) {
        remoteStream.addTrack(track);
      }

      const video = remoteVideoRef.current;
      if (video && (track.kind === "video" || video.srcObject !== remoteStream)) {
        // Rebinding makes the element pick up a video track that arrived
        // after it already started playing the audio track.
        video.srcObject = null;
        video.srcObject = remoteStream;
      }

      const audio = remoteAudioRef.current;
      if (audio && audio.srcObject !== remoteStream) {
        audio.srcObject = remoteStream;
      }

      playRemote();
    };

    const summarize = () =>
      `turn:${turnRef.current ? "on" : "off"} local:[${
        [...localTypesRef.current].join(",") || "-"
      }] remote:[${[...remoteTypesRef.current].join(",") || "-"}]`;

    const flushIce = async () => {
      const pending = pendingIceRef.current;
      pendingIceRef.current = [];

      for (const candidate of pending) {
        try {
          await pc.addIceCandidate(candidate);
        } catch {
          /* a stale candidate is harmless */
        }
      }
    };

    const onRinging = (data: CallEvent) => {
      if (!matches(data)) return;
      // The server first says whether the phone is reachable, then the
      // callee device confirms ringing (socket or FCM push receipt).
      setRemoteRinging(!!data.ringing);
      setStatus((current) => (current === "preparing" ? "ringing" : current));
    };

    const onAnswered = async (data: CallEvent) => {
      if (direction !== "outgoing" || !matches(data) || !data?.answer) return;

      try {
        await pc.setRemoteDescription(data.answer);
        await flushIce();
        setStatus((current) => (current === "ended" ? current : "connecting"));
      } catch (err) {
        console.error("could not apply the answer", err);
        socket.emit("callEnded", { callId });
        finish("Call could not connect. Please try again.");
      }
    };

    const onIce = (data: CallEvent) => {
      if (!matches(data) || !data?.candidate) return;

      remoteTypesRef.current.add(
        data.candidate.type ||
          (String(data.candidate.candidate || "").match(/\btyp\s+(\w+)/)?.[1] ??
            "host")
      );

      if (!pc || !pc.remoteDescription) {
        pendingIceRef.current.push(data.candidate);
        return;
      }

      void pc.addIceCandidate(data.candidate).catch(() => {});
    };

    const onRejected = (data: CallEvent) => {
      if (!matches(data)) return;
      finish(
        data?.reason === "no-answer"
          ? `${peerName} did not answer`
          : reasonText(data?.reason).toLowerCase().startsWith("call")
          ? `${peerName} ${reasonText(data?.reason).toLowerCase()}`
          : reasonText(data?.reason)
      );
    };

    const onEnded = (data: CallEvent) => {
      if (!matches(data)) return;
      finish(reasonText(data?.reason));
    };

    const onBusy = (data: CallEvent) => {
      if (matches(data)) finish("User is on another call");
    };

    const onFailed = (data: CallEvent) => {
      if (matches(data)) finish(data?.reason || "Call failed");
    };

    // ICE restart from the caller after a network path change.
    const onRenegotiated = async (data: CallEvent) => {
      if (direction !== "incoming" || !matches(data) || !data?.offer) return;

      try {
        await pc.setRemoteDescription(data.offer);
        await flushIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("callRenegotiateAnswer", { callId, answer });
      } catch (err) {
        console.error("could not answer ICE restart", err);
      }
    };

    const onRenegotiatedAnswer = async (data: CallEvent) => {
      if (direction !== "outgoing" || !matches(data) || !data?.answer) return;

      try {
        await pc.setRemoteDescription(data.answer);
        await flushIce();
      } catch (err) {
        console.error("could not apply ICE restart answer", err);
      }
    };

    socket.on("callRinging", onRinging);
    socket.on("callAnswered", onAnswered);
    socket.on("iceCandidate", onIce);
    socket.on("callRejected", onRejected);
    socket.on("callEnded", onEnded);
    socket.on("callBusy", onBusy);
    socket.on("callFailed", onFailed);
    socket.on("callRenegotiated", onRenegotiated);
    socket.on("callRenegotiatedAnswer", onRenegotiatedAnswer);

    const start = async (streamPromise: Promise<MediaStream>) => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new DOMException("Media API missing", "NotSupportedError");
        }

        // Media first, negotiation second: both sides already own their
        // tracks when the offer/answer is built, so the SDP advertises the
        // real audio/video from the start (no renegotiation, no black sides).
        const stream = await streamPromise;

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        localStreamRef.current = stream;

        if (localVideoRef.current && mode === "video") {
          localVideoRef.current.srcObject = stream;
          void localVideoRef.current.play().catch(() => {});
        }

        for (const track of stream.getTracks()) {
          pc.addTrack(track, stream);
        }

        if (direction === "outgoing") {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);

          socket.emit("callUser", {
            callId,
            toUserId: peerId,
            callType: mode,
            offer,
          });
        } else {
          if (!incomingOffer) throw new Error("Missing offer");

          await pc.setRemoteDescription(incomingOffer);
          await flushIce();

          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          socket.emit("callAnswer", { callId, answer });
          setStatus("connecting");
        }
      } catch (err) {
        const error = err as DOMException;
        console.error("call could not start", err);

        if (direction === "outgoing") {
          socket.emit("callEnded", { callId });
        } else {
          socket.emit("callRejected", { callId, reason: "failed" });
        }

        finish(
          error?.name === "NotAllowedError"
            ? "Camera and microphone permission is required"
            : error?.name === "NotFoundError"
            ? "No camera or microphone found"
            : error?.message === "media-timeout"
            ? "Camera permission was not answered"
            : "Could not start the call"
        );
      }
    };

    // Relay credentials arrive from the server first, otherwise the call is
    // limited to the same network. Applied before any offer is built, so the
    // gathered candidates include the relay.
    void (async () => {
      // React StrictMode mounts twice in development: the throwaway mount is
      // cancelled before this runs, so only the live call is placed.
      if (cancelled) return;

      // Start camera/mic capture at once and fetch the relay list in
      // parallel. Waiting for both one after the other made Accept take
      // several seconds before the answer left the phone.
      const mediaPromise = withTimeout(
        (async () => {
          if (!navigator.mediaDevices?.getUserMedia) {
            throw new DOMException("Media API missing", "NotSupportedError");
          }
          return navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
            video:
              mode === "video"
                ? {
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    facingMode: "user",
                  }
                : false,
          });
        })(),
        MEDIA_TIMEOUT_MS
      );
      // Avoid an unhandled rejection while the relay list is still loading.
      mediaPromise.catch(() => {});
      mediaPromise
        .then((stream) => {
          if (cancelled) stream.getTracks().forEach((track) => track.stop());
        })
        .catch(() => {});

      let iceServers: RTCIceServer[] = STUN_SERVERS;
      let turn = false;
      try {
        const ice = await getIceServers();
        if (cancelled) return;
        turn = ice.turn;
        if (ice.servers?.length) iceServers = ice.servers;
      } catch {
        /* STUN only */
      }

      if (cancelled) return;

      turnRef.current = turn;

      pc = new RTCPeerConnection({ iceServers });
      pcRef.current = pc;

      pc.ontrack = (event) => attachRemoteTrack(event.track);

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          const type =
            event.candidate.type ||
            (String(event.candidate.candidate || "").match(
              /\btyp\s+(\w+)/
            )?.[1] ??
              "host");
          localTypesRef.current.add(type);
          socket.emit("iceCandidate", { callId, candidate: event.candidate });
        } else {
          localTypesRef.current.add("done");
        }
      };

      const clearDropTimer = () => {
        if (dropTimerRef.current !== null) {
          window.clearTimeout(dropTimerRef.current);
          dropTimerRef.current = null;
        }
      };

      const isConnected = () =>
        pc.connectionState === "connected" ||
        pc.iceConnectionState === "connected" ||
        pc.iceConnectionState === "completed";

      const dropCall = () => {
        clearDropTimer();
        if (endedRef.current) return;
        console.error("call media path failed", {
          ice: pc.iceConnectionState,
          connection: pc.connectionState,
          gathering: pc.iceGatheringState,
          turn: turnRef.current,
        });
        socket.emit("callEnded", { callId });
        setDiagnostic(summarize());
        finish(
          turnRef.current
            ? `Call dropped (ICE ${pc.iceConnectionState}). Please try again.`
            : "Call dropped: the relay is not set up on the server yet."
        );
      };

      function armDropTimer(delay: number) {
        clearDropTimer();
        dropTimerRef.current = window.setTimeout(() => {
          dropTimerRef.current = null;
          if (endedRef.current || isConnected()) return;

          if (direction === "outgoing" && restartAttemptsRef.current < 2) {
            void restartIce();
            return;
          }

          dropCall();
        }, delay);
      }

      // The caller sends a fresh offer (ICE restart) when the network path
      // breaks, for example when a phone moves from Wi-Fi to mobile data.
      const restartIce = async () => {
        if (endedRef.current || isConnected()) return;
        if (restartAttemptsRef.current >= 2) {
          dropCall();
          return;
        }
        restartAttemptsRef.current += 1;

        try {
          pc.restartIce();
          const offer = await pc.createOffer({ iceRestart: true });
          await pc.setLocalDescription(offer);
          socket.emit("callRenegotiate", { callId, offer });
        } catch (err) {
          console.error("ICE restart failed", err);
          dropCall();
          return;
        }

        armDropTimer(10_000);
      };

      const markActive = () => {
        clearDropTimer();
        restartAttemptsRef.current = 0;
        setStatus((current) => (current === "ended" ? current : "active"));
        playRemote();
      };

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState;

        // ICE reaches "connected" before the full peer connection state does
        // on some phones. Treat either as connected so audio starts at once.
        if (state === "connected" || isConnected()) {
          markActive();
          return;
        }

        // Mobile networks drop and recover paths often. Wait before reacting,
        // and let the caller try an ICE restart before ending the call. The
        // receiver waits longer for that restart offer to arrive.
        if (state === "disconnected") {
          if (dropTimerRef.current === null) {
            armDropTimer(direction === "outgoing" ? 8_000 : 25_000);
          }
        } else if (state === "failed") {
          armDropTimer(direction === "outgoing" ? 1_200 : 18_000);
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (isConnected()) markActive();
      };

      if (!cancelled) await start(mediaPromise);
    })();

    return () => {
      cancelled = true;

      socket.off("callRinging", onRinging);
      socket.off("callAnswered", onAnswered);
      socket.off("iceCandidate", onIce);
      socket.off("callRejected", onRejected);
      socket.off("callEnded", onEnded);
      socket.off("callBusy", onBusy);
      socket.off("callFailed", onFailed);
      socket.off("callRenegotiated", onRenegotiated);
      socket.off("callRenegotiatedAnswer", onRenegotiatedAnswer);

      // Never leave a ghost call behind: the server keeps the ring alive until
      // it is told otherwise.
      if (!endedRef.current) socket.emit("callEnded", { callId });

      if (dropTimerRef.current !== null) {
        window.clearTimeout(dropTimerRef.current);
        dropTimerRef.current = null;
      }

      localStreamRef.current?.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
      remoteStream.getTracks().forEach((track) => track.stop());

      const livePc = pcRef.current;
      if (livePc) {
        livePc.ontrack = null;
        livePc.onicecandidate = null;
        livePc.onconnectionstatechange = null;
        livePc.oniceconnectionstatechange = null;
        livePc.close();
        if (pcRef.current === livePc) pcRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [callId]);

  /* Call duration */
  useEffect(() => {
    if (status !== "active") return;
    const id = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [status]);

  /* Safety nets */
  useEffect(() => {
    if (status === "ended") return;

    if (direction === "incoming") return;

    if (status === "preparing" || status === "ringing") {
      // The caller must hear something back from the server, otherwise the
      // call never left this device (offline, expired session, …).
      const id = window.setTimeout(() => {
        if (endedRef.current || status !== "preparing") return;
        socket.emit("callEnded", { callId });
        finishRef.current("Could not reach the server. Check your connection.");
      }, ACK_TIMEOUT_MS);
      return () => window.clearTimeout(id);
    }
  }, [direction, status, socket, callId]);

  useEffect(() => {
    if (direction !== "outgoing" || status === "active" || status === "ended") {
      return;
    }

    const id = window.setTimeout(() => {
      if (endedRef.current) return;
      socket.emit("callEnded", { callId });
      finishRef.current("No answer");
    }, RING_TIMEOUT_MS);

    return () => window.clearTimeout(id);
  }, [direction, status, socket, callId]);

  /* Some browsers keep a remote <video> black until playback is retried. */
  useEffect(() => {
    if (mode !== "video" || status !== "active") return;

    const id = window.setInterval(() => {
      const video = remoteVideoRef.current;
      const stream = remoteStreamRef.current;
      if (!video || !stream || video.videoWidth > 0) return;
      if (!stream.getVideoTracks().some((t) => t.readyState === "live")) return;

      video.srcObject = null;
      video.srcObject = stream;
      void video.play().catch(() => {});
    }, 2000);

    return () => window.clearInterval(id);
  }, [mode, status]);

  /* Controls */
  const hangUp = () => {
    if (!endedRef.current) socket.emit("callEnded", { callId });
    endedRef.current = true;
    try {
      const native = (window as any).NexaChatNative;
      if (native && typeof native.stopCallService === "function") {
        native.stopCallService();
      }
    } catch {
      // ignore
    }
    onClose();
  };

  const minimizeCall = () => {
    try {
      const native = (window as any).NexaChatNative;
      if (native && typeof native.minimizeApp === "function") {
        native.minimizeApp();
      }
    } catch {
      // ignore
    }
  };

  let canMinimize = false;
  try {
    const native = (window as any).NexaChatNative;
    canMinimize = !!(native && typeof native.minimizeApp === "function");
  } catch {
    canMinimize = false;
  }

  const toggleMute = () => {
    const next = !muted;
    localStreamRef.current?.getAudioTracks().forEach((track) => {
      track.enabled = !next;
    });
    setMuted(next);
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    localStreamRef.current?.getVideoTracks().forEach((track) => {
      track.enabled = !next;
    });
    setCameraOff(next);
  };

  const toggleSpeaker = () => {
    setSpeakerOn((current) => !current);
  };

  // Speaker/earpiece routing is controlled by the native audio manager on the
  // APK; the volume fallback only applies in a plain browser.
  useEffect(() => {
    let native: any = null;
    try {
      native = (window as any).NexaChatNative;
      if (native && typeof native.setSpeakerphoneOn === "function") {
        native.setSpeakerphoneOn(speakerOn);
      }
    } catch {
      native = null;
    }

    const audio = remoteAudioRef.current;
    if (audio) {
      audio.volume = native?.setSpeakerphoneOn ? 1 : speakerOn ? 1 : 0.35;
    }
  }, [speakerOn]);

  useEffect(() => {
    return () => {
      try {
        const native = (window as any).NexaChatNative;
        if (native && typeof native.resetCallAudio === "function") {
          native.resetCallAudio();
        }
        if (native && typeof native.stopCallService === "function") {
          native.stopCallService();
        }
      } catch {
        // ignore
      }
    };
  }, []);

  // Keep the call alive when the app is minimized: a native foreground
  // service holds the process and microphone/camera while the user does
  // other work. Start it only after media permission succeeded (status leaves
  // "preparing"), because Android needs mic/camera access for this service.
  const callLive = status !== "preparing" && status !== "ended";
  useEffect(() => {
    let native: any = null;
    try {
      native = (window as any).NexaChatNative;
    } catch {
      native = null;
    }

    if (native && typeof native.cancelIncomingCall === "function") {
      try {
        native.cancelIncomingCall();
      } catch {
        // ignore
      }
    }

    if (!callLive) return;

    if (native && typeof native.startCallService === "function") {
      try {
        native.startCallService(peerName || "", mode === "video");
      } catch {
        // ignore
      }
    }

    return () => {
      try {
        native?.stopCallService?.();
      } catch {
        // ignore
      }
    };
  }, [callLive, peerName, mode]);

  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  // End from the ongoing-call notification, and send Android back to the
  // background (minimize) instead of closing the call screen.
  useEffect(() => {
    const endNow = () => {
      if (!endedRef.current) socket.emit("callEnded", { callId });
      endedRef.current = true;
      try {
        const native = (window as any).NexaChatNative;
        if (native && typeof native.stopCallService === "function") {
          native.stopCallService();
        }
      } catch {
        // ignore
      }
      closeRef.current();
    };

    const checkPendingEnd = () => {
      let pending = false;
      try {
        const native = (window as any).NexaChatNative;
        pending = !!(
          native?.consumePendingEndCall && native.consumePendingEndCall()
        );
      } catch {
        pending = false;
      }
      if (pending) endNow();
    };

    const onEndEvent = () => {
      try {
        const native = (window as any).NexaChatNative;
        if (native?.consumePendingEndCall) native.consumePendingEndCall();
      } catch {
        // ignore
      }
      endNow();
    };

    const onBackRequest = (event: Event) => {
      try {
        const native = (window as any).NexaChatNative;
        if (native && typeof native.minimizeApp === "function") {
          event.preventDefault();
          native.minimizeApp();
        }
      } catch {
        // ignore
      }
    };

    window.addEventListener("nexa:end-call", onEndEvent);
    window.addEventListener("nexa:open-url", checkPendingEnd);
    window.addEventListener("nexa:app-resume", checkPendingEnd);
    window.addEventListener("nexa:back-request", onBackRequest);
    checkPendingEnd();

    return () => {
      window.removeEventListener("nexa:end-call", onEndEvent);
      window.removeEventListener("nexa:open-url", checkPendingEnd);
      window.removeEventListener("nexa:app-resume", checkPendingEnd);
      window.removeEventListener("nexa:back-request", onBackRequest);
    };
  }, [socket, callId]);

  const switchCamera = async () => {
    if (mode !== "video" || switchingCamera) return;
    const pc = pcRef.current;
    const local = localStreamRef.current;
    const oldTrack = local?.getVideoTracks()[0];
    if (!local || !oldTrack) return;

    const previousFacing = facingMode;
    const nextFacing = previousFacing === "user" ? "environment" : "user";
    setSwitchingCamera(true);

    const openCamera = (facing: "user" | "environment") =>
      navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facing },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });

    const applyTrack = async (newTrack: MediaStreamTrack) => {
      newTrack.enabled = !cameraOff;

      const sender = pc
        ?.getSenders()
        .find((s) => s.track?.kind === "video" || s.track === oldTrack);
      if (sender) await sender.replaceTrack(newTrack);

      local.getVideoTracks().forEach((t) => {
        t.stop();
        local.removeTrack(t);
      });
      local.addTrack(newTrack);

      if (localVideoRef.current) {
        localVideoRef.current.srcObject = local;
        void localVideoRef.current.play().catch(() => {});
      }
    };

    try {
      // Android allows only one camera open at a time, so the old camera is
      // released before the other one is opened.
      oldTrack.stop();
      local.removeTrack(oldTrack);

      const newStream = await openCamera(nextFacing);
      const newTrack = newStream.getVideoTracks()[0];
      if (!newTrack) throw new Error("no video track");

      await applyTrack(newTrack);

      const actualFacing = newTrack.getSettings().facingMode;
      setFacingMode(
        actualFacing === "environment" || actualFacing === "user"
          ? actualFacing
          : nextFacing
      );
    } catch (err) {
      console.error("switch camera failed", err);
      // Reopen the previous camera so the call keeps its video.
      try {
        const restoreStream = await openCamera(previousFacing);
        const restoreTrack = restoreStream.getVideoTracks()[0];
        if (restoreTrack) {
          await applyTrack(restoreTrack);
          setFacingMode(previousFacing);
        }
      } catch (restoreErr) {
        console.error("could not reopen camera", restoreErr);
      }
    } finally {
      setSwitchingCamera(false);
    }
  };

  const statusText =
    status === "preparing"
      ? direction === "outgoing"
        ? "Calling…"
        : "Starting camera…"
      : status === "ringing"
      ? remoteRinging
        ? "Ringing…"
        : "Calling…"
      : status === "connecting"
      ? "Connecting…"
      : status === "active"
      ? formatDuration(seconds)
      : message || "Call ended";

  return (
    <div
      className="nx-call-screen"
      onPointerDown={() => {
        void remoteAudioRef.current?.play().catch(() => {});
        void remoteVideoRef.current?.play().catch(() => {});
      }}
    >
      <audio ref={remoteAudioRef} autoPlay style={{ display: "none" }} />

      {mode === "video" && (
        <video
          ref={localVideoRef}
          autoPlay
          playsInline
          muted
          className="nx-call-local-video"
          style={{
            display: cameraOff ? "none" : "block",
            transform: facingMode === "user" ? "scaleX(-1)" : "none",
          }}
        />
      )}

      <div
        className={`nx-call-stage ${
          mode === "audio" ? "nx-call-stage-audio" : ""
        }`}
      >
        {mode === "video" ? (
          <div className="nx-call-video-wrap">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              muted
              className="nx-call-remote-video"
            />
          </div>
        ) : (
          <div className="nx-call-audio-visual">
            <span className="nx-call-pulse" />
            <span className="nx-call-pulse nx-call-pulse-2" />
            <div className="nx-call-audio-avatar">
              {peerProfilePic ? (
                <img src={peerProfilePic} alt="" />
              ) : (
                <Icon name="user" size={56} strokeWidth={1.2} />
              )}
            </div>
          </div>
        )}
      </div>

      <div className="nx-call-info">
        <h2 className="nx-call-name">{peerName}</h2>
        <p className="nx-call-status">{statusText}</p>
        <p className="nx-call-type">
          {mode === "video" ? "Video call" : "Voice call"}
        </p>
        {diagnostic && <p className="nx-call-diag">{diagnostic}</p>}
      </div>

      <div className="nx-call-controls">
        <div className="nx-call-control">
          <button
            className={`nx-call-btn ${muted ? "active-danger" : ""}`}
            onClick={toggleMute}
            aria-label={muted ? "Unmute" : "Mute"}
          >
            <Icon name={muted ? "micOff" : "mic"} size={24} />
          </button>
          <span className="nx-call-btn-label">{muted ? "Unmute" : "Mute"}</span>
        </div>

        <div className="nx-call-control">
          <button
            className={`nx-call-btn ${speakerOn ? "active-success" : ""}`}
            onClick={toggleSpeaker}
            aria-label={speakerOn ? "Earpiece" : "Speaker"}
          >
            <Icon name="speaker" size={24} />
          </button>
          <span className="nx-call-btn-label">
            {speakerOn ? "Speaker" : "Earpiece"}
          </span>
        </div>

        {mode === "video" && (
          <div className="nx-call-control">
            <button
              className={`nx-call-btn ${cameraOff ? "active-danger" : ""}`}
              onClick={toggleCamera}
              aria-label={cameraOff ? "Camera on" : "Camera off"}
            >
              <Icon name="video" size={24} />
            </button>
            <span className="nx-call-btn-label">
              {cameraOff ? "Cam on" : "Cam off"}
            </span>
          </div>
        )}

        {mode === "video" && (
          <div className="nx-call-control">
            <button
              className="nx-call-btn"
              onClick={switchCamera}
              disabled={switchingCamera}
              aria-label="Flip camera"
            >
              <Icon name="flip" size={24} />
            </button>
            <span className="nx-call-btn-label">Flip</span>
          </div>
        )}

        {canMinimize && (
          <div className="nx-call-control">
            <button
              className="nx-call-btn"
              onClick={minimizeCall}
              aria-label="Minimize call"
            >
              <span style={{ display: "inline-flex", transform: "rotate(-90deg)" }}>
                <Icon name="back" size={24} />
              </span>
            </button>
            <span className="nx-call-btn-label">Minimize</span>
          </div>
        )}

        <div className="nx-call-control">
          <button
            className="nx-call-btn nx-call-btn-end"
            onClick={hangUp}
            aria-label="End call"
          >
            <Icon name="phone" size={24} />
          </button>
          <span className="nx-call-btn-label">End</span>
        </div>
      </div>
    </div>
  );
}

"use client";

import { ArrowUpRight, Check, LoaderCircle, Mic, PhoneOff, X } from "lucide-react";
import Image from "next/image";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";

import styles from "./demo.module.css";

type DemoPhase = "ready" | "connecting" | "live" | "done" | "error";
type DemoSession = {
  session_token: string;
  workflow_id: number;
  workflow_run_id: number;
  expires_at: string;
  duration_seconds: number;
  turn_enabled: boolean;
  force_turn_relay: boolean;
  language_code: DemoLanguageCode;
};

const DEMO_LANGUAGES = [
  { code: "bn-IN", name: "Bengali", nativeName: "বাংলা" },
  { code: "en-IN", name: "English", nativeName: "English" },
  { code: "gu-IN", name: "Gujarati", nativeName: "ગુજરાતી" },
  { code: "hi-IN", name: "Hindi", nativeName: "हिन्दी" },
  { code: "kn-IN", name: "Kannada", nativeName: "ಕನ್ನಡ" },
  { code: "ml-IN", name: "Malayalam", nativeName: "മലയാളം" },
  { code: "mr-IN", name: "Marathi", nativeName: "मराठी" },
  { code: "od-IN", name: "Odia", nativeName: "ଓଡ଼ିଆ" },
  { code: "pa-IN", name: "Punjabi", nativeName: "ਪੰਜਾਬੀ" },
  { code: "ta-IN", name: "Tamil", nativeName: "தமிழ்" },
  { code: "te-IN", name: "Telugu", nativeName: "తెలుగు" },
] as const;
type DemoLanguageCode = (typeof DEMO_LANGUAGES)[number]["code"];

const PARENT_ORIGIN = "https://fcousedai.mathstudy.in";
const BOOKING_URL = `${PARENT_ORIGIN}/book`;
const DEMO_DURATION_SECONDS = 60;

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function publicErrorMessage(value: unknown, fallback: string) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "detail" in value) {
    const detail = (value as { detail?: unknown }).detail;
    if (typeof detail === "string") return detail;
  }
  return fallback;
}

export default function DemoExperience() {
  const [phase, setPhase] = useState<DemoPhase>("ready");
  const [selectedLanguageCode, setSelectedLanguageCode] = useState<DemoLanguageCode>("hi-IN");
  const selectedLanguage = DEMO_LANGUAGES.find(
    (language) => language.code === selectedLanguageCode,
  ) ?? DEMO_LANGUAGES[3];
  const [secondsLeft, setSecondsLeft] = useState(DEMO_DURATION_SECONDS);
  const [error, setError] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const expiryRef = useRef<number | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const remoteCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const endingRef = useRef(false);
  const offerSentRef = useRef(false);
  const startAttemptRef = useRef(0);

  const stopMedia = useCallback(() => {
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();

    const peer = peerRef.current;
    peerRef.current = null;
    if (peer) {
      peer.ontrack = null;
      peer.onicecandidate = null;
      peer.onconnectionstatechange = null;
      if (peer.signalingState !== "closed") peer.close();
    }

    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (audioRef.current) audioRef.current.srcObject = null;
  }, []);

  const finishCall = useCallback((notifyParent = true) => {
    if (endingRef.current) return;
    endingRef.current = true;
    startAttemptRef.current += 1;
    stopMedia();
    setPhase("done");
    setSecondsLeft(0);

    if (finishTimerRef.current) window.clearTimeout(finishTimerRef.current);
    if (notifyParent && window.parent !== window) {
      // Keep the completion screen visible before closing the host panel.
      finishTimerRef.current = window.setTimeout(() => {
        window.parent.postMessage(
          { source: "fcoused-voice", action: "close" },
          PARENT_ORIGIN,
        );
      }, 10_000);
    }
  }, [stopMedia]);

  const leaveDemo = useCallback(() => {
    startAttemptRef.current += 1;
    if (finishTimerRef.current) window.clearTimeout(finishTimerRef.current);
    stopMedia();
    if (window.parent !== window) {
      window.parent.postMessage(
        { source: "fcoused-voice", action: "close" },
        PARENT_ORIGIN,
      );
      return;
    }
    setPhase("ready");
    setError("");
    setSecondsLeft(DEMO_DURATION_SECONDS);
    endingRef.current = false;
    offerSentRef.current = false;
    expiryRef.current = null;
  }, [stopMedia]);

  useEffect(() => {
    if (phase !== "connecting" && phase !== "live") return;
    const tick = () => {
      const expiry = expiryRef.current;
      if (!expiry) return;
      const remaining = Math.max(0, Math.ceil((expiry - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining === 0) finishCall();
    };
    tick();
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [finishCall, phase]);

  useEffect(() => () => {
    startAttemptRef.current += 1;
    if (finishTimerRef.current) window.clearTimeout(finishTimerRef.current);
    stopMedia();
  }, [stopMedia]);

  const startCall = async () => {
    if (phase === "connecting" || phase === "live") return;
    const attempt = ++startAttemptRef.current;
    endingRef.current = false;
    offerSentRef.current = false;
    remoteCandidatesRef.current = [];
    expiryRef.current = null;
    setSecondsLeft(DEMO_DURATION_SECONDS);
    setError("");
    setPhase("connecting");

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Microphone access needs a secure HTTPS connection in a supported browser.");
      setPhase("error");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (attempt !== startAttemptRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;

      const response = await fetch("/api/v1/public/demo/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language_code: selectedLanguageCode }),
        cache: "no-store",
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(publicErrorMessage(payload, "The demo could not be started. Please try again."));
      }

      const session = payload as DemoSession;
      if (attempt !== startAttemptRef.current) {
        stopMedia();
        return;
      }
      expiryRef.current = Date.parse(session.expires_at);
      setSecondsLeft(session.duration_seconds);

      const peerConnection = new RTCPeerConnection({
        iceServers: session.force_turn_relay
          ? []
          : [{ urls: ["stun:stun.l.google.com:19302"] }],
        ...(session.force_turn_relay ? { iceTransportPolicy: "relay" } : {}),
      });
      peerRef.current = peerConnection;
      stream.getTracks().forEach((track) => peerConnection.addTrack(track, stream));
      peerConnection.ontrack = (event) => {
        if (audioRef.current) {
          audioRef.current.srcObject = event.streams[0];
          void audioRef.current.play().catch(() => undefined);
        }
      };

      const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const socket = new WebSocket(
        `${wsProtocol}//${window.location.host}/api/v1/ws/public/signaling/${encodeURIComponent(session.session_token)}`,
      );
      socketRef.current = socket;

      const peerId = `demo-${crypto.randomUUID()}`;
      peerConnection.onicecandidate = (event) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        socket.send(JSON.stringify({
          type: "ice-candidate",
          payload: {
            candidate: event.candidate ? {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid,
              sdpMLineIndex: event.candidate.sdpMLineIndex,
            } : null,
            pc_id: peerId,
          },
        }));
      };
      const socketReady = new Promise<void>((resolve, reject) => {
        let opened = false;
        const timeout = window.setTimeout(() => reject(new Error("The voice service did not respond. Please try again.")), 10_000);
        socket.onopen = () => {
          opened = true;
          window.clearTimeout(timeout);
          resolve();
        };
        socket.onerror = () => {
          window.clearTimeout(timeout);
          reject(new Error("Could not connect to the voice service. Please try again."));
        };
        socket.onclose = (event) => {
          if (!opened) {
            window.clearTimeout(timeout);
            reject(new Error("The call disconnected before it could start. Please try again."));
          }
          if (socketRef.current !== socket || endingRef.current) return;
          if (event.code === 1008 || expiryRef.current && Date.now() >= expiryRef.current) {
            finishCall();
          } else if (offerSentRef.current) {
            finishCall();
          } else {
            setError("The call disconnected before it could start. Please try again.");
            setPhase("error");
            stopMedia();
          }
        };
      });

      // The signaling handshake and TURN credential lookup are independent.
      // Start both as soon as the short-lived session exists so their network
      // round trips overlap instead of adding to the visitor's time to speech.
      const turnSetup = (async () => {
        if (session.turn_enabled) {
          const turnResponse = await fetch(
            `/api/v1/public/embed/turn-credentials/${encodeURIComponent(session.session_token)}`,
            { cache: "no-store" },
          );
          if (turnResponse.ok) {
            const turn = await turnResponse.json();
            peerConnection.setConfiguration({
              iceServers: [
                ...(session.force_turn_relay ? [] : [{ urls: ["stun:stun.l.google.com:19302"] }]),
                {
                  urls: turn.uris,
                  username: turn.username,
                  credential: turn.password,
                },
              ],
              ...(session.force_turn_relay ? { iceTransportPolicy: "relay" } : {}),
            });
          } else if (session.force_turn_relay) {
            throw new Error("The secure voice connection is not available right now.");
          }
        } else if (session.force_turn_relay) {
          throw new Error("The secure voice connection is not available right now.");
        }
      })();

      socket.onmessage = async (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === "answer") {
            await peerConnection.setRemoteDescription({
              type: "answer",
              sdp: message.payload.sdp,
            });
            setPhase("live");
            for (const candidate of remoteCandidatesRef.current.splice(0)) {
              await peerConnection.addIceCandidate(candidate);
            }
          } else if (message.type === "ice-candidate") {
            const candidate = message.payload?.candidate;
            if (candidate) {
              const item = {
                candidate: candidate.candidate,
                sdpMid: candidate.sdpMid,
                sdpMLineIndex: candidate.sdpMLineIndex,
              };
              if (peerConnection.remoteDescription) {
                await peerConnection.addIceCandidate(item);
              } else {
                remoteCandidatesRef.current.push(item);
              }
            }
          } else if (message.type === "error") {
            setError("The agent could not start this call. Please try again later.");
            setPhase("error");
            stopMedia();
          } else if (message.type === "call-ended") {
            finishCall();
          }
        } catch {
          setError("The voice connection ended unexpectedly. Please try again.");
          setPhase("error");
          stopMedia();
        }
      };

      await Promise.all([socketReady, turnSetup]);
      if (attempt !== startAttemptRef.current) {
        stopMedia();
        return;
      }
      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);
      socket.send(JSON.stringify({
        type: "offer",
        payload: {
          sdp: offer.sdp,
          type: "offer",
          pc_id: peerId,
          workflow_id: session.workflow_id,
          workflow_run_id: session.workflow_run_id,
        },
      }));
      offerSentRef.current = true;

      peerConnection.onconnectionstatechange = () => {
        if (peerConnection.connectionState === "connected") setPhase("live");
        if (peerConnection.connectionState === "failed") {
          setError("The voice connection could not be established. Please try again.");
          setPhase("error");
          stopMedia();
        }
      };
    } catch (callError) {
      if (attempt !== startAttemptRef.current) return;
      stopMedia();
      setError(
        callError instanceof Error
          ? callError.message
          : "The demo could not be started. Please check microphone access and try again.",
      );
      setPhase("error");
    }
  };

  const bookFitCall = () => {
    if (window.parent !== window) {
      window.parent.postMessage(
        { source: "fcoused-voice", action: "book" },
        PARENT_ORIGIN,
      );
      return;
    }
    window.location.assign(BOOKING_URL);
  };

  const isCallActive = phase === "connecting" || phase === "live";

  return (
    <main className={styles.shell}>
      <section className={styles.card} aria-live="polite">
        <header className={styles.header}>
          <Image
            className={styles.logo}
            src="/fcoused-wordmark.png"
            width={142}
            height={48}
            priority
            alt="Fcoused AI"
          />
          <button className={styles.close} onClick={leaveDemo} aria-label="Close demo">
            <X size={19} />
          </button>
        </header>

        {phase === "ready" ? (
          <div className={styles.content}>
            <div className={styles.kicker}><span /> ONE-MINUTE VOICE DEMO</div>
            <div className={styles.heroIcon}><Mic size={30} strokeWidth={1.7} /></div>
            <h1>Talk to our AI agent</h1>
            <p className={styles.description}>
              Have a short conversation with Fcoused’s AI demo assistant. Explore how voice AI can help your team.
            </p>
            <div className={styles.agentTag}>
              <span className={styles.agentDot} /> Fcoused Demo Agent <span className={styles.separator}>·</span> {selectedLanguage.name}
            </div>
            <div className={styles.languagePicker}>
              <label className={styles.languageLabel} htmlFor="demo-language">
                Choose your language
              </label>
              <select
                id="demo-language"
                className={styles.languageSelect}
                value={selectedLanguageCode}
                onChange={(event) => setSelectedLanguageCode(event.target.value as DemoLanguageCode)}
              >
                {DEMO_LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>
                    {language.name} · {language.nativeName}
                  </option>
                ))}
              </select>
            </div>
            <div className={styles.readyActions}>
              <button className={styles.primaryButton} onClick={() => void startCall()}>
                <Mic size={18} /> Allow microphone and start
                <ArrowUpRight size={16} className={styles.buttonArrow} />
              </button>
              <button className={styles.textButton} onClick={leaveDemo}>Not now</button>
            </div>
            <p className={styles.notice}>
              This is an AI agent, not a person. The call may be recorded.
            </p>
          </div>
        ) : null}

        {isCallActive ? (
          <div className={styles.content}>
            <div className={`${styles.kicker} ${styles.liveKicker}`}>
              <span /> {phase === "live" ? "YOU’RE CONNECTED" : "CONNECTING TO FCOUSED"}
            </div>
            <div className={`${styles.heroIcon} ${phase === "live" ? styles.pulsing : ""}`}>
              {phase === "live" ? <Mic size={30} strokeWidth={1.7} /> : <LoaderCircle size={30} className={styles.spinner} />}
            </div>
            <h1>{phase === "live" ? "You’re on the call" : "Getting your call ready"}</h1>
            <p className={styles.description}>
              {phase === "live" ? "Speak naturally. Fcoused’s AI demo assistant is listening." : "Allow microphone access if your browser asks."}
            </p>
            <div className={`${styles.countdown} ${secondsLeft <= 10 ? styles.countdownUrgent : ""}`}>
              {formatTime(secondsLeft)}
            </div>
            <div className={styles.progressTrack}>
              <span style={{ width: `${Math.max(0, (secondsLeft / DEMO_DURATION_SECONDS) * 100)}%` }} />
            </div>
            <div className={styles.soundBars} aria-hidden="true">
              {Array.from({ length: 19 }, (_, index) => <i key={index} style={{ "--bar": index } as CSSProperties} />)}
            </div>
            <p className={styles.callHint}>Your demo ends automatically when the timer reaches zero.</p>
            <button className={styles.endButton} onClick={() => finishCall()}>
              <PhoneOff size={17} /> End call
            </button>
          </div>
        ) : null}

        {phase === "done" ? (
          <div className={styles.content}>
            <div className={styles.kicker}><span /> DEMO COMPLETE</div>
            <div className={`${styles.heroIcon} ${styles.completeIcon}`}><Check size={32} /></div>
            <h1>Thanks for trying Fcoused AI</h1>
            <p className={styles.description}>
              Ready to see what a voice agent could do for your business?
            </p>
            <div className={styles.readyActions}>
              <button className={styles.primaryButton} onClick={bookFitCall}>
                Book a fit call <ArrowUpRight size={17} className={styles.buttonArrow} />
              </button>
              <button className={styles.textButton} onClick={leaveDemo}>Close demo</button>
            </div>
            <p className={styles.notice}>We’ll help you find the right voice workflow for your team.</p>
          </div>
        ) : null}

        {phase === "error" ? (
          <div className={styles.content}>
            <div className={`${styles.heroIcon} ${styles.errorIcon}`}><X size={30} /></div>
            <h1>We couldn’t start the call</h1>
            <p className={styles.errorMessage}>{error}</p>
            <div className={styles.readyActions}>
              <button
                className={styles.primaryButton}
                onClick={() => {
                  endingRef.current = false;
                  setPhase("ready");
                  setError("");
                }}
              >Try again</button>
              <button className={styles.textButton} onClick={leaveDemo}>Close demo</button>
            </div>
          </div>
        ) : null}

        <footer className={styles.footer}>
          <span>Powered by Fcoused AI</span>
          <span className={styles.footerLock}>Private, secure voice session</span>
        </footer>
      </section>
      <audio ref={audioRef} autoPlay playsInline className={styles.audio} aria-label="AI agent audio" />
    </main>
  );
}

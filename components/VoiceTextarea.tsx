"use client";

import { useEffect, useRef, useState } from "react";

/**
 * 语音输入：使用浏览器原生 Web Speech API（Chrome / Edge 支持良好）。
 * - 免费，不需要 API 密钥，不需要后端
 * - 音频由浏览器直接送它自己的识别服务（Chrome / Edge 分别对应各自的云端），
 *   本项目不接触、不保存音频——但「识别服务是否留存」取决于浏览器厂商，本项目无法证明。
 *   所以对外只能说「本项目不保存音频」，不要说「不留存原音」。
 * - 识别出的文字填进输入框，可修改、可删除；不支持或权限被拒时只保留打字
 */
type RecognitionResult = { isFinal: boolean; 0?: { transcript: string } };
type RecognitionEvent = { resultIndex: number; results: ArrayLike<RecognitionResult> };
type RecognitionErrorEvent = { error: string };

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

type RecognitionCtor = new () => SpeechRecognitionLike;

function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
}

export default function VoiceTextarea({ value, onChange, placeholder, rows = 3 }: Props) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const baseRef = useRef("");
  const finalRef = useRef("");
  const manualStopRef = useRef(false);

  useEffect(() => {
    setSupported(Boolean(getRecognitionCtor()));
    return () => {
      manualStopRef.current = true;
      recognitionRef.current?.stop();
    };
  }, []);

  function startListening() {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;

    setError("");
    const recognition = new Ctor();
    recognition.lang = "zh-CN";
    recognition.continuous = true;
    recognition.interimResults = true;

    // 录音开始前的值作为底稿，识别结果追加在其后；用户原有内容不会被覆盖
    baseRef.current = value ? `${value}${/\s$/.test(value) ? "" : " "}` : "";
    finalRef.current = "";
    manualStopRef.current = false;

    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) finalRef.current += transcript;
        else interim += transcript;
      }
      onChange(baseRef.current + finalRef.current + interim);
    };

    recognition.onerror = (event) => {
      const code = event.error;
      if (code === "not-allowed") {
        setError("麦克风权限被拒绝（not-allowed）：点地址栏左侧的锁/摄像头图标 → 麦克风 → 允许，再刷新页面");
        manualStopRef.current = true;
      } else if (code === "service-not-allowed") {
        setError("语音服务被浏览器拦截（service-not-allowed）：允许麦克风后仍不行的话告诉我，我换国内识别方案");
        manualStopRef.current = true;
      } else if (code === "network") {
        setError("连不上语音识别服务（network）——国内网络的常见问题，告诉我，我换国内方案");
        manualStopRef.current = true;
      } else if (code !== "no-speech" && code !== "aborted") {
        setError(`语音识别出错（${code}），可以直接打字`);
      }
      setListening(false);
    };

    // 浏览器连续识别会自动结束，自动重启以维持听写，直到用户主动停止
    recognition.onend = () => {
      if (manualStopRef.current) {
        setListening(false);
        return;
      }
      try {
        recognition.start();
      } catch {
        setListening(false);
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      setError("无法启动语音识别，请直接打字");
    }
  }

  function stopListening() {
    manualStopRef.current = true;
    recognitionRef.current?.stop();
    setListening(false);
  }

  return (
    <div className="voice-field">
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
        spellCheck={false}
      />
      {supported && (
        <div className="voice-bar">
          <button
            type="button"
            className={`voice-btn ${listening ? "is-listening" : ""}`}
            onClick={listening ? stopListening : startListening}
          >
            {listening ? (
              <><span className="voice-dot" />停止录音</>
            ) : (
              "语音输入（不想打字就点这里）"
            )}
          </button>
          {listening && (
            <span className="voice-tip">正在听，说完点「停止录音」；文字可改可删</span>
          )}
          {error && <span className="voice-error">{error}</span>}
        </div>
      )}
    </div>
  );
}

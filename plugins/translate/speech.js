/**
 * 词典真人发音播放与多语种自动识别 TTS 语音朗读控制器
 * - 单词发音：优先播放词典真人录音 MP3 -> 有道英/美真人发音 -> 原生 Web Speech (en-GB / en-US) 兜底
 * - 短语/长文：根据自动检测或指定的语种匹配系统原生多语种发音人播报
 */

const SPEECH_LOCALE_MAP = {
  en: "en-US",
  "en-GB": "en-GB",
  "en-US": "en-US",
  zh: "zh-CN",
  "zh-CN": "zh-CN",
  "zh-TW": "zh-TW",
  ja: "ja-JP",
  ko: "ko-KR",
  fr: "fr-FR",
  de: "de-DE",
  es: "es-ES",
  ru: "ru-RU",
};

let activeAudio = null;
let activeSpeakingBtn = null;

function clearSpeakingUI() {
  if (activeSpeakingBtn) {
    activeSpeakingBtn.classList.remove("is-speaking");
    activeSpeakingBtn = null;
  }
}

export function isSpeechPlaying() {
  return Boolean(activeSpeakingBtn);
}

export function stopAllSpeech() {
  if (activeAudio) {
    activeAudio.pause();
    activeAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  clearSpeakingUI();
}

export function speakViaWebSpeech(text, langCode, btnEl, onUnsupported) {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    clearSpeakingUI();
    onUnsupported?.("当前运行环境不支持语音朗读");
    return;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  const targetLocale = SPEECH_LOCALE_MAP[langCode] || langCode || "en-US";
  utter.lang = targetLocale;

  const voices = window.speechSynthesis.getVoices();
  const exactVoice =
    voices.find((v) => v.lang.toLowerCase() === targetLocale.toLowerCase()) ||
    voices.find((v) =>
      v.lang
        .toLowerCase()
        .startsWith(targetLocale.split("-")[0].toLowerCase()),
    );
  if (exactVoice) utter.voice = exactVoice;

  utter.onend = clearSpeakingUI;
  utter.onerror = clearSpeakingUI;

  if (btnEl) {
    activeSpeakingBtn = btnEl;
    btnEl.classList.add("is-speaking");
  }
  window.speechSynthesis.speak(utter);
}

/**
 * 播放单词英音 ('uk') 或美音 ('us')
 */
export function playWordPronunciation(
  word,
  accent = "us",
  audioUrls = [],
  btnEl = null,
  onUnsupported = null,
) {
  if (!word) return;
  if (btnEl && activeSpeakingBtn === btnEl) {
    stopAllSpeech();
    return;
  }
  stopAllSpeech();
  if (btnEl) {
    activeSpeakingBtn = btnEl;
    btnEl.classList.add("is-speaking");
  }

  const youdaoType = accent === "uk" ? 1 : 2;
  const candidates = [
    ...audioUrls.filter(Boolean),
    `https://dict.youdao.com/dictvoice?audio=${encodeURIComponent(word)}&type=${youdaoType}`,
  ];

  const tryAudioAt = (idx) => {
    if (idx >= candidates.length) {
      speakViaWebSpeech(
        word,
        accent === "uk" ? "en-GB" : "en-US",
        btnEl,
        onUnsupported,
      );
      return;
    }

    const audio = new Audio(candidates[idx]);
    activeAudio = audio;
    let settled = false;

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        audio.pause();
        tryAudioAt(idx + 1);
      }
    }, 2600);

    audio.onended = () => {
      clearTimeout(timeout);
      clearSpeakingUI();
    };

    audio.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      tryAudioAt(idx + 1);
    };

    audio
      .play()
      .then(() => {
        settled = true;
        clearTimeout(timeout);
      })
      .catch(() => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        tryAudioAt(idx + 1);
      });
  };

  tryAudioAt(0);
}

/**
 * 切换朗读短语或长文档（再次点击停止）
 */
export function toggleSpeakText(text, langCode, btnEl, onUnsupported = null) {
  const clean = String(text || "").trim();
  if (!clean) return;
  if (btnEl && activeSpeakingBtn === btnEl) {
    stopAllSpeech();
    return;
  }
  stopAllSpeech();
  speakViaWebSpeech(clean, langCode, btnEl, onUnsupported);
}

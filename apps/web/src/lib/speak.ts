"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Reads Zing's answers aloud with the device's own voices (Web Speech API): free, nothing leaves the
 * device, and works on iPhone, Android and desktop. OpenAI's speech endpoint models shut down on
 * 2027-01-06, so this is the stable option.
 */
export const canSpeakAloud = () => typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";

/** Markdown answer → what should be said: link labels instead of links, no symbols, table rows as short lines. */
export function speakableText(markdown: string) {
  return markdown
    .split("\n")
    .map((line) => {
      if (/^[\s|:-]+$/.test(line) && line.includes("-")) return ""; // table separator or divider
      let l = line;
      if (/^\s*\|.*\|\s*$/.test(l))
        l = `${l
          .trim()
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim())
          .filter(Boolean)
          .join(", ")}.`;
      return l
        .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
        .replace(/https?:\/\/\S+/g, "")
        .replace(/^\s*[-•]\s+/, "")
        .replace(/[*_`#>]+/g, "")
        .trim();
    })
    .filter(Boolean)
    .join("\n");
}

const ID_WORDS = /\b(yang|dan|untuk|dengan|ini|itu|tidak|ada|akan|saya|kamu|anda|dari|ke|di|besok|hari|bisa|sudah|belum|jam|kita|atau|juga|minggu)\b/gi;
const EN_WORDS = /\b(the|and|to|of|is|you|for|your|with|this|that|are|on|it|today|tomorrow|week|have|can|will)\b/gi;

/** Zing answers in the user's language; mixed answers get the voice of whichever language has more words. */
export function guessLang(text: string): "id-ID" | "en-US" {
  return (text.match(ID_WORDS)?.length ?? 0) > (text.match(EN_WORDS)?.length ?? 0) ? "id-ID" : "en-US";
}

function pickVoice(lang: string) {
  const norm = (v: SpeechSynthesisVoice) => v.lang.replace("_", "-");
  const score = (v: SpeechSynthesisVoice) => (norm(v) === lang ? 4 : 0) + (/premium|enhanced|natural|neural|google/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0);
  return speechSynthesis
    .getVoices()
    .filter((v) => norm(v).toLowerCase().startsWith(lang.slice(0, 2)))
    .sort((a, b) => score(b) - score(a))[0];
}

/** Sentence-sized pieces: some browsers (desktop Chrome) stop reading one long utterance after ~15 seconds. */
function pieces(text: string, max = 220) {
  const out: string[] = [];
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    const last = out[out.length - 1];
    if (last && last.length + sentence.length < max) out[out.length - 1] = `${last} ${sentence}`;
    else out.push(sentence);
  }
  return out.filter((p) => p.trim());
}

export function useSpeaker() {
  const [supported] = useState(canSpeakAloud);
  const [speaking, setSpeaking] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    const load = () => speechSynthesis.getVoices(); // Chrome fills the voice list asynchronously
    load();
    speechSynthesis.addEventListener("voiceschanged", load);
    return () => {
      speechSynthesis.removeEventListener("voiceschanged", load);
      speechSynthesis.cancel();
    };
  }, [supported]);

  const stop = useCallback(() => {
    if (supported) speechSynthesis.cancel();
    setSpeaking(null);
  }, [supported]);

  const speak = useCallback(
    (id: string, markdown: string) => {
      if (!supported) return;
      speechSynthesis.cancel();
      const text = speakableText(markdown);
      if (!text) return;
      const lang = guessLang(text);
      const voice = pickVoice(lang);
      const parts = pieces(text);
      const finished = () => setSpeaking((current) => (current === id ? null : current));
      parts.forEach((part, i) => {
        const u = new SpeechSynthesisUtterance(part);
        u.lang = voice?.lang.replace("_", "-") ?? lang;
        if (voice) u.voice = voice;
        if (i === parts.length - 1) u.onend = finished;
        u.onerror = finished;
        speechSynthesis.speak(u);
      });
      setSpeaking(id);
    },
    [supported],
  );

  /** iPhones only let a page speak after a tap: call this from the tap whose answer will be read later. */
  const unlock = useCallback(() => {
    if (supported && !speechSynthesis.speaking) speechSynthesis.speak(new SpeechSynthesisUtterance(""));
  }, [supported]);

  return { supported, speaking, speak, stop, unlock };
}

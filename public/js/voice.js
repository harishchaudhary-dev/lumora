const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const LIVE = ["bg-indigo-600", "text-white", "hover:bg-indigo-500", "hover:text-white"];
const REC = ["bg-red-500", "text-white", "animate-pulse", "hover:bg-red-500", "hover:text-white"];

/** Dictation (mic), hands-free voice chat (speak → auto-send → hear reply → listen again) and read-aloud. */
export function createVoice({ $, input, toast, getLang, isBusy, submit, onInput }) {
  let rec = null, base = "", voiceMode = false;
  const micBtn = $("#mic"), voiceBtn = $("#voice");
  const plain = t => t.replace(/```[\s\S]*?```/g, " code block ").replace(/[*#>`_|]/g, "");

  function stopMic() { try { rec?.stop(); } catch {} }
  function startMic() {
    if (!SR) { toast("Voice input works in Chrome, Edge and Safari."); setVoice(false); return; }
    if (rec) return;
    rec = new SR(); rec.lang = getLang(); rec.interimResults = true; rec.continuous = !voiceMode;
    base = input.value ? input.value.trimEnd() + " " : "";
    rec.onresult = e => { let t = ""; for (const r of e.results) t += r[0].transcript; input.value = base + t; onInput(); };
    rec.onerror = e => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        toast("Microphone permission denied. Allow it from the lock icon in your browser's address bar."); setVoice(false);
      } else if (e.error === "no-speech") { if (!voiceMode) toast("Didn't catch that. Try again."); }
      else if (e.error !== "aborted") { toast("Voice input error: " + e.error); setVoice(false); }
    };
    rec.onend = () => {
      rec = null; micBtn.classList.remove(...REC);
      if (voiceMode && !isBusy()) {
        if (input.value.trim()) submit();
        else setTimeout(() => voiceMode && !isBusy() && !speechSynthesis.speaking && startMic(), 300);
      }
    };
    try { rec.start(); micBtn.classList.add(...REC); } catch { rec = null; }
  }

  function setVoice(on) {
    voiceMode = on;
    voiceBtn.classList.toggle(LIVE[0], on); voiceBtn.classList.toggle(LIVE[1], on);
    voiceBtn.classList.toggle(LIVE[2], on); voiceBtn.classList.toggle(LIVE[3], on);
    if (on) { speechSynthesis.cancel(); startMic(); toast("Voice chat on: speak, then pause to send. Click the wave button to stop."); }
    else { stopMic(); speechSynthesis.cancel(); }
  }

  micBtn.onclick = () => { if (voiceMode) return setVoice(false); rec ? stopMic() : startMic(); };
  voiceBtn.onclick = () => {
    if (!SR) return toast("Voice chat works in Chrome, Edge and Safari.");
    if (!("speechSynthesis" in window)) return toast("Spoken replies aren't supported in this browser.");
    setVoice(!voiceMode);
  };

  /* read-aloud */
  let speakingBtn = null;
  const utter = (text, onend) => {
    const u = new SpeechSynthesisUtterance(plain(text));
    u.lang = getLang(); u.onend = u.onerror = onend; speechSynthesis.speak(u);
  };

  return {
    get active() { return voiceMode; },
    stopMic, startMic, setVoice,
    speak(text, btn) {
      if (!("speechSynthesis" in window)) return toast("Read-aloud isn't supported in this browser.");
      const was = speakingBtn === btn;
      speechSynthesis.cancel(); speakingBtn?.classList.remove("text-indigo-500"); speakingBtn = null;
      if (was) return;
      btn.classList.add("text-indigo-500"); speakingBtn = btn;
      utter(text, () => { btn.classList.remove("text-indigo-500"); speakingBtn = null; });
    },
    /** Called when a reply finished: in voice chat, read it and then listen again. */
    afterReply(text) { if (voiceMode) utter(text, () => voiceMode && startMic()); },
    afterError() { if (voiceMode) setTimeout(startMic, 500); },
    cancelSpeech() { speechSynthesis.cancel?.(); }
  };
}

const KOKORO_CDN = "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.min.js";
const KOKORO_MODEL_ID = "onnx-community/Kokoro-82M-v1.0-ONNX";
const HISTORY_KEY = "speakslow_history_v1";
const MAX_HISTORY = 10;

const KOKORO_VOICES = [
  { id: "af_heart", label: "Heart (US Female — Warm)" },
  { id: "af_bella", label: "Bella (US Female — Clear)" },
  { id: "af_nicole", label: "Nicole (US Female — Soft)" },
  { id: "am_adam", label: "Adam (US Male)" },
  { id: "am_michael", label: "Michael (US Male — Clear)" },
  { id: "bf_emma", label: "Emma (UK Female)" },
  { id: "bm_george", label: "George (UK Male)" },
];

const textInput = document.getElementById("text-input");
const charCount = document.getElementById("char-count");
const voiceSelect = document.getElementById("voice-select");
const statusBox = document.getElementById("model-status-box");
const statusSpinner = document.getElementById("status-spinner");
const statusText = document.getElementById("status-text");
const statusMeta = document.getElementById("status-meta");
const progressTrack = document.getElementById("progress-track");
const progressBar = document.getElementById("progress-bar");
const speakBtn = document.getElementById("speak-btn");
const btnSpinner = document.getElementById("btn-spinner");
const speakBtnText = document.getElementById("speak-btn-text");
const stopBtn = document.getElementById("stop-btn");
const downloadBtn = document.getElementById("download-btn");
const audioPlayer = document.getElementById("audio-player");
const speedButtons = Array.from(document.querySelectorAll(".speed-btn"));
const exampleChips = Array.from(document.querySelectorAll(".chip"));
const historyList = document.getElementById("history-list");
const historyEmpty = document.getElementById("history-empty");
const clearHistoryBtn = document.getElementById("clear-history-btn");

let currentSpeed = 1;
let kokoroInstance = null;
let kokoroLoadingPromise = null;
let activeDevice = null; // "webgpu" | "wasm"
let lastKokoroKey = null;
let lastAudioUrl = null;
let isBusy = false;
let elapsedTimer = null;

function clearElapsedTimer() {
  if (elapsedTimer) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;
  }
}

function setStatus(message, { pct = null, indeterminate = false, spinning = false, meta = "" } = {}) {
  statusBox.classList.remove("hidden");
  statusText.textContent = message;
  statusSpinner.classList.toggle("hidden", !spinning);

  if (typeof pct === "number" && !Number.isNaN(pct)) {
    const clamped = Math.max(0, Math.min(100, Math.round(pct)));
    statusMeta.textContent = meta || `${clamped}%`;
    progressTrack.classList.remove("hidden");
    progressBar.classList.remove("indeterminate");
    progressBar.style.width = `${clamped}%`;
  } else if (indeterminate) {
    statusMeta.textContent = meta;
    progressTrack.classList.remove("hidden");
    progressBar.style.width = "";
    progressBar.classList.add("indeterminate");
  } else {
    statusMeta.textContent = meta;
    progressTrack.classList.add("hidden");
    progressBar.classList.remove("indeterminate");
  }
}

function hideStatus() {
  clearElapsedTimer();
  statusBox.classList.add("hidden");
}

function setGeneratingUI(active, label = "Generating...") {
  isBusy = active;
  speakBtn.disabled = active;
  voiceSelect.disabled = active;
  btnSpinner.classList.toggle("hidden", !active);
  speakBtnText.textContent = active ? label : "Speak";
}

function applyPreservedPitch(audioEl, rate) {
  audioEl.preservesPitch = true;
  audioEl.mozPreservesPitch = true;
  audioEl.webkitPreservesPitch = true;
  audioEl.defaultPlaybackRate = rate;
  audioEl.playbackRate = rate;
}

function populateVoices() {
  voiceSelect.innerHTML = "";
  for (const v of KOKORO_VOICES) {
    const opt = document.createElement("option");
    opt.value = v.id;
    opt.textContent = v.label;
    voiceSelect.appendChild(opt);
  }
}

function isMobileDevice() {
  const ua = navigator.userAgent || "";
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return isIOS || /Android/i.test(ua);
}

async function detectWebGPU() {
  if (isMobileDevice()) {
    return { supported: false, reason: "Mobile browser" };
  }
  if (!("gpu" in navigator) || !navigator.gpu) {
    return { supported: false, reason: "WebGPU is not supported in this browser" };
  }
  try {
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) {
      return { supported: false, reason: "No WebGPU adapter found" };
    }
    return { supported: true, reason: "" };
  } catch (err) {
    return { supported: false, reason: err.message || "WebGPU check failed" };
  }
}

function makeProgressCallback() {
  const fileProgress = new Map();
  return (info) => {
    if (!info || !info.file) return;
    if (info.status === "progress" && typeof info.progress === "number") {
      fileProgress.set(info.file, info.progress);
      const avg =
        Array.from(fileProgress.values()).reduce((sum, val) => sum + val, 0) /
        fileProgress.size;
      setStatus("Downloading voice model...", {
        pct: avg,
        spinning: true,
      });
    } else if (info.status === "done") {
      fileProgress.set(info.file, 100);
    }
  };
}

async function loadWithDevice(KokoroTTS, device, dtype) {
  return KokoroTTS.from_pretrained(KOKORO_MODEL_ID, {
    dtype,
    device,
    progress_callback: makeProgressCallback(),
  });
}

async function ensureKokoroLoaded() {
  if (kokoroInstance) return kokoroInstance;
  if (kokoroLoadingPromise) return kokoroLoadingPromise;

  kokoroLoadingPromise = (async () => {
    setStatus("Loading voice engine...", { indeterminate: true, spinning: true });
    const kokoroMod = await import(KOKORO_CDN);
    const { KokoroTTS, env } = kokoroMod;

    if (env?.backends?.onnx?.wasm) {
      if (typeof SharedArrayBuffer !== "undefined" && window.crossOriginIsolated) {
        env.backends.onnx.wasm.numThreads = isMobileDevice()
          ? 2
          : Math.min(4, navigator.hardwareConcurrency || 2);
      } else {
        env.backends.onnx.wasm.numThreads = 1;
      }
    }

    const gpuCheck = await detectWebGPU();

    let tts = null;
    if (gpuCheck.supported) {
      try {
        setStatus("Downloading voice model...", {
          pct: 2,
          spinning: true,
        });
        tts = await loadWithDevice(KokoroTTS, "webgpu", "fp32");
        activeDevice = "webgpu";
      } catch (err) {
        console.warn("GPU mode failed, falling back to CPU:", err);
        setStatus("Switching to compatibility mode — downloading voice model...", {
          pct: 2,
          spinning: true,
        });
      }
    } else {
      setStatus("Using compatibility mode — downloading voice model...", {
        pct: 2,
        spinning: true,
      });
    }

    if (!tts) {
      const wasmDtype = isMobileDevice() ? "q4" : "q8";
      tts = await loadWithDevice(KokoroTTS, "wasm", wasmDtype);
      activeDevice = "wasm";
    }

    kokoroInstance = tts;
    return tts;
  })();

  try {
    return await kokoroLoadingPromise;
  } catch (err) {
    kokoroLoadingPromise = null;
    throw err;
  }
}

function stopPlayback() {
  audioPlayer.pause();
  audioPlayer.currentTime = 0;
  stopBtn.disabled = true;
}

function playAudioUrl(url) {
  audioPlayer.src = url;
  audioPlayer.classList.remove("hidden");
  applyPreservedPitch(audioPlayer, currentSpeed);

  downloadBtn.href = url;
  downloadBtn.classList.remove("hidden");

  stopBtn.disabled = false;
  audioPlayer.play().catch((err) => {
    console.error("Audio playback failed:", err);
    stopBtn.disabled = true;
  });
}

async function speakWithKokoro(text) {
  const voice = voiceSelect.value || "af_heart";
  const cacheKey = `${voice}::${text}`;

  if (lastKokoroKey === cacheKey && lastAudioUrl) {
    playAudioUrl(lastAudioUrl);
    return;
  }

  setGeneratingUI(true, kokoroInstance ? "Generating..." : "Loading model...");

  try {
    const tts = await ensureKokoroLoaded();

    setGeneratingUI(true, "Generating...");
    const startTime = performance.now();
    const updateGeneratingStatus = () => {
      const secs = ((performance.now() - startTime) / 1000).toFixed(1);
      setStatus("Generating speech...", {
        indeterminate: true,
        spinning: true,
        meta: `${secs}s`,
      });
    };
    updateGeneratingStatus();
    clearElapsedTimer();
    elapsedTimer = setInterval(updateGeneratingStatus, 100);

    // Yield a frame so the browser paints the spinner before synthesis runs
    await new Promise((resolve) => requestAnimationFrame(resolve));

    const rawAudio = await tts.generate(text, { voice });
    clearElapsedTimer();

    const totalSecs = ((performance.now() - startTime) / 1000).toFixed(1);
    const wavBlob = rawAudio.toBlob();

    if (lastAudioUrl) {
      URL.revokeObjectURL(lastAudioUrl);
    }
    lastAudioUrl = URL.createObjectURL(wavBlob);
    lastKokoroKey = cacheKey;

    setStatus(`Ready (${totalSecs}s)`, { meta: "Done" });
    setTimeout(() => {
      if (!isBusy) hideStatus();
    }, 2400);

    playAudioUrl(lastAudioUrl);
  } catch (err) {
    clearElapsedTimer();
    console.error(err);
    setStatus(`Failed to generate speech: ${err.message}`);
  } finally {
    setGeneratingUI(false);
  }
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function addToHistory(text) {
  const cleaned = text.trim();
  if (!cleaned) return;
  const items = loadHistory().filter((item) => item !== cleaned);
  items.unshift(cleaned);
  saveHistory(items.slice(0, MAX_HISTORY));
  renderHistory();
}

function renderHistory() {
  const items = loadHistory();
  historyList.innerHTML = "";
  historyEmpty.classList.toggle("hidden", items.length > 0);
  clearHistoryBtn.classList.toggle("hidden", items.length === 0);

  for (const item of items) {
    const li = document.createElement("li");
    li.className = "history-item";

    const span = document.createElement("span");
    span.className = "history-text";
    span.textContent = item;
    span.title = item;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "history-play";
    btn.textContent = "Play";
    btn.addEventListener("click", () => {
      if (isBusy) return;
      textInput.value = item;
      updateCharCount();
      handleSpeak();
    });

    li.appendChild(span);
    li.appendChild(btn);
    historyList.appendChild(li);
  }
}

function updateCharCount() {
  charCount.textContent = `${textInput.value.length} / 500`;
}

async function handleSpeak() {
  if (isBusy) return;
  const text = textInput.value.trim();
  if (!text) {
    textInput.focus();
    setStatus("Please enter a word or phrase first.");
    return;
  }

  addToHistory(text);
  await speakWithKokoro(text);
}

// Event listeners
textInput.addEventListener("input", updateCharCount);

textInput.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
    e.preventDefault();
    handleSpeak();
  }
});

speedButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    currentSpeed = parseFloat(btn.dataset.speed);
    speedButtons.forEach((b) => b.classList.toggle("active", b === btn));
    applyPreservedPitch(audioPlayer, currentSpeed);

    const text = textInput.value.trim();
    const voice = voiceSelect.value || "af_heart";
    if (!isBusy && lastAudioUrl && lastKokoroKey === `${voice}::${text}`) {
      audioPlayer.currentTime = 0;
      playAudioUrl(lastAudioUrl);
    }
  });
});

exampleChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    if (isBusy) return;
    textInput.value = chip.dataset.text;
    updateCharCount();
    handleSpeak();
  });
});

speakBtn.addEventListener("click", handleSpeak);
stopBtn.addEventListener("click", stopPlayback);

audioPlayer.addEventListener("ended", () => {
  stopBtn.disabled = true;
});

audioPlayer.addEventListener("play", () => {
  applyPreservedPitch(audioPlayer, currentSpeed);
  stopBtn.disabled = false;
});

clearHistoryBtn.addEventListener("click", () => {
  saveHistory([]);
  renderHistory();
});

// Init
populateVoices();
updateCharCount();
renderHistory();

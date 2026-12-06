(() => {
  "use strict";

  const MAX_DIGITS = 15;
  const MAX_HISTORY = 30;
  const NOTES = [262, 294, 330, 392, 440, 523, 587, 659, 784, 880]; // pentatonic: digit 0-9

  const $ = (selector, scope = document) => scope.querySelector(selector);
  const root = document.documentElement;

  /* ---------- Safe localStorage ---------- */

  const store = {
    get(key, fallback = null) {
      try {
        const value = localStorage.getItem(key);
        return value === null ? fallback : value;
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(key, value);
      } catch {
        /* storage unavailable: ignore */
      }
    },
  };

  /* ---------- Elements ---------- */

  const el = {
    prev: $("#previous-operand"),
    cur: $("#current-operand"),
    keys: $(".buttons"),
    display: $(".display"),
    operators: document.querySelectorAll(".buttons .operator"),
    historyBtn: $("#history-toggle"),
    soundBtn: $("#sound-toggle"),
    themeBtn: $("#theme-toggle"),
    themeMeta: $('meta[name="theme-color"]'),
    panel: $("#history-panel"),
    list: $("#history-list"),
    clearHistory: $("#history-clear"),
    closeHistory: $("#history-close"),
  };

  /* =========================================
     SOUND
  ========================================= */

  let soundOn = store.get("sound", "on") !== "off";
  let audioCtx = null;

  function getAudio() {
    if (!audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }

  function tone(freq, { dur = 0.09, type = "sine", vol = 0.07, delay = 0 } = {}) {
    const ctx = getAudio();
    if (!ctx) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  function playSound(kind, digit = 0) {
    if (!soundOn) return;
    try {
      switch (kind) {
        case "number":
          tone(NOTES[digit] || 440, { type: "triangle" });
          break;
        case "operator":
          tone(880, { dur: 0.1 });
          break;
        case "utility":
          tone(300, { type: "triangle", dur: 0.1 });
          break;
        case "equals":
          [523.25, 659.25, 783.99].forEach((f, i) =>
            tone(f, { delay: i * 0.07, dur: 0.16, vol: 0.06 })
          );
          break;
        case "error":
          tone(160, { type: "sawtooth", dur: 0.25, vol: 0.05 });
          break;
        default:
          tone(620, { dur: 0.07, vol: 0.05 });
      }
    } catch {
      /* audio blocked: ignore */
    }
  }

  function renderSoundButton() {
    el.soundBtn.classList.toggle("is-muted", !soundOn);
    el.soundBtn.setAttribute("aria-label", soundOn ? "Mute sound" : "Turn sound on");
    el.soundBtn.title = soundOn ? "Sound: on" : "Sound: off";
  }

  /* =========================================
     THEME
  ========================================= */

  function applyTheme(theme) {
    root.setAttribute("data-theme", theme);
    el.themeBtn.setAttribute(
      "aria-label",
      theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
    );
    el.themeBtn.title = theme === "dark" ? "Light mode" : "Dark mode";
    if (el.themeMeta) {
      el.themeMeta.setAttribute("content", theme === "dark" ? "#0b0818" : "#f1e8ff");
    }
  }

  /* =========================================
     CALCULATOR
  ========================================= */

  const state = {
    current: "0",
    previous: "",
    operator: null,
    awaiting: false, // an operator was just chosen, waiting for the next number
    justEvaluated: false, // "=" was just pressed
    expr: "", // text shown on the small line after "="
    error: false,
  };

  const symbol = (op) => (op === "-" ? "−" : op);

  function formatNumber(str) {
    if (/e/i.test(str)) return str;
    const negative = str.startsWith("-");
    const [int, dec] = (negative ? str.slice(1) : str).split(".");
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    return (negative ? "-" : "") + grouped + (dec !== undefined ? "." + dec : "");
  }

  function toResultString(n) {
    let rounded = Number(n.toPrecision(12)); // 0.1 + 0.2 -> 0.3
    let s = String(rounded);
    if (/e/i.test(s)) s = rounded.toExponential(6).replace(/\.?0+e/, "e");
    return s;
  }

  function operate(a, b, op) {
    const x = parseFloat(a);
    const y = parseFloat(b);
    switch (op) {
      case "+": return x + y;
      case "-": return x - y;
      case "×": return x * y;
      case "÷": return y === 0 ? null : x / y;
      default: return null;
    }
  }

  function resetAll() {
    state.current = "0";
    state.previous = "";
    state.operator = null;
    state.awaiting = false;
    state.justEvaluated = false;
    state.expr = "";
    state.error = false;
  }

  function setError() {
    resetAll();
    state.error = true;
  }

  function digitCount(str) {
    return str.replace(/[-.]/g, "").length;
  }

  function startFresh() {
    // typing right after "=" or an error starts a new calculation
    if (state.error) resetAll();
    if (state.justEvaluated) {
      state.current = "0";
      state.expr = "";
      state.justEvaluated = false;
    }
    if (state.awaiting) {
      state.current = "0";
      state.awaiting = false;
    }
  }

  function inputNumber(digit) {
    startFresh();
    if (state.current === "0") state.current = digit;
    else if (digitCount(state.current) < MAX_DIGITS) state.current += digit;
  }

  function inputDecimal() {
    startFresh();
    if (!state.current.includes(".")) state.current += ".";
  }

  function chooseOperator(op) {
    if (state.error) return;
    if (state.operator && !state.awaiting) {
      // chained: 2 + 3 × ... -> compute 2 + 3 first
      const result = evaluate();
      if (result === null) return;
      state.previous = result;
      state.current = result;
    } else if (!state.operator) {
      state.previous = state.current;
    }
    state.operator = op;
    state.awaiting = true;
    state.justEvaluated = false;
    state.expr = "";
  }

  function evaluate() {
    const result = operate(state.previous, state.current, state.operator);
    if (result === null || !isFinite(result)) {
      setError();
      return null;
    }
    return toResultString(result);
  }

  function calculate() {
    if (state.error || !state.operator || state.awaiting) return;
    const expr = `${formatNumber(state.previous)} ${symbol(state.operator)} ${formatNumber(state.current)}`;
    const result = evaluate();
    if (result === null) return;
    addHistory(expr, result);
    state.current = result;
    state.previous = "";
    state.operator = null;
    state.awaiting = false;
    state.justEvaluated = true;
    state.expr = expr + " =";
  }

  function deleteDigit() {
    if (state.error || state.justEvaluated) return resetAll();
    if (state.awaiting) return;
    const c = state.current;
    const isSingle = c.length === 1 || (c.length === 2 && c.startsWith("-"));
    state.current = isSingle ? "0" : c.slice(0, -1);
  }

  function percentage() {
    if (state.error || state.awaiting) return;
    state.current = toResultString(parseFloat(state.current) / 100);
    state.expr = "";
  }

  function toggleSign() {
    if (state.error || state.awaiting || state.current === "0") return;
    state.current = state.current.startsWith("-") ? state.current.slice(1) : "-" + state.current;
    state.expr = "";
  }

  function render() {
    el.cur.textContent = state.error ? "Can't divide by 0" : formatNumber(state.current);
    el.cur.classList.toggle("is-error", state.error);

    if (state.error) el.prev.textContent = "";
    else if (state.justEvaluated) el.prev.textContent = state.expr;
    else if (state.operator) el.prev.textContent = `${formatNumber(state.previous)} ${symbol(state.operator)}`;
    else el.prev.textContent = "";

    // The chosen operator stays lit until another one is chosen (or = / AC)
    el.operators.forEach((btn) => {
      const active = state.operator === btn.dataset.operator;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  }

  /* =========================================
     HISTORY
  ========================================= */

  function loadHistory() {
    try {
      const data = JSON.parse(store.get("calc-history", "[]"));
      if (!Array.isArray(data)) return [];
      return data
        .filter((i) => i && typeof i.expr === "string" && typeof i.result === "string")
        .slice(0, MAX_HISTORY);
    } catch {
      return [];
    }
  }

  let history = loadHistory();

  function saveHistory() {
    store.set("calc-history", JSON.stringify(history));
  }

  function addHistory(expr, result) {
    history.unshift({ expr, result });
    history = history.slice(0, MAX_HISTORY);
    saveHistory();
    renderHistory();
  }

  function renderHistory() {
    el.list.textContent = "";
    history.forEach((item, index) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      const expr = document.createElement("span");
      const result = document.createElement("span");

      btn.type = "button";
      btn.className = "history-item";
      btn.dataset.index = String(index);
      btn.setAttribute("aria-label", `${item.expr} equals ${formatNumber(item.result)}. Use this result`);
      expr.className = "history-expr";
      expr.textContent = item.expr + " =";
      result.className = "history-result";
      result.textContent = formatNumber(item.result);

      btn.append(expr, result);
      li.append(btn);
      el.list.append(li);
    });
    el.panel.classList.toggle("has-items", history.length > 0);
  }

  function isHistoryOpen() {
    return el.panel.classList.contains("is-open");
  }

  function setHistoryOpen(open, { focus = true } = {}) {
    el.panel.classList.toggle("is-open", open);
    el.panel.setAttribute("aria-hidden", String(!open));
    el.historyBtn.setAttribute("aria-expanded", String(open));
    el.historyBtn.setAttribute("aria-label", open ? "Close history" : "Show history");
    [el.display, el.keys].forEach((node) => {
      node.inert = open;
    });
    if (focus) (open ? el.closeHistory : el.historyBtn).focus();
  }

  /* =========================================
     EVENTS
  ========================================= */

  // Calculator keys
  el.keys.addEventListener("click", (event) => {
    const btn = event.target.closest("button");
    if (!btn || !el.keys.contains(btn)) return;

    const { number, operator, action } = btn.dataset;
    const wasError = state.error;
    let sound = "utility";
    let digit = 0;

    if (number !== undefined) {
      inputNumber(number);
      sound = "number";
      digit = Number(number);
    } else if (operator !== undefined) {
      chooseOperator(operator);
      sound = "operator";
    } else {
      switch (action) {
        case "clear": resetAll(); break;
        case "delete": deleteDigit(); break;
        case "percentage": percentage(); break;
        case "sign": toggleSign(); break;
        case "decimal": inputDecimal(); sound = "number"; digit = 5; break;
        case "calculate": calculate(); sound = "equals"; break;
        default: return;
      }
    }

    playSound(state.error && !wasError ? "error" : sound, digit);
    render();
  });

  // Toolbar
  el.historyBtn.addEventListener("click", () => {
    setHistoryOpen(!isHistoryOpen());
    playSound("ui");
  });

  el.closeHistory.addEventListener("click", () => {
    setHistoryOpen(false);
    playSound("ui");
  });

  el.soundBtn.addEventListener("click", () => {
    soundOn = !soundOn;
    store.set("sound", soundOn ? "on" : "off");
    renderSoundButton();
    playSound("ui"); // plays only when sound was just turned on
  });

  el.themeBtn.addEventListener("click", () => {
    const next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
    applyTheme(next);
    store.set("theme", next);
    playSound("ui");
  });

  // History panel
  el.clearHistory.addEventListener("click", () => {
    history = [];
    saveHistory();
    renderHistory();
    playSound("utility");
  });

  el.list.addEventListener("click", (event) => {
    const btn = event.target.closest(".history-item");
    if (!btn) return;
    const item = history[Number(btn.dataset.index)];
    if (!item) return;

    resetAll();
    state.current = item.result;
    state.justEvaluated = true;
    state.expr = item.expr + " =";
    setHistoryOpen(false, { focus: false });
    playSound("ui");
    render();
  });

  // Keyboard
  function selectorForKey(key) {
    if (/^[0-9]$/.test(key)) return `[data-number="${key}"]`;
    switch (key) {
      case ".":
      case ",": return '[data-action="decimal"]';
      case "+": return '[data-operator="+"]';
      case "-": return '[data-operator="-"]';
      case "*":
      case "x":
      case "X": return '[data-operator="×"]';
      case "/": return '[data-operator="÷"]';
      case "%": return '[data-action="percentage"]';
      case "Enter":
      case "=": return '[data-action="calculate"]';
      case "Backspace": return '[data-action="delete"]';
      case "Delete":
      case "Escape":
      case "c":
      case "C": return '[data-action="clear"]';
      default: return null;
    }
  }

  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    if (event.key === "Escape" && isHistoryOpen()) {
      setHistoryOpen(false);
      return;
    }
    if (isHistoryOpen()) return;

    // let toolbar buttons keep their own Enter behaviour
    if (event.key === "Enter" && event.target.closest && event.target.closest(".toolbar")) return;
    if (event.repeat && event.key !== "Backspace") return;

    const selector = selectorForKey(event.key);
    if (!selector) return;
    const btn = $(selector, el.keys);
    if (!btn) return;

    event.preventDefault();
    btn.classList.add("is-pressed");
    setTimeout(() => btn.classList.remove("is-pressed"), 130);
    btn.click();
  });

  /* ---------- Init ---------- */

  applyTheme(root.getAttribute("data-theme") || "dark");
  renderSoundButton();
  renderHistory();
  setHistoryOpen(false, { focus: false });
  render();
})();
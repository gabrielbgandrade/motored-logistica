// Motored Logística — comportamento do cliente (sem framework).
(() => {
  "use strict";

  // ---------- Sons (WebAudio, sem arquivos) ----------
  let audio;
  const ctx = () => (audio ??= new (window.AudioContext || window.webkitAudioContext)());
  function tone(freq, ms, type = "sine", gain = 0.25, when = 0) {
    try {
      const a = ctx();
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.value = gain;
      o.connect(g).connect(a.destination);
      const t = a.currentTime + when / 1000;
      o.start(t);
      o.stop(t + ms / 1000);
    } catch (_) {}
  }
  const beepOk = () => {
    tone(1320, 90, "sine", 0.3);
    navigator.vibrate?.(40);
  };
  const beepDone = () => {
    tone(880, 120, "sine", 0.3);
    tone(1320, 120, "sine", 0.3, 130);
    tone(1760, 220, "sine", 0.3, 260);
  };
  const beepError = () => {
    tone(180, 450, "square", 0.35);
    tone(140, 450, "square", 0.35, 480);
    navigator.vibrate?.([250, 100, 250]);
  };
  // Navegadores só liberam áudio depois de um gesto do usuário.
  document.addEventListener("pointerdown", () => ctx().resume?.(), { once: true });
  document.addEventListener("keydown", () => ctx().resume?.(), { once: true });

  // ---------- Campo de leitura sempre focado ----------
  const scanInput = () => document.getElementById("scan-input");
  const hasError = () => !!document.querySelector(".error-overlay");
  const dialogOpen = () => !!document.querySelector("dialog[open], details.more[open], .cam");

  function focusScan() {
    const el = scanInput();
    if (el && !el.disabled && !hasError() && !dialogOpen() && document.activeElement !== el) el.focus({ preventScroll: true });
  }
  setInterval(focusScan, 700);
  document.addEventListener("click", (e) => {
    if (!e.target.closest("input, select, textarea, button, a, dialog, label")) focusScan();
  });

  // Formulário de leitura: limpa o campo e ignora envio vazio.
  document.addEventListener("htmx:configRequest", (e) => {
    if (e.target.id === "scan-form") {
      const v = (e.detail.parameters.code || "").trim();
      if (!v) e.preventDefault();
    }
  });
  document.addEventListener("htmx:beforeRequest", (e) => {
    if (e.target.id === "scan-form") {
      const el = scanInput();
      if (el) el.value = "";
    }
  });

  // Depois de trocar o painel: som + foco.
  document.addEventListener("htmx:afterSwap", (e) => {
    const pick = document.getElementById("pick");
    if (!pick || (e.target !== pick && !e.target.contains?.(pick) && e.detail?.elt?.id !== "pick")) {
      // swap de outra coisa (lista, alerta)
    }
    if (pick && pick.dataset.result && pick.dataset.result !== "seen") {
      const r = pick.dataset.result;
      if (r === "ok") (pick.dataset.complete === "1" ? beepDone : beepOk)();
      if (r === "error") {
        beepError();
        // Não focar o botão: o Enter do leitor clicaria nele.
        document.activeElement?.blur?.();
      }
      camera.afterScan(r, pick);
      pick.dataset.result = "seen";
    }
    focusScan();
  });

  // Tela vermelha: só some com clique em "Entendido" (Enter do leitor não fecha).
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-dismiss-error]");
    if (!btn) return;
    btn.closest(".error-overlay")?.remove();
    const el = scanInput();
    if (el) {
      el.disabled = false;
      el.value = "";
    }
    if (camera.resume) {
      camera.resume = false;
      camera.open();
      return;
    }
    focusScan();
  });
  // Com a tela vermelha aberta, nenhuma tecla (leitor = teclado) fecha nada: só toque/clique.
  document.addEventListener(
    "keydown",
    (e) => {
      if (hasError()) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true,
  );

  // Teclado na tela (por padrão escondido: o leitor já é um teclado).
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-keyboard]")) return;
    const el = scanInput();
    if (!el) return;
    el.inputMode = el.inputMode === "none" ? "text" : "none";
    e.target.closest("[data-keyboard]").setAttribute("aria-pressed", String(el.inputMode !== "none"));
    el.blur();
    setTimeout(() => el.focus(), 50);
  });

  // ---------- Câmera do celular como leitor ----------
  // BarcodeDetector nativo (Android/Chrome) ou ZXing (iPhone/Firefox), carregado só quando precisa.
  const FORMATS = ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39"];
  const camera = {
    el: null,
    stream: null,
    stopLoop: null,
    busy: false,
    last: "",
    lastAt: 0,
    resume: false,

    async open() {
      if (this.el) return;
      const el = document.createElement("div");
      el.className = "cam";
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-label", "Lectura con cámara");
      el.innerHTML =
        '<video playsinline muted autoplay></video><div class="cam-frame"></div>' +
        '<div class="cam-top"><div class="cam-last" aria-live="polite"></div><button type="button" class="btn cam-close">Cerrar</button></div>' +
        '<div class="cam-msg"></div>';
      document.body.appendChild(el);
      this.el = el;
      el.querySelector(".cam-close").addEventListener("click", () => this.close());
      const pending = document.querySelector("#pick .hero.next .hero-measure");
      this.msg(pending ? "Buscar " + pending.textContent : "");
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        this.msg("La cámara necesita que el sistema se abra con https.");
        return;
      }
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch (err) {
        this.msg(err && err.name === "NotAllowedError" ? "Permití el uso de la cámara en el navegador." : "No se pudo abrir la cámara.");
        return;
      }
      if (!this.el) return this.stopStream();
      const video = el.querySelector("video");
      video.srcObject = this.stream;
      await video.play().catch(() => {});
      try {
        this.stopLoop = await this.startDecoder(video);
      } catch (_) {
        this.msg("Este navegador no puede leer códigos con la cámara.");
      }
    },

    async startDecoder(video) {
      if ("BarcodeDetector" in window) {
        const supported = await window.BarcodeDetector.getSupportedFormats().catch(() => []);
        const formats = FORMATS.filter((f) => supported.includes(f));
        if (formats.length) {
          const det = new window.BarcodeDetector({ formats });
          let alive = true;
          const tick = async () => {
            if (!alive) return;
            if (video.readyState >= 2) {
              try {
                const codes = await det.detect(video);
                if (codes[0]) this.onCode(codes[0].rawValue);
              } catch (_) {}
            }
            setTimeout(tick, 120);
          };
          tick();
          return () => (alive = false);
        }
      }
      await loadZxing();
      const Z = window.ZXing;
      const hints = new Map();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
        Z.BarcodeFormat.CODE_128,
        Z.BarcodeFormat.EAN_13,
        Z.BarcodeFormat.EAN_8,
        Z.BarcodeFormat.UPC_A,
        Z.BarcodeFormat.UPC_E,
        Z.BarcodeFormat.CODE_39,
      ]);
      hints.set(Z.DecodeHintType.TRY_HARDER, true);
      const reader = new Z.BrowserMultiFormatReader(hints, 150);
      reader.decodeFromStream(this.stream, video, (res) => {
        if (res) this.onCode(res.getText());
      });
      return () => reader.reset();
    },

    onCode(raw) {
      const code = String(raw || "").trim();
      const now = Date.now();
      if (!code) return;
      // Etiqueta parada na frente da câmera não conta duas vezes:
      // o mesmo código só vale de novo depois de sumir da imagem por 1,2 s.
      const same = code === this.last && now - this.lastAt < 1200;
      this.last = code;
      this.lastAt = now;
      if (same || this.busy) return;
      const form = document.getElementById("scan-form");
      const input = scanInput();
      if (!form || !input || input.disabled) return;
      this.busy = true;
      this.el?.classList.add("hit");
      input.value = code;
      form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    },

    afterScan(result, pick) {
      this.busy = false;
      if (!this.el) return;
      this.el.classList.remove("hit");
      const last = this.el.querySelector(".cam-last");
      if (result === "error") {
        // Fecha para mostrar a tela vermelha; volta sozinha depois do "Entendido".
        this.resume = true;
        this.close();
        return;
      }
      if (result === "ok") {
        const m = pick.querySelector(".hero.ok .hero-measure");
        last.textContent = "✓ " + (m ? m.textContent : "Correcto");
        last.className = "cam-last ok";
        const next = pick.querySelector(".hero-next b");
        this.msg(next ? "Siguiente " + next.textContent : "");
      }
      if (pick.dataset.complete === "1") setTimeout(() => this.close(), 700);
    },

    msg(t) {
      const m = this.el?.querySelector(".cam-msg");
      if (m) m.textContent = t;
    },

    stopStream() {
      this.stream?.getTracks().forEach((t) => t.stop());
      this.stream = null;
    },

    close() {
      this.stopLoop?.();
      this.stopLoop = null;
      this.stopStream();
      this.el?.remove();
      this.el = null;
      this.busy = false;
      focusScan();
    },
  };

  let zxingPromise;
  function loadZxing() {
    if (window.ZXing) return Promise.resolve();
    return (zxingPromise ??= new Promise((ok, fail) => {
      const s = document.createElement("script");
      s.src = document.querySelector("script[data-zxing]")?.dataset.zxing || "/static/zxing.min.js";
      s.onload = ok;
      s.onerror = fail;
      document.head.appendChild(s);
    }));
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-camera]")) {
      ctx().resume?.();
      camera.open();
    }
  });
  document.addEventListener("htmx:responseError", () => (camera.busy = false));
  document.addEventListener("htmx:sendError", () => (camera.busy = false));
  // Saindo da tela, desliga a câmera.
  window.addEventListener("pagehide", () => camera.close());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && camera.el) camera.close();
  });

  // ---------- Diálogos ----------
  document.addEventListener("click", (e) => {
    const open = e.target.closest("[data-open-dialog]");
    if (open) {
      document.getElementById(open.dataset.openDialog)?.showModal();
      return;
    }
    if (e.target.closest("[data-close-dialog]")) e.target.closest("dialog")?.close();
  });
  document.addEventListener("htmx:beforeRequest", (e) => e.target.closest?.("dialog")?.close());

  // Menu "Más": fecha ao tocar fora ou ao escolher.
  document.addEventListener("click", (e) => {
    document.querySelectorAll("details.more[open]").forEach((d) => {
      if (!d.contains(e.target) || e.target.closest(".menu-item")) d.open = false;
    });
  });

  // Linha inteira da tabela abre a venda.
  document.addEventListener("click", (e) => {
    const tr = e.target.closest("tr[data-href]");
    if (tr && !e.target.closest("a, button, input, select")) location.href = tr.dataset.href;
  });

  // Select que salva ao mudar (Admin).
  document.addEventListener("change", (e) => {
    if (e.target.matches("select[data-autosubmit]")) e.target.form.submit();
  });

  // Botão imprimir (etiquetas).
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-print]")) window.print();
  });

  // ---------- Lock da separação: heartbeat ----------
  const pick = () => document.getElementById("pick");
  setInterval(() => {
    const form = document.getElementById("scan-form");
    if (!pick() || !form || document.hidden) return;
    const url = form.getAttribute("hx-post").replace(/\/scan$/, "/lock");
    const headers = JSON.parse(document.body.getAttribute("hx-headers") || "{}");
    fetch(url, { method: "POST", headers, credentials: "same-origin" })
      .then((r) => r.json())
      .then((r) => {
        if (r && r.ok === false) location.reload();
      })
      .catch(() => {});
  }, 40_000);

  // ---------- Tempo real (SSE) ----------
  if (document.body.dataset.sse && window.EventSource) {
    let es;
    const connect = () => {
      es = new EventSource("/events");
      es.addEventListener("orders", (ev) => {
        let detail = {};
        try {
          detail = JSON.parse(ev.data);
        } catch (_) {}
        document.body.dispatchEvent(new CustomEvent("orders-changed", { detail }));
        // Evento por venda (htmx filtra sem eval, compatível com a CSP).
        if (detail.id) document.body.dispatchEvent(new CustomEvent(`order-${detail.id}-changed`, { detail }));
      });
      es.onerror = () => {
        es.close();
        setTimeout(connect, 5000);
      };
    };
    connect();
  }

  // Mensagens de sucesso (?ok=) somem sozinhas.
  setTimeout(() => document.querySelectorAll(".notice[data-fade]").forEach((el) => el.remove()), 6000);
})();

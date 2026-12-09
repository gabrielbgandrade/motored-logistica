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
  const dialogOpen = () => !!document.querySelector("dialog[open]");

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
    if (pick && pick.dataset.result) {
      if (pick.dataset.result === "ok") (pick.dataset.complete === "1" ? beepDone : beepOk)();
      if (pick.dataset.result === "error") {
        beepError();
        // Não focar o botão: o Enter do leitor clicaria nele.
        document.activeElement?.blur?.();
      }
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
    el.blur();
    setTimeout(() => el.focus(), 50);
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
  setTimeout(() => document.querySelectorAll(".flash.ok").forEach((el) => el.remove()), 6000);
})();

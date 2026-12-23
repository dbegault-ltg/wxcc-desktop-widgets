/*
 * JSM Telos quick-transfer buttons for Webex Contact Center Agent Desktop
 * Version 0.2 POC (12/23/2026), Lockstep Technology Group for Jimmy Swaggart Ministries
 *
 * Replaces the Genesys "Family Worship v6" script buttons:
 *   Stage 1 (screener on a JSM_FFLive call): "FF Live Screened" sends the caller
 *     to the FF_Live_Screened entry point (runs flow JSM_FFLive2).
 *   Stage 2 (agent on a JSM_FFLive_Screened call): one-click blind transfer to
 *     the Telos lines.
 * Buttons appear only on those calls and only while the call is connected.
 * The desktop's Transfer > Dial Number address book (JSM_FF_TLines) stays as the backup.
 *
 * To change a number or label, edit CONFIG below and re-upload this file.
 * No change to the desktop layout is needed for that.
 */
(() => {
  "use strict";

  const CONFIG = {
    // Desktop JavaScript SDK, loaded from the npm CDN at startup.
    sdkUrl: "https://cdn.jsdelivr.net/npm/@wxcc-desktop/sdk@3/+esm",

    // Stage 1: first screener. Shown when the call came from queue JSM_FFLive
    // or the flow set VisibleFFLive = true (must be Agent Viewable in JSM_Main).
    stage1: {
      cadVariable: "VisibleFFLive",
      queues: ["JSM_FFLive"],
      buttons: [
        { label: "FF Live Screened", type: "entryPoint", target: "3baec7d2-f327-426f-86bd-79efbb9621e8" }
      ]
    },

    // Stage 2: screened caller. Shown when the call came from queue
    // JSM_FFLive_Screened or the flow set VisibleFF2Live = true (JSM_FFLive2).
    stage2: {
      cadVariable: "VisibleFF2Live",
      queues: ["JSM_FFLive_Screened"],
      buttons: [
        { label: "Telos Park",  type: "dialNumber", target: "+12257683092" },
        { label: "Telos VIP 1", type: "dialNumber", target: "+12257683093" },
        { label: "Telos VIP 2", type: "dialNumber", target: "+12257683094" },
        // POC only: loops back to the JSM test DID (main line IVR). Remove before production.
        { label: "Test DID", type: "dialNumber", target: "+12252286626" }
      ]
    },

    // Seconds the buttons stay locked after a click (stops double transfers).
    lockSeconds: 4,

    // true = write what the widget sees to the browser console (F12).
    debug: true
  };

  const TAG = "jsm-telos-buttons";
  const BAD_STATES = ["new", "offered", "wrapup", "wrap_up", "ended", "closed",
                      "consulting", "consult", "conference", "conferencing"];

  let sdkPromise = null;
  function loadSdk() {
    if (!sdkPromise) {
      sdkPromise = import(CONFIG.sdkUrl).then((mod) => {
        const Desktop = mod.Desktop || (mod.default && mod.default.Desktop) || mod.default;
        if (!Desktop || !Desktop.agentContact) throw new Error("Desktop SDK did not load");
        Desktop.config.init({ widgetName: TAG, widgetProvider: "Lockstep Technology Group" });
        return Desktop;
      });
    }
    return sdkPromise;
  }

  function log(...args) {
    if (CONFIG.debug) console.log("[" + TAG + "]", ...args);
  }

  // Small helpers that tolerate different shapes of the task object.
  function pick(obj, paths) {
    for (const p of paths) {
      let v = obj;
      for (const k of p.split(".")) { v = v == null ? undefined : v[k]; }
      if (v !== undefined && v !== null && v !== "") return v;
    }
    return undefined;
  }
  function isTrue(v) {
    if (v && typeof v === "object" && "value" in v) v = v.value;
    return v === true || String(v).toLowerCase() === "true";
  }

  class JsmTelosButtons extends HTMLElement {
    constructor() {
      super();
      this._task = null;
      this._dark = false;
      this._locked = false;
      this._status = "";
      this._Desktop = null;
      this._listeners = [];
      this.attachShadow({ mode: "open" });
    }

    // Bound in the desktop layout: "task": "$STORE.agentContact.taskSelected"
    set task(v) { this._task = v; this.render(); }
    get task() { return this._task; }

    // Bound in the desktop layout: "darkMode": "$STORE.app.darkMode"
    set darkMode(v) { this._dark = !!v; this.render(); }

    connectedCallback() {
      this.render();
      loadSdk().then((Desktop) => {
        this._Desktop = Desktop;
        log("SDK ready");
        const refresh = () => this.refreshFromTaskMap();
        ["eAgentContact", "eAgentContactAssigned", "eAgentContactEnded",
         "eAgentContactWrappedUp", "eAgentContactHeld", "eAgentContactUnHeld",
         "eAgentBlindTransferred", "eAgentvteamTransfer"].forEach((ev) => {
          try {
            Desktop.agentContact.addEventListener(ev, refresh);
            this._listeners.push([ev, refresh]);
          } catch (e) { /* event name not offered by this SDK version */ }
        });
        this.refreshFromTaskMap();
      }).catch((err) => {
        console.error("[" + TAG + "] SDK load failed", err);
        this._status = "Quick transfer is unavailable. Use Transfer > Dial Number.";
        this.render();
      });
    }

    disconnectedCallback() {
      if (!this._Desktop) return;
      for (const [ev, fn] of this._listeners) {
        try { this._Desktop.agentContact.removeEventListener(ev, fn); } catch (e) { /* ignore */ }
      }
      this._listeners = [];
    }

    // Used when the layout binding is missing or late.
    async refreshFromTaskMap() {
      if (!this._Desktop || !this._Desktop.actions) return;
      try {
        const map = await this._Desktop.actions.getTaskMap();
        const tasks = map ? Array.from(map.values ? map.values() : Object.values(map)) : [];
        const voice = tasks.filter((t) => this.mediaType(t) === "telephony" && !this.isEnded(t));
        if (voice.length && (!this._task || this.isEnded(this._task))) this._task = voice[0];
        if (!voice.length) this._task = null;
        this.render();
      } catch (e) { log("getTaskMap failed", e); }
    }

    interaction(t) { return (t && (t.interaction || t)) || {}; }
    interactionId(t) { return pick(t || {}, ["interactionId", "interaction.interactionId", "id"]); }
    mediaType(t) { return String(pick(t || {}, ["mediaType", "interaction.mediaType"]) || "").toLowerCase(); }
    state(t) { return String(pick(t || {}, ["state", "interaction.state", "interaction.status"]) || "").toLowerCase(); }
    isEnded(t) { const s = this.state(t); return s === "ended" || s === "wrapup" || s === "wrap_up" || s === "closed"; }
    queueName(t) {
      return pick(t || {}, ["queueName", "virtualTeamName",
        "interaction.callProcessingDetails.virtualTeamName",
        "interaction.callProcessingDetails.QueueName",
        "interaction.callProcessingDetails.queueName"]);
    }
    cad(t, name) {
      const cad = pick(t || {}, ["callAssociatedData", "interaction.callAssociatedData"]) || {};
      return cad[name];
    }

    // Which buttons fit this call: stage 2 first, then stage 1, else none.
    stage(t) {
      if (!t) return null;
      const q = this.queueName(t);
      const s2 = isTrue(this.cad(t, CONFIG.stage2.cadVariable)) || CONFIG.stage2.queues.includes(q);
      const s1 = isTrue(this.cad(t, CONFIG.stage1.cadVariable)) || CONFIG.stage1.queues.includes(q);
      log("task", this.interactionId(t), "queue", q, "state", this.state(t), "stage2", s2, "stage1", s1);
      if (s2) return CONFIG.stage2;
      if (s1) return CONFIG.stage1;
      return null;
    }

    async transfer(btn) {
      const t = this._task;
      const interactionId = this.interactionId(t);
      if (!this._Desktop || !interactionId || this._locked) return;
      this._locked = true;
      this._status = "Transferring to " + btn.label + "...";
      this.render();
      const ac = this._Desktop.agentContact;
      try {
        if (btn.type === "dialNumber") {
          if (typeof ac.blindTransferV2 === "function") {
            await ac.blindTransferV2({ interactionId, data: { to: btn.target, destinationType: "dialNumber" } });
          } else {
            await ac.blindTransfer({ interactionId, data: { destAgentId: btn.target, mediaType: "telephony", destinationType: "DN" } });
          }
        } else if (btn.type === "entryPoint") {
          if (!btn.target || btn.target.startsWith("PASTE_")) throw new Error("Entry point ID not set in CONFIG");
          await ac.vteamTransfer({ interactionId, data: { vteamId: btn.target, vteamType: "inboundentrypoint" } });
        }
        this._status = "Sent to " + btn.label + ".";
        log("transfer ok", btn.label, interactionId);
      } catch (err) {
        console.error("[" + TAG + "] transfer failed", btn, err);
        this._status = "Transfer to " + btn.label + " failed. Use Transfer > Dial Number.";
      }
      this.render();
      setTimeout(() => { this._locked = false; this.render(); }, CONFIG.lockSeconds * 1000);
    }

    render() {
      const t = this._task;
      const stage = t && this.mediaType(t) !== "" && this.mediaType(t) !== "telephony" ? null : this.stage(t);
      const st = this.state(t);
      const enabled = !!stage && !this._locked && !BAD_STATES.includes(st);
      const dark = this._dark;
      const root = this.shadowRoot;
      root.innerHTML = "";

      const style = document.createElement("style");
      style.textContent = `
        :host { display: inline-flex; align-items: center; font-family: inherit; }
        .wrap { display: flex; gap: 6px; align-items: center; padding: 0 8px; }
        button { font: inherit; font-size: 13px; font-weight: 600; padding: 5px 12px;
                 border-radius: 16px; border: 1px solid ${dark ? "#3b82f6" : "#0a60c8"};
                 background: ${dark ? "#1e3a5f" : "#0a60c8"}; color: #fff; cursor: pointer; }
        button:hover:not([disabled]) { filter: brightness(1.12); }
        button[disabled] { opacity: .45; cursor: default; }
        .status { font-size: 12px; color: ${dark ? "#cbd5e1" : "#374151"}; white-space: nowrap; }
      `;
      root.appendChild(style);

      const wrap = document.createElement("div");
      wrap.className = "wrap";
      if (stage) {
        for (const b of stage.buttons) {
          const el = document.createElement("button");
          el.textContent = b.label;
          el.title = b.type === "dialNumber" ? "Blind transfer to " + b.target : "Send to " + b.label;
          if (!enabled) el.setAttribute("disabled", "");
          el.addEventListener("click", () => this.transfer(b));
          wrap.appendChild(el);
        }
      }
      if (this._status && (stage || this._locked || !this._Desktop)) {
        const s = document.createElement("span");
        s.className = "status";
        s.textContent = this._status;
        wrap.appendChild(s);
      }
      if (!stage && !this._locked) this._status = "";
      root.appendChild(wrap);
    }
  }

  if (!customElements.get(TAG)) customElements.define(TAG, JsmTelosButtons);
})();

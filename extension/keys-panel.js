// The side panel's Keys tab (1 Dec 2026, Michael: "add api keys to the
// extension settings to rotate between it. Add different providers").
//
//   fal, Pika     several API keys each, sealed in the gallery (never sent
//                 back, only the last four characters). Jobs (in-place edits,
//                 the fast helper, the cloud writer) take the first usable key
//                 in this order; a key that runs out of credit or is refused is
//                 left out for a few hours and the next one runs.
//   Magnific      several sign-ins (OAuth on the gallery), rotated the same way.
//   Dreamina      the Dreamina CLI on this Mac, signed in through the laniameda
//                 writer bridge (extension-writer/, 127.0.0.1:47615).
//
// Keys live in the gallery, so the MacBook and the iMac share them; Dreamina's
// sign-in is per Mac. background.js `providerKeys` talks to
// /api/extension/provider-key and to the bridge.

(function registerKeysPanel(scope) {
  const root = document.getElementById("keysRoot");
  if (!root) return;

  const PROVIDERS = [
    { key: "fal", name: "fal", kind: "key", placeholder: "Paste a fal key (id:secret)", uses: "In-place edits, the fast helper, Cloud · fal writer" },
    { key: "pika", name: "Pika", kind: "key", placeholder: "Paste a Pika key", uses: "Edits when fal is blocked, Cloud · Pika writer" },
    { key: "magnific", name: "Magnific", kind: "signin", uses: "Krea 3, Seedream, Ideogram edits on your Magnific credits" },
    { key: "dreamina", name: "Dreamina", kind: "local", uses: "Dreamina CLI on this Mac (Seedream, Seedance canvases)" },
  ];

  const state = { data: null, error: "", local: null, busy: new Set(), checks: {}, messages: {}, loading: false };

  root.innerHTML = `
    <div class="kp">
      <div class="kp-head">
        <p class="kp-title">Keys</p>
        <button class="kp-btn kp-check-all" type="button">Check all</button>
      </div>
      <p class="kp-how">Jobs take the <b>first working key</b> of each provider. A key that runs out of credit or is refused is skipped for a few hours and the next one takes over. Keys are sealed in the gallery, so the MacBook and the iMac share them.</p>
      <div class="kp-list"></div>
    </div>`;
  const list = root.querySelector(".kp-list");
  const checkAll = root.querySelector(".kp-check-all");

  const ask = (message) => new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ action: "providerKeys", ...message }, (res) => resolve(chrome.runtime.lastError ? { ok: false, error: chrome.runtime.lastError.message } : res));
    } catch (error) { resolve({ ok: false, error: String(error?.message || error) }); }
  });

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const btn = (label, onClick, { cls = "", title = "", disabled = false } = {}) => {
    const node = el("button", `kp-btn ${cls}`.trim(), label);
    node.type = "button";
    if (title) node.title = title;
    node.disabled = disabled;
    node.addEventListener("click", onClick);
    return node;
  };
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const ago = (ms) => {
    const min = Math.round((Date.now() - ms) / 60000);
    if (min < 1) return "just now";
    if (min < 60) return `${min} min ago`;
    const h = Math.round(min / 60);
    return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
  };
  const money = (check) => {
    if (!check) return "";
    if (typeof check.balanceUsd === "number") return `$${check.balanceUsd.toFixed(2)}`;
    if (typeof check.credits === "number") return `${check.credits.toLocaleString("en")} cr`;
    return "";
  };

  async function load({ check = false } = {}) {
    state.loading = true;
    render();
    const [res, local] = await Promise.all([ask({ do: "list", check }), ask({ do: "local" })]);
    state.loading = false;
    state.data = res?.ok ? res : null;
    state.error = res?.ok ? "" : (res?.error || "The gallery did not answer.");
    state.local = local;
    if (res?.ok) for (const entry of res.entries || []) if (entry.check) state.checks[entry.id] = entry.check;
    render();
  }

  async function act(id, message, after) {
    state.busy.add(id);
    render();
    const res = await ask(message);
    state.busy.delete(id);
    if (after) after(res);
    if (!res?.ok && res?.error) state.messages[id] = res.error;
    await load();
  }

  function chip(entry) {
    const check = state.checks[entry.id];
    if (entry.paused) return el("span", "kp-chip kp-chip--off", "PAUSED");
    if (entry.blockedUntil) return el("span", "kp-chip kp-chip--bad", `SKIPPED · BACK ${clock(entry.blockedUntil)}`);
    if (check && check.ok === false) return el("span", "kp-chip kp-chip--bad", "NOT WORKING");
    if (entry.active) return el("span", "kp-chip kp-chip--on", "IN USE");
    return el("span", "kp-chip", "NEXT");
  }

  function keyRow(entry, index, total) {
    const row = el("div", `kp-row${entry.active ? " kp-row--active" : ""}${entry.paused || entry.blockedUntil ? " kp-row--dim" : ""}`);
    const top = el("div", "kp-row-top");
    top.append(el("span", "kp-dot"));
    const name = el("input", "kp-name");
    name.value = entry.label || entry.account || "";
    name.placeholder = entry.provider === "magnific" ? "Account" : `Key ${index + 1}`;
    name.maxLength = 40;
    name.setAttribute("aria-label", "Name");
    name.addEventListener("change", () => { void act(entry.id, { do: "update", id: entry.id, label: name.value }); });
    top.append(name);
    if (entry.hint) top.append(el("span", "kp-mono", `····${entry.hint}`));
    const amount = money(state.checks[entry.id]);
    if (amount) top.append(el("span", "kp-mono kp-money", amount));
    top.append(chip(entry));
    row.append(top);

    const detail = [];
    const check = state.checks[entry.id];
    if (entry.blockedReason && entry.blockedUntil) detail.push(entry.blockedReason);
    else if (check?.message) detail.push(check.message);
    if (entry.lastUsedAt) detail.push(`last job ${ago(entry.lastUsedAt)}`);
    if (state.messages[entry.id]) detail.push(state.messages[entry.id]);
    if (detail.length) row.append(el("p", "kp-detail", detail.join(" · ")));

    const busy = state.busy.has(entry.id);
    const tools = el("div", "kp-tools");
    tools.append(
      btn("↑", () => act(entry.id, { do: "update", id: entry.id, move: "up" }), { title: "Try earlier", disabled: busy || index === 0 }),
      btn("↓", () => act(entry.id, { do: "update", id: entry.id, move: "down" }), { title: "Try later", disabled: busy || index === total - 1 }),
      btn(busy ? "…" : "Check", () => act(entry.id, { do: "check", id: entry.id }, (res) => {
        if (res?.ok) state.checks[entry.id] = { ok: res.checked, message: res.message, balanceUsd: res.balanceUsd, credits: res.credits };
      }), { disabled: busy }),
      btn(entry.paused ? "Resume" : "Pause", () => act(entry.id, { do: "update", id: entry.id, paused: !entry.paused }), { disabled: busy }),
    );
    if (entry.blockedUntil) tools.append(btn("Use again", () => act(entry.id, { do: "update", id: entry.id, unblock: true }), { title: "Clear the skip now (after a top-up)", disabled: busy }));
    const remove = btn("Remove", () => {
      if (remove.dataset.armed !== "1") {
        remove.dataset.armed = "1";
        remove.textContent = "Sure?";
        setTimeout(() => { if (remove.isConnected) { remove.dataset.armed = ""; remove.textContent = "Remove"; } }, 3000);
        return;
      }
      void act(entry.id, { do: "remove", id: entry.id });
    }, { cls: "kp-btn--danger", disabled: busy });
    tools.append(remove);
    row.append(tools);
    return row;
  }

  function addRow(provider) {
    const wrap = el("div", "kp-add");
    const label = el("input", "kp-input kp-input--label");
    label.placeholder = "Name";
    label.maxLength = 40;
    const key = el("input", "kp-input");
    key.type = "password";
    key.autocomplete = "off";
    key.spellcheck = false;
    key.placeholder = provider.placeholder;
    const msg = el("p", "kp-detail");
    const save = btn("Add", async () => {
      const value = key.value.trim();
      if (!value) { msg.textContent = `Paste a ${provider.name} key first.`; return; }
      save.disabled = true;
      msg.textContent = `Checking the key with ${provider.name}…`;
      const res = await ask({ do: "save", provider: provider.key, key: value, label: label.value.trim() });
      save.disabled = false;
      msg.textContent = res?.message || res?.error || "The gallery did not answer.";
      if (res?.ok && res.saved) { key.value = ""; label.value = ""; await load(); state.messages[`add-${provider.key}`] = res.message; render(); }
    }, { cls: "kp-btn--solid" });
    key.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); save.click(); } });
    const line = el("div", "kp-add-line");
    line.append(label, key, save);
    wrap.append(line, msg);
    if (state.messages[`add-${provider.key}`]) { msg.textContent = state.messages[`add-${provider.key}`]; delete state.messages[`add-${provider.key}`]; }
    return wrap;
  }

  function section(provider) {
    const box = el("section", "kp-sec");
    const head = el("div", "kp-sec-head");
    const entries = (state.data?.entries || []).filter((entry) => entry.provider === provider.key);
    head.append(el("p", "kp-sec-title", provider.name));
    const count = provider.kind === "local" ? "this Mac" : entries.length ? `${entries.length} ${provider.kind === "signin" ? (entries.length === 1 ? "sign-in" : "sign-ins") : (entries.length === 1 ? "key" : "keys")}${entries.length > 1 ? " · rotate" : ""}` : "none";
    head.append(el("span", "kp-mono", count));
    box.append(head, el("p", "kp-uses", provider.uses));

    if (provider.kind === "local") {
      box.append(dreaminaBody());
      return box;
    }
    entries.forEach((entry, index) => box.append(keyRow(entry, index, entries.length)));

    if (provider.kind === "key" && state.data?.serverKeys?.[provider.key]) {
      const server = state.data?.server?.[provider.key];
      const line = el("p", "kp-server");
      line.textContent = `The gallery's own ${provider.name} key${server ? ` · ${money(server) || (server.ok ? "works" : "not working")}` : ""} · used after yours, and only when all of yours are skipped.`;
      box.append(line);
    }
    if (provider.kind === "key") box.append(addRow(provider));
    if (provider.kind === "signin") {
      const line = el("div", "kp-add-line");
      line.append(btn(entries.length ? "Connect another account" : "Connect Magnific", () => {
        const url = state.data?.magnificConnectUrl;
        if (url) chrome.tabs.create({ url });
      }, { cls: "kp-btn--solid", disabled: !state.data?.magnificConnectUrl }));
      box.append(line, el("p", "kp-detail", "Opens Magnific's sign-in on the gallery. For a second account, sign out of Magnific in this browser first, then Connect. Press Check all here when you are back."));
    }
    return box;
  }

  function dreaminaBody() {
    const body = el("div", "kp-local");
    const local = state.local;
    const d = local?.dreamina;
    if (!local?.ok && !d) {
      body.append(el("p", "kp-detail", local?.error === "old"
        ? "The writer bridge on this Mac is older and has no Dreamina yet: run extension-writer/install.sh again."
        : "The writer bridge on this Mac is not running (extension-writer/install.sh starts it)."));
      return body;
    }
    if (!d?.installed) {
      const row = el("div", "kp-row kp-row--dim");
      const top = el("div", "kp-row-top");
      top.append(el("span", "kp-dot"), el("span", "kp-name kp-name--static", "Not installed on this Mac"), el("span", "kp-chip", "NO CLI"));
      row.append(top, el("p", "kp-detail", d?.install || "Install the Dreamina CLI, then press Check."));
      const tools = el("div", "kp-tools");
      tools.append(btn("Install page", () => chrome.tabs.create({ url: "https://dreamina.capcut.com/ai-tool/install" })), btn("Check", () => load()));
      row.append(tools);
      body.append(row);
      return body;
    }
    const top = el("div", "kp-row-top");
    top.append(el("span", "kp-dot"), el("span", "kp-name kp-name--static", d.account || (d.signedIn ? "Signed in" : "Not signed in")));
    if (d.version) top.append(el("span", "kp-mono", d.version));
    if (typeof d.credits === "number") top.append(el("span", "kp-mono kp-money", `${d.credits.toLocaleString("en")} cr`));
    top.append(el("span", `kp-chip ${d.signedIn ? "kp-chip--on" : "kp-chip--bad"}`, d.signedIn ? "SIGNED IN" : "SIGN IN"));
    const row = el("div", `kp-row${d.signedIn ? " kp-row--active" : ""}`);
    row.append(top);
    if (d.note) row.append(el("p", "kp-detail", d.note));
    if (d.pending?.url) {
      const p = el("p", "kp-detail");
      p.append("Waiting for you to approve in the browser");
      if (d.pending.userCode) p.append(` · code ${d.pending.userCode}`);
      row.append(p);
    }
    const tools = el("div", "kp-tools");
    if (!d.signedIn) {
      tools.append(btn(state.busy.has("dreamina") ? "…" : "Sign in", async () => {
        state.busy.add("dreamina");
        render();
        const res = await ask({ do: "dreaminaLogin" });
        state.busy.delete("dreamina");
        if (res?.url) chrome.tabs.create({ url: res.url });
        if (!res?.ok) state.local = { ...(state.local || {}), dreamina: { ...d, note: res?.error || "Could not start the sign-in." } };
        render();
        // The bridge waits for the approval; look again a few times.
        for (const wait of [8000, 15000, 30000, 60000]) {
          await new Promise((resolve) => setTimeout(resolve, wait));
          const again = await ask({ do: "local" });
          state.local = again;
          render();
          if (again?.dreamina?.signedIn) break;
        }
      }, { cls: "kp-btn--solid", disabled: state.busy.has("dreamina") }));
    }
    tools.append(btn("Check", () => load()));
    row.append(tools);
    body.append(row);
    return body;
  }

  function render() {
    checkAll.disabled = state.loading;
    checkAll.textContent = state.loading ? "Checking…" : "Check all";
    const nodes = [];
    if (state.error) nodes.push(el("p", "kp-detail kp-detail--bad", `Could not read the keys: ${state.error}`));
    if (!state.data && !state.error) nodes.push(el("p", "kp-detail", "Reading the keys…"));
    for (const provider of PROVIDERS) nodes.push(section(provider));
    list.replaceChildren(...nodes);
  }

  checkAll.addEventListener("click", () => { void load({ check: true }); });

  let loaded = false;
  scope.SaveToGalleryKeysPanel = {
    setVisible(visible) {
      root.hidden = !visible;
      if (visible && !loaded) { loaded = true; void load({ check: true }); }
    },
    reload: () => load({ check: true }),
  };
})(globalThis);

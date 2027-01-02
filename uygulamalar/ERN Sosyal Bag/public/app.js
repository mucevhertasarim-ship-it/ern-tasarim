// ERN Sosyal Bağ — İstemci Uygulaması (WebSocket + WebRTC P2P)

const DEFAULT_CIRCLES = [];
const DEFAULT_CONTACTS = [];

function loadInitialCircles() {
  const saved = JSON.parse(localStorage.getItem("oc_circles") || "null");
  if (!Array.isArray(saved)) return [];
  if (!localStorage.getItem("oc_circles_clean_v41")) {
    const legacy = new Set(["Aile", "Akraba", "Arkadaş"]);
    const cleaned = saved.filter(c => c && !legacy.has(c));
    localStorage.setItem("oc_circles", JSON.stringify(cleaned));
    localStorage.setItem("oc_circles_clean_v41", "1");
    return cleaned;
  }
  return saved;
}

function normalizePhone(raw) {
  let d = String(raw || "").replace(/\D+/g, "");
  if (d.startsWith("90") && d.length === 12) d = d.slice(2);
  else if (d.startsWith("0") && d.length === 11) d = d.slice(1);
  return d;
}

function formatPhone(raw) {
  const d = normalizePhone(raw);
  if (d.length === 10) return `0${d.slice(0,3)} ${d.slice(3,6)} ${d.slice(6,8)} ${d.slice(8,10)}`;
  return String(raw || "").trim();
}

const state = {
  myId: normalizePhone(localStorage.getItem("oc_phone") || "") || "",
  myName: localStorage.getItem("oc_name") || "",
  myPhone: localStorage.getItem("oc_phone") || "",
  myPhoto: localStorage.getItem("oc_my_photo") || "",
  myAuthToken: localStorage.getItem("oc_auth_token") || "",
  pendingPin: "",
  pendingNewPin: "",
  typingPeers: {},
  photoSendingPeers: {},
  readPeers: new Set(),
  unreadCounts: JSON.parse(localStorage.getItem("oc_unread") || "{}"),
  hiddenMsgIds: new Set(JSON.parse(localStorage.getItem("oc_hidden_msgs") || "[]")),
  selectedMsgIds: new Set(),
  circles: loadInitialCircles(),
  contacts: (JSON.parse(localStorage.getItem("oc_contacts") || "null") || []).filter(c => c && !c.demo && !String(c.id || "").startsWith("demo_")),
  onlinePhones: new Set(),
  registeredUsers: {},
  friends: new Set(),
  incomingRequests: [],
  outgoingRequests: [],
  pendingContactDrafts: {},
  activeCircle: "Tümü",
  activeContactId: null,
  editingContactId: null,
  messages: [],
  ws: null,
  serverInfo: { localIp: "127.0.0.1", port: 8090, downloadUrl: "https://erntasarim.com/uygulamalar" },
  // Voice note recorder
  mediaRecorder: null,
  audioChunks: [],
  isRecording: false,
  // WebRTC P2P Call
  pc: null,
  localStream: null,
  remoteStream: null,
  pendingIceCandidates: [],
  callTargetId: null,
  callTargetName: "",
  pendingOffer: null,
  isVideoCall: true,
  isMuted: false,
  isCamOff: false,
  isSpeakerOn: true,
  facingMode: "user",
  callTimerInt: null,
  callStartTs: 0,
  disconnectTimer: null,
  toastTimer: null
};

const ICE_CONFIG = {
  iceCandidatePoolSize: 6,
  bundlePolicy: "max-bundle",
  rtcpMuxPolicy: "require",
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" }
  ]
};

function saveLocal() {
  localStorage.setItem("oc_circles", JSON.stringify(state.circles));
  localStorage.setItem("oc_contacts", JSON.stringify(state.contacts));
  syncKnownContactsToAndroid();
}

function syncKnownContactsToAndroid() {
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.syncKnownContacts === "function") {
      const map = {};
      for (const c of getAllContacts()) {
        if (c.normPhone) map[c.normPhone] = c.name || formatPhone(c.normPhone);
      }
      window.AndroidAudio.syncKnownContacts(JSON.stringify(map));
    }
  } catch (_) {}
}

function getAllContacts() {
  return state.contacts.map(c => {
    const norm = normalizePhone(c.phone);
    const regInfo = norm ? state.registeredUsers[norm] : null;
    const isInstalled = !!regInfo;
    const isLiveOnline = !!(norm && state.onlinePhones.has(norm));
    const regName = (regInfo && regInfo.name && regInfo.name.trim() && regInfo.name.trim() !== "Misafir") ? regInfo.name.trim() : null;
    const savedName = String(c.name || "").trim();
    const isGenericSaved = !savedName || savedName === "Misafir" || savedName === c.phone || normalizePhone(savedName) === norm;
    const displayName = (regName && (!c.customNickname || c.autoName || isGenericSaved))
      ? regName
      : (savedName || regName || c.phone || "Kişi");
    return {
      ...c,
      name: displayName,
      photo: c.photo || (regInfo && regInfo.photo) || null,
      normPhone: norm,
      installed: isInstalled,
      registeredName: regName,
      live: isLiveOnline,
      online: isLiveOnline
    };
  });
}

async function syncContactsDirectory() {
  const phones = state.contacts.map(c => c.phone).filter(Boolean);
  if (!phones.length) return;
  try {
    const res = await fetch("/api/sync-contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phones })
    });
    if (!res.ok) return;
    const data = await res.json();
    const matches = data.matches || {};
    for (const [norm, info] of Object.entries(matches)) {
      const prev = state.registeredUsers[norm] || {};
      state.registeredUsers[norm] = {
        name: info.name || prev.name || "",
        displayPhone: info.displayPhone || prev.displayPhone || "",
        photo: info.photo || prev.photo || ""
      };
      if (info.online) state.onlinePhones.add(norm);
    }
    renderContacts();
    renderChatHeader();
  } catch (_) {}
}

function getInitials(name) {
  const clean = (name || "?").replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return parts.slice(0, 2).map(s => s[0]).join("").toUpperCase();
}

function formatTime(ts) {
  const d = new Date(ts || Date.now());
  return d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ---------------- THEMES & CUSTOM STYLES ----------------
const FONT_MAP = {
  modern: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
  rounded: '"Trebuchet MS", "Segoe UI", system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'Consolas, "Courier New", monospace'
};

function clearCustomColorVars() {
  const root = document.documentElement;
  ["--primary", "--primary-hover", "--bubble-me", "--bg", "--surface", "--surface-2", "--bubble-other", "--text"].forEach(v => root.style.removeProperty(v));
}

function applyTheme(theme, keepCustom = false) {
  if (!keepCustom) {
    clearCustomColorVars();
    const saved = JSON.parse(localStorage.getItem("oc_custom_style") || "{}");
    delete saved.primary; delete saved.bg; delete saved.text;
    localStorage.setItem("oc_custom_style", JSON.stringify(saved));
  }
  if (theme === "ocean") {
    document.documentElement.removeAttribute("data-theme");
  } else {
    document.documentElement.setAttribute("data-theme", theme);
  }
  localStorage.setItem("oc_theme", theme);
  document.querySelectorAll(".theme-dot").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.setTheme === theme);
  });
  syncThemeModalInputs();
}

function applyCustomStyle(cfg) {
  const root = document.documentElement;
  if (cfg.primary) {
    root.style.setProperty("--primary", cfg.primary);
    root.style.setProperty("--primary-hover", cfg.primary);
    root.style.setProperty("--bubble-me", cfg.primary);
  }
  if (cfg.bg) {
    root.style.setProperty("--bg", cfg.bg);
    root.style.setProperty("--surface", cfg.bg);
    root.style.setProperty("--bubble-other", cfg.bg);
  }
  if (cfg.text) {
    root.style.setProperty("--text", cfg.text);
  }
  if (cfg.font && FONT_MAP[cfg.font]) {
    root.style.setProperty("--app-font", FONT_MAP[cfg.font]);
  }
  if (cfg.fontSize) {
    root.style.setProperty("--app-font-size", cfg.fontSize + "px");
  }
}

function syncThemeModalInputs() {
  const cs = getComputedStyle(document.documentElement);
  const toHex = (val, fallback) => {
    const v = (val || "").trim();
    if (v.startsWith("#") && (v.length === 7 || v.length === 4)) return v;
    return fallback;
  };
  const cfg = JSON.parse(localStorage.getItem("oc_custom_style") || "{}");
  const pEl = document.getElementById("customPrimaryColor");
  const bEl = document.getElementById("customBgColor");
  const tEl = document.getElementById("customTextColor");
  const fEl = document.getElementById("customFontFamily");
  const sEl = document.getElementById("customFontSize");
  const svEl = document.getElementById("customFontSizeVal");
  if (pEl) pEl.value = cfg.primary || toHex(cs.getPropertyValue("--primary"), "#0284c7");
  if (bEl) bEl.value = cfg.bg || toHex(cs.getPropertyValue("--bg"), "#0b1120");
  if (tEl) tEl.value = cfg.text || toHex(cs.getPropertyValue("--text"), "#f8fafc");
  if (fEl) fEl.value = cfg.font || "modern";
  if (sEl) sEl.value = cfg.fontSize || 14;
  if (svEl) svEl.textContent = (cfg.fontSize || 14) + "px";
}

function openThemeModal() {
  syncThemeModalInputs();
  openModal("themeModal");
}

function applyCustomStyleFromInputs() {
  const cfg = {
    primary: document.getElementById("customPrimaryColor").value,
    bg: document.getElementById("customBgColor").value,
    text: document.getElementById("customTextColor").value,
    font: document.getElementById("customFontFamily").value,
    fontSize: Number(document.getElementById("customFontSize").value || 14)
  };
  document.getElementById("customFontSizeVal").textContent = cfg.fontSize + "px";
  localStorage.setItem("oc_custom_style", JSON.stringify(cfg));
  applyCustomStyle(cfg);
}

function resetCustomTheme() {
  localStorage.removeItem("oc_custom_style");
  clearCustomColorVars();
  document.documentElement.style.removeProperty("--app-font");
  document.documentElement.style.removeProperty("--app-font-size");
  applyTheme("dark", false);
  showRichToast("↺ Sıfırlandı", "Varsayılan tema ve yazı ayarlarına dönüldü.");
}

document.querySelectorAll(".theme-dot").forEach(btn => {
  btn.addEventListener("click", () => {
    applyTheme(btn.dataset.setTheme, false);
  });
});

// ---------------- RICH NOTIFICATION BANNER ----------------
function showRichToast(title, text, imageUrl) {
  const el = document.getElementById("richToast");
  const thumb = document.getElementById("toastThumb");
  document.getElementById("toastTitle").textContent = title;
  document.getElementById("toastText").textContent = text;

  if (imageUrl) {
    thumb.innerHTML = `<img src="${imageUrl}" alt="Önizleme" />`;
  } else {
    thumb.innerHTML = "🔔";
  }

  el.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(hideToast, 5500);
}

function showCenterAlert(icon, title, text) {
  const ic = document.getElementById("centerNoticeIcon");
  const ti = document.getElementById("centerNoticeTitle");
  const tx = document.getElementById("centerNoticeText");
  if (ic) ic.textContent = icon || "ℹ️";
  if (ti) ti.textContent = title || "Bilgi";
  if (tx) tx.textContent = text || "";
  openModal("centerNoticeModal");
}

function hideToast() {
  document.getElementById("richToast").classList.remove("show");
}

function testRichNotification() {
  // Generate a quick colorful demo preview SVG data URL so user immediately sees rich image notification
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#38bdf8"/><stop offset="100%" stop-color="#fb923c"/></linearGradient></defs><rect width="160" height="160" fill="url(#g)"/><circle cx="118" cy="42" r="20" fill="#fef08a"/><path d="M0 120 L55 75 L105 110 L135 88 L160 115 L160 160 L0 160 Z" fill="#15803d"/></svg>`;
  const url = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  showRichToast("📷 Anne • Aile Çemberi", "Köyden günaydın! (Fotoğrafı açmadan önizleme)", url);
}

// ---------------- RENDERING ----------------
function renderCircleTabs() {
  const wrap = document.getElementById("circleTabs");
  const tabs = ["Tümü", ...state.circles];
  wrap.innerHTML = tabs.map(name => `
    <button class="circle-tab ${state.activeCircle === name ? "active" : ""}" onclick="selectCircle('${escapeHtml(name)}')">
      ${escapeHtml(name)}
    </button>
  `).join("") + `<button class="circle-tab" onclick="openModal('addCircleModal')">+ Yeni Ekle</button>`;
}

function selectCircle(name) {
  state.activeCircle = name;
  renderCircleTabs();
  renderContacts();
  populateRingtoneSelects();
}

function renderAvatarHtml(c) {
  const shapeClass = "shape-" + (c.shape || "rounded");
  const bg = c.color || "var(--primary)";
  const inner = c.photo ? `<img src="${c.photo}" alt="${escapeHtml(c.name)}" />` : escapeHtml(getInitials(c.name));
  return `
    <div class="avatar ${shapeClass}" style="background:${bg};">${inner}</div>
    ${c.online ? '<span class="online-dot" title="Çevrimiçi"></span>' : ""}
  `;
}

function renderContacts() {
  const query = (document.getElementById("searchInput").value || "").toLowerCase().trim();
  const listEl = document.getElementById("contactList");
  let contacts = getAllContacts();

  if (state.activeCircle !== "Tümü") {
    contacts = contacts.filter(c => c.circle === state.activeCircle);
  }
  if (query) {
    contacts = contacts.filter(c =>
      c.name.toLowerCase().includes(query) ||
      (c.phone || "").toLowerCase().includes(query) ||
      (c.circle || "").toLowerCase().includes(query)
    );
  }

  // Sort: Unread first, then Pinned, then installed/online, then name
  contacts.sort((a, b) => {
    const ua = state.unreadCounts[a.normPhone || a.id] || 0;
    const ub = state.unreadCounts[b.normPhone || b.id] || 0;
    if ((ub > 0) !== (ua > 0)) return ub > 0 ? 1 : -1;
    if (!!b.pinned !== !!a.pinned) return b.pinned ? 1 : -1;
    if (!!b.installed !== !!a.installed) return b.installed ? 1 : -1;
    if (!!b.live !== !!a.live) return b.live ? 1 : -1;
    return a.name.localeCompare(b.name, "tr");
  });

  if (!contacts.length) {
    listEl.innerHTML = `<div style="padding:24px;text-align:center;font-size:13px;color:var(--muted);">Bu çemberde henüz kişi yok. "+ Kişi" ile ekleyebilirsin.</div>`;
    return;
  }

  listEl.innerHTML = contacts.map(c => {
    const peerKey = c.normPhone || c.id;
    const unread = state.unreadCounts[peerKey] || 0;
    const active = c.id === state.activeContactId ? "active" : "";
    const isApproved = !peerKey || peerKey === state.myId || state.friends.has(peerKey);
    const hasOutReq = !isApproved && state.outgoingRequests.some(r => r.toId === peerKey);
    const statusBadge = !isApproved
      ? `<span class="oc-tag req-alert-tag">${hasOutReq ? "⏳ Onay Bekliyor" : "📨 Davet Gerekli"}</span>`
      : (c.installed
          ? `<span class="oc-tag installed">✓ ERN Bağ</span>`
          : `<span class="oc-tag not-installed">Yüklü değil</span>`);
    // Son mesaj önizlemesi (WhatsApp gibi)
    let lastMsg = null;
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const m = state.messages[i];
      if ((m.fromId === peerKey && m.toId === state.myId) || (m.fromId === state.myId && m.toId === peerKey)) {
        lastMsg = m;
        break;
      }
    }
    const lastPreview = lastMsg
      ? (lastMsg.kind === "image" ? "📷 Fotoğraf" : lastMsg.kind === "audio" ? "🎙️ Sesli Mesaj" : (lastMsg.text || ""))
      : "";
    return `
      <div class="contact-item ${active} ${unread > 0 ? "has-unread" : ""}" onclick="selectContact('${c.id}')" oncontextmenu="openContactMenu(event, '${c.id}')">
        <div class="avatar-wrap">${renderAvatarHtml(c)}</div>
        <div class="contact-meta">
          <div class="contact-row">
            <span class="contact-name">${c.pinned ? "📌 " : ""}${escapeHtml(c.name)}</span>
            ${unread > 0 ? `<span class="unread-badge" title="${unread} okunmamış mesaj">${unread}</span>` : (c.circle ? `<span class="contact-badge">${escapeHtml(c.circle)}</span>` : "")}
          </div>
          <div class="contact-sub">
            ${unread > 0 && lastPreview ? `<span style="color:var(--success);font-weight:700;overflow:hidden;text-overflow:ellipsis;">💬 ${escapeHtml(lastPreview)}</span>` : `${statusBadge}<span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(lastPreview || c.phone || "Numara yok")}</span>`}
          </div>
        </div>
        <div class="contact-quick-actions" onclick="event.stopPropagation()">
          <button class="icon-mini" title="İşlemler (Ne yapmak istersin?)" onclick="openContactMenu(event, '${c.id}')" style="font-size:18px;font-weight:700;padding:2px 7px;">⋮</button>
        </div>
      </div>
    `;
  }).join("");
}

function getActiveContact() {
  return getAllContacts().find(c => c.id === state.activeContactId) || null;
}

function selectContact(id) {
  state.selectedMsgIds.clear();
  updateMsgSelectBar();
  state.activeContactId = id;
  document.body.classList.add("chat-open");
  const c = getActiveContact();
  if (c) {
    const peerKey = c.normPhone || c.id;
    if (state.unreadCounts[peerKey]) {
      delete state.unreadCounts[peerKey];
      localStorage.setItem("oc_unread", JSON.stringify(state.unreadCounts));
    }
    if (c.normPhone && state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "chat-read", toId: c.normPhone }));
    }
  }
  renderContacts();
  renderChatHeader();
  renderMessages();
}

function closeChatView() {
  document.body.classList.remove("chat-open");
}

function openActiveContactMenu(event) {
  if (state.activeContactId) openContactMenu(event, state.activeContactId);
}

function renderChatHeader() {
  const c = getActiveContact();
  const wrap = document.getElementById("activeAvatarWrap");
  const nameEl = document.getElementById("activeName");
  const metaEl = document.getElementById("activeMeta");
  if (!c) {
    wrap.innerHTML = "";
    nameEl.textContent = "Bir kişi seç";
    metaEl.textContent = "Soldan kişi seçip yazışabilir veya arayabilirsin";
    return;
  }
  wrap.innerHTML = renderAvatarHtml(c);
  nameEl.textContent = c.name;
  const isPhotoNow = !!(c.normPhone && state.photoSendingPeers[c.normPhone]);
  const isTypingNow = !!(c.normPhone && state.typingPeers[c.normPhone]);
  const appState = isPhotoNow
    ? "📷 görüntü gönderiyor..."
    : isTypingNow
      ? "✍️ yazıyor..."
      : (c.installed ? (c.live ? "✓ ERN Sosyal Bağ Yüklü • Çevrimiçi" : "✓ ERN Sosyal Bağ Yüklü") : "ERN Sosyal Bağ yüklü değil");
  metaEl.textContent = `${c.circle ? c.circle + " • " : ""}${appState} ${c.phone ? "• " + c.phone : ""}`;
}

function renderMessages() {
  const c = getActiveContact();
  const box = document.getElementById("messages");
  if (!c) {
    box.innerHTML = `<div style="margin:auto;text-align:center;color:var(--muted);font-size:14px;">Soldaki listeden bir yakınını seçerek sohbete başlayabilirsin.</div>`;
    return;
  }

  const peerKey = c.normPhone || c.id;
  const relevant = state.messages.filter(m => {
    if (m.id && state.hiddenMsgIds.has(m.id)) return false;
    if (m.kind === "broadcast") {
      return !m.recipients || m.recipients.length === 0 || m.recipients.includes(peerKey) || m.recipients.includes(c.id) || m.fromId === state.myId;
    }
    return (
      (m.fromId === state.myId && (m.toId === peerKey || m.toId === c.id)) ||
      ((m.fromId === peerKey || m.fromId === c.id) && m.toId === state.myId)
    );
  });

  const isApprovedPeer = !peerKey || peerKey === state.myId || state.friends.has(peerKey);
  let approvalBannerHtml = "";
  if (!isApprovedPeer) {
    const incReq = (state.incomingRequests || []).find(r => r.fromId === peerKey);
    const outReq = (state.outgoingRequests || []).find(r => r.toId === peerKey);
    if (incReq) {
      approvalBannerHtml = `
        <div class="req-alert-box">
          <div class="req-alert-title" style="margin-bottom:6px;">🤝 ${escapeHtml(c.name)} sana bağlantı isteği gönderdi!</div>
          <div style="display:flex;gap:8px;justify-content:center;">
            <button type="button" class="btn btn-sm btn-success" onclick="respondFriendRequest('${escapeHtml(peerKey)}', true)">✓ Onayla</button>
            <button type="button" class="btn btn-sm btn-danger" onclick="respondFriendRequest('${escapeHtml(peerKey)}', false)">✕ Reddet</button>
          </div>
        </div>
      `;
    } else {
      approvalBannerHtml = `
        <div class="req-alert-box">
          <div class="req-alert-title" style="margin-bottom:4px;">${outReq ? "⏳ Bağlantı İsteği Onay Bekliyor" : "🔒 Bağlantı Onayı Gerekli"}</div>
          <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">
            ${outReq
              ? `${escapeHtml(c.name)} isteğini onaylayınca mesajlaşıp arayabileceksin. İstersen isteği yeniden gönderebilirsin.`
              : `Önceki kayıtlardaki bu numarayla mesajlaşmak ve aramak için bağlantı isteği göndermen gerekiyor.`}
          </div>
          <button type="button" class="btn btn-sm btn-primary" onclick="resendInviteToContact('${escapeHtml(peerKey)}', '${escapeHtml(c.name)}')">
            ${outReq ? "🔄 İsteği Tekrar Gönder" : "📨 Bağlantı İsteği Gönder"}
          </button>
        </div>
      `;
    }
  }

  const peerSendingPhoto = !!(peerKey && state.photoSendingPeers[peerKey]);
  if (!relevant.length && !peerSendingPhoto) {
    box.innerHTML = `${approvalBannerHtml}<div style="margin:auto;text-align:center;color:var(--muted);font-size:13px;max-width:300px;">
      <strong>${escapeHtml(c.name)}</strong> ile özel alanın hazır.<br/>Yazılı mesaj, sesli not, fotoğraf gönderebilir veya görüntülü arayabilirsin.
    </div>`;
    return;
  }

  const msgsHtml = relevant.map(m => {
    const isMe = m.fromId === state.myId;
    let body = "";
    if (m.kind === "broadcast") {
      body += `<div class="msg-sender">📢 Sınırsız Toplu Duyuru (${(m.recipients || []).length || "Herkes"} kişi)</div>`;
    } else if (!isMe) {
      body += `<div class="msg-sender">${escapeHtml(m.fromName)}</div>`;
    }
    if (m.media && m.kind === "image") {
      const spinHtml = m.uploading
        ? `<div class="msg-photo-spinner"><div class="spinner-ring"></div><span>📷 Resim gönderiliyor...</span></div>`
        : "";
      const midSave = m.id ? escapeHtml(m.id) : "";
      const savePicBtn = (!m.uploading && midSave && state.selectedMsgIds.size === 0)
        ? `<div style="display:flex;justify-content:flex-end;margin-top:5px;"><button type="button" class="btn btn-sm" style="padding:4px 10px;font-size:11.5px;border-radius:999px;background:rgba(15,23,42,0.55);color:#fff;border:1px solid rgba(255,255,255,0.28);" onclick="event.stopPropagation();saveChatMedia('${midSave}','image')">💾 Kaydet</button></div>`
        : "";
      body += `<div class="msg-photo-wrap"><img class="msg-photo" src="${m.media}" alt="Fotoğraf" style="cursor:zoom-in;" onclick="if(state.selectedMsgIds.size===0)openPhotoLightbox(this.src)" />${spinHtml}</div>${savePicBtn}`;
    }
    if (m.media && m.kind === "audio") {
      const midAudioSave = m.id ? escapeHtml(m.id) : "";
      const saveAudBtn = (!m.uploading && midAudioSave && state.selectedMsgIds.size === 0)
        ? `<div style="display:flex;justify-content:flex-end;margin-top:4px;"><button type="button" class="btn btn-sm" style="padding:3px 9px;font-size:11px;border-radius:999px;background:rgba(15,23,42,0.45);color:#fff;border:1px solid rgba(255,255,255,0.25);" onclick="event.stopPropagation();saveChatMedia('${midAudioSave}','audio')">💾 Sesi Kaydet</button></div>`
        : "";
      body += `<audio controls src="${m.media}"></audio>${saveAudBtn}`;
    }
    if (m.text && !(m.kind === "image" && m.text === "Fotoğraf gönderildi")) {
      body += `<div>${escapeHtml(m.text)}</div>`;
    }
    const tickHtml = isMe
      ? (m.uploading
          ? ` <span style="opacity:0.8;" title="Gönderiliyor">⏳</span>`
          : state.readPeers.has(peerKey)
            ? ` <span style="color:#38bdf8;font-weight:800;" title="Okundu">✓✓</span>`
            : (c.live ? ` <span style="opacity:0.85;" title="İletildi">✓✓</span>` : ` <span style="opacity:0.7;" title="Gönderildi">✓</span>`))
      : "";
    const isSel = m.id && state.selectedMsgIds.has(m.id);
    const delBtn = (m.id && !m.uploading && state.selectedMsgIds.size === 0)
      ? ` <button type="button" onclick="event.stopPropagation();deleteChatMessage('${escapeHtml(m.id)}', ${isMe ? "true" : "false"})" title="${isMe ? "Herkesten Sil" : "Benden Sil"}" style="background:none;border:none;color:inherit;opacity:0.78;cursor:pointer;font-size:13px;padding:0 3px;">🗑️</button>`
      : "";
    body += `<div class="msg-time">${formatTime(m.ts)}${tickHtml}${delBtn}</div>`;
    const selBadge = isSel ? `<span class="msg-sel-check">✓</span>` : "";
    const midEsc = m.id ? escapeHtml(m.id) : "";
    return `<div class="msg ${isMe ? "me" : "other"} ${isSel ? "msg-selected" : ""}" data-mid="${midEsc}" onpointerdown="startMsgLongPress(event,'${midEsc}')" onpointerup="cancelMsgLongPress()" onpointermove="cancelMsgLongPress()" onpointercancel="cancelMsgLongPress()" onclick="onMsgBubbleClick(event,'${midEsc}')" oncontextmenu="onMsgContextSelect(event,'${midEsc}')">${selBadge}${body}</div>`;
  }).join("");

  const incomingPhotoHtml = peerSendingPhoto
    ? `<div class="msg other photo-incoming-bubble"><span class="spinner-ring sm"></span><span>📷 <strong>${escapeHtml(c.name)}</strong> sana görüntü gönderiyor...</span></div>`
    : "";

  box.innerHTML = approvalBannerHtml + msgsHtml + incomingPhotoHtml;

  updateMsgSelectBar();
  if (state.selectedMsgIds.size === 0) {
    box.scrollTop = box.scrollHeight;
  }
}

let msgLongPressTimer = null;
let msgLongPressTriggered = false;

function startMsgLongPress(ev, msgId) {
  if (!msgId) return;
  if (ev.target && ev.target.closest("button, audio")) return;
  cancelMsgLongPress();
  msgLongPressTriggered = false;
  msgLongPressTimer = setTimeout(() => {
    msgLongPressTriggered = true;
    toggleMsgSelection(msgId);
    if (navigator.vibrate) { try { navigator.vibrate(35); } catch (_) {} }
  }, 420);
}

function cancelMsgLongPress() {
  if (msgLongPressTimer) {
    clearTimeout(msgLongPressTimer);
    msgLongPressTimer = null;
  }
}

function onMsgBubbleClick(ev, msgId) {
  if (msgLongPressTriggered) {
    msgLongPressTriggered = false;
    return;
  }
  if (!msgId || state.selectedMsgIds.size === 0) return;
  ev.preventDefault();
  ev.stopPropagation();
  toggleMsgSelection(msgId);
}

function onMsgContextSelect(ev, msgId) {
  if (!msgId) return;
  ev.preventDefault();
  toggleMsgSelection(msgId);
}

function toggleMsgSelection(msgId) {
  if (!msgId) return;
  if (state.selectedMsgIds.has(msgId)) state.selectedMsgIds.delete(msgId);
  else state.selectedMsgIds.add(msgId);
  renderMessages();
}

function clearMsgSelection() {
  state.selectedMsgIds.clear();
  renderMessages();
}

function selectAllChatMessages() {
  const c = getActiveContact();
  if (!c) return;
  const peerKey = c.normPhone || c.id;
  for (const m of state.messages) {
    if (!m.id || state.hiddenMsgIds.has(m.id)) continue;
    const match = (m.kind === "broadcast")
      ? (!m.recipients || m.recipients.length === 0 || m.recipients.includes(peerKey) || m.recipients.includes(c.id) || m.fromId === state.myId)
      : ((m.fromId === state.myId && (m.toId === peerKey || m.toId === c.id)) || ((m.fromId === peerKey || m.fromId === c.id) && m.toId === state.myId));
    if (match) state.selectedMsgIds.add(m.id);
  }
  renderMessages();
}

function updateMsgSelectBar() {
  const bar = document.getElementById("msgSelectBar");
  const cnt = document.getElementById("msgSelectCount");
  const allBtn = document.getElementById("msgDelEveryoneBtn");
  if (!bar) return;
  const n = state.selectedMsgIds.size;
  bar.classList.toggle("active", n > 0);
  if (cnt) cnt.textContent = `${n} mesaj seçildi`;
  if (allBtn) {
    let allMine = n > 0;
    for (const id of state.selectedMsgIds) {
      const m = state.messages.find(x => x.id === id);
      if (!m || m.fromId !== state.myId) { allMine = false; break; }
    }
    allBtn.style.display = allMine ? "inline-flex" : "none";
  }
}

function deleteSelectedMessages(forEveryone) {
  const ids = Array.from(state.selectedMsgIds);
  if (!ids.length) return;
  for (const id of ids) {
    state.hiddenMsgIds.add(id);
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "delete-message", id, localOnly: !forEveryone }));
    }
  }
  localStorage.setItem("oc_hidden_msgs", JSON.stringify(Array.from(state.hiddenMsgIds).slice(-600)));
  const idSet = new Set(ids);
  state.messages = state.messages.filter(m => !idSet.has(m.id));
  state.selectedMsgIds.clear();
  renderMessages();
  renderContacts();
  showRichToast("🗑️ Mesajlar Silindi", `${ids.length} mesaj ${forEveryone ? "herkesten" : "senin ekranından"} silindi.`);
}

// ---------------- SYSTEM NOTIFICATIONS & 20 RINGTONES (Kişiye Özel + Telefon Zili) ----------------
const RINGTONE_CATALOG = [
  { id: "telefon",       label: "📞 Telefonun Kendi Zili (Standart)", file: "/static/ringtones/01_marimba.wav" },
  { id: "01_marimba",    label: "🎵 1. Akıllı Telefon (Marimba)",      file: "/static/ringtones/01_marimba.wav" },
  { id: "02_kristal",    label: "✨ 2. Sıcak Kristal Arp",              file: "/static/ringtones/02_kristal.wav" },
  { id: "03_klasik_zil", label: "☎️ 3. Klasik Çift Çan Zili",           file: "/static/ringtones/03_klasik_zil.wav" },
  { id: "04_piyano",     label: "🎹 4. Huzurlu Piyano",                 file: "/static/ringtones/04_piyano.wav" },
  { id: "05_neseli_can", label: "🔔 5. Neşeli Çan Melodisi",            file: "/static/ringtones/05_neseli_can.wav" },
  { id: "06_kalimba",    label: "🪵 6. Ahşap Kalimba",                  file: "/static/ringtones/06_kalimba.wav" },
  { id: "07_anadolu",    label: "🌙 7. Anadolu Hicaz Esintisi",         file: "/static/ringtones/07_anadolu.wav" },
  { id: "08_gitar",      label: "🎸 8. Akustik Gitar",                  file: "/static/ringtones/08_gitar.wav" },
  { id: "09_safak",      label: "🌅 9. Şafak Melodisi",                 file: "/static/ringtones/09_safak.wav" },
  { id: "10_retro",      label: "📱 10. Nostalji Klasik Zil",           file: "/static/ringtones/10_retro.wav" },
  { id: "11_yildiz",     label: "⭐ 11. Yıldız Işığı",                  file: "/static/ringtones/11_yildiz.wav" },
  { id: "12_huzur",      label: "🍃 12. Sakin Huzur",                   file: "/static/ringtones/12_huzur.wav" },
  { id: "13_kraliyet",   label: "👑 13. Kraliyet Çanı",                 file: "/static/ringtones/13_kraliyet.wav" },
  { id: "14_yagmur",     label: "💧 14. Yağmur Damlaları",              file: "/static/ringtones/14_yagmur.wav" },
  { id: "15_ofis_zil",   label: "🏢 15. Modern Ofis Zili",              file: "/static/ringtones/15_ofis_zil.wav" },
  { id: "16_muzik_kutu", label: "🎁 16. Müzik Kutusu",                  file: "/static/ringtones/16_muzik_kutu.wav" },
  { id: "17_okyanus",    label: "🌊 17. Okyanus Dalgaları",             file: "/static/ringtones/17_okyanus.wav" },
  { id: "18_enerji",     label: "⚡ 18. Enerjik Tempo",                  file: "/static/ringtones/18_enerji.wav" },
  { id: "19_gece",       label: "🌌 19. Gece Melodisi",                 file: "/static/ringtones/19_gece.wav" },
  { id: "20_altin_can",  label: "🏆 20. Altın Çan",                     file: "/static/ringtones/20_altin_can.wav" }
];
const RINGTONE_FILES = Object.fromEntries(RINGTONE_CATALOG.map(r => [r.id, r.file]));
// Eski kısa anahtarlar için uyumluluk
RINGTONE_FILES.marimba = RINGTONE_FILES["01_marimba"];
RINGTONE_FILES.arp = RINGTONE_FILES["02_kristal"];
RINGTONE_FILES.klasik = RINGTONE_FILES["03_klasik_zil"];
RINGTONE_FILES.piyano = RINGTONE_FILES["04_piyano"];
RINGTONE_FILES.can = RINGTONE_FILES["05_neseli_can"];

function populateRingtoneSelects() {
  const defSel = document.getElementById("defaultRingtoneSelect");
  if (defSel) {
    defSel.innerHTML = RINGTONE_CATALOG.map(r => `<option value="${r.id}">${r.label}</option>`).join("");
    defSel.value = getDefaultRingtone();
  }
  const cSel = document.getElementById("newContactRingtone");
  if (cSel) {
    const cur = cSel.value;
    cSel.innerHTML = `<option value="">— Varsayılan Zil Sesini Kullan —</option>` +
      RINGTONE_CATALOG.map(r => `<option value="${r.id}">${r.label}</option>`).join("");
    cSel.value = cur;
  }
}

let ringAudioEl = null;
let dialAudioEl = null;
let previewAudioEl = null;

function getDefaultRingtone() {
  return localStorage.getItem("oc_ringtone") || "telefon";
}

function getRingtoneForCaller(callerPhone) {
  const norm = normalizePhone(callerPhone);
  const c = state.contacts.find(x => normalizePhone(x.phone) === norm || x.id === norm);
  return (c && c.ringtone) ? c.ringtone : getDefaultRingtone();
}

function pickDeviceRingtone() {
  if (window.AndroidAudio && typeof window.AndroidAudio.pickPhoneRingtone === "function") {
    try {
      window.AndroidAudio.pickPhoneRingtone();
      const sel = document.getElementById("defaultRingtoneSelect");
      if (sel) sel.value = "telefon";
      localStorage.setItem("oc_ringtone", "telefon");
      return;
    } catch (_) {}
  }
  const inp = document.getElementById("customRingtoneFile");
  if (inp) inp.click();
}

function handleCustomRingtoneFile(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  if (file.size > 1_500_000) {
    showRichToast("Dosya Çok Büyük", "Zil sesi için 1.5 MB'dan küçük kısa bir ses dosyası seç.");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    try {
      localStorage.setItem("oc_custom_ringtone_data", reader.result);
      localStorage.setItem("oc_ringtone", "custom_file");
      showRichToast("🔔 Özel Zil Sesi Kaydedildi!", file.name + " artık varsayılan zil sesin.");
      previewRingtone("custom_file");
    } catch (_) {
      showRichToast("Kaydedilemedi", "Daha kısa bir ses dosyası dene.");
    }
  };
  reader.readAsDataURL(file);
}

window.onAndroidRingtonePicked = function (title) {
  localStorage.setItem("oc_ringtone", "telefon");
  const sel = document.getElementById("defaultRingtoneSelect");
  if (sel) sel.value = "telefon";
  showRichToast("🔔 Telefon Zili Seçildi!", (title || "Seçtiğin telefon zili") + " artık çalacak!");
};

function previewRingtone(key) {
  stopPreviewRingtone();
  const choice = key || getDefaultRingtone();
  if (choice === "custom_file") {
    const customData = localStorage.getItem("oc_custom_ringtone_data");
    if (customData) {
      previewAudioEl = new Audio(customData);
      previewAudioEl.volume = 0.9;
      previewAudioEl.play().catch(() => {});
      setTimeout(stopPreviewRingtone, 3500);
      return;
    }
  }
  if (choice === "telefon" && window.AndroidAudio && typeof window.AndroidAudio.startNativeRingtone === "function") {
    try {
      window.AndroidAudio.startNativeRingtone();
      setTimeout(() => { try { window.AndroidAudio.stopNativeRingtone(); } catch (_) {} }, 2800);
      return;
    } catch (_) {}
  }
  const src = RINGTONE_FILES[choice] || RINGTONE_FILES.marimba;
  previewAudioEl = new Audio(src);
  previewAudioEl.volume = 0.9;
  previewAudioEl.play().catch(() => {});
  setTimeout(stopPreviewRingtone, 3200);
}

function stopPreviewRingtone() {
  if (previewAudioEl) {
    try { previewAudioEl.pause(); previewAudioEl.currentTime = 0; } catch (_) {}
    previewAudioEl = null;
  }
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.stopNativeRingtone === "function") {
      window.AndroidAudio.stopNativeRingtone();
    }
  } catch (_) {}
}

function requestNotifPermission() {
  if ("Notification" in window && Notification.permission === "default") {
    try { Notification.requestPermission(); } catch (_) {}
  }
}

function sendSystemNotification(title, body, onClickFn) {
  if (!("Notification" in window)) return;
  if (Notification.permission === "granted") {
    try {
      const n = new Notification(title, { body, tag: "ern-sosyal-bag-notif", renotify: true });
      n.onclick = () => {
        window.focus();
        n.close();
        if (onClickFn) onClickFn();
      };
    } catch (_) {}
  }
}

function startRingtone(callerPhone) {
  stopRingtone();
  // Telefon sessiz / titreşim / rahatsız etme modundaysa ASLA zil çalma!
  let phoneRingerMode = "normal";
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.getRingerMode === "function") {
      phoneRingerMode = String(window.AndroidAudio.getRingerMode() || "normal");
    }
  } catch (_) {}
  if (phoneRingerMode === "silent") {
    return;
  }
  if (navigator.vibrate) {
    try { navigator.vibrate([500, 300, 500, 1200, 500, 300, 500]); } catch (_) {}
  }
  if (phoneRingerMode === "vibrate") {
    return;
  }
  let ringVol = 0.95;
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.getRingerVolumeRatio === "function") {
      const ratio = Number(window.AndroidAudio.getRingerVolumeRatio());
      if (!isNaN(ratio)) {
        if (ratio <= 0.001) return; // Zil sesi 0 iken ASLA çalma!
        ringVol = Math.max(0.15, Math.min(1.0, ratio));
      }
    }
  } catch (_) {}
  const choice = getRingtoneForCaller(callerPhone);
  if (choice === "custom_file") {
    const customData = localStorage.getItem("oc_custom_ringtone_data");
    if (customData) {
      try {
        ringAudioEl = new Audio(customData);
        ringAudioEl.loop = true;
        ringAudioEl.volume = ringVol;
        ringAudioEl.play().catch(() => {});
        return;
      } catch (_) {}
    }
  }
  // Android APK'da "Telefonun Kendi Zili" seçiliyse gerçek telefon zil sesini çal!
  if (choice === "telefon" && window.AndroidAudio && typeof window.AndroidAudio.startNativeRingtone === "function") {
    try {
      window.AndroidAudio.startNativeRingtone();
      return;
    } catch (_) {}
  }
  try {
    const src = RINGTONE_FILES[choice] || RINGTONE_FILES.marimba;
    ringAudioEl = new Audio(src);
    ringAudioEl.loop = true;
    ringAudioEl.volume = ringVol;
    ringAudioEl.play().catch(() => {});
  } catch (_) {}
}

// Giden arama sesi (Standart normal telefon çalma sesi: /static/dialtone.wav "duuuuut...")
function startDialTone() {
  stopDialTone();
  try {
    dialAudioEl = new Audio("/static/dialtone.wav");
    dialAudioEl.loop = true;
    dialAudioEl.volume = 0.85;
    dialAudioEl.play().catch(() => {});
  } catch (_) {}
}

function stopDialTone() {
  if (dialAudioEl) {
    try { dialAudioEl.pause(); dialAudioEl.currentTime = 0; } catch (_) {}
    dialAudioEl = null;
  }
}

function stopRingtone() {
  if (ringAudioEl) {
    try { ringAudioEl.pause(); ringAudioEl.currentTime = 0; } catch (_) {}
    ringAudioEl = null;
  }
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.stopNativeRingtone === "function") {
      window.AndroidAudio.stopNativeRingtone();
    }
  } catch (_) {}
  stopDialTone();
  if (navigator.vibrate) {
    try { navigator.vibrate(0); } catch (_) {}
  }
}

// Ask notification permission politely on first user interaction
document.addEventListener("click", () => requestNotifPermission(), { once: true });

// ---------------- CONTACT ACTION MENU (⋮) ----------------
function openContactMenu(event, id) {
  event.preventDefault();
  event.stopPropagation();
  const c = getAllContacts().find(x => x.id === id);
  if (!c) return;

  const menu = document.getElementById("contactMenu");
  const isSaved = state.contacts.some(x => x.id === id);
  const cNorm = c.normPhone || normalizePhone(c.phone || c.id);
  const isApprovedMenu = !cNorm || cNorm === state.myId || state.friends.has(cNorm);
  const hasOutMenu = !isApprovedMenu && state.outgoingRequests.some(r => r.toId === cNorm);

  const circlePills = state.circles.map(cir =>
    `<button type="button" class="context-pill ${c.circle === cir ? "active" : ""}" onclick="moveContactToCircle('${c.id}', '${escapeHtml(cir)}')">${escapeHtml(cir)}</button>`
  ).join("") + `<button type="button" class="context-pill ${!c.circle ? "active" : ""}" onclick="moveContactToCircle('${c.id}', '')">Boş</button>`;

  menu.innerHTML = `
    <div class="context-menu-header">${escapeHtml(c.name)}${c.circle ? " • " + escapeHtml(c.circle) : ""}</div>
    ${!isApprovedMenu ? `<button class="context-menu-item req-menu-item" onclick="closeContactMenu();resendInviteToContact('${escapeHtml(cNorm)}', '${escapeHtml(c.name)}')">${hasOutMenu ? "🔄 Bağlantı İsteğini Tekrar Gönder" : "📨 Bağlantı İsteği Gönder"}</button><div class="context-menu-sep"></div>` : ""}
    ${isSaved ? `
      <div class="context-circle-wrap">
        <div class="context-circle-label">⭕ Çembere Taşı (Tek Tık)</div>
        <div class="context-circle-pills">${circlePills}</div>
      </div>
      <div class="context-menu-sep"></div>
    ` : ""}
    <button class="context-menu-item" onclick="menuAction('chat', '${c.id}')">💬 Sohbeti Aç</button>
    <button class="context-menu-item" onclick="menuAction('voice', '${c.id}')">📞 Sesli Ara</button>
    <button class="context-menu-item" onclick="menuAction('video', '${c.id}')">📹 Görüntülü Ara</button>
    <button class="context-menu-item" onclick="menuAction('game', '${c.id}')">🎮 Birlikte Oyna</button>
    <div class="context-menu-sep"></div>
    <button class="context-menu-item" onclick="menuAction('shape', '${c.id}')">🖼️ Çerçeve Değiştir</button>
    <button class="context-menu-item" onclick="menuAction('clear_chat', '${c.id}')">🧹 Sohbeti Temizle</button>
    ${!c.installed ? `<button class="context-menu-item" onclick="menuAction('invite', '${c.id}')">🔗 ERN Sosyal Bağ'a Davet Et</button>` : ""}
    ${isSaved ? `<button class="context-menu-item" onclick="menuAction('pin', '${c.id}')">📌 ${c.pinned ? "Sabitlemeyi Kaldır" : "Başa Sabitle"}</button>` : ""}
    ${isSaved ? `<button class="context-menu-item" onclick="menuAction('edit', '${c.id}')">✏️ Düzenle</button>` : ""}
    ${isSaved ? `<div class="context-menu-sep"></div><button class="context-menu-item danger" onclick="menuAction('delete', '${c.id}')">🗑️ Kişiyi Sil</button>` : ""}
  `;

  menu.classList.add("open");

  // Position smartly inside viewport
  const rect = menu.getBoundingClientRect();
  let x = event.clientX;
  let y = event.clientY;
  if (x + rect.width > window.innerWidth - 10) x = window.innerWidth - rect.width - 10;
  if (y + rect.height > window.innerHeight - 10) y = window.innerHeight - rect.height - 10;
  menu.style.left = Math.max(10, x) + "px";
  menu.style.top = Math.max(10, y) + "px";
}

function moveContactToCircle(id, circleName) {
  const c = state.contacts.find(x => x.id === id);
  if (!c) return;
  c.circle = circleName || "";
  saveLocal();
  closeContactMenu();
  renderContacts();
  renderChatHeader();
  showRichToast(
    "⭕ Çember Güncellendi",
    circleName ? `${c.name} → ${circleName} çemberine taşındı.` : `${c.name} çemberden çıkarıldı (Tümü).`
  );
}

function closeContactMenu() {
  const menu = document.getElementById("contactMenu");
  if (menu) menu.classList.remove("open");
}

function menuAction(action, id) {
  closeContactMenu();
  if (action === "chat") {
    selectContact(id);
  } else if (action === "voice") {
    selectContact(id);
    startCall(false);
  } else if (action === "video") {
    selectContact(id);
    startCall(true);
  } else if (action === "game") {
    selectContact(id);
    if (typeof openGameHub === "function") openGameHub(true);
  } else if (action === "shape") {
    selectContact(id);
    openShapeModal();
  } else if (action === "clear_chat") {
    selectContact(id);
    clearActiveChat();
  } else if (action === "invite") {
    openShareModal();
  } else if (action === "pin") {
    togglePin(id);
  } else if (action === "edit") {
    selectContact(id);
    openEditContactModal();
  } else if (action === "delete") {
    deleteContact(id);
  }
}

document.addEventListener("click", (e) => {
  const menu = document.getElementById("contactMenu");
  if (menu && menu.classList.contains("open") && !menu.contains(e.target)) {
    closeContactMenu();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeContactMenu();
});

// Android Geri Tuşu Desteği (Modal -> Sohbet -> Ana Liste)
window.handleAndroidBack = function () {
  // 0a. Tam ekran fotoğraf açıksa kapat
  const plb = document.getElementById("photoLightbox");
  if (plb && plb.classList.contains("open")) {
    closePhotoLightbox();
    return true;
  }
  // 0b. Orta uyarı kutusu açıksa kapat
  const cnm = document.getElementById("centerNoticeModal");
  if (cnm && cnm.classList.contains("open")) {
    closeModal("centerNoticeModal");
    return true;
  }
  // 0c. Davet kartı açıksa reddet/kapat
  const gib = document.getElementById("gameInviteBanner");
  if (gib && gib.classList.contains("open")) {
    if (typeof rejectGameInvite === "function") rejectGameInvite("reject");
    else gib.classList.remove("open");
    return true;
  }
  // 0d. Konferans davet/kurulum modalı açıksa kapat
  const csm = document.getElementById("confSetupModal");
  if (csm && csm.classList.contains("open")) {
    closeModal("confSetupModal");
    return true;
  }
  // 0e. Çoklu mesaj seçimi açıksa önce seçimi iptal et
  if (state.selectedMsgIds && state.selectedMsgIds.size > 0) {
    clearMsgSelection();
    return true;
  }
  // 1. Kişi işlem menüsü açıksa kapat
  const cm = document.getElementById("contactMenu");
  if (cm && cm.classList.contains("open")) {
    closeContactMenu();
    return true;
  }
  // 2. Aktif arama ekranı açıksa sadece arka plana al (oyun/sohbet)
  const callOv = document.getElementById("callOverlay");
  if (callOv && callOv.classList.contains("open")) {
    minimizeCallForGame();
    return true;
  }
  // 2b. Aktif konferans açıksa yanlışlıkla çıkmamak için onay iste
  const confOv = document.getElementById("confOverlay");
  if (confOv && confOv.classList.contains("open")) {
    if (confirm("Konferanstan ayrılmak istiyor musun?")) {
      if (typeof leaveConference === "function") leaveConference(false);
    }
    return true;
  }
  // 3. Oyun içindeyse önce Oyun Merkezi'ne, oradaysa modalı kapat
  const gm = document.getElementById("gameModal");
  if (gm && gm.classList.contains("open")) {
    if (typeof gameState !== "undefined" && gameState.current) {
      showGameMenu();
    } else {
      closeGameModal();
    }
    return true;
  }
  // 4. Başka açık pencere/modal varsa kapat
  const openModalEl = document.querySelector(".modal-backdrop.open");
  if (openModalEl && openModalEl.id !== "loginModal") {
    openModalEl.classList.remove("open");
    return true;
  }
  // 5. Sohbet ekranındaysa kişi listesine dön
  if (document.body.classList.contains("chat-open")) {
    closeChatView();
    return true;
  }
  // 6. Ana ekranda -> Android tarafı "çıkmak için tekrar bas" gösterir
  return false;
};

// ---------------- CONTACT ACTIONS ----------------
function togglePin(id) {
  const c = state.contacts.find(x => x.id === id);
  if (c) {
    c.pinned = !c.pinned;
    saveLocal();
    renderContacts();
  }
}

function openShapeModal() {
  if (!getActiveContact()) {
    showRichToast("Önce kişi seç", "Çerçeve şeklini değiştirmek için soldan bir kişi seç.");
    return;
  }
  openModal("shapeModal");
}

function setContactShape(shape) {
  const active = getActiveContact();
  if (!active) return;
  const saved = state.contacts.find(c => c.id === active.id);
  if (saved) {
    saved.shape = shape;
    saveLocal();
  } else {
    // Live peer: save a local copy so shape preference sticks
    state.contacts.unshift({ ...active, shape });
    saveLocal();
  }
  closeModal("shapeModal");
  renderContacts();
  renderChatHeader();
}

function deleteContact(id) {
  const idx = state.contacts.findIndex(c => c.id === id);
  if (idx === -1) {
    showRichToast("Silinemez", "Canlı bağlı kullanıcı listeden değil, oturumu kapatınca çıkar.");
    return;
  }
  const target = state.contacts[idx];
  if (!confirm(`"${target.name}" kişisini listeden silmek istiyor musun?`)) return;
  const normDel = normalizePhone(target.phone || target.id);
  state.contacts.splice(idx, 1);
  if (normDel) {
    state.friends.delete(normDel);
    saveApprovedFriendsCache();
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "friend-remove", toId: normDel }));
    }
  }
  saveLocal();
  if (state.activeContactId === id) {
    const remaining = getAllContacts();
    state.activeContactId = remaining.length ? remaining[0].id : null;
  }
  renderContacts();
  renderChatHeader();
  renderMessages();
  showRichToast("🗑️ Kişi Silindi", `${target.name} listeden kaldırıldı.`);
}

function deleteActiveContact() {
  if (!state.activeContactId) return;
  deleteContact(state.activeContactId);
}

// ---------------- TELEFON REHBERİ TARAMA (✓ ERN BAĞ TİKLİ LİSTE) ----------------
let phoneBookItems = [];

async function openPhoneBookPicker() {
  closeModal("addContactModal");
  openModal("phoneBookModal");
  const stEl = document.getElementById("phoneBookStatus");
  const listEl = document.getElementById("phoneBookList");
  const searchEl = document.getElementById("phoneBookSearch");
  if (searchEl) searchEl.value = "";
  stEl.textContent = "🔍 Telefon rehberi okunuyor ve ERN Sosyal Bağ kullananlar taranıyor...";
  listEl.innerHTML = "";

  // 1) Android APK yerel rehber okuyucu (en hızlı, tüm rehberi tarar!)
  if (window.AndroidAudio && typeof window.AndroidAudio.readPhoneContacts === "function") {
    try {
      window.AndroidAudio.readPhoneContacts();
      return;
    } catch (_) {}
  }

  // 2) Mobil Chrome Web Contact Picker API
  if (navigator.contacts && typeof navigator.contacts.select === "function") {
    try {
      const picked = await navigator.contacts.select(["name", "tel"], { multiple: true });
      const raw = [];
      for (const item of picked) {
        const nm = (item.name && item.name[0]) || "";
        const ph = (item.tel && item.tel[0]) || "";
        if (ph) raw.push({ name: nm || ph, phone: ph });
      }
      await processPhoneBookEntries(raw);
      return;
    } catch (_) {}
  }

  // 3) Bilgisayar / desteklemeyen tarayıcı: sunucuda kayıtlı ERN Sosyal Bağ kullanıcılarını göster!
  const fallback = Object.entries(state.registeredUsers || {})
    .filter(([norm]) => norm !== state.myId)
    .map(([norm, u]) => ({ name: u.name || u.displayPhone || norm, phone: u.displayPhone || norm }));
  await processPhoneBookEntries(fallback, true);
}

window.onAndroidContactsLoaded = function (jsonStr) {
  try {
    const raw = JSON.parse(jsonStr || "[]");
    processPhoneBookEntries(raw, false);
  } catch (_) {
    document.getElementById("phoneBookStatus").textContent = "⚠️ Rehber okunamadı.";
  }
};

window.onAndroidContactsError = function (msg) {
  document.getElementById("phoneBookStatus").textContent = "⚠️ " + (msg || "Rehber izni verilmedi. Telefon ayarlarından rehber izni verebilirsin.");
};

async function processPhoneBookEntries(rawList, isFallbackOnly = false) {
  const stEl = document.getElementById("phoneBookStatus");
  const phones = rawList.map(x => x.phone).filter(Boolean);
  let matches = {};
  if (phones.length) {
    try {
      const res = await fetch("/api/sync-contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phones })
      });
      if (res.ok) {
        const data = await res.json();
        matches = data.matches || {};
      }
    } catch (_) {}
  }

  phoneBookItems = rawList
    .map(item => {
      const norm = normalizePhone(item.phone);
      const m = matches[norm];
      return {
        norm,
        name: item.name || (m && m.name) || item.phone,
        regName: (m && m.name && m.name !== "Misafir") ? m.name : "",
        phone: formatPhone(item.phone),
        installed: !!m,
        online: !!(m && m.online)
      };
    })
    .filter(x => x.norm && x.norm !== state.myId);

  // ERN Sosyal Bağ kullananları (✓ tikli) EN ÜSTE sırala!
  phoneBookItems.sort((a, b) => {
    if (b.installed !== a.installed) return b.installed ? 1 : -1;
    if (b.online !== a.online) return b.online ? 1 : -1;
    return a.name.localeCompare(b.name, "tr");
  });

  const installedCount = phoneBookItems.filter(x => x.installed).length;
  stEl.innerHTML = isFallbackOnly
    ? `📱 Bilgisayar tarayıcısında rehber kapalı; sistemde kayıtlı <strong>${installedCount}</strong> kişi gösteriliyor (telefondaki APK'da tüm rehberin taranır).`
    : `✅ Rehberde <strong>${phoneBookItems.length}</strong> kişi tarandı • <strong style="color:var(--success);">✓ ${installedCount} kişi ERN Sosyal Bağ kullanıyor!</strong>`;
  renderPhoneBookList();
}

function renderPhoneBookList() {
  const listEl = document.getElementById("phoneBookList");
  const _pbs = document.getElementById("phoneBookSearch");
  const q = ((_pbs && _pbs.value) || "").trim().toLowerCase();
  const list = q
    ? phoneBookItems.filter(x => x.name.toLowerCase().includes(q) || x.regName.toLowerCase().includes(q) || x.phone.includes(q))
    : phoneBookItems;

  if (!list.length) {
    listEl.innerHTML = `<div style="padding:16px;text-align:center;font-size:13px;color:var(--muted);">Kişi bulunamadı.</div>`;
    return;
  }

  listEl.innerHTML = list.slice(0, 200).map(item => {
    const alreadyAdded = state.contacts.some(c => normalizePhone(c.phone) === item.norm);
    const isApprovedPb = state.friends.has(item.norm);
    const isWaitingPb = state.outgoingRequests.some(r => r.toId === item.norm);
    const badge = item.installed
      ? `<span class="oc-tag installed" style="font-size:11.5px;font-weight:800;">✓ ERN Bağ ${item.online ? "• 🟢" : ""}</span>`
      : `<span class="oc-tag not-installed">Yüklü değil</span>`;
    const subName = (item.regName && item.regName.toLowerCase() !== item.name.toLowerCase())
      ? ` (${escapeHtml(item.regName)})`
      : "";
    return `
      <div class="broadcast-row" style="cursor:pointer;" onclick="addFromPhoneBook('${escapeHtml(item.norm)}')">
        <div style="min-width:0;flex:1;">
          <div style="font-weight:700;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${item.installed ? "✅ " : ""}${escapeHtml(item.name)}${subName}
          </div>
          <div style="font-size:11.5px;color:var(--muted);display:flex;gap:6px;align-items:center;margin-top:2px;">
            ${badge}<span>${escapeHtml(item.phone)}</span>
          </div>
        </div>
        <button type="button" class="btn btn-sm ${(alreadyAdded && isApprovedPb) ? "" : (item.installed ? "btn-success" : "btn-primary")}" style="flex-shrink:0;">
          ${(alreadyAdded && isApprovedPb) ? "✓ Onaylı" : (isWaitingPb ? "🔄 Tekrar At" : "📨 İstek At")}
        </button>
      </div>
    `;
  }).join("");
}

function renderFriendRequests() {
  const strip = document.getElementById("friendReqStrip");
  if (!strip) return;
  const inc = state.incomingRequests || [];
  const out = state.outgoingRequests || [];
  if (!inc.length && !out.length) {
    strip.classList.remove("has-items");
    strip.innerHTML = "";
    return;
  }
  strip.classList.add("has-items");
  const incHtml = inc.map(r => `
    <div class="friend-req-card">
      <div style="min-width:0;flex:1;">
        <div class="req-alert-title">🤝 Bağlantı İsteği</div>
        <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(r.fromName || r.fromPhone)}</div>
        <div style="font-size:11px;color:var(--muted);">${escapeHtml(r.fromPhone || formatPhone(r.fromId))}</div>
      </div>
      <div style="display:flex;gap:5px;flex-shrink:0;">
        <button type="button" class="btn btn-sm btn-success" onclick="respondFriendRequest('${escapeHtml(r.fromId)}', true)">✓ Onayla</button>
        <button type="button" class="btn btn-sm btn-danger" onclick="respondFriendRequest('${escapeHtml(r.fromId)}', false)">✕</button>
      </div>
    </div>
  `).join("");
  const outHtml = out.map(r => `
    <div class="friend-req-card outgoing">
      <div style="min-width:0;flex:1;">
        <div class="req-alert-title">⏳ Onay Bekliyor: ${escapeHtml(r.toName || r.toPhone)}</div>
        <div style="font-size:11px;color:var(--muted);">${escapeHtml(r.toPhone || formatPhone(r.toId))} onaylayınca listene eklenecek</div>
      </div>
      <div style="display:flex;gap:5px;flex-shrink:0;">
        <button type="button" class="btn btn-sm btn-primary" onclick="resendInviteToContact('${escapeHtml(r.toId)}', '${escapeHtml(r.toName || r.toPhone)}')" title="İsteği yeniden gönder">🔄 Tekrar</button>
        <button type="button" class="btn btn-sm" onclick="cancelFriendRequest('${escapeHtml(r.toId)}')">İptal</button>
      </div>
    </div>
  `).join("");
  strip.innerHTML = incHtml + outHtml;
}

function resendInviteToContact(norm, displayName) {
  const clean = normalizePhone(norm);
  if (!clean) return;
  sendFriendRequest(clean, displayName || formatPhone(clean));
}

function sendFriendRequest(norm, displayName, draft) {
  if (!norm || norm.length < 7) {
    showRichToast("Geçersiz Numara", "Lütfen geçerli bir telefon numarası gir.");
    return;
  }
  if (norm === state.myId) {
    showRichToast("Kendi Numaran", "Kendi telefon numaranı ekleyemezsin.");
    return;
  }
  if (draft) state.pendingContactDrafts[norm] = draft;
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
    showRichToast("Bağlantı Yok", "İstek göndermek için internet bağlantısı gerekli.");
    return;
  }
  state.ws.send(JSON.stringify({ type: "friend-request", toId: norm, toName: displayName || "" }));
}

function respondFriendRequest(fromId, accept) {
  if (!fromId || !state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  state.ws.send(JSON.stringify({ type: "friend-respond", fromId, accept: !!accept }));
}

function cancelFriendRequest(toId) {
  if (!toId || !state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  state.ws.send(JSON.stringify({ type: "friend-cancel", toId }));
}

function getSavedApprovedFriends() {
  try {
    const arr = JSON.parse(localStorage.getItem("oc_approved_friends") || "[]");
    return Array.isArray(arr) ? arr.map(normalizePhone).filter(Boolean) : [];
  } catch (_) {
    return [];
  }
}

function saveApprovedFriendsCache() {
  try {
    localStorage.setItem("oc_approved_friends", JSON.stringify(Array.from(state.friends || [])));
  } catch (_) {}
}

function ensureApprovedContact(peer) {
  if (!peer || !peer.phone) return null;
  const norm = normalizePhone(peer.phone);
  if (!norm || norm === state.myId) return null;
  state.friends.add(norm);
  saveApprovedFriendsCache();
  let c = state.contacts.find(x => normalizePhone(x.phone) === norm || x.id === norm);
  const draft = state.pendingContactDrafts[norm] || {};
  delete state.pendingContactDrafts[norm];
  if (!c) {
    const colors = ["#0284c7", "#059669", "#7c3aed", "#e11d48", "#ea580c", "#0891b2"];
    c = {
      id: norm,
      name: draft.customName || peer.name || peer.displayPhone || formatPhone(norm),
      autoName: !draft.customName,
      customNickname: !!draft.customName,
      phone: peer.displayPhone || formatPhone(norm),
      circle: draft.circle || "",
      ringtone: draft.ringtone || "",
      shape: "rounded",
      pinned: false,
      color: colors[Math.floor(Math.random() * colors.length)],
      photo: draft.photo || peer.photo || null,
      online: state.onlinePhones.has(norm)
    };
    state.contacts.unshift(c);
    saveLocal();
  } else {
    if (peer.photo && !c.photo) c.photo = peer.photo;
    if (peer.name && (!c.customNickname || c.autoName)) c.name = peer.name;
    saveLocal();
  }
  return c;
}

function addFromPhoneBook(norm) {
  const item = phoneBookItems.find(x => x.norm === norm);
  if (!item) return;
  const existing = state.contacts.find(c => normalizePhone(c.phone) === norm);
  if (existing && state.friends.has(norm)) {
    closeModal("phoneBookModal");
    selectContact(existing.id);
    return;
  }
  closeModal("phoneBookModal");
  sendFriendRequest(norm, item.regName || item.name, { circle: "", ringtone: "" });
}

function openAddContactModal() {
  state.editingContactId = null;
  document.getElementById("contactModalTitle").textContent = "📨 Bağlantı İsteği Gönder";
  document.getElementById("contactModalSubmit").textContent = "📨 İstek Gönder";
  const sel = document.getElementById("newContactCircle");
  sel.innerHTML = `<option value="">— Çember Seçilmedi (Boş) —</option>` +
    state.circles.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  sel.value = "";
  document.getElementById("newContactName").value = "";
  document.getElementById("newContactPhone").value = "";
  const rSel = document.getElementById("newContactRingtone");
  if (rSel) rSel.value = "";
  document.getElementById("newContactPhoto").value = "";
  const lr = document.getElementById("lookupResult");
  lr.style.display = "none";
  lr.innerHTML = "";
  openModal("addContactModal");
}

let autoLookupTimer = null;
function autoLookupPhone() {
  clearTimeout(autoLookupTimer);
  const raw = document.getElementById("newContactPhone").value;
  const norm = normalizePhone(raw);
  const lr = document.getElementById("lookupResult");
  const nameEl = document.getElementById("newContactName");
  if (norm && state.registeredUsers[norm]) {
    const u = state.registeredUsers[norm];
    if (u.name && (!nameEl.value.trim() || nameEl.dataset.autofilled === "1")) {
      nameEl.value = u.name;
      nameEl.dataset.autofilled = "1";
    }
    lr.style.display = "block";
    lr.innerHTML = `✅ <strong>ERN Sosyal Bağ'da bulundu!</strong> Ad: <strong>${escapeHtml(u.name)}</strong> ${state.onlinePhones.has(norm) ? "• 🟢 Şu an çevrimiçi" : "• Kayıtlı"}`;
    return;
  }
  if (norm.length >= 7) {
    autoLookupTimer = setTimeout(lookupPhoneNumber, 180);
  }
}

async function lookupPhoneNumber() {
  const raw = document.getElementById("newContactPhone").value.trim();
  const lr = document.getElementById("lookupResult");
  if (!raw) {
    lr.style.display = "block";
    lr.innerHTML = "⚠️ Lütfen aramak istediğin telefon numarasını yaz.";
    return;
  }
  lr.style.display = "block";
  lr.innerHTML = "🔍 ERN Sosyal Bağ rehberinde aranıyor...";
  try {
    const res = await fetch(`/api/lookup?phone=${encodeURIComponent(raw)}`);
    const data = await res.json();
    if (data.found) {
      const u = data.user;
      document.getElementById("newContactPhone").value = u.displayPhone || raw;
      if (!document.getElementById("newContactName").value.trim()) {
        document.getElementById("newContactName").value = u.name;
      }
      lr.innerHTML = `✅ <strong>ERN Sosyal Bağ'da bulundu!</strong> Kayıtlı ad: <strong>${escapeHtml(u.name)}</strong> ${u.online ? "• 🟢 Şu an çevrimiçi" : "• Kayıtlı"}`;
    } else if (data.error) {
      lr.innerHTML = `⚠️ ${escapeHtml(data.error)}`;
    } else {
      lr.innerHTML = `ℹ️ Bu numara henüz ERN Sosyal Bağ'da kayıtlı değil. İstersen listeye ekleyebilir veya <button type="button" class="btn btn-sm btn-primary" style="margin-left:4px;" onclick="closeModal('addContactModal');openShareModal();">🔗 Davet Gönder</button>`;
    }
  } catch (e) {
    lr.innerHTML = "⚠️ Sunucuya ulaşılamadı. baslat.bat penceresinin açık olduğundan emin ol.";
  }
}

function openEditContactModal() {
  const active = getActiveContact();
  if (!active) return;
  const saved = state.contacts.find(c => c.id === active.id);
  if (!saved) {
    showRichToast("Düzenlenemez", "Bu kişi kayıtlı listende bulunamadı.");
    return;
  }
  state.editingContactId = saved.id;
  document.getElementById("contactModalTitle").textContent = "✏️ Kişiyi Düzenle";
  document.getElementById("contactModalSubmit").textContent = "Değişiklikleri Kaydet";
  const sel = document.getElementById("newContactCircle");
  sel.innerHTML = `<option value="">— Çember Seçilmedi (Boş) —</option>` +
    state.circles.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
  document.getElementById("newContactName").value = saved.name || "";
  document.getElementById("newContactPhone").value = saved.phone || "";
  sel.value = saved.circle || "";
  const rSel = document.getElementById("newContactRingtone");
  if (rSel) rSel.value = saved.ringtone || "";
  document.getElementById("newContactPhoto").value = "";
  const lr = document.getElementById("lookupResult");
  lr.style.display = "none";
  lr.innerHTML = "";
  openModal("addContactModal");
}

async function saveNewContact() {
  const typedName = document.getElementById("newContactName").value.trim();
  const nameInputEl = document.getElementById("newContactName");
  const isAuto = !typedName || nameInputEl.dataset.autofilled === "1";
  let name = typedName;
  const rawPhone = document.getElementById("newContactPhone").value.trim();
  const norm = normalizePhone(rawPhone);
  if ((!name || isAuto) && norm) {
    const known = state.registeredUsers[norm];
    if (known && known.name && known.name !== "Misafir") {
      name = known.name;
    } else if (!name) {
      try {
        const res = await fetch(`/api/lookup?phone=${encodeURIComponent(rawPhone)}`);
        const d = await res.json();
        if (d.found && d.user && d.user.name) name = d.user.name;
      } catch (_) {}
    }
  }
  if (!name && !norm) {
    showRichToast("Numara Gerekli", "Lütfen en azından telefon numarasını yaz.");
    return;
  }
  const phone = rawPhone ? formatPhone(rawPhone) : "";
  if (!name) name = phone || norm;
  const circle = document.getElementById("newContactCircle").value || "";
  const _ncr = document.getElementById("newContactRingtone");
  const ringtone = (_ncr && _ncr.value) || "";
  const fileInput = document.getElementById("newContactPhoto");
  const colors = ["#0284c7", "#059669", "#7c3aed", "#e11d48", "#ea580c", "#0891b2"];
  const color = colors[Math.floor(Math.random() * colors.length)];

  const finish = (photoDataUrl) => {
    stopPreviewRingtone();
    if (state.editingContactId) {
      const existing = state.contacts.find(c => c.id === state.editingContactId);
      if (existing) {
        existing.name = name;
        existing.customNickname = !isAuto;
        existing.autoName = isAuto;
        existing.phone = phone;
        existing.circle = circle;
        existing.ringtone = ringtone;
        if (photoDataUrl) existing.photo = photoDataUrl;
        saveLocal();
      }
      state.editingContactId = null;
      closeModal("addContactModal");
      renderContacts();
      renderChatHeader();
      if (typeof populateOpponentSelect === "function" && document.getElementById("gameModal").classList.contains("open") && !gameState.current) {
        populateOpponentSelect();
      }
      return;
    }

    if (!norm || norm.length < 7) {
      showRichToast("Numara Gerekli", "Bağlantı isteği göndermek için geçerli bir telefon numarası gir.");
      return;
    }
    closeModal("addContactModal");
    sendFriendRequest(norm, name, {
      customName: !isAuto ? typedName : "",
      circle,
      ringtone,
      photo: photoDataUrl || null
    });
  };

  if (fileInput.files && fileInput.files[0]) {
    const reader = new FileReader();
    reader.onload = () => finish(reader.result);
    reader.readAsDataURL(fileInput.files[0]);
  } else {
    finish(null);
  }
}

function saveNewCircle() {
  const name = document.getElementById("newCircleName").value.trim();
  if (!name) return;
  if (!state.circles.includes(name)) {
    state.circles.push(name);
    saveLocal();
  }
  document.getElementById("newCircleName").value = "";
  closeModal("addCircleModal");
  selectCircle(name);
}

// ---------------- MESSAGING (TEXT, PHOTO, VOICE, UNLIMITED BROADCAST) ----------------
function sendChatPayload(payload) {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "chat", ...payload }));
  } else {
    // Offline fallback
    state.messages.push({ ...payload, fromId: state.myId, fromName: state.myName, ts: Date.now() });
    renderMessages();
  }
}

let typingResetTimer = null;
function notifyTyping() {
  const c = getActiveContact();
  if (!c || !c.normPhone || !state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  state.ws.send(JSON.stringify({ type: "typing", toId: c.normPhone, isTyping: true }));
  clearTimeout(typingResetTimer);
  typingResetTimer = setTimeout(() => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN && c.normPhone) {
      state.ws.send(JSON.stringify({ type: "typing", toId: c.normPhone, isTyping: false }));
    }
  }, 2200);
}

function openPhotoLightbox(src) {
  const lb = document.getElementById("photoLightbox");
  const img = document.getElementById("photoLightboxImg");
  if (!lb || !img || !src) return;
  img.src = src;
  lb.classList.add("open");
}

function closePhotoLightbox() {
  const lb = document.getElementById("photoLightbox");
  if (lb) lb.classList.remove("open");
}

function saveLightboxPhoto() {
  const img = document.getElementById("photoLightboxImg");
  if (!img || !img.src) return;
  saveDataUrlMedia(img.src, "image");
}

function saveChatMedia(msgId, kind) {
  if (!msgId) return;
  const m = state.messages.find(x => x.id === msgId);
  if (!m || !m.media) {
    showRichToast("Kaydedilemedi", "Medya dosyası bulunamadı.");
    return;
  }
  saveDataUrlMedia(m.media, kind || m.kind || "image");
}

function _buildMediaFileName(mime, kind) {
  const d = new Date();
  const pad = n => String(n).padStart(2, "0");
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const low = String(mime || "").toLowerCase();
  let ext = kind === "audio" ? "webm" : "jpg";
  if (low.includes("png")) ext = "png";
  else if (low.includes("webp")) ext = "webp";
  else if (low.includes("gif")) ext = "gif";
  else if (low.includes("jpeg") || low.includes("jpg")) ext = "jpg";
  else if (low.includes("mp4") || low.includes("m4a")) ext = "m4a";
  else if (low.includes("mpeg") || low.includes("mp3")) ext = "mp3";
  else if (low.includes("ogg")) ext = "ogg";
  else if (low.includes("wav")) ext = "wav";
  return (kind === "audio" ? "ERN_Ses_" : "ERN_Fotograf_") + stamp + "." + ext;
}

function _triggerBrowserBlobDownload(dataUrl, fileName, kind) {
  try {
    let blob = null;
    if (String(dataUrl).startsWith("data:")) {
      const parts = dataUrl.split(",");
      const header = parts[0] || "";
      const b64 = parts[1] || "";
      const mimeMatch = header.match(/data:([^;]+);/);
      const mime = mimeMatch ? mimeMatch[1] : (kind === "audio" ? "audio/webm" : "image/jpeg");
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      blob = new Blob([arr], { type: mime });
    }
    const url = blob ? URL.createObjectURL(blob) : dataUrl;
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { document.body.removeChild(a); } catch (_) {}
      if (blob) { try { URL.revokeObjectURL(url); } catch (_) {} }
    }, 1500);
    showRichToast("💾 Kaydedildi!", `${fileName} cihazına indirildi.`);
  } catch (_) {
    showRichToast("Kaydedilemedi", "Cihaz tarayıcısı indirmeye izin vermedi.");
  }
}

function saveDataUrlMedia(mediaUrl, kind) {
  if (!mediaUrl) return;
  const finishWithDataUrl = (dUrl) => {
    const mMatch = String(dUrl).match(/^data:([^;]+);/);
    const mime = mMatch ? mMatch[1] : (kind === "audio" ? "audio/webm" : "image/jpeg");
    const fileName = _buildMediaFileName(mime, kind);
    if (window.AndroidAudio && typeof window.AndroidAudio.saveMediaFile === "function") {
      try {
        window.AndroidAudio.saveMediaFile(dUrl, fileName);
        return;
      } catch (_) {}
    }
    _triggerBrowserBlobDownload(dUrl, fileName, kind);
  };

  if (String(mediaUrl).startsWith("blob:")) {
    fetch(mediaUrl)
      .then(r => r.blob())
      .then(b => {
        const rd = new FileReader();
        rd.onload = () => finishWithDataUrl(rd.result);
        rd.readAsDataURL(b);
      })
      .catch(() => showRichToast("Kaydedilemedi", "Dosya okunamadı."));
  } else {
    finishWithDataUrl(mediaUrl);
  }
}

window.onAndroidMediaSaved = function (ok, info) {
  if (ok) {
    showRichToast("💾 Kaydedildi!", info || "Galeri / İndirilenler klasörüne kaydedildi!");
  } else {
    showRichToast("⚠️ Kaydedilemedi", info || "Dosya kaydedilirken bir hata oluştu.");
  }
};

function deleteChatMessage(msgId, isMe) {
  if (!msgId) return;
  const promptTxt = isMe
    ? "Bu mesajı herkesten silmek istiyor musun?"
    : "Bu mesajı kendi ekranından silmek istiyor musun?";
  if (!confirm(promptTxt)) return;
  state.hiddenMsgIds.add(msgId);
  localStorage.setItem("oc_hidden_msgs", JSON.stringify(Array.from(state.hiddenMsgIds).slice(-600)));
  state.messages = state.messages.filter(m => m.id !== msgId);
  renderMessages();
  renderContacts();
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "delete-message", id: msgId }));
  }
  showRichToast("🗑️ Mesaj Silindi", isMe ? "Mesaj herkesten kaldırıldı." : "Mesaj senin ekranından silindi.");
}

function clearActiveChat() {
  const c = getActiveContact();
  if (!c) return;
  if (!confirm(`${c.name} ile olan tüm mesajları kendi ekranından temizlemek istiyor musun?`)) return;
  const peerKey = c.normPhone || c.id;
  const toRemove = state.messages.filter(m =>
    (m.fromId === state.myId && (m.toId === peerKey || m.toId === c.id)) ||
    ((m.fromId === peerKey || m.fromId === c.id) && m.toId === state.myId)
  );
  for (const m of toRemove) {
    if (m.id) {
      state.hiddenMsgIds.add(m.id);
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        state.ws.send(JSON.stringify({ type: "delete-message", id: m.id, localOnly: true }));
      }
    }
  }
  localStorage.setItem("oc_hidden_msgs", JSON.stringify(Array.from(state.hiddenMsgIds).slice(-600)));
  state.messages = state.messages.filter(m => !toRemove.includes(m));
  renderMessages();
  renderContacts();
  showRichToast("🧹 Sohbet Temizlendi", `${c.name} sohbetindeki mesajlar temizlendi.`);
}

function sendTextMessage() {
  const input = document.getElementById("msgInput");
  const text = input.value.trim();
  const c = getActiveContact();
  if (!text || !c) return;
  input.value = "";

  sendChatPayload({
    id: "m_" + Date.now(),
    toId: c.normPhone || c.id,
    toName: c.name,
    circle: c.circle,
    kind: "text",
    text
  });
}

function compressChatImage(rawDataUrl, cb) {
  const img = new Image();
  img.onload = () => {
    try {
      const maxDim = 1100;
      let w = img.width, h = img.height;
      if (w > maxDim || h > maxDim) {
        if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
        else { w = Math.round((w * maxDim) / h); h = maxDim; }
      }
      const canvas = document.createElement("canvas");
      canvas.width = w; canvas.height = h;
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      cb(canvas.toDataURL("image/jpeg", 0.78));
    } catch (_) {
      cb(rawDataUrl);
    }
  };
  img.onerror = () => cb(rawDataUrl);
  img.src = rawDataUrl;
}

function handlePhotoSelected(event) {
  const file = event.target.files && event.target.files[0];
  const c = getActiveContact();
  if (!file || !c) return;
  const toId = c.normPhone || c.id;
  const tempId = "m_" + Date.now();
  const previewUrl = URL.createObjectURL(file);

  // 1) Gönderen ekranda anında küçük resim + dönen "Resim gönderiliyor..." işareti çıkar!
  state.messages.push({
    id: tempId,
    fromId: state.myId,
    fromName: state.myName,
    toId,
    toName: c.name,
    circle: c.circle,
    kind: "image",
    text: "",
    media: previewUrl,
    uploading: true,
    ts: Date.now()
  });
  renderMessages();

  // 2) Karşı tarafa anında "sana görüntü gönderiyor..." canlı işaretini yolla!
  if (state.ws && state.ws.readyState === WebSocket.OPEN && toId) {
    state.ws.send(JSON.stringify({ type: "photo-sending", toId, active: true }));
  }

  const reader = new FileReader();
  reader.onload = () => {
    compressChatImage(reader.result, (finalDataUrl) => {
      sendChatPayload({
        id: tempId,
        toId,
        toName: c.name,
        circle: c.circle,
        kind: "image",
        text: "",
        media: finalDataUrl
      });
      if (state.ws && state.ws.readyState === WebSocket.OPEN && toId) {
        state.ws.send(JSON.stringify({ type: "photo-sending", toId, active: false }));
      }
      // Çevrimdışıysa yerel yükleme işaretini kaldır
      if (!state.ws || state.ws.readyState !== WebSocket.OPEN) {
        const localM = state.messages.find(x => x.id === tempId);
        if (localM) { localM.uploading = false; localM.media = finalDataUrl; renderMessages(); }
      }
    });
  };
  reader.readAsDataURL(file);
  event.target.value = "";
}

async function toggleVoiceRecord() {
  const btn = document.getElementById("voiceBtn");
  const c = getActiveContact();
  if (!c) return;

  if (!state.isRecording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.audioChunks = [];
      state.mediaRecorder = new MediaRecorder(stream);
      state.mediaRecorder.ondataavailable = e => { if (e.data.size > 0) state.audioChunks.push(e.data); };
      state.mediaRecorder.onstop = () => {
        stream.getTracks().forEach(t => t.stop());
        const blob = new Blob(state.audioChunks, { type: "audio/webm" });
        const reader = new FileReader();
        reader.onload = () => {
          sendChatPayload({
            id: "m_" + Date.now(),
            toId: c.normPhone || c.id,
            toName: c.name,
            circle: c.circle,
            kind: "audio",
            text: "🎙️ Sesli Mesaj",
            media: reader.result
          });
        };
        reader.readAsDataURL(blob);
      };
      state.mediaRecorder.start();
      state.isRecording = true;
      btn.textContent = "⏹️ Kaydı Bitir";
      btn.classList.add("btn-danger", "recording-pulse");
    } catch (err) {
      showRichToast("Mikrofon İzni Gerekli", "Tarayıcıdan mikrofon izni verirsen sesli mesaj kaydedebilirsin.");
    }
  } else {
    state.mediaRecorder && state.mediaRecorder.stop();
    state.isRecording = false;
    btn.textContent = "🎙️";
    btn.classList.remove("btn-danger", "recording-pulse");
  }
}

// ---------------- UNLIMITED BROADCAST ----------------
function openBroadcastModal() {
  const listEl = document.getElementById("broadcastList");
  const quickEl = document.getElementById("broadcastQuickCircles");
  const contacts = getAllContacts();

  quickEl.innerHTML = state.circles.map(c =>
    `<button class="btn btn-sm" onclick="selectBroadcastCircle('${escapeHtml(c)}')">${escapeHtml(c)}</button>`
  ).join("");

  listEl.innerHTML = contacts.map(c => `
    <div class="broadcast-row">
      <label>
        <input type="checkbox" class="bc-check" data-circle="${escapeHtml(c.circle)}" value="${c.normPhone || c.id}" checked />
        <span>${escapeHtml(c.name)}</span>
      </label>
      <span class="contact-badge">${escapeHtml(c.circle || "Genel")}</span>
    </div>
  `).join("");

  document.getElementById("selectAllBroadcast").checked = true;
  document.getElementById("broadcastText").value = "";
  openModal("broadcastModal");
}

function toggleSelectAllBroadcast(checked) {
  document.querySelectorAll(".bc-check").forEach(cb => { cb.checked = checked; });
}

function selectBroadcastCircle(circleName) {
  document.querySelectorAll(".bc-check").forEach(cb => {
    cb.checked = cb.dataset.circle === circleName;
  });
  document.getElementById("selectAllBroadcast").checked = false;
}

function sendBroadcast() {
  const text = document.getElementById("broadcastText").value.trim();
  const recipients = Array.from(document.querySelectorAll(".bc-check:checked")).map(cb => cb.value);
  if (!text || !recipients.length) {
    showRichToast("Eksik Bilgi", "En az bir kişi seç ve mesajını yaz.");
    return;
  }
  clearAllPendingInvites(true);
  sendChatPayload({
    id: "bc_" + Date.now(),
    kind: "broadcast",
    text,
    recipients
  });
  closeModal("broadcastModal");
  showRichToast("📢 Sınırsız Toplu Mesaj Gönderildi", `${recipients.length} kişiye tek seferde ulaştı!`);
}

// ---------------- SHARE / ÖNER (erntasarim.com) ----------------
function openShareModal() {
  const url = "https://erntasarim.com/uygulamalar";
  const text = `Merhaba! Sadece aile ve yakın çevremiz için ERN Sosyal Bağ'ı kullanıyorum.\nİndirme linki: ${url}`;
  document.getElementById("shareText").value = text;
  document.getElementById("localPhoneTip").innerHTML =
    `📱 <strong>Aynı Wi-Fi'daki telefondan denemek için:</strong> Telefon tarayıcısına <code>http://${state.serverInfo.localIp}:${state.serverInfo.port}</code> yazabilirsin.`;
  openModal("shareModal");
}

function copyShareText() {
  const text = document.getElementById("shareText").value;
  navigator.clipboard.writeText(text).then(() => {
    showRichToast("📋 Kopyalandı!", "erntasarim.com/uygulamalar davet linki panoya kopyalandı.");
  });
}

function shareViaWhatsApp() {
  const text = encodeURIComponent(document.getElementById("shareText").value);
  window.open(`https://wa.me/?text=${text}`, "_blank");
}

// ---------------- WEBRTC P2P VOICE & VIDEO CALL ----------------
function formatCallDuration(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function startCallTimer() {
  clearInterval(state.callTimerInt);
  state.callStartTs = Date.now();
  const sub = document.getElementById("callSubtitle");
  const tick = () => {
    const dur = formatCallDuration(Date.now() - state.callStartTs);
    if (sub) sub.textContent = `🟢 Bağlı • ${dur} ${state.isSpeakerOn ? "• 🔊 Hoparlör" : "• 🔈 Ahize"}`;
    const mini = document.getElementById("miniCallLabel");
    if (mini && document.getElementById("miniCallBar").classList.contains("active")) {
      mini.textContent = `🟢 ${state.isVideoCall ? "📹" : "📞"} ${dur}`;
    }
  };
  tick();
  state.callTimerInt = setInterval(tick, 1000);
}

function applySpeakerRoute(on) {
  state.isSpeakerOn = !!on;
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.setSpeakerphone === "function") {
      window.AndroidAudio.setSpeakerphone(state.isSpeakerOn);
    }
  } catch (_) {}
  const remoteVid = document.getElementById("remoteVideo");
  if (remoteVid) {
    remoteVid.muted = false;
    remoteVid.volume = 1.0;
    remoteVid.play().catch(() => {});
  }
  updateCallControlButtons();
}

function unlockRelayAudioContext() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!wsRelay.ctx || wsRelay.ctx.state === "closed") {
      wsRelay.ctx = new AC();
    }
    if (wsRelay.ctx.state === "suspended") {
      wsRelay.ctx.resume().catch(() => {});
    }
    // 1 örnekli sessiz tampon oynatarak Chrome & Android WebView ses kilidini kesin aç!
    const b = wsRelay.ctx.createBuffer(1, 1, 22050);
    const s = wsRelay.ctx.createBufferSource();
    s.buffer = b;
    s.connect(wsRelay.ctx.destination);
    s.start(0);
  } catch (_) {}
}

function forceResumeRemoteAudio() {
  unlockRelayAudioContext();
  const remoteVid = document.getElementById("remoteVideo");
  const remoteAud = document.getElementById("remoteAudio");
  const btn = document.getElementById("unmuteCallBtn");
  if (remoteVid && remoteVid.srcObject) {
    remoteVid.muted = false;
    remoteVid.volume = 1.0;
    remoteVid.play().then(() => {
      if (btn) btn.style.display = "none";
    }).catch(() => {});
  } else if (remoteAud && remoteAud.srcObject) {
    remoteAud.muted = false;
    remoteAud.volume = 1.0;
    remoteAud.play().then(() => {
      if (btn) btn.style.display = "none";
    }).catch(() => {});
  } else if (btn) {
    btn.style.display = "none";
  }
}

// ---------------- SUNUCU ÜZERİNDEN YEDEK CANLI SES + GÖRÜNTÜ RÖLESİ (4G/5G NAT GARANTİSİ!) ----------------
const wsRelay = {
  active: false,
  ctx: null,
  capSrc: null,
  capProc: null,
  nextPlayTime: 0,
  lastRxPlayUntil: 0,
  fallbackTimer: null,
  statsTimer: null,
  videoTimer: null,
  videoCanvas: null,
  rxChunks: 0,
  txChunks: 0,
  rxFrames: 0,
  webrtcRxBytes: 0,
  webrtcTxBytes: 0
};

function startWsVideoRelayLoop() {
  clearInterval(wsRelay.videoTimer);
  wsRelay.videoTimer = setInterval(() => {
    if (!wsRelay.active || !state.callTargetId || !state.ws || state.ws.readyState !== WebSocket.OPEN) return;
    if (!state.localStream || state.isCamOff) return;
    const vTracks = state.localStream.getVideoTracks();
    if (!vTracks.length || !vTracks[0].enabled) return;
    const lv = document.getElementById("localVideo");
    if (!lv || lv.readyState < 2 || !lv.videoWidth) return;
    try {
      if (!wsRelay.videoCanvas) wsRelay.videoCanvas = document.createElement("canvas");
      const cw = 280;
      const ch = Math.max(160, Math.round((lv.videoHeight / lv.videoWidth) * cw));
      wsRelay.videoCanvas.width = cw;
      wsRelay.videoCanvas.height = ch;
      const ctx = wsRelay.videoCanvas.getContext("2d");
      ctx.drawImage(lv, 0, 0, cw, ch);
      const frame = wsRelay.videoCanvas.toDataURL("image/jpeg", 0.48);
      if (state.ws.bufferedAmount < 120000) {
        state.ws.send(JSON.stringify({
          type: "ws-video",
          toId: state.callTargetId,
          frame
        }));
      }
    } catch (_) {}
  }, 240);
}

function handleIncomingWsVideo(msg) {
  if (!state.callTargetId || !msg.frame) return;
  if (!wsRelay.active) startWsAudioRelay();
  const img = document.getElementById("remoteRelayImg");
  if (img) {
    img.src = msg.frame;
    img.style.display = "block";
  }
  const pipBar = document.getElementById("miniCallBar");
  const pipBox = document.getElementById("floatingPip");
  const pipImg = document.getElementById("pipRelayImg");
  const pipVid = document.getElementById("pipVideo");
  if (pipBar && pipBar.classList.contains("active") && pipBox && pipImg) {
    pipImg.src = msg.frame;
    pipImg.style.display = "block";
    if (pipVid) pipVid.style.display = "none";
    pipBox.style.display = "block";
  }
  const box = document.getElementById("callVideosBox");
  if (box) box.classList.add("has-video");
  const ph = document.getElementById("callAudioPlaceholder");
  if (ph) ph.style.display = "none";
  wsRelay.rxFrames++;
  if (wsRelay.rxFrames === 1 || wsRelay.rxFrames % 20 === 0) updateCallDiag();
}

function startWsAudioRelay() {
  if (wsRelay.active || !state.callTargetId) return;
  // Doğrudan WebRTC zaten bağlıysa ASLA röleyi açma (çift ses & yankı önleme!)
  if (state.pc && (state.pc.iceConnectionState === "connected" || state.pc.iceConnectionState === "completed")) return;
  wsRelay.active = true;
  wsRelay.rxChunks = 0;
  wsRelay.txChunks = 0;
  const rv = document.getElementById("remoteVideo");
  if (rv) rv.muted = true; // Röle aktifken WebRTC video sesini kapat (çift ses olmasın)
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!wsRelay.ctx || wsRelay.ctx.state === "closed") {
      wsRelay.ctx = new AC();
    }
    if (wsRelay.ctx.state === "suspended") {
      wsRelay.ctx.resume().catch(() => {
        const btn = document.getElementById("unmuteCallBtn");
        if (btn) btn.style.display = "inline-flex";
      });
    }
    wsRelay.nextPlayTime = wsRelay.ctx.currentTime;

    if (state.localStream && state.localStream.getAudioTracks().length > 0) {
      const inRate = wsRelay.ctx.sampleRate || 48000;
      const outRate = 12000;
      const ratio = inRate / outRate;
      const audioOnly = new MediaStream(state.localStream.getAudioTracks());
      wsRelay.capSrc = wsRelay.ctx.createMediaStreamSource(audioOnly);
      // 1024 örnek (~21 ms) — eski 4096'ya göre 4 kat daha düşük gecikme!
      wsRelay.capProc = wsRelay.ctx.createScriptProcessor(1024, 1, 1);
      wsRelay.capProc.onaudioprocess = (ev) => {
        if (!wsRelay.active || state.isMuted || !state.callTargetId || !state.ws || state.ws.readyState !== WebSocket.OPEN) return;
        // Kuyruk birikirse eski paketi at (ses asla birikip gecikmesin!)
        if (state.ws.bufferedAmount > 14000) return;
        // Çıkış tamponunu kesin sıfırla (hoparlöre kendi sesin ASLA sızmasın!)
        const outBuf = ev.outputBuffer && ev.outputBuffer.getChannelData(0);
        if (outBuf) outBuf.fill(0);
        // Karşı taraf konuşurken hoparlör yankısını bastır (echo ducking)
        const nowT = wsRelay.ctx ? wsRelay.ctx.currentTime : 0;
        const duck = nowT < wsRelay.lastRxPlayUntil ? 0.12 : 1.0;
        const inp = ev.inputBuffer.getChannelData(0);
        const outLen = Math.floor(inp.length / ratio);
        const pcm = new Int16Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const s = Math.max(-1, Math.min(1, (inp[Math.floor(i * ratio)] || 0) * duck));
          pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        const bytes = new Uint8Array(pcm.buffer);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        wsRelay.txChunks++;
        if (wsRelay.txChunks === 1 || wsRelay.txChunks % 40 === 0) updateCallDiag();
        state.ws.send(JSON.stringify({
          type: "ws-audio",
          toId: state.callTargetId,
          sr: outRate,
          pcm: btoa(bin)
        }));
      };
      wsRelay.capSrc.connect(wsRelay.capProc);
      const silentGain = wsRelay.ctx.createGain();
      silentGain.gain.value = 0;
      wsRelay.capProc.connect(silentGain);
      silentGain.connect(wsRelay.ctx.destination);
    }
    startWsVideoRelayLoop();
    if (!state.callStartTs) startCallTimer();
    updateCallDiag();
  } catch (_) {}
}

function handleIncomingWsAudio(msg) {
  if (!state.callTargetId || !msg.pcm) return;
  if (msg.fromId && msg.fromId === state.myId) return; // Kendi sesini asla geri çalma!
  if (state.pc && (state.pc.iceConnectionState === "connected" || state.pc.iceConnectionState === "completed")) return;
  if (!wsRelay.active) startWsAudioRelay();
  if (!wsRelay.ctx || wsRelay.ctx.state === "closed") return;
  try {
    if (wsRelay.ctx.state === "suspended") {
      wsRelay.ctx.resume().catch(() => {
        const btn = document.getElementById("unmuteCallBtn");
        if (btn) btn.style.display = "inline-flex";
      });
    }
    const bin = atob(msg.pcm);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const pcm = new Int16Array(bytes.buffer);
    const sr = Number(msg.sr) || 16000;
    const buf = wsRelay.ctx.createBuffer(1, pcm.length, sr);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
    const src = wsRelay.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(wsRelay.ctx.destination);
    const now = wsRelay.ctx.currentTime;
    // Maksimum 140 ms tampon (eski 450 ms gecikme birikmesini keser!)
    if (wsRelay.nextPlayTime < now || wsRelay.nextPlayTime > now + 0.14) {
      wsRelay.nextPlayTime = now + 0.015;
    }
    src.start(wsRelay.nextPlayTime);
    wsRelay.nextPlayTime += buf.duration;
    wsRelay.lastRxPlayUntil = wsRelay.nextPlayTime + 0.06;
    wsRelay.rxChunks++;
    if (wsRelay.rxChunks === 1 || wsRelay.rxChunks % 40 === 0) updateCallDiag();
  } catch (_) {}
}

function stopWsAudioRelay(closeCtx = false) {
  clearTimeout(wsRelay.fallbackTimer);
  clearInterval(wsRelay.videoTimer);
  wsRelay.fallbackTimer = null;
  wsRelay.videoTimer = null;
  wsRelay.active = false;
  wsRelay.lastRxPlayUntil = 0;
  try { if (wsRelay.capProc) wsRelay.capProc.disconnect(); } catch (_) {}
  try { if (wsRelay.capSrc) wsRelay.capSrc.disconnect(); } catch (_) {}
  wsRelay.capProc = null;
  wsRelay.capSrc = null;
  const rv = document.getElementById("remoteVideo");
  if (rv && rv.srcObject) { rv.muted = false; rv.volume = 1.0; rv.play().catch(() => {}); }
  if (closeCtx) {
    clearInterval(wsRelay.statsTimer);
    wsRelay.statsTimer = null;
    try { if (wsRelay.ctx) wsRelay.ctx.close(); } catch (_) {}
    wsRelay.ctx = null;
  }
  wsRelay.rxChunks = 0;
  wsRelay.txChunks = 0;
  wsRelay.rxFrames = 0;
  const img = document.getElementById("remoteRelayImg");
  if (img) { img.style.display = "none"; img.removeAttribute("src"); }
}

function scheduleWsAudioFallback() {
  clearTimeout(wsRelay.fallbackTimer);
  clearInterval(wsRelay.statsTimer);
  wsRelay.webrtcRxBytes = 0;
  wsRelay.webrtcTxBytes = 0;
  wsRelay.fallbackTimer = setTimeout(async () => {
    if (!state.callTargetId) return;
    const ice = state.pc ? state.pc.iceConnectionState : "none";
    // YALNIZCA doğrudan WebRTC bağlanamadıysa röleyi aç!
    if (ice !== "connected" && ice !== "completed") {
      startWsAudioRelay();
    }
  }, 4500);
  wsRelay.statsTimer = setInterval(async () => {
    if (!state.callTargetId || !state.pc) return;
    await pollWebRtcAudioStats();
    updateCallDiag();
  }, 5000);
}

async function pollWebRtcAudioStats() {
  if (!state.pc || typeof state.pc.getStats !== "function") return;
  try {
    const stats = await state.pc.getStats();
    let rx = 0, tx = 0;
    stats.forEach(rep => {
      if (rep.type === "inbound-rtp" && (rep.kind === "audio" || rep.mediaType === "audio")) {
        rx += Number(rep.bytesReceived || 0);
      }
      if (rep.type === "outbound-rtp" && (rep.kind === "audio" || rep.mediaType === "audio")) {
        tx += Number(rep.bytesSent || 0);
      }
    });
    wsRelay.webrtcRxBytes = rx;
    wsRelay.webrtcTxBytes = tx;
  } catch (_) {}
}

function updateCallDiag() {
  const el = document.getElementById("callAudioDiag");
  if (!el) return;
  const ice = state.pc ? state.pc.iceConnectionState : "hazırlanıyor";
  const rAud = state.remoteStream ? state.remoteStream.getAudioTracks().length : 0;
  const lAud = state.localStream ? state.localStream.getAudioTracks().length : 0;
  if (wsRelay.active) {
    const vidPart = wsRelay.rxFrames > 0 ? " • Görüntü ✓" : "";
    el.textContent = `🟢 Röle Ses • Giden: ${wsRelay.txChunks} • Gelen: ${wsRelay.rxChunks}${vidPart}`;
    return;
  }
  const rxKb = Math.round((wsRelay.webrtcRxBytes || 0) / 1024);
  const txKb = Math.round((wsRelay.webrtcTxBytes || 0) / 1024);
  const iceTr = ice === "connected" || ice === "completed" ? "🟢 Doğrudan Bağlı" : ice === "checking" ? "🔄 Bağlanıyor..." : ice;
  el.textContent = `${iceTr} • Mik: ${lAud > 0 ? "Açık" : "Yok"} • Giden: ${txKb}KB / Gelen: ${rxKb}KB (${rAud > 0 ? "✓" : "…"})`;
}

function updateCallControlButtons() {
  const muteBtn = document.getElementById("muteBtn");
  const spkBtn = document.getElementById("speakerBtn");
  const camBtn = document.getElementById("camBtn");
  const flipBtn = document.getElementById("flipCamBtn");
  if (muteBtn) {
    muteBtn.textContent = state.isMuted ? "🔇" : "🎤";
    muteBtn.classList.toggle("call-btn-active", state.isMuted);
  }
  if (spkBtn) {
    spkBtn.textContent = state.isSpeakerOn ? "🔊" : "🔈";
    spkBtn.title = state.isSpeakerOn ? "Hoparlör (Diyafon) Açık — Kapatmak için bas" : "Ahize (Kulak) Modu — Hoparlörü açmak için bas";
    spkBtn.classList.toggle("call-btn-active", state.isSpeakerOn);
  }
  if (camBtn) {
    const hasLiveVideo = !!(state.localStream && state.localStream.getVideoTracks().some(t => t.enabled));
    camBtn.textContent = hasLiveVideo ? "📷" : "🚫";
    camBtn.classList.toggle("call-btn-active", !hasLiveVideo);
  }
  const camWrap = document.getElementById("camBtnWrap");
  if (camWrap) {
    camWrap.style.display = state.isVideoCall ? "flex" : "none";
  }
  const flipWrap = document.getElementById("flipCamWrap");
  if (flipWrap) {
    flipWrap.style.display = state.isVideoCall ? "flex" : "none";
  }
  const gameWrap = document.getElementById("gameCallWrap");
  if (gameWrap) {
    // Hem sesli hem görüntülü konuşurken oyun açılabilsin!
    gameWrap.style.display = "flex";
  }
  const miniMute = document.getElementById("miniMuteBtn");
  if (miniMute) {
    miniMute.textContent = state.isMuted ? "🔇" : "🎤";
    miniMute.classList.toggle("muted-on", state.isMuted);
  }
  const miniSpk = document.getElementById("miniSpkBtn");
  if (miniSpk) {
    miniSpk.textContent = state.isSpeakerOn ? "🔊" : "🔈";
  }
  const miniCam = document.getElementById("miniCamBtn");
  if (miniCam) {
    const hasLiveVid = !!(state.localStream && state.localStream.getVideoTracks().some(t => t.enabled));
    miniCam.textContent = hasLiveVid ? "📷" : "🚫";
    miniCam.classList.toggle("muted-on", state.isVideoCall && !hasLiveVid);
  }
}

async function flushPendingIce() {
  if (!state.pc || !state.pc.remoteDescription) return;
  const list = state.pendingIceCandidates.splice(0);
  for (const cand of list) {
    try {
      await state.pc.addIceCandidate(new RTCIceCandidate(cand));
    } catch (_) {}
  }
}

async function acquireLocalMedia(withVideo) {
  const audioConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true
  };
  if (withVideo) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: { facingMode: state.facingMode || "user", width: { ideal: 640 }, height: { ideal: 480 } }
      });
    } catch (_) {
      showRichToast("Kamera Bulunamadı", "Bu cihazda kamera yok; yine de karşı tarafın görüntüsünü izleyip konuşabilirsin!");
    }
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
  } catch (_) {
    showRichToast("Dinleme / İzleme Modu", "Bu cihazda mikrofon/kamera bulunamadı; karşı tarafın sesini ve görüntüsünü alacaksın.");
    return new MediaStream();
  }
}

function attachRemoteMedia(stream) {
  const remoteVid = document.getElementById("remoteVideo");
  const unmuteBtn = document.getElementById("unmuteCallBtn");
  const vidTracks = stream.getVideoTracks();
  const hasRemoteVideo = vidTracks.some(t => t.readyState === "live");

  // Doğrudan #remoteVideo üzerinden hem ses hem görüntü oynat (v1.4'te %100 çalışan yöntem!)
  if (remoteVid) {
    if (remoteVid.srcObject !== stream) remoteVid.srcObject = stream;
    remoteVid.muted = false;
    remoteVid.volume = 1.0;
    remoteVid.style.opacity = hasRemoteVideo ? "1" : "0";
    const p = remoteVid.play();
    if (p && typeof p.catch === "function") {
      p.then(() => {
        if (unmuteBtn) unmuteBtn.style.display = "none";
      }).catch(() => {
        if (unmuteBtn) unmuteBtn.style.display = "inline-flex";
      });
    }
  }
  const box = document.getElementById("callVideosBox");
  if (box) box.classList.toggle("has-video", hasRemoteVideo);
  document.getElementById("callAudioPlaceholder").style.display = hasRemoteVideo ? "none" : "block";
  // WebRTC ses izi başladıktan sonra ahize/hoparlör tercihini kesin uygula (WebView'in hoparlöre almasını engelle!)
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.setSpeakerphone === "function") {
      window.AndroidAudio.setSpeakerphone(!!state.isSpeakerOn);
      setTimeout(() => {
        if (state.callTargetId && window.AndroidAudio && typeof window.AndroidAudio.setSpeakerphone === "function") {
          window.AndroidAudio.setSpeakerphone(!!state.isSpeakerOn);
        }
      }, 600);
    }
  } catch (_) {}
  updateCallDiag();
  const _mcb1 = document.getElementById("miniCallBar");
  if (_mcb1 && _mcb1.classList.contains("active")) {
    syncFloatingPip();
  }
}

function setCallPlaceholderVisual(photoUrl, name, withVideo) {
  const ph = document.getElementById("callAudioPlaceholder");
  if (!ph) return;
  const subTag = withVideo
    ? `<div style="margin-top:12px;display:inline-flex;align-items:center;gap:6px;padding:6px 14px;border-radius:999px;background:rgba(212,175,55,0.22);border:1px solid #f3d27a;color:#fde047;font-size:13.5px;font-weight:800;">📹 Görüntülü Arama</div>`
    : "";
  if (photoUrl) {
    ph.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;">
      <img src="${photoUrl}" alt="${escapeHtml(name || "")}" style="width:168px;height:168px;border-radius:50%;object-fit:cover;border:3px solid #d4af37;box-shadow:0 0 38px rgba(212,175,55,0.42), 0 12px 30px rgba(0,0,0,0.6);" />
      ${subTag}
    </div>`;
  } else {
    ph.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;">
      <div style="width:136px;height:136px;border-radius:50%;background:rgba(212,175,55,0.14);border:2px solid rgba(212,175,55,0.5);display:grid;place-items:center;font-size:52px;box-shadow:0 0 30px rgba(212,175,55,0.22);">${withVideo ? "📹" : "📞"}</div>
      ${subTag}
    </div>`;
  }
}

async function startCall(withVideo, opts = {}) {
  const c = getActiveContact() || (opts.peerId ? { normPhone: opts.peerId, name: opts.peerName || formatPhone(opts.peerId), live: true, photo: "" } : null);
  if (!c) return;
  const targetPhone = opts.peerId || c.normPhone;
  const targetName = (opts.peerId && !getActiveContact()) ? (opts.peerName || formatPhone(opts.peerId)) : c.name;
  if (targetPhone && targetPhone === state.myId) {
    showCenterAlert("⚠️", "Kendi Numaranı Arayamazsın", "İki cihazda aynı numara açık! Test için bilgisayara farklı bir numara gir.");
    return;
  }
  if (!targetPhone || (!opts.peerId && !c.live)) {
    showRichToast(
      "Canlı Arama İçin",
      "Bu kişinin numarası şu an çevrimiçi değil. Karşı taraf uygulamayı açınca hemen arayabilirsin!"
    );
    return;
  }

  const stayInGame = !!(opts.inGame || isInActiveGame());
  if (typeof confState !== "undefined" && confState.active && typeof leaveConference === "function") {
    leaveConference(false);
  }
  if (typeof gameState !== "undefined" && gameState.waitingAccept && typeof showGameMenu === "function") {
    showGameMenu(false);
  }
  if (state.pc) {
    try { state.pc.close(); } catch (_) {}
    state.pc = null;
  }
  if (state.localStream) {
    state.localStream.getTracks().forEach(t => t.stop());
    state.localStream = null;
  }
  stopDialTone();
  clearAllPendingInvites(true);
  if (state.pendingOffer) {
    state.pendingOffer = null;
    const igb0 = document.getElementById("inGameCallBanner");
    if (igb0) igb0.classList.remove("active");
  }
  const myCallSeq = (state.callSeq = (state.callSeq || 0) + 1);
  state.callTargetId = targetPhone;
  state.callTargetName = targetName;
  state.isVideoCall = !!withVideo;
  state.isMuted = false;
  state.isCamOff = !withVideo;
  state.facingMode = "user";
  state.pendingIceCandidates = [];

  // Normal aramada Ahize (Hoparlör KAPALI); oyundayken ekrana baktığın için Hoparlör AÇIK başlar!
  state.isSpeakerOn = stayInGame;

  const badge = document.getElementById("callTypeBadge");
  if (badge) {
    badge.style.display = "inline-block";
    badge.classList.toggle("video", !!withVideo);
    badge.textContent = withVideo ? "📹 GÖRÜNTÜLÜ ARAMA" : "📞 SESLİ ARAMA";
  }
  setCallPlaceholderVisual(c.photo, c.name, !!withVideo);
  if (stayInGame) {
    // Oyunu KESİNLİKLE kapatma — kenardaki mini görüşme panelini aç!
    document.getElementById("callOverlay").classList.remove("open");
    document.getElementById("miniCallLabel").textContent = `${withVideo ? "📹" : "📞"} Aranıyor...`;
    document.getElementById("miniCallBar").classList.add("active");
    refreshGameSideCallDock();
  } else {
    openCallOverlay(c.name, withVideo ? "📹 Görüntülü aranıyor..." : "📞 Sesli aranıyor...", false);
  }
  updateCallControlButtons();
  updateCallDiag();

  // Kullanıcı dokunuşu içinde AudioContext ve ses öğesini kilitsiz hale getir!
  unlockRelayAudioContext();
  const remoteVid0 = document.getElementById("remoteVideo");
  if (remoteVid0) { remoteVid0.muted = false; remoteVid0.volume = 1.0; }

  try {
    const acquiredStream = await acquireLocalMedia(!!withVideo);
    if (myCallSeq !== state.callSeq) {
      acquiredStream.getTracks().forEach(t => t.stop());
      return;
    }
    state.localStream = acquiredStream;
    // Mikrofon açıldıktan SONRA Android ses modunu uygula (AudioRecord çakışmasını önler!)
    try {
      if (window.AndroidAudio && typeof window.AndroidAudio.setCallMode === "function") {
        window.AndroidAudio.setCallMode(true, state.isSpeakerOn);
      }
    } catch (_) {}
    const localHasVideo = state.localStream.getVideoTracks().length > 0;
    const localVid = document.getElementById("localVideo");
    localVid.srcObject = localHasVideo ? state.localStream : null;
    localVid.muted = true;
    localVid.volume = 0;
    localVid.style.display = localHasVideo ? "block" : "none";
    if (localHasVideo) localVid.play().catch(() => {});
    document.getElementById("callAudioPlaceholder").style.display = localHasVideo ? "none" : "block";
    updateCallControlButtons();
    updateCallDiag();

    createPeerConnection(targetPhone);
    state.localStream.getTracks().forEach(track => state.pc.addTrack(track, state.localStream));

    const offer = await state.pc.createOffer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true
    });
    if (myCallSeq !== state.callSeq || !state.pc) return;
    await state.pc.setLocalDescription(offer);
    if (myCallSeq !== state.callSeq) return;

    state.ws.send(JSON.stringify({
      type: "webrtc-offer",
      toId: targetPhone,
      withVideo: state.isVideoCall,
      sdp: offer
    }));
    startDialTone();
  } catch (err) {
    if (myCallSeq !== state.callSeq) return;
    showRichToast("Mikrofon / Kamera İzni Gerekli", "Arama için tarayıcı veya telefon ayarlarından mikrofon/kamera izni ver (" + (err && err.name ? err.name : "İzin") + ").");
    endCall(false);
  }
}

function createPeerConnection(peerId) {
  if (state.pc) {
    try { state.pc.close(); } catch (_) {}
  }
  clearTimeout(state.disconnectTimer);
  state.remoteStream = new MediaStream();
  state.pc = new RTCPeerConnection(ICE_CONFIG);

  state.pc.onicecandidate = (e) => {
    if (e.candidate && state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({
        type: "webrtc-ice",
        toId: peerId,
        candidate: e.candidate
      }));
    }
  };

  state.pc.ontrack = (e) => {
    if (e.streams && e.streams[0]) {
      e.streams[0].getTracks().forEach(t => {
        if (!state.remoteStream.getTracks().some(x => x.id === t.id)) {
          state.remoteStream.addTrack(t);
        }
      });
    } else if (e.track) {
      if (!state.remoteStream.getTracks().some(x => x.id === e.track.id)) {
        state.remoteStream.addTrack(e.track);
      }
    }
    attachRemoteMedia(state.remoteStream);
    if (!state.callStartTs) startCallTimer();
  };

  state.pc.oniceconnectionstatechange = () => {
    if (!state.pc) return;
    const st = state.pc.iceConnectionState;
    updateCallDiag();
    if (st === "checking") {
      document.getElementById("callSubtitle").textContent = "🔄 Ses/görüntü bağlantısı kuruluyor...";
      scheduleWsAudioFallback();
    } else if (st === "connected" || st === "completed") {
      clearTimeout(state.disconnectTimer);
      stopWsAudioRelay();
      if (!state.callStartTs) startCallTimer();
    } else if (st === "disconnected") {
      document.getElementById("callSubtitle").textContent = "🔄 Yedek ses kanalına geçiliyor...";
      startWsAudioRelay();
    } else if (st === "failed") {
      try { state.pc.restartIce(); } catch (_) {}
      startWsAudioRelay();
    }
  };

  state.pc.onconnectionstatechange = () => {
    if (!state.pc) return;
    const st = state.pc.connectionState;
    if (st === "connected") {
      clearTimeout(state.disconnectTimer);
      if (!state.callStartTs) startCallTimer();
    } else if (st === "closed") {
      endCall(false);
    }
  };
}

function handleIncomingOffer(msg) {
  clearAllPendingInvites(false);
  stopDialTone();
  if (state.pc) {
    try { state.pc.close(); } catch (_) {}
    state.pc = null;
  }
  state.pendingOffer = msg;
  state.pendingIceCandidates = [];
  state.callTargetId = msg.fromId;
  const callerNorm = normalizePhone(msg.fromId);
  const callerContact = getAllContacts().find(x => x.normPhone === callerNorm || x.id === callerNorm);
  const isUnknownCaller = !callerContact;
  const callerDisplayName = callerContact
    ? callerContact.name
    : `Bilinmeyen No`;
  const callerNumPretty = formatPhone(msg.fromId);
  state.callTargetName = isUnknownCaller ? `Bilinmeyen No (${callerNumPretty})` : callerDisplayName;
  state.isVideoCall = !!msg.withVideo;
  startRingtone(msg.fromId);
  sendSystemNotification(
    msg.withVideo
      ? `📹 ${isUnknownCaller ? "Bilinmeyen No (" + callerNumPretty + ")" : callerDisplayName} görüntülü konuşma istiyor!`
      : `📞 ${isUnknownCaller ? "Bilinmeyen No (" + callerNumPretty + ")" : callerDisplayName} sesli arıyor!`,
    isUnknownCaller ? "Listende kayıtlı olmayan numara — cevaplamak için tıkla." : "Cevaplamak için bildirime tıkla."
  );
  const badge = document.getElementById("callTypeBadge");
  if (badge) {
    badge.style.display = "inline-block";
    badge.classList.toggle("video", !!msg.withVideo);
    badge.textContent = isUnknownCaller
      ? (msg.withVideo ? "⚠️ BİLİNMEYEN NO • GÖRÜNTÜLÜ ARAMA" : "⚠️ BİLİNMEYEN NO • SESLİ ARAMA")
      : (msg.withVideo ? "📹 GÖRÜNTÜLÜ KONUŞMA İSTİYOR" : "📞 SESLİ ARAMA GELİYOR");
  }
  const callerPhoto = isUnknownCaller
    ? ""
    : (msg.fromPhoto || (callerContact && callerContact.photo) || (state.registeredUsers[callerNorm] && state.registeredUsers[callerNorm].photo) || "");
  setCallPlaceholderVisual(callerPhoto, callerDisplayName, !!msg.withVideo);
  const ph = document.getElementById("callAudioPlaceholder");
  if (ph) ph.style.display = "block";
  const acceptLbl = document.getElementById("acceptCallLabel");
  if (acceptLbl) acceptLbl.textContent = msg.withVideo ? "Görüntülü Aç" : "Aç";
  const acceptBtn = document.querySelector("#incomingActions .call-accept");
  if (acceptBtn) {
    acceptBtn.innerHTML = msg.withVideo
      ? `<svg viewBox="0 0 24 24" fill="currentColor" style="width:30px;height:30px;"><path d="M17 10.5V7a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3.5l4 4v-11l-4 4z"/></svg>`
      : `<svg viewBox="0 0 24 24" fill="currentColor" style="width:30px;height:30px;"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`;
  }
  const subText = isUnknownCaller
    ? `⚠️ Listende yok (${callerNumPretty}) • ${msg.withVideo ? "Görüntülü arıyor" : "Sesli arıyor"}`
    : (msg.withVideo ? "📹 Görüntülü konuşmak istiyor..." : "📞 Sesli arama geliyor...");
  if (isInActiveGame()) {
    // Oyundayken oyunu kapatma! Kenar boşluğunda şık gelen arama paneli göster!
    const igb = document.getElementById("inGameCallBanner");
    const igt = document.getElementById("inGameCallText");
    if (igt) igt.textContent = `${msg.withVideo ? "📹" : "📞"} ${isUnknownCaller ? "Bilinmeyen No" : callerDisplayName} arıyor`;
    if (igb) igb.classList.add("active");
    refreshGameSideCallDock();
  } else {
    openCallOverlay(callerDisplayName, subText, true);
  }
  // Kullanıcı kilit ekranında zaten AÇ tuşuna bastıysa hemen otomatik kabul et!
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.shouldAutoAcceptCall === "function" && window.AndroidAudio.shouldAutoAcceptCall()) {
      acceptIncomingCall();
      window.AndroidAudio.onCallScreenReady();
      return;
    }
    if (window.AndroidAudio && typeof window.AndroidAudio.onCallScreenReady === "function") {
      window.AndroidAudio.onCallScreenReady();
    }
  } catch (_) {}
}

window.acceptFromNativeLockScreen = function () {
  if (state.pendingOffer) {
    acceptIncomingCall();
    try { window.AndroidAudio && window.AndroidAudio.onCallScreenReady && window.AndroidAudio.onCallScreenReady(); } catch (_) {}
    return;
  }
  if ((typeof gameState !== "undefined" && gameState.pendingInvite) ||
      (typeof partyState !== "undefined" && partyState.pendingRoomInvite) ||
      (typeof confState !== "undefined" && confState.pendingInvite)) {
    if (typeof acceptGameInvite === "function") acceptGameInvite();
    try { window.AndroidAudio && window.AndroidAudio.onCallScreenReady && window.AndroidAudio.onCallScreenReady(); } catch (_) {}
  }
};

window.rejectFromNativeLockScreen = function (reason) {
  if (state.pendingOffer || state.callTargetId) {
    rejectIncomingCall();
    return;
  }
  if ((typeof gameState !== "undefined" && gameState.pendingInvite) ||
      (typeof partyState !== "undefined" && partyState.pendingRoomInvite) ||
      (typeof confState !== "undefined" && confState.pendingInvite)) {
    if (typeof rejectGameInvite === "function") rejectGameInvite(reason || "reject");
  }
};

async function acceptIncomingCall(stayInGame = false) {
  stopRingtone();
  stopDialTone();
  if (typeof confState !== "undefined" && confState.active && typeof leaveConference === "function") {
    leaveConference(false);
  }
  const igbAcc = document.getElementById("inGameCallBanner");
  if (igbAcc) igbAcc.classList.remove("active");
  if (!state.pendingOffer) return;
  const msg = state.pendingOffer;
  state.pendingOffer = null;
  const myCallSeq = (state.callSeq = (state.callSeq || 0) + 1);
  const inGameMode = !!(stayInGame || isInActiveGame());

  state.isMuted = false;
  state.isCamOff = !msg.withVideo;
  state.facingMode = "user";
  state.isSpeakerOn = inGameMode;

  const badge = document.getElementById("callTypeBadge");
  if (badge) {
    badge.style.display = "inline-block";
    badge.classList.toggle("video", !!msg.withVideo);
    badge.textContent = msg.withVideo ? "📹 GÖRÜNTÜLÜ KONUŞMA" : "📞 SESLİ GÖRÜŞME";
  }
  document.getElementById("incomingActions").style.display = "none";
  document.getElementById("activeCallActions").style.display = "flex";
  document.getElementById("callSubtitle").textContent = "🔄 Bağlanıyor...";
  if (inGameMode) {
    document.getElementById("callOverlay").classList.remove("open");
    document.getElementById("miniCallLabel").textContent = `🟢 ${msg.withVideo ? "📹" : "📞"} Bağlanıyor...`;
    document.getElementById("miniCallBar").classList.add("active");
    refreshGameSideCallDock();
  }
  updateCallControlButtons();
  updateCallDiag();

  // Kullanıcı dokunuşu içinde AudioContext ve ses öğesini kilitsiz hale getir!
  unlockRelayAudioContext();
  const remoteVid1 = document.getElementById("remoteVideo");
  if (remoteVid1) { remoteVid1.muted = false; remoteVid1.volume = 1.0; }

  try {
    const acquiredStream = await acquireLocalMedia(!!msg.withVideo);
    if (myCallSeq !== state.callSeq) {
      acquiredStream.getTracks().forEach(t => t.stop());
      return;
    }
    state.localStream = acquiredStream;
    try {
      if (window.AndroidAudio && typeof window.AndroidAudio.setCallMode === "function") {
        window.AndroidAudio.setCallMode(true, state.isSpeakerOn);
      }
    } catch (_) {}
    const localHasVideo = state.localStream.getVideoTracks().length > 0;
    const localVid = document.getElementById("localVideo");
    localVid.srcObject = localHasVideo ? state.localStream : null;
    localVid.muted = true;
    localVid.volume = 0;
    localVid.style.display = localHasVideo ? "block" : "none";
    if (localHasVideo) localVid.play().catch(() => {});
    document.getElementById("callAudioPlaceholder").style.display = msg.withVideo ? "none" : "block";
    updateCallControlButtons();
    updateCallDiag();

    createPeerConnection(msg.fromId);
    state.localStream.getTracks().forEach(track => state.pc.addTrack(track, state.localStream));

    await state.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    if (myCallSeq !== state.callSeq || !state.pc) return;
    // KRİTİK DÜZELTME: Çalarken gelen tüm ICE adaylarını hemen ekle!
    await flushPendingIce();
    if (myCallSeq !== state.callSeq || !state.pc) return;

    const answer = await state.pc.createAnswer({
      offerToReceiveAudio: true,
      offerToReceiveVideo: true
    });
    if (myCallSeq !== state.callSeq || !state.pc) return;
    await state.pc.setLocalDescription(answer);
    if (myCallSeq !== state.callSeq) return;

    state.ws.send(JSON.stringify({
      type: "webrtc-answer",
      toId: msg.fromId,
      sdp: answer
    }));
    scheduleWsAudioFallback();
  } catch (err) {
    if (myCallSeq !== state.callSeq) return;
    showRichToast("Bağlantı Hatası", "Mikrofon veya kamera izni alınamadı (" + (err && err.name ? err.name : "Hata") + ").");
    endCall(true);
  }
}

function rejectIncomingCall() {
  stopRingtone();
  if (state.callTargetId && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "call-reject", toId: state.callTargetId }));
  }
  state.pendingOffer = null;
  state.pendingIceCandidates = [];
  endCall(false);
}

let _inviteAutoExpireTimer = null;
function clearAllPendingInvites(stopRing = false) {
  clearTimeout(_inviteAutoExpireTimer);
  _inviteAutoExpireTimer = null;
  if (stopRing && typeof stopRingtone === "function") stopRingtone();
  if (typeof gameState !== "undefined") gameState.pendingInvite = null;
  if (typeof partyState !== "undefined") partyState.pendingRoomInvite = null;
  if (typeof confState !== "undefined") confState.pendingInvite = null;
  try {
    const gib = document.getElementById("gameInviteBanner");
    if (gib) gib.classList.remove("open");
    if (stopRing && !state.callTargetId && !state.pendingOffer && window.AndroidAudio && typeof window.AndroidAudio.onCallEnded === "function") {
      window.AndroidAudio.onCallEnded();
    }
  } catch (_) {}
}

function armInviteAutoExpire() {
  clearTimeout(_inviteAutoExpireTimer);
  _inviteAutoExpireTimer = setTimeout(() => {
    clearAllPendingInvites(true);
  }, 45000);
}

function openCallOverlay(title, subtitle, incoming) {
  try {
    clearAllPendingInvites(false);
    closeModal("centerNoticeModal");
    closeModal("roomInviteModal");
    const _plb = document.getElementById("photoLightbox");
    if (_plb) _plb.classList.remove("open");
    window.focus();
  } catch (_) {}
  document.getElementById("callTitle").textContent = title;
  document.getElementById("callSubtitle").textContent = subtitle;
  document.getElementById("incomingActions").style.display = incoming ? "flex" : "none";
  document.getElementById("activeCallActions").style.display = incoming ? "none" : "flex";
  document.getElementById("callOverlay").classList.add("open");
}

function toggleMute() {
  if (!state.localStream) return;
  state.isMuted = !state.isMuted;
  state.localStream.getAudioTracks().forEach(t => { t.enabled = !state.isMuted; });
  updateCallControlButtons();
}

function toggleSpeaker() {
  applySpeakerRoute(!state.isSpeakerOn);
  showRichToast(
    state.isSpeakerOn ? "🔊 Hoparlör (Diyafon) Açık" : "🔈 Ahize (Kulak) Modu",
    state.isSpeakerOn ? "Telefonu kulağına koymadan rahatça konuşabilirsin." : "Ses kulak hoparlörüne yönlendirildi."
  );
}

async function toggleCam() {
  if (!state.localStream) return;
  const vTracks = state.localStream.getVideoTracks();
  if (vTracks.length > 0) {
    state.isCamOff = !state.isCamOff;
    vTracks.forEach(t => { t.enabled = !state.isCamOff; });
    document.getElementById("localVideo").style.display = state.isCamOff ? "none" : "block";
    updateCallControlButtons();
    return;
  }
  // Sesli aramadayken kamera butonuna basarsa kamerayı canlı aç!
  try {
    const camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: state.facingMode || "user", width: { ideal: 640 }, height: { ideal: 480 } }
    });
    const newTrack = camStream.getVideoTracks()[0];
    if (newTrack) {
      state.localStream.addTrack(newTrack);
      state.isVideoCall = true;
      state.isCamOff = false;
      const badge = document.getElementById("callTypeBadge");
  if (badge) badge.style.display = "none";
  const localVid = document.getElementById("localVideo");
      localVid.srcObject = state.localStream;
      localVid.style.display = "block";
      document.getElementById("callAudioPlaceholder").style.display = "none";
      if (state.pc) {
        state.pc.addTrack(newTrack, state.localStream);
        const offer = await state.pc.createOffer();
        await state.pc.setLocalDescription(offer);
        state.ws.send(JSON.stringify({
          type: "webrtc-renegotiate",
          toId: state.callTargetId,
          sdp: offer
        }));
      }
      updateCallControlButtons();
    }
  } catch (_) {
    showRichToast("Kamera Açılamadı", "Kamera izni verilmedi veya cihazda kamera yok.");
  }
}

async function switchCamera() {
  if (!state.localStream || !state.isVideoCall) return;
  const prevMode = state.facingMode || "user";
  const nextMode = prevMode === "user" ? "environment" : "user";
  try {
    // Android'de kamera meşgul hatası olmaması için önce eski video izini kapat!
    const oldVideoTracks = state.localStream.getVideoTracks();
    oldVideoTracks.forEach(t => {
      t.stop();
      state.localStream.removeTrack(t);
    });

    const newStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: nextMode }, width: { ideal: 640 }, height: { ideal: 480 } }
    });
    const newVideoTrack = newStream.getVideoTracks()[0];
    if (!newVideoTrack) return;

    state.facingMode = nextMode;
    state.localStream.addTrack(newVideoTrack);
    document.getElementById("localVideo").srcObject = state.localStream;

    if (state.pc) {
      const sender = state.pc.getSenders().find(s => !s.track || s.track.kind === "video");
      if (sender) await sender.replaceTrack(newVideoTrack);
    }
    showRichToast("🔄 Kamera Çevrildi", nextMode === "user" ? "Ön kamera aktif" : "Arka kamera aktif");
  } catch (_) {
    showRichToast("Kamera Çevrilemedi", "Bu cihazda ikinci kamera açılamadı.");
  }
}

function isInActiveGame() {
  const gm = document.getElementById("gameModal");
  return !!(gm && gm.classList.contains("open") && typeof gameState !== "undefined" && gameState.current && !gameState.waitingAccept);
}

function refreshGameSideCallDock() {
  const dock = document.getElementById("gameSideCallDock");
  if (!dock) return;
  const show = isInActiveGame() && typeof gameState !== "undefined" && !!gameState.peerId && !state.callTargetId && !state.pendingOffer;
  dock.classList.toggle("active", show);
}

function syncFloatingPip() {
  const pipBox = document.getElementById("floatingPip");
  const pipVid = document.getElementById("pipVideo");
  const pipImg = document.getElementById("pipRelayImg");
  if (!pipBox || !pipVid) return;
  const _mcb2 = document.getElementById("miniCallBar");
  const miniActive = !!(_mcb2 && _mcb2.classList.contains("active"));
  if (!miniActive || !state.callTargetId) {
    pipBox.style.display = "none";
    return;
  }
  const hasWebRtcVid = !!(state.remoteStream && state.remoteStream.getVideoTracks().some(t => t.readyState === "live"));
  if (hasWebRtcVid) {
    if (pipVid.srcObject !== state.remoteStream) pipVid.srcObject = state.remoteStream;
    pipVid.style.display = "block";
    if (pipImg) pipImg.style.display = "none";
    pipVid.play().catch(() => {});
    pipBox.style.display = "block";
  } else if (wsRelay.rxFrames > 0 && pipImg && pipImg.src) {
    pipVid.style.display = "none";
    pipImg.style.display = "block";
    pipBox.style.display = "block";
  } else {
    pipBox.style.display = "none";
  }
}

function minimizeCallForGame() {
  document.getElementById("callOverlay").classList.remove("open");
  document.getElementById("miniCallLabel").textContent = `🟢 ${state.isVideoCall ? "📹" : "📞"} ${state.callTargetName || "Canlı"}`;
  document.getElementById("miniCallBar").classList.add("active");
  syncFloatingPip();
  refreshGameSideCallDock();
  // Eğer zaten aktif bir oyundaysan oyuna HİÇ dokunma — sadece arama ekranını kenara al!
  if (!isInActiveGame() && typeof openGameHub === "function") {
    openGameHub(true);
  }
}

function callGameOpponent(withVideo) {
  if (typeof gameState === "undefined" || !gameState.peerId) {
    showRichToast("Rakip Yok", "Önce karşılıklı bir oyun başlat veya kişiyi seç.");
    return;
  }
  if (state.callTargetId) {
    if (withVideo && !state.isVideoCall) toggleCam();
    return;
  }
  const target = getAllContacts().find(c => c.normPhone === gameState.peerId || c.id === gameState.peerId);
  if (target) {
    state.activeContactId = target.id;
  }
  startCall(withVideo, { inGame: true, peerId: gameState.peerId, peerName: gameState.peerName });
}

function restoreCallOverlay() {
  document.getElementById("miniCallBar").classList.remove("active");
  const pipBox = document.getElementById("floatingPip");
  if (pipBox) pipBox.style.display = "none";
  document.getElementById("callOverlay").classList.add("open");
}

function endCall(notifyPeer) {
  state.callSeq = (state.callSeq || 0) + 1;
  stopDialTone();
  stopRingtone();
  stopWsAudioRelay(true);
  clearInterval(state.callTimerInt);
  const remoteAudEnd = document.getElementById("remoteAudio");
  if (remoteAudEnd) remoteAudEnd.srcObject = null;
  clearTimeout(state.disconnectTimer);
  state.callTimerInt = null;
  state.callStartTs = 0;
  const targetForNotify = state.callTargetId || (state.pendingOffer && state.pendingOffer.fromId) || null;
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.setCallMode === "function") {
      window.AndroidAudio.setCallMode(false, false);
    }
    if (window.AndroidAudio && typeof window.AndroidAudio.onCallEnded === "function") {
      window.AndroidAudio.onCallEnded();
    }
  } catch (_) {}
  if (notifyPeer && targetForNotify && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "call-end", toId: targetForNotify }));
  }
  if (state.pc) {
    try { state.pc.close(); } catch (_) {}
    state.pc = null;
  }
  if (state.localStream) {
    state.localStream.getTracks().forEach(t => t.stop());
    state.localStream = null;
  }
  state.remoteStream = null;
  state.pendingOffer = null;
  state.pendingIceCandidates = [];
  const badge = document.getElementById("callTypeBadge");
  if (badge) badge.style.display = "none";
  const localVid = document.getElementById("localVideo");
  const remoteVid = document.getElementById("remoteVideo");
  const unmuteBtn = document.getElementById("unmuteCallBtn");
  const diag = document.getElementById("callAudioDiag");
  if (localVid) { localVid.srcObject = null; localVid.style.display = "none"; }
  if (remoteVid) { remoteVid.srcObject = null; remoteVid.style.opacity = "0"; }
  const box = document.getElementById("callVideosBox");
  if (box) box.classList.remove("has-video");
  if (unmuteBtn) unmuteBtn.style.display = "none";
  if (diag) diag.textContent = "";
  const pipBox = document.getElementById("floatingPip");
  const pipVid = document.getElementById("pipVideo");
  const pipImg = document.getElementById("pipRelayImg");
  if (pipBox) pipBox.style.display = "none";
  if (pipVid) pipVid.srcObject = null;
  if (pipImg) { pipImg.style.display = "none"; pipImg.removeAttribute("src"); }
  const igbEnd = document.getElementById("inGameCallBanner");
  if (igbEnd) igbEnd.classList.remove("active");
  document.getElementById("callOverlay").classList.remove("open");
  document.getElementById("miniCallBar").classList.remove("active");
  state.callTargetId = null;
  state.callTargetName = "";
  state.isMuted = false;
  state.isCamOff = false;
  refreshGameSideCallDock();
}

window.addEventListener("beforeunload", () => { try { if (state.callTargetId) endCall(true); } catch (_) {} });
window.addEventListener("pagehide", () => { try { if (state.callTargetId) endCall(true); } catch (_) {} });

// ---------------- WEBSOCKET CONNECTION ----------------
function connectWS() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws`);
  state.ws = ws;

  ws.onopen = () => {
    document.getElementById("networkStatus").textContent = "🟢 Çevrimiçi";
    ws.send(JSON.stringify({
      type: "join",
      name: state.myName,
      phone: state.myPhone,
      photo: state.myPhoto || "",
      pin: state.pendingPin || "",
      newPin: state.pendingNewPin || "",
      authToken: state.myAuthToken || "",
      knownFriends: getSavedApprovedFriends()
    }));
  };

  ws.onmessage = async (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch (_) { return; }
    try {

    if (msg.type === "auth-error") {
      state.myAuthToken = "";
      state.pendingPin = "";
      state.pendingNewPin = "";
      localStorage.removeItem("oc_auth_token");
      localStorage.removeItem("oc_logged_in");
      const pinEl = document.getElementById("loginPin");
      if (pinEl) { pinEl.value = ""; setTimeout(() => pinEl.focus(), 120); }
      const hintEl = document.getElementById("loginPinHint");
      if (hintEl) hintEl.textContent = msg.message || "🔒 Hatalı şifre! Lütfen doğru şifreni gir.";
      openModal("loginModal");
      showCenterAlert("🔒", "Şifre Doğrulaması Gerekli", msg.message || "Bu numara şifreyle korunuyor. Lütfen doğru kişisel şifreni (PIN) gir.");
      return;
    }

    if (msg.type === "joined") {
      state.myId = msg.myId;
      state.pendingPin = "";
      state.pendingNewPin = "";
      if (msg.authToken) {
        state.myAuthToken = msg.authToken;
        localStorage.setItem("oc_auth_token", msg.authToken);
      }
      localStorage.setItem("oc_logged_in", "1");
      state.friends = new Set(msg.friends || []);
      if (state.friends.size > 0) saveApprovedFriendsCache();
      state.incomingRequests = msg.incomingRequests || [];
      state.outgoingRequests = msg.outgoingRequests || [];
      state.messages = msg.history || [];
      try {
        if (window.AndroidAudio && typeof window.AndroidAudio.registerBackgroundPhone === "function") {
          window.AndroidAudio.registerBackgroundPhone(state.myId, msg.name || state.myName);
        }
      } catch (_) {}
      renderFriendRequests();
      renderContacts();
      renderMessages();
      syncContactsDirectory();
      syncKnownContactsToAndroid();
    } else if (msg.type === "friend-request-incoming") {
      const req = msg.request;
      if (req && req.fromId) {
        state.incomingRequests = state.incomingRequests.filter(x => x.fromId !== req.fromId);
        state.incomingRequests.unshift(req);
        renderFriendRequests();
        renderContacts();
        renderMessages();
        if (typeof playGameSound === "function") playGameSound("turn");
        showRichToast("🤝 Yeni Bağlantı İsteği", `${req.fromName || req.fromPhone} seni kişi listesine eklemek istiyor — üstten Onayla veya Reddet!`);
        if (document.hidden) {
          sendSystemNotification("🤝 Yeni Bağlantı İsteği", `${req.fromName || req.fromPhone} seni eklemek istiyor.`);
        }
      }
    } else if (msg.type === "friend-request-sent") {
      if (msg.toId) {
        state.outgoingRequests = state.outgoingRequests.filter(x => x.toId !== msg.toId);
        state.outgoingRequests.unshift({ toId: msg.toId, toPhone: msg.toPhone, toName: msg.toName, ts: Date.now() });
        renderFriendRequests();
        renderContacts();
        renderMessages();
        if (msg.registered) {
          showCenterAlert("📨", "Bağlantı İsteği Gönderildi", `${msg.toName || msg.toPhone} isteğini onayladığında otomatik olarak listene eklenecek!`);
        } else {
          showCenterAlert("📨", "İstek Kaydedildi", `${msg.toPhone} henüz ERN Sosyal Bağ'ı kurmamış. Kurup onayladığında otomatik listene eklenecek!`);
        }
      }
    } else if (msg.type === "friend-accepted") {
      const p = msg.peer;
      if (p && p.phone) {
        const norm = normalizePhone(p.phone);
        state.incomingRequests = state.incomingRequests.filter(x => x.fromId !== norm);
        state.outgoingRequests = state.outgoingRequests.filter(x => x.toId !== norm);
        const added = ensureApprovedContact(p);
        renderFriendRequests();
        renderContacts();
        renderChatHeader();
        renderMessages();
        if (typeof playGameSound === "function") playGameSound("turn");
        showRichToast("✅ Bağlantı Onaylandı!", `${(added && added.name) || p.name} artık listende — mesajlaşıp arayabilirsin!`);
      }
    } else if (msg.type === "friend-rejected") {
      if (msg.fromId) {
        state.outgoingRequests = state.outgoingRequests.filter(x => x.toId !== msg.fromId);
        renderFriendRequests();
        renderContacts();
        renderMessages();
        showCenterAlert("✖️", "Bağlantı İsteği Reddedildi", `${msg.fromName || formatPhone(msg.fromId)} bağlantı isteğini onaylamadı.`);
      }
    } else if (msg.type === "friend-requests-sync") {
      if (msg.incomingRequests) state.incomingRequests = msg.incomingRequests;
      if (msg.outgoingRequests) state.outgoingRequests = msg.outgoingRequests;
      renderFriendRequests();
      renderContacts();
      renderMessages();
    } else if (msg.type === "friends-sync") {
      state.friends = new Set(msg.friends || []);
      if (state.friends.size > 0) saveApprovedFriendsCache();
      renderContacts();
      renderMessages();
    } else if (msg.type === "friend-removed") {
      if (msg.fromId) {
        const rmNorm = normalizePhone(msg.fromId);
        state.friends.delete(rmNorm);
        saveApprovedFriendsCache();
        state.contacts = state.contacts.filter(c => normalizePhone(c.phone) !== rmNorm && c.id !== rmNorm);
        saveLocal();
        if (state.activeContactId === rmNorm) state.activeContactId = null;
        renderContacts();
        renderChatHeader();
        renderMessages();
      }
    } else if (msg.type === "invite-cancelled") {
      const fromNorm = normalizePhone(msg.fromId);
      const matchesGame = typeof gameState !== "undefined" && gameState.pendingInvite && normalizePhone(gameState.pendingInvite.fromId) === fromNorm;
      const matchesRoom = typeof partyState !== "undefined" && partyState.pendingRoomInvite && normalizePhone(partyState.pendingRoomInvite.fromId) === fromNorm;
      const matchesConf = typeof confState !== "undefined" && confState.pendingInvite && normalizePhone(confState.pendingInvite.fromId) === fromNorm;
      if (matchesGame || matchesRoom || matchesConf) {
        clearAllPendingInvites(true);
        showRichToast("✖️ Davet İptal Edildi", `${msg.fromName || "Karşı taraf"} daveti iptal etti.`);
      }
    } else if (msg.type === "friend-error") {
      showCenterAlert("🔒", "Bağlantı Onayı Gerekli", msg.message || "Önce karşı tarafın bağlantı isteğini onaylaması gerekiyor.");
    } else if (msg.type === "presence") {
      const prevInstalled = new Set(Object.keys(state.registeredUsers));
      state.onlinePhones = new Set(msg.onlinePhones || []);
      if (msg.registeredUsers) {
        state.registeredUsers = msg.registeredUsers;
        // Çevrimdışıyken onaylanmış yeni arkadaş varsa kişi listesine otomatik ekle!
        for (const fNorm of state.friends) {
          if (fNorm !== state.myId && !state.contacts.some(c => normalizePhone(c.phone) === fNorm || c.id === fNorm)) {
            const u = state.registeredUsers[fNorm];
            if (u) ensureApprovedContact({ phone: fNorm, displayPhone: u.displayPhone, name: u.name, photo: u.photo });
          }
        }
        // Notify if someone in our contact list just installed/joined OnlineCell!
        for (const c of state.contacts) {
          const norm = normalizePhone(c.phone);
          if (norm && norm !== state.myId && !prevInstalled.has(norm) && state.registeredUsers[norm]) {
            showRichToast("🎉 ERN Sosyal Bağ'a Katıldı!", `${c.name} artık ERN Sosyal Bağ kullanıyor!`);
          }
        }
      }
      renderContacts();
      renderChatHeader();
      if (typeof populateOpponentSelect === "function" && document.getElementById("gameModal").classList.contains("open") && !gameState.current) {
        populateOpponentSelect();
      }
    } else if (msg.type === "chat") {
      const m = msg.message;
      if (m.fromId) state.photoSendingPeers[m.fromId] = false;
      const optIdx = m.id ? state.messages.findIndex(x => x.id === m.id) : -1;
      if (optIdx !== -1) {
        const oldUrl = state.messages[optIdx].media;
        if (oldUrl && String(oldUrl).startsWith("blob:")) {
          try { URL.revokeObjectURL(oldUrl); } catch (_) {}
        }
        state.messages[optIdx] = m;
      } else {
        state.messages.push(m);
      }
      // If a message arrives from someone not yet in our saved contacts, auto-add them!
      if (m.fromId && m.fromId !== state.myId) {
        const exists = state.contacts.some(c => normalizePhone(c.phone) === m.fromId || c.id === m.fromId);
        if (!exists) {
          state.contacts.unshift({
            id: m.fromId,
            name: m.fromName || m.fromPhone || m.fromId,
            phone: m.fromPhone || formatPhone(m.fromId),
            circle: "",
            shape: "rounded",
            pinned: false,
            color: "#0284c7",
            online: true
          });
          saveLocal();
          renderContacts();
        }
      }
      renderChatHeader();
      renderMessages();
      if (m.fromId !== state.myId) {
        const curActive = getActiveContact();
        const isViewingThisChat = !!(curActive && (curActive.normPhone === m.fromId || curActive.id === m.fromId) && document.body.classList.contains("chat-open"));
        if (isViewingThisChat) {
          if (state.ws && state.ws.readyState === WebSocket.OPEN) {
            state.ws.send(JSON.stringify({ type: "chat-read", toId: m.fromId }));
          }
        } else {
          state.unreadCounts[m.fromId] = (state.unreadCounts[m.fromId] || 0) + 1;
          localStorage.setItem("oc_unread", JSON.stringify(state.unreadCounts));
          const previewImg = m.kind === "image" ? m.media : null;
          const prefix = m.kind === "image" ? "📷 " : m.kind === "broadcast" ? "📢 " : "💬 ";
          showRichToast(`${prefix}${m.fromName}`, m.text || (m.kind === "image" ? "Fotoğraf gönderdi" : "Yeni mesaj"), previewImg);
        }
        renderContacts();
        if (document.hidden) {
          const prefix = m.kind === "image" ? "📷 " : m.kind === "broadcast" ? "📢 " : "💬 ";
          sendSystemNotification(`${prefix}${m.fromName}`, m.text || (m.kind === "image" ? "Fotoğraf gönderdi" : "Yeni mesaj"));
        }
      } else {
        renderContacts();
      }
    } else if (msg.type === "photo-sending") {
      if (msg.fromId) {
        state.photoSendingPeers[msg.fromId] = !!msg.active;
        renderChatHeader();
        renderMessages();
        if (msg.active) {
          clearTimeout(state._photoSendTimers && state._photoSendTimers[msg.fromId]);
          state._photoSendTimers = state._photoSendTimers || {};
          state._photoSendTimers[msg.fromId] = setTimeout(() => {
            state.photoSendingPeers[msg.fromId] = false;
            renderChatHeader();
            renderMessages();
          }, 12000);
        }
      }
    } else if (msg.type === "delete-message") {
      if (msg.id) {
        state.messages = state.messages.filter(m => m.id !== msg.id);
        renderMessages();
      }
    } else if (msg.type === "typing") {
      if (msg.fromId) {
        state.typingPeers[msg.fromId] = !!msg.isTyping;
        renderChatHeader();
      }
    } else if (msg.type === "chat-read") {
      if (msg.fromId) {
        state.readPeers.add(msg.fromId);
        renderMessages();
      }
    } else if (msg.type === "webrtc-offer") {
      handleIncomingOffer(msg);
    } else if (msg.type === "webrtc-renegotiate") {
      if (state.pc && msg.sdp) {
        try {
          await state.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await flushPendingIce();
          const ans = await state.pc.createAnswer();
          await state.pc.setLocalDescription(ans);
          state.ws.send(JSON.stringify({ type: "webrtc-answer", toId: msg.fromId, sdp: ans }));
          showRichToast("📹 Görüntülü Konuşma", `${msg.fromName || "Karşı taraf"} kamerasını açtı!`);
        } catch (_) {}
      }
    } else if (msg.type === "webrtc-answer") {
      stopDialTone();
      if (state.pc) {
        try {
          await state.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          await flushPendingIce();
          scheduleWsAudioFallback();
        } catch (_) {}
      }
    } else if (msg.type === "ws-audio") {
      handleIncomingWsAudio(msg);
    } else if (msg.type === "ws-video") {
      handleIncomingWsVideo(msg);
    } else if (msg.type === "webrtc-ice") {
      if (msg.candidate) {
        if (state.pc && state.pc.remoteDescription) {
          try { await state.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch (_) {}
        } else {
          state.pendingIceCandidates.push(msg.candidate);
        }
      }
    } else if (msg.type === "call-end") {
      showRichToast("Arama Sonlandı", "Karşı taraf aramayı kapattı.");
      endCall(false);
    } else if (msg.type === "call-reject") {
      endCall(false);
      showCenterAlert("📵", "Arama Reddedildi", `${msg.fromName || "Karşı taraf"} aramanı reddetti (şu an müsait değil).`);
    } else if (msg.type === "call-busy") {
      endCall(false);
      if (typeof playGameSound === "function") playGameSound("lose");
      showCenterAlert("📞", "Hat Meşgul", msg.message || `${msg.fromName || "Aradığın kişi"} şu an başka bir görüşmede (Meşgul).`);
    } else if (msg.type === "call-missed-while-busy") {
      const cNorm = normalizePhone(msg.fromId);
      const known = getAllContacts().find(x => x.normPhone === cNorm || x.id === cNorm);
      const who = known ? known.name : `Bilinmeyen No (${formatPhone(msg.fromId)})`;
      showRichToast("📞 Görüşmedeyken Aradı", `${who} seni ${msg.withVideo ? "görüntülü" : "sesli"} aramaya çalıştı (meşgul göründün).`);
    } else if (msg.type === "call-error") {
      showRichToast("Bağlanılamadı", msg.message);
      endCall(false);
    } else if (typeof handleConferenceWSMessage === "function" && msg.type && msg.type.startsWith("conf-")) {
      await handleConferenceWSMessage(msg);
    } else if (
      typeof handleGameWSMessage === "function" &&
      (msg.type.startsWith("game-") || msg.type.startsWith("isim-sehir-") ||
       msg.type.startsWith("uno-") || msg.type.startsWith("dixit-") ||
       msg.type.startsWith("vk-") || msg.type.startsWith("room-invite"))
    ) {
      handleGameWSMessage(msg);
    }
    } catch (wsErr) {
      console.error("[WS MSG]", msg && msg.type, wsErr);
    }
  };

  ws.onclose = () => {
    document.getElementById("networkStatus").textContent = "🔄 Yeniden bağlanıyor...";
    // Arka plandayken pili yememek için bağlantıyı kademeli yavaşlat; öne gelince anında bağlan!
    state.wsRetryMs = Math.min(20000, Math.round((state.wsRetryMs || 2500) * 1.6));
    clearTimeout(state.wsRetryTimer);
    const delay = document.hidden ? Math.max(12000, state.wsRetryMs) : state.wsRetryMs;
    state.wsRetryTimer = setTimeout(() => {
      if (!document.hidden || !window.AndroidAudio) connectWS();
    }, delay);
  };
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    state.wsRetryMs = 2500;
    if (state.myId && (!state.ws || state.ws.readyState > 1)) {
      clearTimeout(state.wsRetryTimer);
      connectWS();
    }
  }
});

// ---------------- MODALS & LOGIN ----------------
function openModal(id) { document.getElementById(id).classList.add("open"); }
function closeModal(id) { document.getElementById(id).classList.remove("open"); }

function renderMyProfilePreview() {
  const box = document.getElementById("myProfilePreview");
  if (!box) return;
  if (state.myPhoto) {
    box.innerHTML = `<img src="${state.myPhoto}" alt="Profil" style="width:100%;height:100%;object-fit:cover;" />`;
  } else {
    box.textContent = "👤";
  }
}

function handleMyProfilePhotoChange(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const size = 240;
      const canvas = document.createElement("canvas");
      canvas.width = size; canvas.height = size;
      const ctx = canvas.getContext("2d");
      const minSide = Math.min(img.width, img.height);
      const sx = (img.width - minSide) / 2;
      const sy = (img.height - minSide) / 2;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      state.myPhoto = canvas.toDataURL("image/jpeg", 0.82);
      localStorage.setItem("oc_my_photo", state.myPhoto);
      renderMyProfilePreview();
      showRichToast("📷 Profil Fotoğrafı Hazır", "Kaydet'e basınca aradığın herkes bu fotoğrafı görecek!");
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function clearMyProfilePhoto() {
  state.myPhoto = "";
  localStorage.removeItem("oc_my_photo");
  const inp = document.getElementById("loginPhotoInput");
  if (inp) inp.value = "";
  renderMyProfilePreview();
}

async function testSystemPermissions() {
  const statusEl = document.getElementById("permStatusBox");
  if (!statusEl) return;
  statusEl.style.display = "block";
  statusEl.innerHTML = "🔍 İzinler kontrol ediliyor...";
  let micOk = false, camOk = false, notifText = "Kapalı";
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    micOk = true;
    s.getTracks().forEach(t => t.stop());
  } catch (_) {}
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: true });
    camOk = true;
    s.getTracks().forEach(t => t.stop());
  } catch (_) {}
  try {
    if ("Notification" in window) {
      if (Notification.permission === "default") await Notification.requestPermission();
      notifText = Notification.permission === "granted" ? "🟢 Açık" : "🔴 Kapalı";
    } else {
      notifText = "Desteklenmiyor";
    }
  } catch (_) {}
  let androidExtra = "";
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.getInstantCallPermStatus === "function") {
      const [ov, fsi, bat] = String(window.AndroidAudio.getInstantCallPermStatus()).split(",");
      androidExtra = `<br/>📱 Üstte / Tam Ekran Açma: <strong>${ov === "1" && fsi === "1" ? "🟢 Aktif" : "🟡 İzin Gerekli"}</strong><br/>🔋 Arka Plan Sessiz Dinleme: <strong>${bat === "1" ? "🟢 Aktif" : "🟡 Pil İzni Gerekli"}</strong>`;
    }
  } catch (_) {}
  statusEl.innerHTML = `🎤 Mikrofon: <strong>${micOk ? "🟢 Açık" : "🔴 Yok / İzin Yok"}</strong><br/>📷 Kamera: <strong>${camOk ? "🟢 Açık" : "⚪ Yok / İzin Yok"}</strong><br/>🔔 Bildirimler: <strong>${notifText}</strong>${androidExtra}`;
}

function requestInstantCallPermissions() {
  if (window.AndroidAudio && typeof window.AndroidAudio.openInstantCallPermissions === "function") {
    window.AndroidAudio.openInstantCallPermissions();
    showRichToast("📱 Anında Arama İzni", "Açılan ekranda ERN Sosyal Bağ iznini aç — sonra her arama anında tam ekran açılır!");
  } else {
    showRichToast("📱 Android Uygulama Özelliği", "Bu ayar telefonundaki ERN Sosyal Bağ Android uygulamasında aktif olur.");
  }
}

let loginPhoneCheckTimer = null;
function checkLoginPhoneHint() {
  clearTimeout(loginPhoneCheckTimer);
  const _lph = document.getElementById("loginPhone");
  const raw = (_lph && _lph.value) || "";
  const norm = normalizePhone(raw);
  const hint = document.getElementById("loginPinHint");
  if (!hint) return;
  if (!norm || norm.length < 7) {
    hint.textContent = "İlk girişte şifreni belirlersin — başkası numaranla giremez, sende bir daha sormaz.";
    return;
  }
  loginPhoneCheckTimer = setTimeout(async () => {
    try {
      const r = await fetch(`/api/check-phone?phone=${encodeURIComponent(norm)}`);
      const d = await r.json();
      if (d.hasPin) {
        hint.textContent = "🔒 Bu numara şifreyle korunuyor — kayıtlı kişisel şifreni (PIN) gir.";
      } else {
        hint.textContent = "🆕 Yeni numara — kendine en az 4 haneli kişisel şifre (PIN) belirle.";
      }
    } catch (_) {}
  }, 220);
}

function openLoginSettings() {
  const titleEl = document.getElementById("loginModalTitle");
  const descEl = document.getElementById("loginModalDesc");
  const closeBtn = document.getElementById("loginModalCloseBtn");
  const subBtn = document.getElementById("loginSubmitBtn");
  if (titleEl) titleEl.textContent = "⚙️ Profil ve Ayarlar";
  if (descEl) descEl.textContent = "Buradan fotoğrafını, adını, numaranı, kişisel şifreni ve zil sesini değiştirebilirsin.";
  if (closeBtn) closeBtn.style.display = "inline-flex";
  if (subBtn) subBtn.textContent = "✓ Bilgileri Kaydet";
  document.getElementById("loginName").value = state.myName || "";
  document.getElementById("loginPhone").value = state.myPhone || "";
  const pinEl = document.getElementById("loginPin");
  const hintEl = document.getElementById("loginPinHint");
  if (pinEl) pinEl.value = "";
  if (hintEl) hintEl.textContent = "Şifreni değiştirmek istemiyorsan boş bırakabilirsin (değiştirmek için yeni 4+ haneli şifre yaz).";
  const drSel = document.getElementById("defaultRingtoneSelect");
  if (drSel) drSel.value = getDefaultRingtone();
  renderMyProfilePreview();
  openModal("loginModal");
}

function completeLogin(skipSaveFlag) {
  stopPreviewRingtone();
  const name = document.getElementById("loginName").value.trim() || "Misafir";
  const rawPhone = document.getElementById("loginPhone").value.trim();
  const norm = normalizePhone(rawPhone);
  const _lpin = document.getElementById("loginPin");
  const typedPin = ((_lpin && _lpin.value) || "").trim();
  if (!norm || norm.length < 7) {
    showRichToast("Numara Gerekli", "Lütfen geçerli bir telefon numarası gir (örn: 0532 123 45 67).");
    return;
  }
  const prevId = state.myId;
  const isSameAuthedUser = !!(prevId && prevId === norm && state.myAuthToken);
  if (!skipSaveFlag && !isSameAuthedUser && typedPin.length < 4) {
    showRichToast("🔒 Şifre (PIN) Gerekli", "Hesabını korumak için en az 4 haneli kişisel şifreni gir veya belirle.");
    const _lpinF = document.getElementById("loginPin");
    if (_lpinF) _lpinF.focus();
    return;
  }
  if (typedPin && typedPin.length < 4) {
    showRichToast("🔒 Şifre Çok Kısa", "Yeni şifre en az 4 karakter olmalı.");
    return;
  }
  const drSel = document.getElementById("defaultRingtoneSelect");
  if (drSel && drSel.value) {
    localStorage.setItem("oc_ringtone", drSel.value);
  }
  if (prevId && prevId !== norm) {
    state.myAuthToken = "";
    localStorage.removeItem("oc_auth_token");
  }
  state.pendingPin = isSameAuthedUser ? "" : typedPin;
  state.pendingNewPin = isSameAuthedUser ? typedPin : "";
  state.myName = name;
  state.myPhone = formatPhone(rawPhone);
  state.myId = norm;
  if (!skipSaveFlag) {
    localStorage.setItem("oc_name", state.myName);
    localStorage.setItem("oc_phone", state.myPhone);
  }
  closeModal("loginModal");
  document.getElementById("networkStatus").textContent = "🟢 Çevrimiçi";
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    if (prevId && prevId === norm) {
      state.ws.send(JSON.stringify({
        type: "join",
        name: state.myName,
        phone: state.myPhone,
        photo: state.myPhoto || "",
        pin: state.pendingPin || "",
        newPin: state.pendingNewPin || "",
        authToken: state.myAuthToken || "",
        knownFriends: getSavedApprovedFriends()
      }));
    } else {
      state.ws.close();
    }
  } else {
    connectWS();
  }
}

function openSecondTab() {
  const url = `${location.origin}/?autoName=TestArkadas&autoPhone=05329998877`;
  window.open(url, "_blank");
}

// ---------------- INIT ----------------
(async function init() {
  applyTheme(localStorage.getItem("oc_theme") || "ocean", true);
  try {
    const savedCustom = JSON.parse(localStorage.getItem("oc_custom_style") || "null");
    if (savedCustom) applyCustomStyle(savedCustom);
  } catch (_) {}
  renderCircleTabs();
  renderContacts();
  populateRingtoneSelects();
  if (state.contacts.length) {
    state.activeContactId = state.contacts[0].id;
    renderChatHeader();
  }

  try {
    const res = await fetch("/api/info");
    if (res.ok) state.serverInfo = await res.json();
  } catch (_) {}

  const params = new URLSearchParams(location.search);
  const autoName = params.get("autoName");
  const autoPhone = params.get("autoPhone");
  if (autoName && autoPhone) {
    document.getElementById("loginName").value = autoName;
    document.getElementById("loginPhone").value = formatPhone(autoPhone);
    completeLogin(true);
  } else if (localStorage.getItem("oc_logged_in") === "1" && localStorage.getItem("oc_name") && localStorage.getItem("oc_phone")) {
    document.getElementById("loginName").value = state.myName;
    document.getElementById("loginPhone").value = state.myPhone;
    connectWS();
  } else {
    document.getElementById("loginName").value = localStorage.getItem("oc_name") || "";
    document.getElementById("loginPhone").value = localStorage.getItem("oc_phone") || "";
    openModal("loginModal");
  }
})();

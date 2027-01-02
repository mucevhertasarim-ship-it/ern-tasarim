// ERN Sosyal Bağ — Çoklu Sesli & Görüntülü Konferans Modülü (Mesh WebRTC)

const confState = {
  active: false,
  roomCode: "TOPLANTI-1",
  withVideo: false,
  localStream: null,
  pcs: {},           // peerId -> RTCPeerConnection
  remoteStreams: {}, // peerId -> MediaStream
  peerMeta: {},      // peerId -> { name, photo }
  iceQueues: {},     // peerId -> [candidate]
  isMuted: false,
  isCamOff: false,
  isSpeakerOn: true,
  facingMode: "user",
  selectedInvites: new Set(),
  pendingInvitees: new Set(),
  pendingInvite: null,
  hadOtherPeer: false
};

// ---------------- SETUP & FRIEND PICKER ----------------
function openConferenceSetup() {
  confState.selectedInvites = new Set();
  const codeEl = document.getElementById("confRoomCodeIn");
  if (codeEl && !codeEl.value.trim()) codeEl.value = confState.roomCode || "TOPLANTI-1";
  renderConfInviteList();
  openModal("confSetupModal");
}

function renderConfInviteList() {
  const listEl = document.getElementById("confInviteList");
  if (!listEl) return;
  const peers = typeof getOnlineOpponents === "function" ? getOnlineOpponents() : [];
  if (!peers.length) {
    listEl.innerHTML = `<div style="padding:12px;text-align:center;font-size:12.5px;color:var(--muted);">Şu an çevrimiçi arkadaş görünmüyor — yine de odayı açıp oda kodunu paylaşabilirsin.</div>`;
    return;
  }
  listEl.innerHTML = peers.map(p => {
    const picked = confState.selectedInvites.has(p.phone);
    return `
      <div class="broadcast-row" onclick="toggleConfInvitePick('${escapeHtml(p.phone)}')" style="cursor:pointer;${picked ? "background:rgba(34,197,94,0.14);border-color:var(--primary);" : ""}">
        <div style="display:flex;align-items:center;gap:9px;min-width:0;flex:1;">
          <span style="width:20px;height:20px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:11px;font-weight:800;flex-shrink:0;${picked ? "background:var(--primary);color:#fff;" : "border:2px solid var(--border);"}">${picked ? "✓" : ""}</span>
          <span style="font-weight:700;font-size:13px;">🟢 ${escapeHtml(p.name)}</span>
        </div>
        <span class="contact-badge">${picked ? "Seçildi" : escapeHtml(formatPhone(p.phone))}</span>
      </div>
    `;
  }).join("");
}

function toggleConfInvitePick(phone) {
  if (confState.selectedInvites.has(phone)) confState.selectedInvites.delete(phone);
  else confState.selectedInvites.add(phone);
  renderConfInviteList();
}

async function startConference(withVideo) {
  if (typeof clearAllPendingInvites === "function") clearAllPendingInvites(true);
  const _crc = document.getElementById("confRoomCodeIn");
  const code = ((_crc && _crc.value) || "TOPLANTI-1").trim().toUpperCase() || "TOPLANTI-1";
  const targets = Array.from(confState.selectedInvites);
  closeModal("confSetupModal");
  const alreadyInRoom = confState.active && confState.roomCode === code;
  if (!alreadyInRoom) {
    await joinConferenceRoom(code, !!withVideo);
  }
  const sendVid = alreadyInRoom ? confState.withVideo : !!withVideo;
  if (targets.length && state.ws && state.ws.readyState === WebSocket.OPEN) {
    targets.forEach(t => confState.pendingInvitees.add(normalizePhone(t)));
    state.ws.send(JSON.stringify({
      type: "conf-invite",
      roomCode: code,
      withVideo: sendVid,
      targets
    }));
    showRichToast("📨 Konferans Daveti Gönderildi", `${targets.length} arkadaşa davet gitti!`);
  }
}

function openConfInviteMidCall() {
  confState.selectedInvites = new Set();
  const codeEl = document.getElementById("confRoomCodeIn");
  if (codeEl) codeEl.value = confState.roomCode;
  renderConfInviteList();
  openModal("confSetupModal");
}

// ---------------- JOIN & MEDIA ----------------
async function joinConferenceRoom(roomCode, withVideo) {
  if (typeof endCall === "function" && (state.callTargetId || state.pendingOffer)) {
    endCall(true);
  }
  if (confState.active) leaveConference(true);

  confState.active = true;
  confState.roomCode = (roomCode || "TOPLANTI-1").trim().toUpperCase();
  confState.withVideo = !!withVideo;
  confState.isMuted = false;
  confState.isCamOff = !withVideo;
  confState.isSpeakerOn = true;
  confState.pcs = {};
  confState.remoteStreams = {};
  confState.peerMeta = {};
  confState.iceQueues = {};
  confState.pendingInvitees = new Set();
  confState.hadOtherPeer = false;

  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.setCallMode === "function") {
      window.AndroidAudio.setCallMode(true, true);
    }
  } catch (_) {}

  document.getElementById("confTitle").textContent = (withVideo ? "📹 Görüntülü Konferans" : "🎙️ Sesli Konferans") + " • " + confState.roomCode;
  document.getElementById("confOverlay").classList.add("open");
  updateConfControls();

  confState.localStream = await acquireLocalMedia(!!withVideo);
  renderConfGrid();

  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({
      type: "conf-join",
      roomCode: confState.roomCode,
      withVideo: confState.withVideo
    }));
  }
}

function createConfPC(peerId) {
  if (confState.pcs[peerId]) {
    try { confState.pcs[peerId].close(); } catch (_) {}
  }
  const pc = new RTCPeerConnection(ICE_CONFIG);
  confState.pcs[peerId] = pc;
  confState.remoteStreams[peerId] = new MediaStream();
  confState.iceQueues[peerId] = confState.iceQueues[peerId] || [];

  if (confState.localStream) {
    confState.localStream.getTracks().forEach(t => pc.addTrack(t, confState.localStream));
  }

  pc.onicecandidate = (e) => {
    if (e.candidate && state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({
        type: "conf-ice",
        roomCode: confState.roomCode,
        toId: peerId,
        candidate: e.candidate
      }));
    }
  };

  pc.ontrack = (e) => {
    const rStream = confState.remoteStreams[peerId];
    if (e.streams && e.streams[0]) {
      e.streams[0].getTracks().forEach(t => {
        if (!rStream.getTracks().some(x => x.id === t.id)) rStream.addTrack(t);
      });
    } else if (e.track) {
      if (!rStream.getTracks().some(x => x.id === e.track.id)) rStream.addTrack(e.track);
    }
    attachConfPeerMedia(peerId);
  };

  return pc;
}

async function flushConfIce(peerId) {
  const pc = confState.pcs[peerId];
  if (!pc || !pc.remoteDescription) return;
  const q = (confState.iceQueues[peerId] || []).splice(0);
  for (const c of q) {
    try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch (_) {}
  }
}

async function initiateConfOffer(peerId) {
  const pc = createConfPC(peerId);
  const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
  await pc.setLocalDescription(offer);
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({
      type: "conf-offer",
      roomCode: confState.roomCode,
      toId: peerId,
      sdp: offer
    }));
  }
}

// ---------------- RENDER PARTICIPANT GRID ----------------
function renderConfGrid() {
  const grid = document.getElementById("confGrid");
  const sub = document.getElementById("confSubtitle");
  if (!grid) return;

  const peerIds = Object.keys(confState.peerMeta);
  const total = peerIds.length + 1;
  if (sub) sub.textContent = `🟢 ${total} kişi konferansta • ${confState.isSpeakerOn ? "🔊 Hoparlör" : "🔈 Ahize"}`;

  const myHasVid = !!(confState.localStream && confState.localStream.getVideoTracks().some(t => t.enabled));
  let html = `
    <div class="conf-tile">
      <video id="confLocalVid" autoplay playsinline muted poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" style="opacity:${myHasVid ? 1 : 0};"></video>
      ${myHasVid ? "" : `<div class="conf-avatar">${state.myPhoto ? `<img src="${state.myPhoto}" />` : escapeHtml(getInitials(state.myName))}</div>`}
      <div class="conf-name">${escapeHtml(state.myName)} (Sen) ${confState.isMuted ? "🔇" : "🎤"}</div>
    </div>
  `;

  for (const pid of peerIds) {
    const meta = confState.peerMeta[pid] || { name: pid, photo: "" };
    const rStream = confState.remoteStreams[pid];
    const hasVid = !!(rStream && rStream.getVideoTracks().some(t => t.readyState === "live"));
    const safeId = pid.replace(/[^a-zA-Z0-9_-]/g, "_");
    html += `
      <div class="conf-tile">
        <video id="confVid_${safeId}" autoplay playsinline poster="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" style="opacity:${hasVid ? 1 : 0};"></video>
        ${hasVid ? "" : `<div class="conf-avatar">${meta.photo ? `<img src="${meta.photo}" />` : escapeHtml(getInitials(meta.name))}</div>`}
        <div class="conf-name">🟢 ${escapeHtml(meta.name)}</div>
      </div>
    `;
  }
  grid.innerHTML = html;

  const lv = document.getElementById("confLocalVid");
  if (lv && confState.localStream) {
    lv.srcObject = confState.localStream;
    lv.play().catch(() => {});
  }
  for (const pid of peerIds) attachConfPeerMedia(pid);
}

function attachConfPeerMedia(peerId) {
  const safeId = peerId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const vid = document.getElementById("confVid_" + safeId);
  const rStream = confState.remoteStreams[peerId];
  if (!vid || !rStream) return;
  const hasVid = rStream.getVideoTracks().some(t => t.readyState === "live");
  vid.srcObject = rStream;
  vid.muted = false;
  vid.volume = 1.0;
  vid.style.opacity = hasVid ? "1" : "0";
  vid.play().catch(() => {});
  const avatar = vid.parentElement && vid.parentElement.querySelector(".conf-avatar");
  if (avatar) avatar.style.display = hasVid ? "none" : "grid";
}

// ---------------- CONTROLS ----------------
function updateConfControls() {
  const m = document.getElementById("confMuteBtn");
  const s = document.getElementById("confSpkBtn");
  const c = document.getElementById("confCamBtn");
  const cw = document.getElementById("confCamWrap");
  const fw = document.getElementById("confFlipWrap");
  if (m) { m.textContent = confState.isMuted ? "🔇" : "🎤"; m.classList.toggle("call-btn-active", confState.isMuted); }
  if (s) { s.textContent = confState.isSpeakerOn ? "🔊" : "🔈"; s.classList.toggle("call-btn-active", confState.isSpeakerOn); }
  if (c) {
    const hasV = !!(confState.localStream && confState.localStream.getVideoTracks().some(t => t.enabled));
    c.textContent = hasV ? "📷" : "🚫";
    c.classList.toggle("call-btn-active", !hasV);
  }
  if (cw) cw.style.display = confState.withVideo ? "flex" : "none";
  if (fw) fw.style.display = confState.withVideo ? "flex" : "none";
}

async function switchConfCamera() {
  if (!confState.withVideo || !confState.localStream) return;
  const nextFacing = confState.facingMode === "user" ? "environment" : "user";
  try {
    const oldTrack = confState.localStream.getVideoTracks()[0];
    if (oldTrack) {
      oldTrack.stop();
      confState.localStream.removeTrack(oldTrack);
    }
    let ns;
    try {
      ns = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: nextFacing } }, audio: false });
    } catch (_) {
      ns = await navigator.mediaDevices.getUserMedia({ video: { facingMode: nextFacing }, audio: false });
    }
    const newTrack = ns.getVideoTracks()[0];
    if (!newTrack) return;
    confState.facingMode = nextFacing;
    confState.localStream.addTrack(newTrack);
    for (const pc of Object.values(confState.pcs)) {
      const sender = pc.getSenders().find(s => s.track && s.track.kind === "video");
      if (sender) await sender.replaceTrack(newTrack);
      else pc.addTrack(newTrack, confState.localStream);
    }
    renderConfGrid();
    showRichToast("🔄 Kamera Değiştirildi", nextFacing === "environment" ? "Arka kamera aktif." : "Ön kamera aktif.");
  } catch (_) {
    showRichToast("Kamera Çevrilemedi", "Bu cihazda ikinci kamera bulunamadı.");
  }
}

function toggleConfMute() {
  if (!confState.localStream) return;
  confState.isMuted = !confState.isMuted;
  confState.localStream.getAudioTracks().forEach(t => { t.enabled = !confState.isMuted; });
  updateConfControls();
  renderConfGrid();
}

function toggleConfSpeaker() {
  confState.isSpeakerOn = !confState.isSpeakerOn;
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.setSpeakerphone === "function") {
      window.AndroidAudio.setSpeakerphone(confState.isSpeakerOn);
    }
  } catch (_) {}
  updateConfControls();
  renderConfGrid();
}

function toggleConfCam() {
  if (!confState.localStream) return;
  const vt = confState.localStream.getVideoTracks();
  if (!vt.length) return;
  confState.isCamOff = !confState.isCamOff;
  vt.forEach(t => { t.enabled = !confState.isCamOff; });
  updateConfControls();
  renderConfGrid();
}

function leaveConference(silent = false) {
  if (!silent && confState.active && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "conf-leave", roomCode: confState.roomCode }));
  }
  Object.values(confState.pcs).forEach(pc => { try { pc.close(); } catch (_) {} });
  confState.pcs = {};
  confState.remoteStreams = {};
  confState.peerMeta = {};
  confState.iceQueues = {};
  confState.pendingInvitees = new Set();
  confState.hadOtherPeer = false;
  if (confState.localStream) {
    confState.localStream.getTracks().forEach(t => t.stop());
    confState.localStream = null;
  }
  confState.active = false;
  confState.pendingInvitees = new Set();
  confState.hadOtherPeer = false;
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.setCallMode === "function") {
      window.AndroidAudio.setCallMode(false, false);
    }
  } catch (_) {}
  const ov = document.getElementById("confOverlay");
  if (ov) ov.classList.remove("open");
}

window.addEventListener("beforeunload", () => { try { if (confState.active) leaveConference(false); } catch (_) {} });
window.addEventListener("pagehide", () => { try { if (confState.active) leaveConference(false); } catch (_) {} });

// ---------------- WEBSOCKET ROUTING ----------------
async function handleConferenceWSMessage(msg) {
  if (msg.type === "conf-invite") {
    if (typeof clearAllPendingInvites === "function") clearAllPendingInvites(false);
    confState.pendingInvite = msg;
    try {
      if (window.AndroidAudio && typeof window.AndroidAudio.shouldAutoAcceptCall === "function" && window.AndroidAudio.shouldAutoAcceptCall()) {
        acceptGameInvite();
        window.AndroidAudio.onCallScreenReady && window.AndroidAudio.onCallScreenReady();
        return true;
      }
      if (window.AndroidAudio && typeof window.AndroidAudio.onCallScreenReady === "function") {
        window.AndroidAudio.onCallScreenReady();
      }
    } catch (_) {}
    startRingtone(msg.fromId);
    const kindTxt = msg.withVideo ? "📹 Görüntülü Konferans" : "🎙️ Sesli Konferans";
    if (typeof setGameInviteAvatar === "function") setGameInviteAvatar(msg.fromId, msg.withVideo ? "📹" : "🎙️");
    document.getElementById("gameInviteTitle").textContent = `${kindTxt} Daveti!`;
    document.getElementById("gameInviteDesc").textContent = `${msg.fromName} seni "${msg.roomCode}" konferans odasına çağırıyor.`;
    document.getElementById("gameInviteBanner").classList.add("open");
    if (typeof armInviteAutoExpire === "function") armInviteAutoExpire();
    return true;
  }
  if (msg.type === "conf-peers" && confState.active && msg.roomCode === confState.roomCode) {
    for (const p of (msg.peers || [])) {
      if (p.id !== state.myId) {
        confState.peerMeta[p.id] = { name: p.name, photo: p.photo || "" };
        confState.hadOtherPeer = true;
      }
    }
    renderConfGrid();
    for (const p of (msg.peers || [])) {
      if (p.id !== state.myId) await initiateConfOffer(p.id);
    }
    return true;
  }
  if (msg.type === "conf-peer-joined" && confState.active && msg.roomCode === confState.roomCode) {
    if (msg.peer && msg.peer.id !== state.myId) {
      confState.pendingInvitees.delete(normalizePhone(msg.peer.id));
      confState.peerMeta[msg.peer.id] = { name: msg.peer.name, photo: msg.peer.photo || "" };
      confState.hadOtherPeer = true;
      renderConfGrid();
      showRichToast("👥 Konferansa Katıldı", `${msg.peer.name} odaya girdi.`);
    }
    return true;
  }
  if (msg.type === "conf-ended" && confState.active && (!msg.roomCode || msg.roomCode === confState.roomCode)) {
    leaveConference(true);
    if (typeof playGameSound === "function") playGameSound("lose");
    const rsn = msg.reason || "alone";
    let title = "Konferans Sonlandı";
    let body = `${msg.fromName || "Diğer katılımcılar"} ayrıldığı için konferans otomatik kapatıldı.`;
    let icon = "👥";
    if (rsn === "rejected") {
      icon = "✖️";
      title = "Konferans Daveti Reddedildi";
      body = `${msg.fromName || "Karşı taraf"} konferans davetini reddetti. Oda otomatik kapatıldı.`;
    } else if (rsn === "busy") {
      icon = "⏳";
      title = "Şu An Müsait Değil";
      body = `${msg.fromName || "Karşı taraf"} şu an müsait olmadığını belirtti. Oda otomatik kapatıldı.`;
    }
    if (typeof showCenterAlert === "function") {
      showCenterAlert(icon, title, body);
    } else {
      showRichToast(title, body);
    }
    return true;
  }
  if (msg.type === "conf-peer-left" && confState.active && msg.roomCode === confState.roomCode) {
    const pid = msg.peerId;
    if (confState.pcs[pid]) { try { confState.pcs[pid].close(); } catch (_) {} delete confState.pcs[pid]; }
    delete confState.remoteStreams[pid];
    delete confState.peerMeta[pid];
    if (Object.keys(confState.peerMeta).length === 0 && confState.hadOtherPeer) {
      leaveConference(false);
      if (typeof showCenterAlert === "function") {
        showCenterAlert("👥", "Konferans Sonlandı", `${msg.fromName || "Diğer katılımcılar"} ayrıldığı için konferans otomatik kapatıldı.`);
      }
      return true;
    }
    renderConfGrid();
    return true;
  }
  if (msg.type === "conf-offer" && confState.active && msg.roomCode === confState.roomCode) {
    const pid = msg.fromId;
    if (!confState.peerMeta[pid]) confState.peerMeta[pid] = { name: msg.fromName || pid, photo: msg.fromPhoto || "" };
    const pc = createConfPC(pid);
    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    await flushConfIce(pid);
    const ans = await pc.createAnswer({ offerToReceiveAudio: true, offerToReceiveVideo: true });
    await pc.setLocalDescription(ans);
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "conf-answer", roomCode: confState.roomCode, toId: pid, sdp: ans }));
    }
    renderConfGrid();
    return true;
  }
  if (msg.type === "conf-answer" && confState.active && msg.roomCode === confState.roomCode) {
    const pc = confState.pcs[msg.fromId];
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      await flushConfIce(msg.fromId);
    }
    return true;
  }
  if (msg.type === "conf-reject") {
    const busy = msg.reason === "busy";
    if (msg.fromId) confState.pendingInvitees.delete(normalizePhone(msg.fromId));
    if (confState.active && Object.keys(confState.peerMeta).length === 0 && confState.pendingInvitees.size === 0) {
      leaveConference(false);
      if (typeof playGameSound === "function") playGameSound("lose");
      if (typeof showCenterAlert === "function") {
        showCenterAlert(
          busy ? "⏳" : "✖️",
          busy ? "Şu An Müsait Değil" : "Konferans Daveti Reddedildi",
          busy
            ? `${msg.fromName || "Arkadaşın"} şu an konferansa katılamıyor. Oda otomatik kapatıldı.`
            : `${msg.fromName || "Arkadaşın"} konferans davetini reddetti. Oda otomatik kapatıldı.`
        );
      }
      return true;
    }
    showRichToast(
      busy ? "⏳ Şu An Müsait Değil" : "✕ Konferans Daveti Reddedildi",
      busy ? `${msg.fromName || "Arkadaşın"} şu an konferansa katılamıyor.` : `${msg.fromName || "Arkadaşın"} konferans davetini reddetti.`
    );
    return true;
  }
  if (msg.type === "conf-ice" && confState.active && msg.roomCode === confState.roomCode) {
    const pc = confState.pcs[msg.fromId];
    if (msg.candidate) {
      if (pc && pc.remoteDescription) {
        try { await pc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch (_) {}
      } else {
        confState.iceQueues[msg.fromId] = confState.iceQueues[msg.fromId] || [];
        confState.iceQueues[msg.fromId].push(msg.candidate);
      }
    }
    return true;
  }
  return false;
}

// Hook into shared invite accept/reject cleanly!
const _confOrigAccept = acceptGameInvite;
acceptGameInvite = function () {
  if (confState.pendingInvite) {
    stopRingtone();
    const inv = confState.pendingInvite;
    confState.pendingInvite = null;
    document.getElementById("gameInviteBanner").classList.remove("open");
    joinConferenceRoom(inv.roomCode, !!inv.withVideo);
    return;
  }
  return _confOrigAccept();
};

const _confOrigReject = rejectGameInvite;
rejectGameInvite = function (reason = "reject") {
  if (confState.pendingInvite) {
    stopRingtone();
    const inv = confState.pendingInvite;
    confState.pendingInvite = null;
    document.getElementById("gameInviteBanner").classList.remove("open");
    if (inv.fromId && state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "conf-reject", toId: inv.fromId, reason: reason || "reject", roomCode: inv.roomCode }));
    }
    return;
  }
  return _confOrigReject(reason);
};

// ERN Sosyal Bağ — Grup Oyunları (UNO, Dixit, Vampir Köylü + Toplu Oda Daveti)

GAME_TITLES.uno = "🃏🌈 UNO";
GAME_TITLES.dixit = "🎨✨ Dixit (Hayal Kartları)";
GAME_TITLES.vampir = "🧛🌙 Vampir Köylü";

const partyState = {
  unoRoom: "UNO-1",
  unoState: null,
  dixitRoom: "DIXIT-1",
  dixitState: null,
  dixitSelectedCard: null,
  vkRoom: "VAMPIR-1",
  vkState: null,
  inviteGame: null,
  inviteRoomCode: null,
  pendingRoomInvite: null
};

// Hook into launchGame, acceptGameInvite, rejectGameInvite, handleGameWSMessage cleanly!
const _origLaunchGame = launchGame;
launchGame = function (kind) {
  if (kind === "uno") { openUnoView(); return; }
  if (kind === "dixit") { openDixitView(); return; }
  if (kind === "vampir") { openVkView(); return; }
  return _origLaunchGame(kind);
};

const _origAcceptInvite = acceptGameInvite;
acceptGameInvite = function () {
  if (partyState.pendingRoomInvite) {
    if (typeof stopRingtone === "function") stopRingtone();
    const inv = partyState.pendingRoomInvite;
    partyState.pendingRoomInvite = null;
    document.getElementById("gameInviteBanner").classList.remove("open");
    openModal("gameModal");
    if (inv.game === "isimsehir") {
      gameState.isRoom = inv.roomCode;
      openIsimSehirView();
    } else if (inv.game === "uno") {
      partyState.unoRoom = inv.roomCode;
      openUnoView();
    } else if (inv.game === "dixit") {
      partyState.dixitRoom = inv.roomCode;
      openDixitView();
    } else if (inv.game === "vampir") {
      partyState.vkRoom = inv.roomCode;
      openVkView();
    }
    const callOvRoom = document.getElementById("callOverlay");
    if (callOvRoom && callOvRoom.classList.contains("open") && typeof minimizeCallForGame === "function") {
      minimizeCallForGame();
    }
    return;
  }
  return _origAcceptInvite();
};

const _origRejectInvite = rejectGameInvite;
rejectGameInvite = function (reason = "reject") {
  if (typeof stopRingtone === "function") stopRingtone();
  if (partyState.pendingRoomInvite) {
    const inv = partyState.pendingRoomInvite;
    partyState.pendingRoomInvite = null;
    document.getElementById("gameInviteBanner").classList.remove("open");
    if (inv.fromId && state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: "game-reject", toId: inv.fromId, game: inv.game, reason }));
    }
    return;
  }
  return _origRejectInvite(reason);
};

const _origHandleGameWS = handleGameWSMessage;
handleGameWSMessage = function (msg) {
  if (msg.type === "uno-state") {
    const prevTurn = partyState.unoState ? partyState.unoState.currentTurn : null;
    const prevWin = partyState.unoState ? partyState.unoState.winner : null;
    partyState.unoState = msg;
    if (msg.winner && !prevWin && typeof playGameSound === "function") {
      const iWon = (msg.winner === state.myName || msg.winnerId === state.myId);
      playGameSound(iWon ? "win" : "lose");
      if (typeof showCenterAlert === "function") {
        showCenterAlert(iWon ? "🏆" : "🃏", iWon ? "UNO Kazandın!" : "UNO Bitti!", `Kazanan: ${msg.winner}`);
      }
    } else if (msg.status === "playing" && msg.currentTurn === state.myId && prevTurn !== state.myId && typeof playGameSound === "function") {
      playGameSound("turn");
    } else if (msg.status === "playing" && prevTurn && prevTurn !== msg.currentTurn && typeof playGameSound === "function") {
      playGameSound("stone");
    }
    if (gameState.current === "uno") renderUno();
    return;
  }
  if (msg.type === "dixit-state") {
    const prevPhase = partyState.dixitState ? partyState.dixitState.phase : null;
    partyState.dixitState = msg;
    if (msg.phase === "results" && prevPhase !== "results" && typeof playGameSound === "function") {
      playGameSound("win");
    } else if (prevPhase && prevPhase !== msg.phase && typeof playGameSound === "function") {
      playGameSound("turn");
    }
    if (gameState.current === "dixit") renderDixit();
    return;
  }
  if (msg.type === "vk-state") {
    const prevPhase = partyState.vkState ? partyState.vkState.phase : null;
    partyState.vkState = msg;
    if (msg.phase === "ended" && prevPhase !== "ended" && typeof playGameSound === "function") {
      playGameSound("win");
      if (msg.winner && typeof showCenterAlert === "function") {
        showCenterAlert("🏆", "Vampir Köylü Bitti!", msg.winner);
      }
    } else if (prevPhase && prevPhase !== msg.phase && typeof playGameSound === "function") {
      playGameSound("turn");
    }
    if (gameState.current === "vampir") renderVk();
    return;
  }
  if (msg.type === "room-invite") {
    if (typeof clearAllPendingInvites === "function") clearAllPendingInvites(false);
    partyState.pendingRoomInvite = msg;
    try {
      if (window.AndroidAudio && typeof window.AndroidAudio.shouldAutoAcceptCall === "function" && window.AndroidAudio.shouldAutoAcceptCall()) {
        acceptGameInvite();
        window.AndroidAudio.onCallScreenReady && window.AndroidAudio.onCallScreenReady();
        return;
      }
      if (window.AndroidAudio && typeof window.AndroidAudio.onCallScreenReady === "function") {
        window.AndroidAudio.onCallScreenReady();
      }
    } catch (_) {}
    if (typeof startRingtone === "function") startRingtone(msg.fromId);
    const title = GAME_TITLES[msg.game] || "Grup Oyunu";
    if (typeof setGameInviteAvatar === "function") setGameInviteAvatar(msg.fromId, "🎲");
    document.getElementById("gameInviteTitle").textContent = `${title} Oynamak İstiyor!`;
    document.getElementById("gameInviteDesc").textContent = `${msg.fromName} seni "${msg.roomCode}" odasına davet ediyor.`;
    document.getElementById("gameInviteBanner").classList.add("open");
    if (typeof armInviteAutoExpire === "function") armInviteAutoExpire();
    return;
  }
  if (msg.type === "room-invite-sent") {
    showRichToast("📨 Davet Gönderildi!", `${msg.count} çevrimiçi arkadaşa anında oda daveti gitti!`);
    return;
  }
  return _origHandleGameWS(msg);
};

// ---------------- GROUP ROOM INVITE MODAL (WhatsApp Tarzı Çoklu Seçim) ----------------
partyState.inviteSelected = new Set();

function getInviteCandidates() {
  const list = [];
  const seen = new Set();
  // 1) Önce çevrimiçi kişiler (en üstte)
  for (const p of getOnlineOpponents()) {
    if (!seen.has(p.phone)) {
      seen.add(p.phone);
      list.push({ phone: p.phone, name: p.name, online: true });
    }
  }
  // 2) Ardından rehberdeki çevrimdışı kayıtlı arkadaşlar
  for (const c of getAllContacts()) {
    const ph = c.normPhone || "";
    if (ph && ph !== state.myId && !seen.has(ph)) {
      seen.add(ph);
      list.push({ phone: ph, name: c.name || formatPhone(ph), online: false });
    }
  }
  return list;
}

function openRoomInviteModal(game, roomCode) {
  partyState.inviteGame = game;
  partyState.inviteRoomCode = roomCode;
  partyState.inviteSelected = new Set(); // Başlangıçta kimse seçili değil, tek tek tıkla!
  document.getElementById("roomInviteTitle").textContent = `📨 ${GAME_TITLES[game] || "Oyun"} — Arkadaş Seç`;
  const searchEl = document.getElementById("roomInviteSearch");
  if (searchEl) searchEl.value = "";
  renderRoomInviteList();
  openModal("roomInviteModal");
}

function renderRoomInviteList() {
  const listEl = document.getElementById("roomInviteList");
  const _ris = document.getElementById("roomInviteSearch");
  const q = ((_ris && _ris.value) || "").trim().toLowerCase();
  const all = getInviteCandidates();
  const onlineAll = all.filter(p => p.online);
  const filtered = q
    ? all.filter(p => (p.name || "").toLowerCase().includes(q) || (p.phone || "").includes(q))
    : all;

  if (!filtered.length) {
    listEl.innerHTML = `<div style="padding:16px;text-align:center;font-size:13px;color:var(--muted);">
      ${q ? "Aramaya uygun arkadaş bulunamadı." : `Rehberde davet edilecek arkadaş görünmüyor.<br/>Oda kodu: <strong>${escapeHtml(partyState.inviteRoomCode || "")}</strong>`}
    </div>`;
  } else {
    listEl.innerHTML = filtered.map(p => {
      const picked = partyState.inviteSelected.has(p.phone);
      if (p.online) {
        return `
          <div class="broadcast-row" onclick="toggleRoomInvitePick('${escapeHtml(p.phone)}')" style="cursor:pointer;${picked ? "background:rgba(34,197,94,0.14);border-color:var(--primary);" : ""}">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
              <span style="width:22px;height:22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;flex-shrink:0;${picked ? "background:var(--primary);color:#fff;" : "border:2px solid var(--border);"}">${picked ? "✓" : ""}</span>
              <div style="min-width:0;">
                <div style="font-weight:700;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">🟢 ${escapeHtml(p.name)}</div>
                <div style="font-size:11.5px;color:var(--muted);">${escapeHtml(formatPhone(p.phone))}</div>
              </div>
            </div>
            <span class="contact-badge" style="color:var(--success);">${picked ? "Seçildi" : "Çevrimiçi"}</span>
          </div>
        `;
      }
      return `
        <div class="broadcast-row" style="opacity:0.5;cursor:not-allowed;" title="Çevrimdışı olduğu için anlık oyun daveti gönderilemez">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;">
            <span style="width:22px;height:22px;border-radius:50%;border:2px solid var(--border);display:inline-flex;flex-shrink:0;"></span>
            <div style="min-width:0;">
              <div style="font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">⚪ ${escapeHtml(p.name)}</div>
              <div style="font-size:11.5px;color:var(--muted);">${escapeHtml(formatPhone(p.phone))}</div>
            </div>
          </div>
          <span class="contact-badge">Çevrimdışı</span>
        </div>
      `;
    }).join("");
  }

  const count = partyState.inviteSelected.size;
  const countEl = document.getElementById("roomInviteCount");
  const sendBtn = document.getElementById("roomInviteSendBtn");
  const toggleBtn = document.getElementById("roomInviteToggleAllBtn");
  if (countEl) {
    countEl.textContent = count > 0
      ? `✅ ${count} arkadaş seçildi`
      : (onlineAll.length ? "İstediğin arkadaşların üstüne tıkla" : "Şu an çevrimiçi arkadaş yok");
  }
  if (sendBtn) {
    sendBtn.textContent = count > 0 ? `📨 Tamam — Davet Gönder (${count} kişi)` : "📨 Davet Gönder";
    sendBtn.disabled = count === 0;
    sendBtn.style.opacity = count === 0 ? "0.55" : "1";
  }
  if (toggleBtn) {
    const allPicked = onlineAll.length > 0 && onlineAll.every(p => partyState.inviteSelected.has(p.phone));
    toggleBtn.textContent = allPicked ? "Seçimi Temizle" : "Tümünü Seç";
    toggleBtn.style.display = onlineAll.length > 1 ? "inline-flex" : "none";
  }
}

function toggleRoomInvitePick(phone) {
  if (partyState.inviteSelected.has(phone)) {
    partyState.inviteSelected.delete(phone);
  } else {
    partyState.inviteSelected.add(phone);
  }
  renderRoomInviteList();
}

function toggleRoomInviteAll() {
  const onlineAll = getOnlineOpponents();
  const allPicked = onlineAll.length > 0 && onlineAll.every(p => partyState.inviteSelected.has(p.phone));
  if (allPicked) {
    partyState.inviteSelected.clear();
  } else {
    onlineAll.forEach(p => partyState.inviteSelected.add(p.phone));
  }
  renderRoomInviteList();
}

function sendRoomInvites() {
  const targets = Array.from(partyState.inviteSelected);
  if (!targets.length) {
    showRichToast("Seçim Yok", "Davet göndermek için listeden en az 1 çevrimiçi arkadaşa tıkla.");
    return;
  }
  if (typeof clearAllPendingInvites === "function") clearAllPendingInvites(true);
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({
      type: "room-invite",
      game: partyState.inviteGame,
      roomCode: partyState.inviteRoomCode,
      targets
    }));
  }
  closeModal("roomInviteModal");
}

// =========================================================================
// 7) UNO
// =========================================================================
const UNO_COLOR_TR = { red: "🔴 Kırmızı", blue: "🔵 Mavi", green: "🟢 Yeşil", yellow: "🟡 Sarı" };
const UNO_VAL_LABEL = { skip: "🚫", rev: "🔄", "+2": "+2", "+4": "+4", wild: "🌈" };

function openUnoView() {
  gameState.current = "uno";
  document.getElementById("gameModalTitle").textContent = GAME_TITLES.uno;
  document.getElementById("gameBackBtn").style.display = "inline-flex";
  document.getElementById("gameMenuView").style.display = "none";
  document.getElementById("gamePlayView").style.display = "flex";
  if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
  joinUnoRoom(partyState.unoRoom || "UNO-1");
}

function joinUnoRoom(code) {
  partyState.unoRoom = (code || "UNO-1").trim().toUpperCase();
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "uno-join", roomCode: partyState.unoRoom }));
  }
  renderUno();
}

function startUno() {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "uno-start", roomCode: partyState.unoRoom }));
  }
}

function playUnoCard(cardId, isWild) {
  let chosenColor = null;
  if (isWild) {
    const pick = prompt("Yeni renk seç:\n1 = Kırmızı\n2 = Mavi\n3 = Yeşil\n4 = Sarı", "1");
    chosenColor = ({ "1": "red", "2": "blue", "3": "green", "4": "yellow" })[pick] || "red";
  }
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "uno-play", roomCode: partyState.unoRoom, cardId, chosenColor }));
  }
}

function drawUnoCard() {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "uno-draw", roomCode: partyState.unoRoom }));
  }
}

function renderUno() {
  const playEl = document.getElementById("gamePlayView");
  const st = partyState.unoState;
  if (!st || st.roomCode !== partyState.unoRoom) {
    playEl.innerHTML = `<div class="board-status">UNO odasına bağlanılıyor...</div>`;
    return;
  }

  const roomBar = `
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <input id="unoRoomIn" type="text" value="${escapeHtml(st.roomCode)}" style="flex:1;min-width:90px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--surface-2);font-weight:700;" />
      <button class="btn btn-sm" onclick="joinUnoRoom(document.getElementById('unoRoomIn').value)">Odaya Gir</button>
      <button class="btn btn-primary btn-sm" onclick="openRoomInviteModal('uno', '${escapeHtml(st.roomCode)}')">📨 Davet Et</button>
    </div>
  `;

  const playersHtml = (st.players || []).map(p => `
    <div class="score-row">
      <span>${st.currentTurn === p.id ? "👉 " : ""}${escapeHtml(p.name)}</span>
      <strong>${p.count} kart ${p.count === 1 && st.status === "playing" ? "🔥 UNO!" : ""}</strong>
    </div>
  `).join("");

  if (st.status === "lobby") {
    const isHost = !st.hostId || st.hostId === state.myId;
    const enough = (st.players || []).length >= 2;
    const startBtn = isHost
      ? `<button class="btn btn-primary" onclick="startUno()" ${enough ? "" : "disabled style='opacity:0.55;cursor:not-allowed;'"}>${enough ? "🃏 Herkes Bağlandı — Kartları Dağıt ve Başlat" : "⏳ En az 2 kişi bağlanınca başlatabilirsin"}</button>`
      : `<div style="font-size:12.5px;text-align:center;color:var(--muted);">⏳ Oda kurucusunun oyunu başlatması bekleniyor...</div>`;
    playEl.innerHTML = `
      ${roomBar}
      <div class="board-status">UNO Lobisi • ${st.players.length} oyuncu bağlı</div>
      <div style="display:flex;flex-direction:column;gap:5px;">${playersHtml}</div>
      ${startBtn}
    `;
    return;
  }

  const myTurn = st.currentTurn === state.myId && st.status === "playing";
  const top = st.topCard || { color: "red", val: "0" };
  const topLbl = UNO_VAL_LABEL[top.val] || top.val;
  const handHtml = (st.myHand || []).map(c => {
    const lbl = UNO_VAL_LABEL[c.val] || c.val;
    const playable = myTurn && (c.color === "wild" || c.color === st.activeColor || c.val === top.val);
    return `<div class="uno-card c-${c.color}" style="opacity:${playable || !myTurn ? 1 : 0.45};" onclick="${playable ? `playUnoCard(${c.id}, ${c.color === 'wild'})` : ''}">${lbl}</div>`;
  }).join("");

  playEl.innerHTML = `
    ${roomBar}
    <div class="board-status">${st.winner ? `🏆 Kazanan: ${escapeHtml(st.winner)}!` : (myTurn ? "🟢 Sıra Sende! Uygun kartı at veya kart çek" : `⏳ ${escapeHtml(st.lastLog)}`)}</div>
    <div style="display:flex;align-items:center;justify-content:center;gap:18px;padding:6px 0;">
      <div style="text-align:center;">
        <div class="uno-card c-${top.color === 'wild' ? st.activeColor : top.color}" style="cursor:default;margin:0 auto;">${topLbl}</div>
        <div style="font-size:11.5px;color:var(--muted);margin-top:4px;">Aktif: ${UNO_COLOR_TR[st.activeColor] || ""}</div>
      </div>
      ${myTurn ? `<button class="btn btn-primary" onclick="drawUnoCard()">🃏 Yerden Kart Çek</button>` : ""}
    </div>
    <div style="font-size:12px;color:var(--muted);text-align:center;">Senin Kartların (${(st.myHand || []).length})</div>
    <div class="uno-hand">${handHtml}</div>
    <div style="display:flex;flex-direction:column;gap:4px;">${playersHtml}</div>
    ${st.status === "ended" ? `<button class="btn btn-primary" onclick="startUno()">🔄 Yeni UNO Eli</button>` : ""}
  `;
}

// =========================================================================
// 8) DIXIT (30 HAYAL & İPUCU KARTI — ÇOK OYUNCULU)
// =========================================================================
const DIXIT_CARDS = {
  1:  { art: "🌙⛵", title: "Ay Işığında Yelken", bg: "linear-gradient(135deg,#0f172a,#1d4ed8)" },
  2:  { art: "🚪☁️", title: "Bulutlardaki Kapı", bg: "linear-gradient(135deg,#38bdf8,#6366f1)" },
  3:  { art: "⏳🦋", title: "Zaman ve Kelebek", bg: "linear-gradient(135deg,#b45309,#f59e0b)" },
  4:  { art: "🏮🌲", title: "Ormandaki Fener", bg: "linear-gradient(135deg,#064e3b,#059669)" },
  5:  { art: "🏰❄️", title: "Buzdan Şato", bg: "linear-gradient(135deg,#0284c7,#7dd3fc)" },
  6:  { art: "🎭🕯️", title: "Gizemli Maske", bg: "linear-gradient(135deg,#581c87,#9333ea)" },
  7:  { art: "🔑🌌", title: "Yıldız Anahtarı", bg: "linear-gradient(135deg,#1e1b4b,#4f46e5)" },
  8:  { art: "🎈🏙️", title: "Şehrin Üstünde", bg: "linear-gradient(135deg,#be123c,#fb7185)" },
  9:  { art: "🧭🌊", title: "Kayıp Pusula", bg: "linear-gradient(135deg,#0c4a6e,#0891b2)" },
  10: { art: "🎻🌧️", title: "Yağmurda Keman", bg: "linear-gradient(135deg,#334155,#64748b)" },
  11: { art: "🐉🌋", title: "Ateşin Bekçisi", bg: "linear-gradient(135deg,#7f1d1d,#ea580c)" },
  12: { art: "📚✨", title: "Uçan Sayfalar", bg: "linear-gradient(135deg,#4c1d95,#c084fc)" },
  13: { art: "🦊🍂", title: "Sonbahar Tilkisi", bg: "linear-gradient(135deg,#9a3412,#f97316)" },
  14: { art: "🪞🌙", title: "Aynadaki Gece", bg: "linear-gradient(135deg,#1e293b,#475569)" },
  15: { art: "🌳🏡", title: "Ağaçtaki Ev", bg: "linear-gradient(135deg,#14532d,#22c55e)" },
  16: { art: "🚂🌠", title: "Gece Treni", bg: "linear-gradient(135deg,#172554,#2563eb)" },
  17: { art: "🕰️⚙️", title: "Durmuş Saat", bg: "linear-gradient(135deg,#78350f,#d97706)" },
  18: { art: "🦢🌅", title: "Şafak Kuğusu", bg: "linear-gradient(135deg,#9d174d,#f472b6)" },
  19: { art: "🏝️💎", title: "Saklı Ada", bg: "linear-gradient(135deg,#115e59,#14b8a6)" },
  20: { art: "🦉🌕", title: "Bilge Baykuş", bg: "linear-gradient(135deg,#312e81,#6366f1)" },
  21: { art: "☂️🌈", title: "Renkli Yağmur", bg: "linear-gradient(135deg,#0369a1,#ec4899)" },
  22: { art: "🎺🌃", title: "Gece Melodisi", bg: "linear-gradient(135deg,#1e1b4b,#d97706)" },
  23: { art: "🐚🌅", title: "Deniz Fısıltısı", bg: "linear-gradient(135deg,#0e7490,#fb923c)" },
  24: { art: "🪶📜", title: "Yazılmamış Mektup", bg: "linear-gradient(135deg,#713f12,#eab308)" },
  25: { art: "🐺❄️", title: "Kar Kurdu", bg: "linear-gradient(135deg,#1e3a8a,#94a3b8)" },
  26: { art: "🎡✨", title: "Dönen Işıklar", bg: "linear-gradient(135deg,#701a75,#f43f5e)" },
  27: { art: "🌉🌫️", title: "Sisli Köprü", bg: "linear-gradient(135deg,#1f2937,#6b7280)" },
  28: { art: "🌻☀️", title: "Güneşe Bakan", bg: "linear-gradient(135deg,#ca8a04,#fde047)" },
  29: { art: "🚀🪐", title: "Halkalı Yolculuk", bg: "linear-gradient(135deg,#09090b,#7c3aed)" },
  30: { art: "🕊️🌿", title: "Huzur Dalı", bg: "linear-gradient(135deg,#047857,#34d399)" }
};

function renderDixitCardHtml(cid, extraClass, onClickJs, footerHtml = "") {
  const c = DIXIT_CARDS[cid] || { art: "✨", title: "Kart #" + cid, bg: "linear-gradient(135deg,#1e293b,#334155)" };
  return `
    <div class="dixit-card ${extraClass || ""}" style="background:${c.bg};" onclick="${onClickJs || ""}">
      <div class="dixit-art">${c.art}</div>
      <div class="dixit-title">${escapeHtml(c.title)}</div>
      ${footerHtml}
    </div>
  `;
}

function openDixitView() {
  gameState.current = "dixit";
  document.getElementById("gameModalTitle").textContent = GAME_TITLES.dixit;
  document.getElementById("gameBackBtn").style.display = "inline-flex";
  document.getElementById("gameMenuView").style.display = "none";
  document.getElementById("gamePlayView").style.display = "flex";
  if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
  joinDixitRoom(partyState.dixitRoom || "DIXIT-1");
}

function joinDixitRoom(code) {
  partyState.dixitRoom = (code || "DIXIT-1").trim().toUpperCase();
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "dixit-join", roomCode: partyState.dixitRoom }));
  }
  renderDixit();
}

function startDixit() {
  partyState.dixitSelectedCard = null;
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "dixit-start", roomCode: partyState.dixitRoom }));
  }
}

function pickDixitCard(cid) {
  partyState.dixitSelectedCard = cid;
  renderDixit();
}

function sendDixitClue() {
  const _dci = document.getElementById("dixitClueIn");
  const clue = ((_dci && _dci.value) || "").trim();
  if (!partyState.dixitSelectedCard || !clue) {
    showRichToast("Eksik Seçim", "Önce bir kart seç ve kısa bir ipucu cümlesi yaz!");
    return;
  }
  state.ws.send(JSON.stringify({ type: "dixit-clue", roomCode: partyState.dixitRoom, cardId: partyState.dixitSelectedCard, clue }));
  partyState.dixitSelectedCard = null;
}

function submitDixitCard(cid) {
  state.ws.send(JSON.stringify({ type: "dixit-submit", roomCode: partyState.dixitRoom, cardId: cid }));
}

function voteDixitCard(cid) {
  state.ws.send(JSON.stringify({ type: "dixit-vote", roomCode: partyState.dixitRoom, cardId: cid }));
}

function renderDixit() {
  const playEl = document.getElementById("gamePlayView");
  const st = partyState.dixitState;
  if (!st || st.roomCode !== partyState.dixitRoom) {
    playEl.innerHTML = `<div class="board-status">Dixit odasına bağlanılıyor...</div>`;
    return;
  }

  const roomBar = `
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <input id="dixitRoomIn" type="text" value="${escapeHtml(st.roomCode)}" style="flex:1;min-width:90px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--surface-2);font-weight:700;" />
      <button class="btn btn-sm" onclick="joinDixitRoom(document.getElementById('dixitRoomIn').value)">Odaya Gir</button>
      <button class="btn btn-primary btn-sm" onclick="openRoomInviteModal('dixit', '${escapeHtml(st.roomCode)}')">📨 Davet Et</button>
    </div>
  `;

  const scoresHtml = (st.players || []).map((p, i) => `
    <div class="score-row">
      <span>${i === 0 ? "🥇 " : ""}${escapeHtml(p.name)}</span>
      <strong>${p.score} puan</strong>
    </div>
  `).join("");

  if (st.phase === "lobby") {
    const isHost = !st.hostId || st.hostId === state.myId;
    const enough = (st.players || []).length >= 2;
    const startBtn = isHost
      ? `<button class="btn btn-primary" onclick="startDixit()" ${enough ? "" : "disabled style='opacity:0.55;cursor:not-allowed;'"}>${enough ? "✨ Herkes Bağlandı — Hayal Kartlarını Dağıt" : "⏳ En az 2-3 kişi bağlanınca başlatabilirsin"}</button>`
      : `<div style="font-size:12.5px;text-align:center;color:var(--muted);">⏳ Oda kurucusunun oyunu başlatması bekleniyor...</div>`;
    playEl.innerHTML = `
      ${roomBar}
      <div class="board-status">🎨 Dixit Lobisi • ${st.players.length} oyuncu bağlı</div>
      <div style="display:flex;flex-direction:column;gap:5px;">${scoresHtml}</div>
      ${startBtn}
    `;
    return;
  }

  const isSt = st.storytellerId === state.myId;

  if (st.phase === "clue") {
    if (isSt) {
      const hand = (st.myHand || []).map(cid =>
        renderDixitCardHtml(cid, partyState.dixitSelectedCard === cid ? "picked" : "", `pickDixitCard(${cid})`)
      ).join("");
      playEl.innerHTML = `
        ${roomBar}
        <div class="board-status">🎭 Anlatıcı SENSİN! Bir kart seç ve ipucu yaz:</div>
        <div class="dixit-grid">${hand}</div>
        <div style="display:flex;gap:6px;">
          <input id="dixitClueIn" type="text" placeholder="İpucu cümlesi veya kelime..." style="flex:1;padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2);" />
          <button class="btn btn-primary" onclick="sendDixitClue()">Gönder</button>
        </div>
      `;
    } else {
      playEl.innerHTML = `${roomBar}<div class="board-status">⏳ Anlatıcı <strong>${escapeHtml(st.storytellerName)}</strong> kart seçip ipucu yazıyor...</div><div style="display:flex;flex-direction:column;gap:4px;">${scoresHtml}</div>`;
    }
    return;
  }

  if (st.phase === "submit") {
    const already = !!st.mySubmittedCard;
    if (isSt || already) {
      playEl.innerHTML = `${roomBar}<div class="board-status">💬 İpucu: "${escapeHtml(st.clue)}" • Diğer oyuncular kartlarını seçiyor...</div><div style="display:flex;flex-direction:column;gap:4px;">${scoresHtml}</div>`;
    } else {
      const hand = (st.myHand || []).map(cid => renderDixitCardHtml(cid, "", `submitDixitCard(${cid})`)).join("");
      playEl.innerHTML = `
        ${roomBar}
        <div class="board-status">💬 İpucu (${escapeHtml(st.storytellerName)}): "${escapeHtml(st.clue)}" — En yakın kartını seç!</div>
        <div class="dixit-grid">${hand}</div>
      `;
    }
    return;
  }

  if (st.phase === "voting") {
    const canVote = !isSt && !st.myVote;
    const table = (st.tableCards || []).map(item => {
      const isMine = item.cardId === st.mySubmittedCard;
      const cls = st.myVote === item.cardId ? "picked" : "";
      const click = (canVote && !isMine) ? `voteDixitCard(${item.cardId})` : "";
      const foot = isMine ? `<span style="font-size:10px;opacity:0.85;">(Senin kartın)</span>` : "";
      return renderDixitCardHtml(item.cardId, cls, click, foot);
    }).join("");
    playEl.innerHTML = `
      ${roomBar}
      <div class="board-status">🗳️ İpucu: "${escapeHtml(st.clue)}" — ${isSt ? "Oyuncular oy veriyor..." : (st.myVote ? "✅ Oyun alındı, diğerleri bekleniyor..." : "Anlatıcının kartını tahmin et!")}</div>
      <div class="dixit-grid">${table}</div>
    `;
    return;
  }

  if (st.phase === "results") {
    const table = (st.tableCards || []).map(item => {
      const badge = item.isStoryteller ? `<span style="font-size:10px;background:#f59e0b;color:#111;padding:1px 6px;border-radius:99px;font-weight:800;">★ Anlatıcı: ${escapeHtml(item.ownerName)}</span>` : `<span style="font-size:10px;opacity:0.9;">${escapeHtml(item.ownerName)}</span>`;
      const vtxt = item.voters && item.voters.length ? `<span style="font-size:10px;opacity:0.85;">Oylar: ${escapeHtml(item.voters.join(", "))}</span>` : "";
      return renderDixitCardHtml(item.cardId, item.isStoryteller ? "picked" : "", "", badge + vtxt);
    }).join("");
    playEl.innerHTML = `
      ${roomBar}
      <div class="board-status">🏆 ${escapeHtml(st.roundSummary)}</div>
      <div class="dixit-grid">${table}</div>
      <div style="display:flex;flex-direction:column;gap:4px;">${scoresHtml}</div>
      <button class="btn btn-primary" onclick="startDixit()">✨ Sonraki Tura Geç</button>
    `;
  }
}

// =========================================================================
// 9) VAMPİR KÖYLÜ (4-15+ KİŞİLİK GİZLİ ROL & OYLAMA OYUNU)
// =========================================================================
const VK_ROLE_INFO = {
  vampir: { title: "🧛 VAMPİR", desc: "Gece bir köylüyü hedef seç! Gündüz kendini sakla." },
  doktor: { title: "🩺 DOKTOR", desc: "Gece bir kişiyi korumaya al (kendini de koruyabilirsin)." },
  gozcu:  { title: "🔮 GÖZCÜ", desc: "Gece 1 kişinin Vampir mi Köylü mü olduğunu gizlice öğren!" },
  koylu:  { title: "🧑‍🌾 KÖYLÜ", desc: "Gündüz konuşup tartışarak aranızdaki vampiri yakalayın!" }
};

function openVkView() {
  gameState.current = "vampir";
  document.getElementById("gameModalTitle").textContent = GAME_TITLES.vampir;
  document.getElementById("gameBackBtn").style.display = "inline-flex";
  document.getElementById("gameMenuView").style.display = "none";
  document.getElementById("gamePlayView").style.display = "flex";
  if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
  joinVkRoom(partyState.vkRoom || "VAMPIR-1");
}

function joinVkRoom(code) {
  partyState.vkRoom = (code || "VAMPIR-1").trim().toUpperCase();
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "vk-join", roomCode: partyState.vkRoom }));
  }
  renderVk();
}

function startVk() {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "vk-start", roomCode: partyState.vkRoom }));
  }
}

function vkNightAct(targetId) {
  state.ws.send(JSON.stringify({ type: "vk-night-action", roomCode: partyState.vkRoom, targetId }));
}

function vkDayVote(targetId) {
  state.ws.send(JSON.stringify({ type: "vk-day-vote", roomCode: partyState.vkRoom, targetId }));
}

function renderVk() {
  const playEl = document.getElementById("gamePlayView");
  const st = partyState.vkState;
  if (!st || st.roomCode !== partyState.vkRoom) {
    playEl.innerHTML = `<div class="board-status">Vampir Köylü odasına bağlanılıyor...</div>`;
    return;
  }

  const roomBar = `
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <input id="vkRoomIn" type="text" value="${escapeHtml(st.roomCode)}" style="flex:1;min-width:90px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--surface-2);font-weight:700;" />
      <button class="btn btn-sm" onclick="joinVkRoom(document.getElementById('vkRoomIn').value)">Odaya Gir</button>
      <button class="btn btn-primary btn-sm" onclick="openRoomInviteModal('vampir', '${escapeHtml(st.roomCode)}')">📨 Davet Et</button>
    </div>
  `;

  if (st.phase === "lobby") {
    const plist = (st.players || []).map(p => `<div class="score-row"><span>👤 ${escapeHtml(p.name)}</span><span>Hazır</span></div>`).join("");
    const isHost = !st.hostId || st.hostId === state.myId;
    const enough = (st.players || []).length >= 3;
    const startBtn = isHost
      ? `<button class="btn btn-primary" onclick="startVk()" ${enough ? "" : "disabled style='opacity:0.55;cursor:not-allowed;'"}>${enough ? "🌙 Herkes Bağlandı — Rolleri Dağıt ve Başlat" : "⏳ En az 3 kişi bağlanınca başlatabilirsin"}</button>`
      : `<div style="font-size:12.5px;text-align:center;color:var(--muted);">⏳ Oda kurucusunun oyunu başlatması bekleniyor...</div>`;
    playEl.innerHTML = `
      ${roomBar}
      <div class="board-status">🧛 Vampir Köylü Lobisi • ${st.players.length} oyuncu bağlı</div>
      <div style="display:flex;flex-direction:column;gap:5px;">${plist}</div>
      ${startBtn}
    `;
    return;
  }

  const rInfo = VK_ROLE_INFO[st.myRole] || VK_ROLE_INFO.koylu;
  const roleCard = `
    <div style="padding:10px 12px;border-radius:12px;background:var(--surface-2);border:1px solid var(--primary);font-size:13px;">
      <strong>Gizli Rolün: ${rInfo.title}</strong> ${st.myAlive ? "" : " • 💀 Elendin"}<br/>
      <span style="font-size:12px;color:var(--muted);">${rInfo.desc}</span>
      ${st.seerInfo ? `<div style="margin-top:6px;font-weight:700;color:var(--primary);">${escapeHtml(st.seerInfo)}</div>` : ""}
    </div>
  `;

  const canActNight = st.phase === "night" && st.myAlive && !st.myNightDone && ["vampir", "doktor", "gozcu"].includes(st.myRole);
  const canVoteDay = st.phase === "day" && st.myAlive && !st.myDayVoted;

  const playersHtml = (st.players || []).map(p => {
    const roleTag = p.role !== "?" ? ` (${(VK_ROLE_INFO[p.role] || {}).title || p.role})` : "";
    let actBtn = "";
    if (canActNight && p.alive) {
      const lbl = st.myRole === "vampir" ? "🧛 Hedef Seç" : st.myRole === "doktor" ? "🩺 Koru" : "🔮 İncele";
      if (st.myRole !== "vampir" || p.id !== state.myId) {
        actBtn = `<button class="btn btn-sm btn-primary" onclick="vkNightAct('${escapeHtml(p.id)}')">${lbl}</button>`;
      }
    } else if (canVoteDay && p.alive && p.id !== state.myId) {
      actBtn = `<button class="btn btn-sm btn-danger" onclick="vkDayVote('${escapeHtml(p.id)}')">⚖️ Oy Ver</button>`;
    } else if (st.phase === "day" && p.alive && p.votes > 0) {
      actBtn = `<span class="contact-badge">${p.votes} oy</span>`;
    }
    return `
      <div class="score-row" style="opacity:${p.alive ? 1 : 0.5};">
        <span>${p.alive ? "🟢" : "💀"} ${escapeHtml(p.name)}${escapeHtml(roleTag)}</span>
        <div>${actBtn}</div>
      </div>
    `;
  }).join("");

  playEl.innerHTML = `
    ${roomBar}
    <div class="board-status">${st.winner ? `🏆 ${escapeHtml(st.winner)}` : escapeHtml(st.lastNews)}</div>
    ${roleCard}
    <div style="display:flex;flex-direction:column;gap:5px;">${playersHtml}</div>
    ${st.phase === "ended" ? `<button class="btn btn-primary" onclick="startVk()">🔄 Yeni Vampir Köylü Oyunu</button>` : ""}
  `;
}

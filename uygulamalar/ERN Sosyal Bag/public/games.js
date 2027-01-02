// ERN Sosyal Bağ — Çevrimiçi Karşılıklı Oyun Modülü
// Dokuz Taş, Türk Daması, Satranç, İsim-Şehir (6 kategori: +Artist), Kelime Avı, Bilgi Yarışması

const gameState = {
  current: null,       // 'morris' | 'dama' | 'chess' | 'isimsehir' | 'hangman' | 'quiz'
  peerId: null,
  peerName: "",
  mySide: "w",         // 'w' (davet eden) or 'b' (kabul eden)
  waitingAccept: false,
  pendingInvite: null,
  fromChatContext: false,
  // Game states
  morris: null,
  dama: null,
  chess: null,
  hangman: null,
  quiz: null,
  // İsim-Şehir
  isRoom: "OYUN-1",
  isState: null,
  isTimerInterval: null
};

const GAME_TITLES = {
  morris: "⚪⚫ Dokuz Taş",
  dama: "🟤⚪ Türk Daması",
  chess: "♟️👑 Satranç",
  isimsehir: "📝🏆 İsim - Şehir",
  hangman: "🔤🎯 Kelime Avı",
  quiz: "❓🧠 Bilgi Yarışması"
};

function getOnlineOpponents() {
  const result = [];
  const seen = new Set();
  for (const c of getAllContacts()) {
    if (c.live && c.normPhone && c.normPhone !== state.myId && !seen.has(c.normPhone)) {
      seen.add(c.normPhone);
      result.push({ phone: c.normPhone, name: c.name });
    }
  }
  return result;
}

function populateOpponentSelect(preferPhone) {
  const sel = document.getElementById("gameOpponentSelect");
  const hint = document.getElementById("gameTargetHint");
  const peers = getOnlineOpponents();

  if (!peers.length) {
    sel.innerHTML = `<option value="">— Şu an çevrimiçi arkadaş yok —</option>`;
    hint.innerHTML = `📱 Karşılıklı oynamak için arkadaşın kendi telefonundan ERN Sosyal Bağ'ı açmalı. Hemen test etmek için sağdaki <strong>🧪 Test</strong> butonuna basabilirsin! (İsim-Şehir'e tek başına oda açıp arkadaşlarını çağırabilirsin.)`;
    return;
  }

  sel.innerHTML = peers.map(p =>
    `<option value="${escapeHtml(p.phone)}">🟢 ${escapeHtml(p.name)} (${escapeHtml(formatPhone(p.phone))})</option>`
  ).join("");
  if (preferPhone && peers.some(p => p.phone === preferPhone)) {
    sel.value = preferPhone;
  }
  hint.innerHTML = `🟢 Yukarıdan rakibini seçip oyuna bas; direkt telefonuna <strong>"Oyun Oynayalım mı?"</strong> isteği gider!`;
}

// ---------------- HUB & INVITES ----------------
function openGameHub(withActivePeer = false) {
  gameState.fromChatContext = !!withActivePeer;
  const active = withActivePeer ? getActiveContact() : null;
  populateOpponentSelect(active && active.live ? active.normPhone : null);
  showGameMenu();
  openModal("gameModal");
}

function notifyGameLeave() {
  const cur = gameState.current;
  if (!cur) return;
  if (cur === "isimsehir" && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "isim-sehir-leave", roomCode: gameState.isRoom }));
  } else if (cur === "uno" && typeof partyState !== "undefined" && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "uno-leave", roomCode: partyState.unoRoom }));
  } else if (cur === "dixit" && typeof partyState !== "undefined" && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "dixit-leave", roomCode: partyState.dixitRoom }));
  } else if (cur === "vampir" && typeof partyState !== "undefined" && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "vk-leave", roomCode: partyState.vkRoom }));
  } else if (["tavla", "morris", "dama", "chess", "hangman", "quiz"].includes(cur) && gameState.peerId) {
    if (gameState.waitingAccept) {
      sendGameSync({ type: "game-invite-cancel", game: cur });
    } else {
      sendGameSync({ type: "game-leave", game: cur });
    }
  }
}

function showGameMenu(skipNotify = false) {
  if (typeof stopMorrisCam === "function") stopMorrisCam();
  if (!skipNotify) notifyGameLeave();
  clearInterval(gameState.isTimerInterval);
  gameState.current = null;
  gameState.waitingAccept = false;
  gameState.peerId = null;
  gameState.peerName = "";
  document.getElementById("gameModalTitle").textContent = "🎮 Oyun Merkezi";
  document.getElementById("gameBackBtn").style.display = "none";
  const qv = document.getElementById("gameQuickVoiceBtn");
  const qvid = document.getElementById("gameQuickVideoBtn");
  if (qv) qv.style.display = "none";
  if (qvid) qvid.style.display = "none";
  document.getElementById("gameMenuView").style.display = "flex";
  document.getElementById("gamePlayView").style.display = "none";
}

function closeGameModal() {
  if (typeof stopMorrisCam === "function") stopMorrisCam();
  notifyGameLeave();
  clearInterval(gameState.isTimerInterval);
  gameState.current = null;
  gameState.waitingAccept = false;
  gameState.peerId = null;
  gameState.peerName = "";
  closeModal("gameModal");
}

function launchGame(kind) {
  if (kind === "isimsehir") {
    openIsimSehirView();
    return;
  }

  const sel = document.getElementById("gameOpponentSelect");
  const targetPhone = sel ? sel.value : "";
  if (!targetPhone) {
    showRichToast("Çevrimiçi Rakip Gerekli", "Karşılıklı oynamak için arkadaşının çevrimiçi olması lazım (veya 🧪 Test butonuna bas!).");
    return;
  }

  if (typeof clearAllPendingInvites === "function") clearAllPendingInvites(true);
  const opp = getOnlineOpponents().find(p => p.phone === targetPhone);
  gameState.peerId = targetPhone;
  gameState.peerName = opp ? opp.name : formatPhone(targetPhone);
  gameState.mySide = "w";
  gameState.waitingAccept = true;

  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({
      type: "game-invite",
      toId: targetPhone,
      game: kind
    }));
  }

  startBoardGame(kind, true);
}

function startBoardGame(kind, waiting = false) {
  gameState.current = kind;
  gameState.waitingAccept = waiting;
  document.getElementById("gameModalTitle").textContent = GAME_TITLES[kind];
  document.getElementById("gameBackBtn").style.display = "inline-flex";
  const qv = document.getElementById("gameQuickVoiceBtn");
  const qvid = document.getElementById("gameQuickVideoBtn");
  if (qv) qv.style.display = gameState.peerId ? "inline-flex" : "none";
  if (qvid) qvid.style.display = gameState.peerId ? "inline-flex" : "none";
  document.getElementById("gameMenuView").style.display = "none";
  document.getElementById("gamePlayView").style.display = "flex";
  if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);

  if (kind === "morris") { initMorris(); renderMorris(); }
  else if (kind === "dama") { initDama(); renderDama(); }
  else if (kind === "chess") { initChess(); renderChess(); }
  else if (kind === "hangman") { initHangman(); renderHangman(); }
  else if (kind === "quiz") { initQuiz(); renderQuiz(); }
}

const GAME_SOUNDS = {
  dice: "/static/sounds/dice_roll.wav",
  stone: "/static/sounds/stone_move.wav",
  turn: "/static/sounds/your_turn.wav",
  capture: "/static/sounds/capture.wav",
  win: "/static/sounds/win_fanfare.wav",
  lose: "/static/sounds/lose_tone.wav"
};

function playGameSound(kind) {
  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.getRingerMode === "function") {
      if (String(window.AndroidAudio.getRingerMode()) !== "normal") return;
    }
    const src = GAME_SOUNDS[kind];
    if (!src) return;
    const a = new Audio(src);
    a.volume = kind === "win" ? 0.95 : 0.88;
    a.play().catch(() => {});
  } catch (_) {}
}

function playOutcomeSound(winnerSideOrBool, customWinnerName) {
  const won = (winnerSideOrBool === true || winnerSideOrBool === gameState.mySide);
  if (won) {
    playGameSound("win");
    if (typeof showCenterAlert === "function") {
      showCenterAlert("🏆", "Tebrikler, Kazandın!", `${GAME_TITLES[gameState.current] || "Oyun"} galibi sensin!`);
    }
  } else if (winnerSideOrBool) {
    playGameSound("lose");
    if (typeof showCenterAlert === "function") {
      const wName = customWinnerName || gameState.peerName || "Rakip";
      showCenterAlert("🎮", "Oyun Bitti", `Bu turu ${wName} kazandı. Tekrar oynayabilirsiniz!`);
    }
  }
}

function renderWaitingOverlayHtml() {
  if (!gameState.waitingAccept) return "";
  return `
    <div style="position:fixed;inset:0;z-index:6500;background:rgba(7,13,31,0.82);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;">
      <div style="background:var(--surface);border:1.5px solid #d4af37;border-radius:18px;padding:22px 20px;max-width:340px;width:100%;text-align:center;box-shadow:0 16px 48px rgba(0,0,0,0.65);display:flex;flex-direction:column;gap:12px;">
        <div style="font-size:40px;">⏳</div>
        <div style="font-size:17px;font-weight:800;color:var(--text);">${escapeHtml(GAME_TITLES[gameState.current] || "Oyun")} Daveti Gönderildi</div>
        <div style="font-size:13.5px;color:var(--muted);line-height:1.45;"><strong>${escapeHtml(gameState.peerName || "Arkadaşın")}</strong> kabul edince oyun iki tarafta da anında başlayacak!</div>
        <button class="btn btn-danger" onclick="showGameMenu()">✕ İptal Et</button>
      </div>
    </div>
  `;
}

const ME_CHECK_SVG = `<span class="me-check-badge" title="Senin Taşın"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#ffffff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>`;

function renderBoardHud(wStat, bStat, turn, winner) {
  const wIsMe = gameState.mySide === "w";
  const bIsMe = gameState.mySide === "b";
  const wName = wIsMe ? (state.myName || "Sen") : (gameState.peerName || "Rakip");
  const bName = bIsMe ? (state.myName || "Sen") : (gameState.peerName || "Rakip");
  const wAct = !winner && turn === "w";
  const bAct = !winner && turn === "b";
  const myTurn = !winner && turn === gameState.mySide && !gameState.waitingAccept;
  return `
    <div class="tavla-hud">
      <div class="tavla-player-pill ${wIsMe ? "is-me-card" : ""} ${wAct ? "active-turn" : ""}">
        <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
          ${wIsMe ? ME_CHECK_SVG : ""}
          <span class="tavla-pill-role ${wIsMe ? "role-me" : "role-opp"}">${wIsMe ? "SEN • BEYAZ" : "RAKİP • BEYAZ"}</span>
        </div>
        <span class="tavla-pill-disc w"></span>
        <div class="tavla-pill-info">
          <div class="tavla-pill-name">${escapeHtml(wName)}</div>
          <div class="tavla-pill-stats">${wStat}</div>
        </div>
      </div>
      <div class="tavla-hud-center">${winner ? "🏆 BİTTİ" : (myTurn ? "🟢 SIRA SENDE" : "⏳ RAKİP")}</div>
      <div class="tavla-player-pill ${bIsMe ? "is-me-card" : ""} ${bAct ? "active-turn" : ""}">
        <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
          ${bIsMe ? ME_CHECK_SVG : ""}
          <span class="tavla-pill-role ${bIsMe ? "role-me" : "role-opp"}">${bIsMe ? "SEN • SİYAH" : "RAKİP • SİYAH"}</span>
        </div>
        <span class="tavla-pill-disc b"></span>
        <div class="tavla-pill-info">
          <div class="tavla-pill-name">${escapeHtml(bName)}</div>
          <div class="tavla-pill-stats">${bStat}</div>
        </div>
      </div>
    </div>
  `;
}

window.addEventListener("beforeunload", () => { try { notifyGameLeave(); } catch (_) {} });
window.addEventListener("pagehide", () => { try { notifyGameLeave(); } catch (_) {} });

function maybeNotifyMyTurn(prevTurn, nextTurn) {
  if (nextTurn && nextTurn === gameState.mySide && prevTurn !== nextTurn) {
    playGameSound("turn");
  }
}

function sendGameSync(payload) {
  if (gameState.peerId && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ ...payload, toId: gameState.peerId }));
  }
}

function acceptGameInvite() {
  if (typeof stopRingtone === "function") stopRingtone();
  const inv = gameState.pendingInvite;
  document.getElementById("gameInviteBanner").classList.remove("open");
  if (!inv) return;
  clearTimeout(gameState.quizAdvanceTimer);
  clearInterval(gameState.isTimerInterval);
  if (typeof stopMorrisCam === "function") stopMorrisCam();
  gameState.pendingInvite = null;
  gameState.peerId = inv.fromId;
  gameState.peerName = inv.fromName;
  gameState.mySide = "b";
  gameState.waitingAccept = false;

  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "game-accept", toId: inv.fromId, game: inv.game }));
  }
  openModal("gameModal");
  startBoardGame(inv.game, false);
  const callOvAcc = document.getElementById("callOverlay");
  if (callOvAcc && callOvAcc.classList.contains("open") && typeof minimizeCallForGame === "function") {
    minimizeCallForGame();
  }
}

function setGameInviteAvatar(fromId, fallbackEmoji) {
  const box = document.getElementById("gameInviteAvatar");
  if (!box) return;
  const norm = normalizePhone(fromId);
  const c = getAllContacts().find(x => x.normPhone === norm || x.id === norm);
  const photo = (c && c.photo) || (state.registeredUsers[norm] && state.registeredUsers[norm].photo) || "";
  if (photo) {
    box.innerHTML = `<img src="${photo}" alt="Profil" style="width:88px;height:88px;border-radius:50%;object-fit:cover;border:3px solid #d4af37;box-shadow:0 8px 22px rgba(0,0,0,0.45);" />`;
  } else {
    box.innerHTML = `<div style="width:76px;height:76px;border-radius:50%;background:rgba(212,175,55,0.16);border:2px solid #d4af37;display:grid;place-items:center;font-size:36px;">${fallbackEmoji || "🎮"}</div>`;
  }
}

function rejectGameInvite(reason = "reject") {
  if (typeof stopRingtone === "function") stopRingtone();
  const inv = gameState.pendingInvite;
  document.getElementById("gameInviteBanner").classList.remove("open");
  gameState.pendingInvite = null;
  if (inv && state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "game-reject", toId: inv.fromId, game: inv.game, reason }));
  }
}

function handleGameWSMessage(msg) {
  if (msg.type === "game-invite") {
    if (typeof clearAllPendingInvites === "function") clearAllPendingInvites(false);
    gameState.pendingInvite = msg;
    const gTitle = GAME_TITLES[msg.game] || "Oyun";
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
    setGameInviteAvatar(msg.fromId, "🎮");
    document.getElementById("gameInviteTitle").textContent = `${gTitle} Oynamak İstiyor!`;
    document.getElementById("gameInviteDesc").textContent = `${msg.fromName} seni ${gTitle} oynamaya davet ediyor.`;
    document.getElementById("gameInviteBanner").classList.add("open");
    if (typeof armInviteAutoExpire === "function") armInviteAutoExpire();
  } else if (msg.type === "game-accept") {
    gameState.waitingAccept = false;
    // Davet kabul edilince bekleyen her türlü pencereyi temizle ve oyunu anında aç!
    try {
      document.getElementById("gameInviteBanner").classList.remove("open");
      if (typeof closeModal === "function") {
        closeModal("roomInviteModal");
        closeModal("centerNoticeModal");
      }
      const callOv = document.getElementById("callOverlay");
      if (callOv && callOv.classList.contains("open") && typeof minimizeCallForGame === "function") {
        minimizeCallForGame();
      }
      openModal("gameModal");
      document.getElementById("gameMenuView").style.display = "none";
      document.getElementById("gamePlayView").style.display = "flex";
    } catch (_) {}
    const gKind = msg.game || gameState.current;
    if (gKind && gameState.current !== gKind) {
      startBoardGame(gKind, false);
    }
    playGameSound("turn");
    if (gameState.current === "morris") {
      if (!gameState.morris) initMorris();
      if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
      renderMorris();
    } else if (gameState.current === "dama") {
      if (!gameState.dama) initDama();
      if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
      renderDama();
    } else if (gameState.current === "chess") {
      if (!gameState.chess) initChess();
      if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
      renderChess();
    } else if (gameState.current === "hangman") {
      if (!gameState.hangman) initHangman();
      if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
      sendGameSync({ type: "game-move", game: "hangman", state: gameState.hangman });
      renderHangman();
    } else if (gameState.current === "quiz") {
      if (!gameState.quiz) initQuiz();
      if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
      sendGameSync({ type: "game-move", game: "quiz", state: gameState.quiz });
      renderQuiz();
    }
  } else if (msg.type === "game-reject") {
    playGameSound("lose");
    const gName = GAME_TITLES[msg.game || gameState.current] || "Oyun";
    gameState.waitingAccept = false;
    gameState.current = null;
    if (typeof setBoardFullscreen === "function") setBoardFullscreen(false);
    showGameMenu(true);
    const isBusy = msg.reason === "busy";
    if (typeof showCenterAlert === "function") {
      if (isBusy) {
        showCenterAlert("⏳", "Şu An Meşgul / Oynayamaz", `${msg.fromName || "Karşı taraf"} şu an meşgul olduğunu belirtti.`);
      } else {
        showCenterAlert("✖️", "Reddedildi", `${msg.fromName || "Karşı taraf"} ${gName} davetini reddetti.`);
      }
    } else {
      showRichToast(isBusy ? "Şu An Meşgul" : "Reddedildi", `${msg.fromName} ${gName} davetini reddetti.`);
    }
  } else if (msg.type === "game-invite-cancel") {
    const fNorm = normalizePhone(msg.fromId);
    if (gameState.pendingInvite && normalizePhone(gameState.pendingInvite.fromId) === fNorm) {
      if (typeof clearAllPendingInvites === "function") clearAllPendingInvites(true);
      else {
        if (typeof stopRingtone === "function") stopRingtone();
        gameState.pendingInvite = null;
        try { document.getElementById("gameInviteBanner").classList.remove("open"); } catch (_) {}
      }
      showRichToast("Oyun Daveti İptal Edildi", `${msg.fromName || "Karşı taraf"} oyun davetini iptal etti.`);
    }
  } else if (msg.type === "game-move") {
    gameState.waitingAccept = false;
    if (msg.game === "morris" && msg.state) {
      const prev = gameState.morris ? gameState.morris.turn : null;
      const hadWin = gameState.morris && gameState.morris.winner;
      gameState.morris = msg.state;
      if (msg.state.winner && !hadWin) playOutcomeSound(msg.state.winner);
      else { playGameSound("stone"); maybeNotifyMyTurn(prev, msg.state.turn); }
      renderMorris();
    } else if (msg.game === "dama" && msg.state) {
      const prev = gameState.dama ? gameState.dama.turn : null;
      const hadWin = gameState.dama && gameState.dama.winner;
      gameState.dama = msg.state;
      if (msg.state.winner && !hadWin) playOutcomeSound(msg.state.winner);
      else { playGameSound("stone"); maybeNotifyMyTurn(prev, msg.state.turn); }
      renderDama();
    } else if (msg.game === "chess" && msg.state) {
      const prev = gameState.chess ? gameState.chess.turn : null;
      const hadWin = gameState.chess && gameState.chess.winner;
      gameState.chess = msg.state;
      if (msg.state.winner && !hadWin) playOutcomeSound(msg.state.winner);
      else { playGameSound("stone"); maybeNotifyMyTurn(prev, msg.state.turn); }
      renderChess();
    } else if (msg.game === "hangman" && msg.state) {
      const prev = gameState.hangman ? gameState.hangman.turn : null;
      const prevSt = gameState.hangman ? gameState.hangman.status : "playing";
      gameState.hangman = msg.state;
      if (msg.state.status === "won" && prevSt !== "won") playOutcomeSound(msg.state.winner);
      else if (msg.state.status === "lost" && prevSt !== "lost") playGameSound("lose");
      else { playGameSound("stone"); maybeNotifyMyTurn(prev, msg.state.turn); }
      renderHangman();
    } else if (msg.game === "quiz" && msg.state) {
      const hadFin = gameState.quiz && gameState.quiz.finished;
      gameState.quiz = msg.state;
      if (msg.state.finished && !hadFin) {
        const ms = msg.state.scores[gameState.mySide] || 0;
        const os = msg.state.scores[gameState.mySide === "w" ? "b" : "w"] || 0;
        playGameSound(ms >= os ? "win" : "lose");
      } else {
        playGameSound("turn");
      }
      renderQuiz();
    }
  } else if (msg.type === "game-reset") {
    if (gameState.current === msg.game) startBoardGame(msg.game, false);
  } else if (msg.type === "game-leave") {
    const gName = GAME_TITLES[msg.game] || "Oyun";
    // Eğer ben bu oyuna hiç girmediysem (ör. daveti reddettiysem), sadece açık davet varsa kapat; hatalı 'oyundan çıktı' gösterme!
    if (!gameState.current || (msg.game && gameState.current !== msg.game)) {
      if (gameState.pendingInvite && gameState.pendingInvite.fromId === msg.fromId) {
        if (typeof stopRingtone === "function") stopRingtone();
        gameState.pendingInvite = null;
        try { document.getElementById("gameInviteBanner").classList.remove("open"); } catch (_) {}
      }
      return;
    }
    const wasWaiting = !!gameState.waitingAccept;
    playGameSound("lose");
    clearTimeout(gameState.quizAdvanceTimer);
    gameState.waitingAccept = false;
    gameState.current = null;
    if (typeof setBoardFullscreen === "function") setBoardFullscreen(false);
    showGameMenu(true);
    closeModal("gameModal");
    const isDrop = !!msg.disconnected;
    const title = wasWaiting
      ? "Reddedildi"
      : (isDrop ? "Karşı Taraf Oyundan Koptu" : "Rakip Oyundan Çıktı");
    const body = wasWaiting
      ? `${msg.fromName || "Karşı taraf"} ${gName} davetini reddetti.`
      : (isDrop
          ? `${msg.fromName || "Karşı taraf"} uygulamadan çıktı veya bağlantısı koptu. ${gName} kapatıldı.`
          : `${msg.fromName || "Karşı taraf"} ${gName} oyununu kapattı.`);
    if (typeof showCenterAlert === "function") {
      showCenterAlert(wasWaiting ? "✖️" : (isDrop ? "🔌" : "🚪"), title, body);
    } else {
      showRichToast(title, body);
    }
  } else if (msg.type === "game-error") {
    showRichToast("Bağlanılamadı", msg.message);
    showGameMenu();
  } else if (msg.type === "isim-sehir-state") {
    const prevSt = gameState.isState ? gameState.isState.status : null;
    gameState.isState = msg;
    if (msg.status === "playing" && prevSt !== "playing" && typeof playGameSound === "function") {
      playGameSound("turn");
    } else if (msg.status === "results" && prevSt !== "results" && typeof playGameSound === "function") {
      playGameSound("win");
    }
    if (gameState.current === "isimsehir") renderIsimSehir();
  }
}

function canPlayTurn(turn) {
  return !gameState.waitingAccept && gameState.mySide === turn;
}

// =========================================================================
// 1) DOKUZ TAŞ (NINE MEN'S MORRIS)
// =========================================================================
const MORRIS_COORDS = [
  [10,10],[50,10],[90,10],[22,22],[50,22],[78,22],[34,34],[50,34],[66,34],
  [10,50],[22,50],[34,50],[66,50],[78,50],[90,50],[34,66],[50,66],[66,66],
  [22,78],[50,78],[78,78],[10,90],[50,90],[90,90]
];
const MORRIS_ADJ = [
  [1,9],[0,2,4],[1,14],[4,10],[1,3,5,7],[4,13],[7,11],[4,6,8],[7,12],
  [0,10,21],[3,9,11,18],[6,10,15],[8,13,17],[5,12,14,20],[2,13,23],
  [11,16],[15,17,19],[12,16],[10,19],[16,18,20,22],[13,19],[9,22],[19,21,23],[14,22]
];
const MORRIS_MILLS = [
  [0,1,2],[3,4,5],[6,7,8],[9,10,11],[12,13,14],[15,16,17],[18,19,20],[21,22,23],
  [0,9,21],[3,10,18],[6,11,15],[1,4,7],[16,19,22],[8,12,17],[5,13,20],[2,14,23]
];

function initMorris() {
  gameState.morris = { board: Array(24).fill(null), turn: "w", toPlace: { w: 9, b: 9 }, selected: null, mustRemove: false, winner: null };
}
function morrisIsMill(b, i, c) { return MORRIS_MILLS.some(m => m.includes(i) && m.every(k => b[k] === c)); }
function morrisCount(b, c) { return b.filter(x => x === c).length; }

function clickMorrisPoint(idx) {
  const g = gameState.morris;
  if (!g || g.winner || !canPlayTurn(g.turn)) return;
  const opp = g.turn === "w" ? "b" : "w";

  if (g.mustRemove) {
    if (g.board[idx] !== opp) return;
    const allInMill = g.board.every((v, i) => v !== opp || morrisIsMill(g.board, i, opp));
    if (morrisIsMill(g.board, idx, opp) && !allInMill) {
      showRichToast("Dokuz Taş", "Önce üçlü dışındaki rakip taşını al!");
      return;
    }
    g.board[idx] = null;
    g.mustRemove = false;
    playGameSound("capture");
    if (g.toPlace[opp] === 0 && morrisCount(g.board, opp) < 3) { g.winner = g.turn; playOutcomeSound(g.winner); }
    else g.turn = opp;
    sendGameSync({ type: "game-move", game: "morris", state: g });
    renderMorris();
    return;
  }

  if (g.toPlace[g.turn] > 0) {
    if (g.board[idx] !== null) return;
    g.board[idx] = g.turn;
    g.toPlace[g.turn]--;
    playGameSound("stone");
    if (morrisIsMill(g.board, idx, g.turn)) g.mustRemove = true;
    else g.turn = opp;
    sendGameSync({ type: "game-move", game: "morris", state: g });
    renderMorris();
    return;
  }

  if (g.board[idx] === g.turn) {
    g.selected = g.selected === idx ? null : idx;
    renderMorris();
    return;
  }
  if (g.selected !== null && g.board[idx] === null) {
    const canFly = morrisCount(g.board, g.turn) <= 3;
    if (!canFly && !MORRIS_ADJ[g.selected].includes(idx)) return;
    g.board[idx] = g.turn;
    g.board[g.selected] = null;
    g.selected = null;
    playGameSound("stone");
    if (morrisIsMill(g.board, idx, g.turn)) g.mustRemove = true;
    else g.turn = opp;
    sendGameSync({ type: "game-move", game: "morris", state: g });
    renderMorris();
  }
}

let morrisCamStream = null;
let morrisCamActive = false;

function stopMorrisCam() {
  morrisCamActive = false;
  if (morrisCamStream) {
    morrisCamStream.getTracks().forEach(t => { try { t.stop(); } catch (_) {} });
    morrisCamStream = null;
  }
}

async function toggleMorrisCam() {
  if (morrisCamActive) {
    stopMorrisCam();
    renderMorris();
    return;
  }
  try {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    } catch (_) {
      stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    }
    morrisCamStream = stream;
    morrisCamActive = true;
    renderMorris();
    showRichToast("📷 Kamera Modu Açıldı!", "Tahta artık canlı arka kameranın üzerinde — masanın üstünde gibi oyna!");
  } catch (_) {
    showRichToast("Kamera Açılamadı", "Kamera izni verilmedi veya bu cihazda kamera bulunamadı.");
  }
}

function renderMorris() {
  const g = gameState.morris;
  const playEl = document.getElementById("gamePlayView");
  const myTurn = canPlayTurn(g.turn);
  let status = gameState.waitingAccept
    ? `⏳ ${escapeHtml(gameState.peerName)} daveti kabul etmesi bekleniyor...`
    : g.winner
      ? `🏆 Kazanan: ${g.winner === gameState.mySide ? "Sen!" : escapeHtml(gameState.peerName)}`
      : g.mustRemove
        ? (myTurn ? "✨ Üçlü yaptın! Rakipten 1 taş al!" : `⏳ ${escapeHtml(gameState.peerName)} taş seçiyor...`)
        : myTurn
          ? (g.toPlace[g.turn] > 0 ? `🟢 Sıra Sende! Taş koy (Kalan: ${g.toPlace[g.turn]})` : "🟢 Sıra Sende! Taşını hareket ettir")
          : `⏳ Sıra ${escapeHtml(gameState.peerName)} tarafında...`;

  const lineColor = morrisCamActive ? "#fde047" : "#e5cfa3";
  const lines = [[0,2],[2,23],[23,21],[21,0],[3,5],[5,20],[20,18],[18,3],[6,8],[8,17],[17,15],[15,6],[1,7],[9,11],[12,14],[16,22]]
    .map(([a, b]) => `<line x1="${MORRIS_COORDS[a][0]}" y1="${MORRIS_COORDS[a][1]}" x2="${MORRIS_COORDS[b][0]}" y2="${MORRIS_COORDS[b][1]}" stroke="${lineColor}" stroke-width="${morrisCamActive ? 2.4 : 2.1}" stroke-linecap="round"/>`).join("");

  const pts = MORRIS_COORDS.map(([x, y], i) => {
    const val = g.board[i];
    const sel = g.selected === i;
    const fill = val === "w" ? "url(#mWhiteGrad)" : val === "b" ? "url(#mBlackGrad)" : (morrisCamActive ? "rgba(15,23,42,0.65)" : "#5c4a38");
    const stroke = sel ? "#facc15" : val === "w" ? "#92400e" : val === "b" ? "#e2e8f0" : lineColor;
    return `<circle cx="${x}" cy="${y}" r="${val ? 6.8 : 4.0}" fill="${fill}" stroke="${stroke}" stroke-width="${sel ? 2.6 : 1.7}" style="cursor:pointer;filter:drop-shadow(0 1.5px 2px rgba(0,0,0,0.65));" onclick="clickMorrisPoint(${i})"/>`;
  }).join("");

  const defs = `
    <defs>
      <radialGradient id="mWhiteGrad" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#ffffff"/>
        <stop offset="65%" stop-color="#f3e8d2"/>
        <stop offset="100%" stop-color="#c4a472"/>
      </radialGradient>
      <radialGradient id="mBlackGrad" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#64748b"/>
        <stop offset="55%" stop-color="#1e293b"/>
        <stop offset="100%" stop-color="#020617"/>
      </radialGradient>
    </defs>
  `;

  const wOn = morrisCount(g.board, "w") + g.toPlace.w;
  const bOn = morrisCount(g.board, "b") + g.toPlace.b;
  const hud = renderBoardHud(`Taş: <strong>${wOn}</strong>`, `Taş: <strong>${bOn}</strong>`, g.turn, g.winner);
  const isFs = typeof boardFullscreen !== "undefined" && boardFullscreen;
  const fsMenu = isFs ? `
    <button type="button" class="fs-fab" onclick="toggleFsDrawer()" title="Menü">☰</button>
    <div id="fsDrawer" class="fs-drawer" style="display:none;">
      <div style="font-size:12px;font-weight:700;color:#fde047;">${status}</div>
      <button class="btn btn-sm ${morrisCamActive ? "btn-primary" : ""}" onclick="toggleFsDrawer();toggleMorrisCam();">${morrisCamActive ? "📷 Kamerayı Kapat" : "📷 Kamera Üstünde Oyna"}</button>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(false);">📞 Ara</button>
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(true);">📹 Görüntü</button>
      </div>
      <button class="btn btn-sm" onclick="toggleBoardFullscreen()">🗗 Normal Boyut</button>
      <button class="btn btn-sm" onclick="initMorris();sendGameSync({type:'game-reset',game:'morris'});renderMorris();">🔄 Yeni Oyun</button>
      <button class="btn btn-sm btn-danger" onclick="setBoardFullscreen(false);showGameMenu();">← Oyunlara Dön</button>
    </div>` : "";

  playEl.innerHTML = `
    ${fsMenu}
    ${hud}
    ${renderWaitingOverlayHtml()}
    <div class="board-status fs-hide" style="${morrisCamActive ? "background:rgba(15,23,42,0.78);color:#fff;backdrop-filter:blur(6px);" : ""}">${status}</div>
    <div class="morris-wrap ${morrisCamActive ? "morris-ar" : "morris-wood"}">
      ${morrisCamActive ? `<video id="morrisCamBg" autoplay playsinline muted class="morris-cam-bg"></video>` : ""}
      <svg viewBox="0 0 100 100" style="position:relative;z-index:2;">${defs}${lines}${pts}</svg>
    </div>
    <div class="fs-hide" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <span style="font-size:12px;color:var(--muted);">🟢 Rakip: ${escapeHtml(gameState.peerName)} (${gameState.mySide === "w" ? "⚪ Krem Taş" : "⚫ Koyu Taş"})</span>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-sm ${morrisCamActive ? "btn-primary" : ""}" onclick="toggleMorrisCam()">${morrisCamActive ? "📷 Kamerayı Kapat" : "📷 Kamera Üstünde Oyna"}</button>
        <button class="btn btn-sm" onclick="toggleBoardFullscreen()">⛶ Tam Ekran</button>
        <button class="btn btn-sm" onclick="initMorris();sendGameSync({type:'game-reset',game:'morris'});renderMorris();">🔄 Yeni Oyun</button>
      </div>
    </div>
  `;

  if (morrisCamActive && morrisCamStream) {
    const v = document.getElementById("morrisCamBg");
    if (v) {
      v.srcObject = morrisCamStream;
      v.play().catch(() => {});
    }
  }
}

// =========================================================================
// 2) TÜRK DAMASI
// =========================================================================
function initDama() {
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (let c = 0; c < 8; c++) {
    b[1][c] = { color: "b", king: false };
    b[2][c] = { color: "b", king: false };
    b[5][c] = { color: "w", king: false };
    b[6][c] = { color: "w", king: false };
  }
  gameState.dama = { board: b, turn: "w", selected: null, chainPiece: null, winner: null };
}

function getDamaMoves(board, r, c) {
  const p = board[r][c];
  if (!p) return [];
  const dirs = p.king ? [[-1,0],[1,0],[0,-1],[0,1]] : p.color === "w" ? [[-1,0],[0,-1],[0,1]] : [[1,0],[0,-1],[0,1]];
  const moves = [];
  for (const [dr, dc] of dirs) {
    if (p.king) {
      let nr = r + dr, nc = c + dc, jumped = null;
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const cell = board[nr][nc];
        if (!cell) moves.push({ r: nr, c: nc, cap: jumped });
        else if (cell.color !== p.color && !jumped) jumped = [nr, nc];
        else break;
        nr += dr; nc += dc;
      }
    } else {
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        if (!board[nr][nc]) moves.push({ r: nr, c: nc, cap: null });
        else if (board[nr][nc].color !== p.color) {
          const jr = nr + dr, jc = nc + dc;
          if (jr >= 0 && jr < 8 && jc >= 0 && jc < 8 && !board[jr][jc]) moves.push({ r: jr, c: jc, cap: [nr, nc] });
        }
      }
    }
  }
  return moves;
}

function clickDamaSq(r, c) {
  const g = gameState.dama;
  if (!g || g.winner || !canPlayTurn(g.turn)) return;
  const cell = g.board[r][c];

  // Çoklu yeme zincirindeyken sadece aynı taşla yemeye devam edilebilir!
  if (g.chainPiece) {
    const [cr, cc] = g.chainPiece;
    const capMoves = getDamaMoves(g.board, cr, cc).filter(m => m.cap);
    const mv = capMoves.find(m => m.r === r && m.c === c);
    if (!mv) return;
    applyDamaMove(g, cr, cc, mv);
    return;
  }

  if (cell && cell.color === g.turn) { g.selected = [r, c]; renderDama(); return; }
  if (!g.selected) return;
  const [sr, sc] = g.selected;
  const mv = getDamaMoves(g.board, sr, sc).find(m => m.r === r && m.c === c);
  if (!mv) return;
  applyDamaMove(g, sr, sc, mv);
}

function applyDamaMove(g, sr, sc, mv) {
  playGameSound(mv.cap ? "capture" : "stone");
  const piece = g.board[sr][sc];
  g.board[mv.r][mv.c] = piece;
  g.board[sr][sc] = null;
  if (mv.cap) g.board[mv.cap[0]][mv.cap[1]] = null;
  if ((piece.color === "w" && mv.r === 0) || (piece.color === "b" && mv.r === 7)) piece.king = true;

  const opp = g.turn === "w" ? "b" : "w";
  if (g.board.flat().filter(x => x && x.color === opp).length === 0) {
    g.selected = null;
    g.chainPiece = null;
    g.winner = g.turn;
    playOutcomeSound(g.winner);
  } else if (mv.cap) {
    // Aynı taşla ileri/sağa/sola (damaysa her yöne) başka taş yiyebiliyor mu?
    const moreCaps = getDamaMoves(g.board, mv.r, mv.c).filter(m => m.cap);
    if (moreCaps.length > 0) {
      g.chainPiece = [mv.r, mv.c];
      g.selected = [mv.r, mv.c];
    } else {
      g.chainPiece = null;
      g.selected = null;
      g.turn = opp;
    }
  } else {
    g.chainPiece = null;
    g.selected = null;
    g.turn = opp;
  }
  sendGameSync({ type: "game-move", game: "dama", state: g });
  renderDama();
}

function renderDama() {
  const g = gameState.dama;
  const playEl = document.getElementById("gamePlayView");
  let legal = [];
  if (g.chainPiece) {
    legal = getDamaMoves(g.board, g.chainPiece[0], g.chainPiece[1]).filter(m => m.cap);
  } else if (g.selected) {
    legal = getDamaMoves(g.board, g.selected[0], g.selected[1]);
  }
  const status = gameState.waitingAccept
    ? `⏳ ${escapeHtml(gameState.peerName)} daveti kabul etmesi bekleniyor...`
    : g.winner
      ? `🏆 Kazanan: ${g.winner === gameState.mySide ? "Sen!" : escapeHtml(gameState.peerName)}`
      : canPlayTurn(g.turn)
        ? (g.chainPiece ? "🔥 Zincirleme Yeme! Aynı taşla yemeye devam et!" : "🟢 Sıra Sende! Hamleni yap")
        : `⏳ Sıra ${escapeHtml(gameState.peerName)} tarafında...`;

  let cells = "";
  const flipDama = gameState.mySide === "b";
  for (let ri = 0; ri < 8; ri++) {
    const r = flipDama ? 7 - ri : ri;
    for (let ci = 0; ci < 8; ci++) {
      const c = flipDama ? 7 - ci : ci;
      const p = g.board[r][c];
      const isSel = g.selected && g.selected[0] === r && g.selected[1] === c;
      const isLeg = legal.some(m => m.r === r && m.c === c);
      cells += `<div class="sq ${(r + c) % 2 === 0 ? "light" : "dark"} ${isSel ? "selected" : ""} ${isLeg ? "legal" : ""}" onclick="clickDamaSq(${r},${c})">${p ? `<div class="dama-piece ${p.color}">${p.king ? "👑" : ""}</div>` : ""}</div>`;
    }
  }
  const isFs = typeof boardFullscreen !== "undefined" && boardFullscreen;
  const fsMenu = isFs ? `
    <button type="button" class="fs-fab" onclick="toggleFsDrawer()" title="Menü">☰</button>
    <div id="fsDrawer" class="fs-drawer" style="display:none;">
      <div style="font-size:12px;font-weight:700;color:#fde047;">${status}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(false);">📞 Ara</button>
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(true);">📹 Görüntü</button>
      </div>
      <button class="btn btn-sm" onclick="toggleBoardFullscreen()">🗗 Normal Boyut</button>
      <button class="btn btn-sm" onclick="initDama();sendGameSync({type:'game-reset',game:'dama'});renderDama();">🔄 Yeni Oyun</button>
      <button class="btn btn-sm btn-danger" onclick="setBoardFullscreen(false);showGameMenu();">← Oyunlara Dön</button>
    </div>` : "";
  const wLeft = g.board.flat().filter(x => x && x.color === "w").length;
  const bLeft = g.board.flat().filter(x => x && x.color === "b").length;
  const hud = renderBoardHud(`Kalan Taş: <strong>${wLeft}/16</strong>`, `Kalan Taş: <strong>${bLeft}/16</strong>`, g.turn, g.winner);
  playEl.innerHTML = `
    ${fsMenu}
    ${hud}
    ${renderWaitingOverlayHtml()}
    <div class="board-status fs-hide">${status}</div>
    <div class="board8-wrap">
      <img class="board8-bg-img" src="/static/chess_board.jpg" alt="Sedef Dama" draggable="false" />
      <div class="board-grid-8">${cells}</div>
    </div>
    <div class="fs-hide" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <span style="font-size:12px;color:var(--muted);">🟢 Rakip: ${escapeHtml(gameState.peerName)} (${gameState.mySide === "w" ? "⚪ Sensin" : "⚫ Sensin"})</span>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-sm" onclick="toggleBoardFullscreen()">⛶ Tam Ekran</button>
        <button class="btn btn-sm" onclick="initDama();sendGameSync({type:'game-reset',game:'dama'});renderDama();">🔄</button>
      </div>
    </div>
  `;
}

// =========================================================================
// 3) SATRANÇ
// =========================================================================
const CHESS_GLYPHS = { wK:"♔", wQ:"♕", wR:"♖", wB:"♗", wN:"♘", wP:"♙", bK:"♚", bQ:"♛", bR:"♜", bB:"♝", bN:"♞", bP:"♟" };

function initChess() {
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  const back = ["R","N","B","Q","K","B","N","R"];
  for (let c = 0; c < 8; c++) { b[0][c] = "b" + back[c]; b[1][c] = "bP"; b[6][c] = "wP"; b[7][c] = "w" + back[c]; }
  gameState.chess = { board: b, turn: "w", selected: null, winner: null };
}

function getChessMoves(board, r, c) {
  const p = board[r][c]; if (!p) return [];
  const col = p[0], type = p[1], moves = [];
  const inB = (x, y) => x >= 0 && x < 8 && y >= 0 && y < 8;
  const slide = (dirs) => {
    for (const [dr, dc] of dirs) {
      let nr = r + dr, nc = c + dc;
      while (inB(nr, nc)) {
        if (!board[nr][nc]) moves.push([nr, nc]);
        else { if (board[nr][nc][0] !== col) moves.push([nr, nc]); break; }
        nr += dr; nc += dc;
      }
    }
  };
  if (type === "P") {
    const dir = col === "w" ? -1 : 1, sr = col === "w" ? 6 : 1;
    if (inB(r + dir, c) && !board[r + dir][c]) {
      moves.push([r + dir, c]);
      if (r === sr && !board[r + 2 * dir][c]) moves.push([r + 2 * dir, c]);
    }
    for (const dc of [-1, 1]) if (inB(r + dir, c + dc) && board[r + dir][c + dc] && board[r + dir][c + dc][0] !== col) moves.push([r + dir, c + dc]);
  } else if (type === "R") slide([[-1,0],[1,0],[0,-1],[0,1]]);
  else if (type === "B") slide([[-1,-1],[-1,1],[1,-1],[1,1]]);
  else if (type === "Q") slide([[-1,0],[1,0],[0,-1],[0,1],[-1,-1],[-1,1],[1,-1],[1,1]]);
  else if (type === "N") for (const [dr, dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) { const nr = r + dr, nc = c + dc; if (inB(nr, nc) && (!board[nr][nc] || board[nr][nc][0] !== col)) moves.push([nr, nc]); }
  else if (type === "K") for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) { const nr = r + dr, nc = c + dc; if (inB(nr, nc) && (!board[nr][nc] || board[nr][nc][0] !== col)) moves.push([nr, nc]); }
  return moves;
}

function clickChessSq(r, c) {
  const g = gameState.chess;
  if (!g || g.winner || !canPlayTurn(g.turn)) return;
  const p = g.board[r][c];
  if (p && p[0] === g.turn) { g.selected = [r, c]; renderChess(); return; }
  if (!g.selected) return;
  const [sr, sc] = g.selected;
  if (!getChessMoves(g.board, sr, sc).some(([lr, lc]) => lr === r && lc === c)) return;
  const moving = g.board[sr][sc], cap = g.board[r][c];
  playGameSound(cap ? "capture" : "stone");
  g.board[r][c] = (moving[1] === "P" && (r === 0 || r === 7)) ? (moving[0] + "Q") : moving;
  g.board[sr][sc] = null; g.selected = null;
  if (cap && cap[1] === "K") { g.winner = g.turn; playOutcomeSound(g.winner); }
  else g.turn = g.turn === "w" ? "b" : "w";
  sendGameSync({ type: "game-move", game: "chess", state: g });
  renderChess();
}

function renderChess() {
  const g = gameState.chess;
  const playEl = document.getElementById("gamePlayView");
  const legal = g.selected ? getChessMoves(g.board, g.selected[0], g.selected[1]) : [];
  const status = gameState.waitingAccept
    ? `⏳ ${escapeHtml(gameState.peerName)} daveti kabul etmesi bekleniyor...`
    : g.winner
      ? `🏆 Şah Mat! Kazanan: ${g.winner === gameState.mySide ? "Sen!" : escapeHtml(gameState.peerName)}`
      : canPlayTurn(g.turn) ? "🟢 Sıra Sende! Taşını oyna" : `⏳ Sıra ${escapeHtml(gameState.peerName)} tarafında...`;

  let cells = "";
  const flipChess = gameState.mySide === "b";
  for (let ri = 0; ri < 8; ri++) {
    const r = flipChess ? 7 - ri : ri;
    for (let ci = 0; ci < 8; ci++) {
      const c = flipChess ? 7 - ci : ci;
      const p = g.board[r][c];
      const isSel = g.selected && g.selected[0] === r && g.selected[1] === c;
      const isLeg = legal.some(([lr, lc]) => lr === r && lc === c);
      const pieceHtml = p ? `<span class="${p[0] === "w" ? "chess-w" : "chess-b"}">${CHESS_GLYPHS[p]}</span>` : "";
      cells += `<div class="sq ${(r + c) % 2 === 0 ? "light" : "dark"} ${isSel ? "selected" : ""} ${isLeg ? "legal" : ""}" onclick="clickChessSq(${r},${c})">${pieceHtml}</div>`;
    }
  }
  const isFs = typeof boardFullscreen !== "undefined" && boardFullscreen;
  const fsMenu = isFs ? `
    <button type="button" class="fs-fab" onclick="toggleFsDrawer()" title="Menü">☰</button>
    <div id="fsDrawer" class="fs-drawer" style="display:none;">
      <div style="font-size:12px;font-weight:700;color:#fde047;">${status}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(false);">📞 Ara</button>
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(true);">📹 Görüntü</button>
      </div>
      <button class="btn btn-sm" onclick="toggleBoardFullscreen()">🗗 Normal Boyut</button>
      <button class="btn btn-sm" onclick="initChess();sendGameSync({type:'game-reset',game:'chess'});renderChess();">🔄 Yeni Oyun</button>
      <button class="btn btn-sm btn-danger" onclick="setBoardFullscreen(false);showGameMenu();">← Oyunlara Dön</button>
    </div>` : "";
  const wChess = g.board.flat().filter(x => x && x[0] === "w").length;
  const bChess = g.board.flat().filter(x => x && x[0] === "b").length;
  const hud = renderBoardHud(`Kalan Taş: <strong>${wChess}/16</strong>`, `Kalan Taş: <strong>${bChess}/16</strong>`, g.turn, g.winner);
  playEl.innerHTML = `
    ${fsMenu}
    ${hud}
    ${renderWaitingOverlayHtml()}
    <div class="board-status fs-hide">${status}</div>
    <div class="board8-wrap">
      <img class="board8-bg-img" src="/static/chess_board.jpg" alt="Sedef Dama" draggable="false" />
      <div class="board-grid-8">${cells}</div>
    </div>
    <div class="fs-hide" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
      <span style="font-size:12px;color:var(--muted);">🟢 Rakip: ${escapeHtml(gameState.peerName)} (${gameState.mySide === "w" ? "♔ Beyaz" : "♚ Siyah"})</span>
      <div style="display:flex;gap:6px;">
        <button class="btn btn-sm" onclick="toggleBoardFullscreen()">⛶ Tam Ekran</button>
        <button class="btn btn-sm" onclick="initChess();sendGameSync({type:'game-reset',game:'chess'});renderChess();">🔄</button>
      </div>
    </div>
  `;
}

// =========================================================================
// 4) İSİM - ŞEHİR (6 KATEGORİ: İsim, Şehir, Hayvan, Bitki, Eşya, Artist!)
// =========================================================================
function openIsimSehirView() {
  gameState.current = "isimsehir";
  document.getElementById("gameModalTitle").textContent = GAME_TITLES.isimsehir;
  document.getElementById("gameBackBtn").style.display = "inline-flex";
  document.getElementById("gameMenuView").style.display = "none";
  document.getElementById("gamePlayView").style.display = "flex";
  if (typeof setBoardFullscreen === "function") setBoardFullscreen(true);
  joinIsimSehirRoom(gameState.isRoom || "OYUN-1");
}

function joinIsimSehirRoom(code) {
  gameState.isRoom = (code || "OYUN-1").trim().toUpperCase();
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "isim-sehir-join", roomCode: gameState.isRoom }));
  }
  renderIsimSehir();
}

function startIsimSehirRound() {
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "isim-sehir-start", roomCode: gameState.isRoom }));
  }
}

function submitIsimSehir(finishNow = false) {
  const answers = {
    isim: ((document.getElementById("is_isim") || {}).value || "").trim(),
    sehir: ((document.getElementById("is_sehir") || {}).value || "").trim(),
    hayvan: ((document.getElementById("is_hayvan") || {}).value || "").trim(),
    bitki: ((document.getElementById("is_bitki") || {}).value || "").trim(),
    esya: ((document.getElementById("is_esya") || {}).value || "").trim(),
    artist: ((document.getElementById("is_artist") || {}).value || "").trim()
  };
  if (state.ws && state.ws.readyState === WebSocket.OPEN) {
    state.ws.send(JSON.stringify({ type: "isim-sehir-submit", roomCode: gameState.isRoom, answers, finishNow }));
  }
}

function renderIsimSehir() {
  clearInterval(gameState.isTimerInterval);
  const playEl = document.getElementById("gamePlayView");
  const st = gameState.isState;
  if (!st || st.roomCode !== gameState.isRoom) {
    playEl.innerHTML = `<div class="board-status">Odaya bağlanılıyor...</div>`;
    return;
  }

  const playersHtml = (st.players || []).map((p, idx) => `
    <div class="score-row">
      <span>${idx === 0 ? "🥇 " : ""}${escapeHtml(p.name)} ${p.submitted && st.status === "playing" ? "✅" : ""}</span>
      <strong>${p.score} puan</strong>
    </div>
  `).join("");

  const roomBar = `
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
      <input id="isRoomInput" type="text" value="${escapeHtml(st.roomCode)}" style="flex:1;min-width:90px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--surface-2);font-weight:700;" />
      <button class="btn btn-sm" onclick="joinIsimSehirRoom(document.getElementById('isRoomInput').value)">Odaya Gir</button>
      <button class="btn btn-primary btn-sm" onclick="openRoomInviteModal('isimsehir', '${escapeHtml(st.roomCode)}')">📨 Davet Et</button>
    </div>
    <div style="font-size:12px;color:var(--muted);">Oda: <strong>${escapeHtml(st.roomCode)}</strong> • ${st.players.length} oyuncu bağlı (15+ kişiye kadar!)</div>
  `;

  if (st.status === "lobby") {
    const isHost = !st.hostId || st.hostId === state.myId;
    const enough = (st.players || []).length >= 2;
    const startBtn = isHost
      ? `<button class="btn btn-primary" onclick="startIsimSehirRound()" ${enough ? "" : "disabled style='opacity:0.55;cursor:not-allowed;'"}>${enough ? "🚀 Herkes Bağlandı — Harf Çek ve Başlat!" : "⏳ En az 2 kişi bağlanınca başlatabilirsin"}</button>`
      : `<div style="font-size:12.5px;text-align:center;color:var(--muted);">⏳ Oda kurucusunun oyunu başlatması bekleniyor...</div>`;
    playEl.innerHTML = `${roomBar}<div class="board-status">📝 Lobi — Herkes katılınca süre başlar (${st.players.length} kişi bağlı)</div><div style="display:flex;flex-direction:column;gap:5px;">${playersHtml}</div>${startBtn}`;
  } else if (st.status === "playing") {
    const me = st.players.find(p => p.id === state.myId);
    const submitted = me && me.submitted;
    playEl.innerHTML = `
      ${roomBar}
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 10px;border-radius:12px;background:var(--primary-soft);border:1px solid var(--primary);">
        <div style="display:flex;align-items:center;gap:10px;">
          <div class="is-letter-badge">${escapeHtml(st.letter)}</div>
          <div>
            <div style="font-weight:800;font-size:14px;">Tur #${st.round} • "${escapeHtml(st.letter)}" Harfi</div>
            <div style="font-size:12px;color:var(--muted);">Farklı: 10 puan • Aynı: 5 puan</div>
          </div>
        </div>
        <div id="isCountdown" style="font-size:18px;font-weight:900;">60s</div>
      </div>
      <div class="is-grid">
        <div class="field"><label>İsim</label><input id="is_isim" placeholder="${escapeHtml(st.letter)}..." ${submitted ? "disabled" : ""} /></div>
        <div class="field"><label>Şehir</label><input id="is_sehir" placeholder="${escapeHtml(st.letter)}..." ${submitted ? "disabled" : ""} /></div>
        <div class="field"><label>Hayvan</label><input id="is_hayvan" placeholder="${escapeHtml(st.letter)}..." ${submitted ? "disabled" : ""} /></div>
        <div class="field"><label>Bitki</label><input id="is_bitki" placeholder="${escapeHtml(st.letter)}..." ${submitted ? "disabled" : ""} /></div>
        <div class="field"><label>Eşya</label><input id="is_esya" placeholder="${escapeHtml(st.letter)}..." ${submitted ? "disabled" : ""} /></div>
        <div class="field"><label>Artist</label><input id="is_artist" placeholder="${escapeHtml(st.letter)}..." ${submitted ? "disabled" : ""} /></div>
      </div>
      <div style="display:flex;gap:8px;">
        <button class="btn btn-primary" style="flex:1;" onclick="submitIsimSehir(false)" ${submitted ? "disabled" : ""}>${submitted ? "✅ Gönderildi" : "✓ Gönder"}</button>
        <button class="btn btn-sm" onclick="submitIsimSehir(true)">⏹️ Turu Bitir</button>
      </div>
    `;
    gameState.isTimerInterval = setInterval(() => {
      const el = document.getElementById("isCountdown");
      if (!el) return clearInterval(gameState.isTimerInterval);
      const left = Math.max(0, Math.ceil((st.endsAt - Date.now()) / 1000));
      el.textContent = left + "s";
      if (left <= 0) { clearInterval(gameState.isTimerInterval); submitIsimSehir(true); }
    }, 500);
  } else if (st.status === "results") {
    const resObj = st.lastResults || {};
    const detailsHtml = Object.values(resObj).map(r => `
      <div style="padding:8px 10px;border-radius:10px;border:1px solid var(--border);background:var(--surface-2);font-size:12px;">
        <div style="display:flex;justify-content:space-between;font-weight:800;margin-bottom:4px;">
          <span>${escapeHtml(r.name)}</span>
          <span style="color:var(--success);">+${r.roundPts} puan (Toplam: ${r.totalPts})</span>
        </div>
        <div style="color:var(--muted);">
          İsim: <b>${escapeHtml((r.details.isim && r.details.isim.word) || "-")}</b> (${(r.details.isim && r.details.isim.pts) || 0}) •
          Şehir: <b>${escapeHtml((r.details.sehir && r.details.sehir.word) || "-")}</b> (${(r.details.sehir && r.details.sehir.pts) || 0}) •
          Hayvan: <b>${escapeHtml((r.details.hayvan && r.details.hayvan.word) || "-")}</b> (${(r.details.hayvan && r.details.hayvan.pts) || 0}) •
          Bitki: <b>${escapeHtml((r.details.bitki && r.details.bitki.word) || "-")}</b> (${(r.details.bitki && r.details.bitki.pts) || 0}) •
          Eşya: <b>${escapeHtml((r.details.esya && r.details.esya.word) || "-")}</b> (${(r.details.esya && r.details.esya.pts) || 0}) •
          Artist: <b>${escapeHtml((r.details.artist && r.details.artist.word) || "-")}</b> (${(r.details.artist && r.details.artist.pts) || 0})
        </div>
      </div>
    `).join("");
    playEl.innerHTML = `${roomBar}<div class="board-status">🏆 Tur #${st.round} ("${escapeHtml(st.letter)}") Sonuçları</div><div style="display:flex;flex-direction:column;gap:6px;">${detailsHtml}</div><div style="display:flex;flex-direction:column;gap:4px;">${playersHtml}</div><button class="btn btn-primary" onclick="startIsimSehirRound()">🎲 Yeni Harf Çek</button>`;
  }
}

// =========================================================================
// 5) KELİME AVI / ADAM ASMACA (KARŞILIKLI)
// =========================================================================
const HANGMAN_WORDS = [
  { w: "KAPADOKYA", h: "Peribacaları ile ünlü bölge" },
  { w: "KAHVALTI", h: "Günün ilk öğünü" },
  { w: "TELEFON", h: "Uzakları yakın eden cihaz" },
  { w: "KARADENİZ", h: "Türkiye'nin kuzeyindeki deniz" },
  { w: "BAKLAVA", h: "Bayramların vazgeçilmez tatlısı" },
  { w: "İSTANBUL", h: "İki kıtayı birleştiren şehir" },
  { w: "BİSİKLET", h: "İki tekerlekli araç" },
  { w: "KÜTÜPHANE", h: "Kitapların evi" },
  { w: "BULMACA", h: "Zihin açan oyun" },
  { w: "ÇAYDANLIK", h: "Türk evinin baş tacı" },
  { w: "GÖKKUŞAĞI", h: "Yağmurdan sonra gökte çıkar" },
  { w: "ZEYTİNYAĞI", h: "Ege mutfağının vazgeçilmezi" },
  { w: "ŞEMSİYE", h: "Yağmurda bizi korur" },
  { w: "ÖĞRETMEN", h: "Bize okuyup yazmayı öğretir" },
  { w: "PENCERE", h: "Odaya gün ışığı getirir" }
];
const TR_ALPHA = "ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ".split("");

function initHangman(customWord, customHint) {
  const pick = customWord
    ? { w: customWord.toLocaleUpperCase("tr-TR").replace(/[^ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ]/g, ""), h: customHint || "Rakibin seçtiği kelime" }
    : HANGMAN_WORDS[Math.floor(Math.random() * HANGMAN_WORDS.length)];
  gameState.hangman = {
    word: pick.w || "TELEFON",
    hint: pick.h,
    guessed: [],
    wrong: 0,
    maxWrong: 6,
    turn: customWord ? (gameState.mySide === "w" ? "b" : "w") : "w",
    setter: customWord ? gameState.mySide : null,
    scores: gameState.hangman ? { ...gameState.hangman.scores } : { w: 0, b: 0 },
    status: "playing", // playing | won | lost
    winner: null
  };
}

function sendCustomHangmanWord() {
  const wEl = document.getElementById("hmCustomWord");
  const hEl = document.getElementById("hmCustomHint");
  const raw = (wEl ? wEl.value : "").trim();
  const clean = raw.toLocaleUpperCase("tr-TR").replace(/[^ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ]/g, "");
  if (clean.length < 3) {
    showRichToast("Kelime Çok Kısa", "En az 3 harfli bir Türkçe kelime yaz kankam.");
    return;
  }
  initHangman(clean, (hEl ? hEl.value : "").trim() || "Arkadaşının seçtiği gizli kelime");
  sendGameSync({ type: "game-move", game: "hangman", state: gameState.hangman });
  renderHangman();
  showRichToast("🔤 Kelime Gönderildi!", "Rakibin şimdi harfleri tahmin edecek!");
}

function guessHangmanLetter(ch) {
  const g = gameState.hangman;
  if (!g || g.status !== "playing" || g.guessed.includes(ch)) return;
  if (gameState.waitingAccept) {
    showRichToast("Davet Bekleniyor", `${gameState.peerName} önce ekranındaki 'Kabul Et' butonuna basmalı.`);
    return;
  }
  if (!canPlayTurn(g.turn)) {
    showRichToast("Sıra Rakipte", `Şu an harf seçme sırası ${gameState.peerName} tarafında.`);
    return;
  }
  g.guessed.push(ch);
  if (g.word.includes(ch)) {
    g.scores[g.turn] += 10;
    const allFound = g.word.split("").every(c => g.guessed.includes(c));
    if (allFound) {
      g.status = "won";
      g.winner = g.turn;
      g.scores[g.turn] += 20;
      playOutcomeSound(g.winner);
    }
  } else {
    g.wrong++;
    if (g.wrong >= g.maxWrong) {
      g.status = "lost";
      playGameSound("lose");
      if (typeof showCenterAlert === "function") {
        showCenterAlert("😅", "Hak Bitti!", `Gizli kelime: ${g.word}`);
      }
    } else if (!g.setter) {
      g.turn = g.turn === "w" ? "b" : "w";
    }
  }
  sendGameSync({ type: "game-move", game: "hangman", state: g });
  renderHangman();
}

function renderHangman() {
  const g = gameState.hangman;
  const playEl = document.getElementById("gamePlayView");
  const myTurn = canPlayTurn(g.turn);
  const status = gameState.waitingAccept
    ? `⏳ ${escapeHtml(gameState.peerName)} daveti kabul etmesi bekleniyor...`
    : g.status === "won"
      ? `🏆 Kelime bulundu (${g.word})! Kazanan: ${g.winner === gameState.mySide ? "Sen!" : escapeHtml(gameState.peerName)}`
      : g.status === "lost"
        ? `😅 Hak bitti! Gizli kelime: ${g.word}`
        : myTurn ? "🟢 Sıra Sende! Alttaki harflere tıkla veya klavyeden bas" : `⏳ ${escapeHtml(gameState.peerName)} harf tahmin ediyor...`;

  const showFull = g.status !== "playing" || g.setter === gameState.mySide;
  const displayWord = g.word.split("").map(c => (g.guessed.includes(c) || showFull) ? c : "_").join(" ");
  const hearts = "❤️".repeat(Math.max(0, g.maxWrong - g.wrong)) + "🖤".repeat(g.wrong);
  const keys = TR_ALPHA.map(ch => {
    const used = g.guessed.includes(ch);
    const hit = used && g.word.includes(ch);
    return `<button type="button" class="btn btn-sm ${hit ? "btn-success" : ""}" style="min-width:34px;opacity:${used ? 0.42 : 1};" ${used || g.status !== "playing" ? "disabled" : ""} onclick="guessHangmanLetter('${ch}')">${ch}</button>`;
  }).join("");

  playEl.innerHTML = `
    <div class="board-status">${status}</div>
    <div style="text-align:center;padding:12px;border-radius:14px;background:var(--surface-2);border:1px solid var(--border);">
      <div style="font-size:12px;color:var(--muted);margin-bottom:6px;">💡 İpucu: <strong>${escapeHtml(g.hint)}</strong></div>
      <div style="font-size:26px;font-weight:900;letter-spacing:5px;margin:8px 0;">${displayWord}</div>
      <div style="font-size:16px;">${hearts}</div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:5px;justify-content:center;">${keys}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--border);">
      <input id="hmCustomWord" type="text" placeholder="Kendi kelimeni yazıp sor..." style="flex:1;min-width:130px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--surface-2);font-size:13px;" />
      <input id="hmCustomHint" type="text" placeholder="İpucu (isteğe bağlı)" style="flex:1;min-width:110px;padding:7px 10px;border-radius:9px;border:1px solid var(--border);background:var(--surface-2);font-size:13px;" />
      <button type="button" class="btn btn-primary btn-sm" onclick="sendCustomHangmanWord()">✍️ Sor</button>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <span style="font-size:12px;color:var(--muted);">Puan: Sen ${g.scores[gameState.mySide]} — ${escapeHtml(gameState.peerName)} ${g.scores[gameState.mySide === "w" ? "b" : "w"]}</span>
      <button type="button" class="btn btn-sm" onclick="initHangman();sendGameSync({type:'game-move',game:'hangman',state:gameState.hangman});renderHangman();">🔄 Yeni Kelime</button>
    </div>
  `;
}

// Allow physical keyboard typing during Kelime Avı!
document.addEventListener("keydown", (e) => {
  if (gameState.current !== "hangman") return;
  if (!document.getElementById("gameModal").classList.contains("open")) return;
  const tag = (document.activeElement && document.activeElement.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA") return;
  const ch = (e.key || "").toLocaleUpperCase("tr-TR");
  if (TR_ALPHA.includes(ch)) {
    guessHangmanLetter(ch);
  }
});

// =========================================================================
// 6) GENEL KÜLTÜR BİLGİ YARIŞMASI (150 SORU: 50 KOLAY + 50 ORTA + 50 ZOR!)
// =========================================================================
let QUIZ_BANK = {
  easy: [
    { id: "e01", q: "Türkiye'nin başkenti neresidir?", opts: ["İstanbul", "Ankara", "İzmir", "Bursa"], a: 1 },
    { id: "e02", q: "İstiklal Marşı'nın şairi kimdir?", opts: ["Namık Kemal", "Mehmet Akif Ersoy", "Yahya Kemal", "Necip Fazıl"], a: 1 }
  ],
  medium: [
    { id: "m01", q: "Osmanlı Devleti hangi yılda kurulmuştur?", opts: ["1071", "1299", "1453", "1923"], a: 1 }
  ],
  hard: [
    { id: "h01", q: "Divanü Lügati't-Türk adlı eseri kim yazmıştır?", opts: ["Yusuf Has Hacib", "Kaşgarlı Mahmud", "Edip Ahmet Yükneki", "Ali Şir Nevai"], a: 1 }
  ]
};

let QUIZ_BY_ID = {};
function rebuildQuizIndex() {
  QUIZ_BY_ID = {};
  for (const lvl of ["easy", "medium", "hard"]) {
    for (const item of (QUIZ_BANK[lvl] || [])) {
      QUIZ_BY_ID[item.id] = { ...item, level: lvl };
    }
  }
}
rebuildQuizIndex();

// Load full 150-question bank from server
(async function loadQuizBank() {
  try {
    const res = await fetch("/static/quiz_questions.json");
    if (res.ok) {
      QUIZ_BANK = await res.json();
      rebuildQuizIndex();
    }
  } catch (_) {}
})();

function getSeenQuizIds() {
  try { return JSON.parse(localStorage.getItem("oc_seen_quiz_ids") || "[]"); } catch (_) { return []; }
}
function markQuizIdsSeen(ids) {
  const merged = Array.from(new Set([...getSeenQuizIds(), ...ids]));
  localStorage.setItem("oc_seen_quiz_ids", JSON.stringify(merged));
}

function pickFromTier(tier, count, excludeSet) {
  const list = (QUIZ_BANK[tier] || []).slice();
  let fresh = list.filter(item => !excludeSet.has(item.id));
  if (fresh.length < count) {
    // Only reset this tier's seen history once all 50 in this tier are exhausted!
    const tierIds = new Set(list.map(x => x.id));
    const kept = getSeenQuizIds().filter(id => !tierIds.has(id));
    localStorage.setItem("oc_seen_quiz_ids", JSON.stringify(kept));
    fresh = list;
  }
  for (let i = fresh.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
  }
  return fresh.slice(0, count).map(x => x.id);
}

function pickQuizMatch(mode = "progressive") {
  const seen = new Set(getSeenQuizIds());
  let ids = [];
  if (mode === "easy") ids = pickFromTier("easy", 10, seen);
  else if (mode === "medium") ids = pickFromTier("medium", 10, seen);
  else if (mode === "hard") ids = pickFromTier("hard", 10, seen);
  else {
    // Kademeli: 3 Kolay -> 4 Orta -> 3 Zor!
    ids = [
      ...pickFromTier("easy", 3, seen),
      ...pickFromTier("medium", 4, seen),
      ...pickFromTier("hard", 3, seen)
    ];
  }
  markQuizIdsSeen(ids);
  return ids;
}

function initQuiz(mode = "progressive") {
  clearTimeout(gameState.quizAdvanceTimer);
  gameState.quiz = {
    mode,
    order: pickQuizMatch(mode),
    idx: 0,
    scores: { w: 0, b: 0 },
    answered: { w: null, b: null },
    reveal: false,
    finished: false
  };
}

function changeQuizMode(mode) {
  initQuiz(mode);
  sendGameSync({ type: "game-move", game: "quiz", state: gameState.quiz });
  renderQuiz();
}

function advanceQuizQuestion() {
  clearTimeout(gameState.quizAdvanceTimer);
  const g = gameState.quiz;
  if (!g || g.finished || !g.reveal) return;
  g.reveal = false;
  if (g.idx + 1 >= g.order.length) {
    g.finished = true;
    const ms = g.scores[gameState.mySide] || 0;
    const os = g.scores[gameState.mySide === "w" ? "b" : "w"] || 0;
    playOutcomeSound(ms > os ? true : (ms < os ? false : null));
  } else {
    g.idx++;
    g.answered = { w: null, b: null };
  }
  sendGameSync({ type: "game-move", game: "quiz", state: g });
  renderQuiz();
}

function answerQuiz(optIdx) {
  const g = gameState.quiz;
  if (!g || g.finished || g.reveal || gameState.waitingAccept) return;
  if (g.answered[gameState.mySide] !== null) return;
  const q = QUIZ_BY_ID[g.order[g.idx]];
  if (!q) return;
  g.answered[gameState.mySide] = optIdx;
  const isCorrect = optIdx === q.a;
  if (isCorrect) {
    const pts = q.level === "hard" ? 20 : q.level === "medium" ? 15 : 10;
    g.scores[gameState.mySide] += pts;
    playGameSound("turn");
  } else {
    playGameSound("lose");
  }

  if (g.answered.w !== null && g.answered.b !== null) {
    g.reveal = true;
    clearTimeout(gameState.quizAdvanceTimer);
    gameState.quizAdvanceTimer = setTimeout(() => {
      if (gameState.current === "quiz" && gameState.quiz && gameState.quiz.reveal) {
        advanceQuizQuestion();
      }
    }, 3200);
  }
  sendGameSync({ type: "game-move", game: "quiz", state: g });
  renderQuiz();
}

function renderQuiz() {
  const g = gameState.quiz;
  const playEl = document.getElementById("gamePlayView");
  const mySide = gameState.mySide;
  const oppSide = mySide === "w" ? "b" : "w";
  const myScore = g.scores[mySide];
  const oppScore = g.scores[oppSide];

  const modeBar = `
    <div style="display:flex;gap:5px;flex-wrap:wrap;justify-content:center;">
      <button class="btn btn-sm ${g.mode === "progressive" ? "btn-primary" : ""}" onclick="changeQuizMode('progressive')">🚀 Kademeli</button>
      <button class="btn btn-sm ${g.mode === "easy" ? "btn-primary" : ""}" onclick="changeQuizMode('easy')">🟢 Kolay (50)</button>
      <button class="btn btn-sm ${g.mode === "medium" ? "btn-primary" : ""}" onclick="changeQuizMode('medium')">🟡 Orta (50)</button>
      <button class="btn btn-sm ${g.mode === "hard" ? "btn-primary" : ""}" onclick="changeQuizMode('hard')">🔴 Zor (50)</button>
    </div>
  `;

  if (gameState.waitingAccept) {
    playEl.innerHTML = `${modeBar}<div class="board-status">⏳ ${escapeHtml(gameState.peerName)} daveti kabul etmesi bekleniyor...</div>`;
    return;
  }

  if (g.finished) {
    const winTxt = myScore > oppScore ? "🏆 Tebrikler, Kazandın!" : myScore < oppScore ? `🏆 Kazanan: ${escapeHtml(gameState.peerName)}` : "🤝 Berabere!";
    playEl.innerHTML = `
      ${modeBar}
      <div class="board-status">${winTxt}</div>
      <div class="score-row"><span>Sen</span><strong>${myScore} puan</strong></div>
      <div class="score-row"><span>${escapeHtml(gameState.peerName)}</span><strong>${oppScore} puan</strong></div>
      <button class="btn btn-primary" onclick="changeQuizMode('${g.mode}')">🔄 Yeni Sorularla Yarış</button>
    `;
    return;
  }

  const q = QUIZ_BY_ID[g.order[g.idx]];
  if (!q) {
    initQuiz(g.mode || "progressive");
    renderQuiz();
    return;
  }

  const pts = q.level === "hard" ? 20 : q.level === "medium" ? 15 : 10;
  const lvlBadge = q.level === "hard" ? "🔴 Zor (+20p)" : q.level === "medium" ? "🟡 Orta (+15p)" : "🟢 Kolay (+10p)";
  const myAns = g.answered[mySide];
  const oppAns = g.answered[oppSide];
  const showResult = myAns !== null || !!g.reveal;
  const letters = ["A", "B", "C", "D"];

  const optsHtml = q.opts.map((o, i) => {
    let styleExtra = "justify-content:space-between;padding:11px 13px;font-weight:700;";
    let tags = "";
    if (showResult) {
      if (i === q.a) {
        styleExtra += "background:#15803d;border-color:#4ade80;color:#fff;";
        tags += ` <span style="font-size:12px;font-weight:900;">✅ DOĞRU</span>`;
      } else if (i === myAns || (g.reveal && i === oppAns)) {
        styleExtra += "background:#b91c1c;border-color:#f87171;color:#fff;";
        tags += ` <span style="font-size:12px;font-weight:900;">❌ YANLIŞ</span>`;
      } else {
        styleExtra += "opacity:0.55;";
      }
      if (i === myAns) tags += ` <span style="background:rgba(0,0,0,0.32);padding:2px 7px;border-radius:999px;font-size:11px;">Sen</span>`;
      if (g.reveal && i === oppAns) tags += ` <span style="background:rgba(0,0,0,0.32);padding:2px 7px;border-radius:999px;font-size:11px;">${escapeHtml(gameState.peerName)}</span>`;
    }
    return `
      <button class="btn" style="${styleExtra}" ${myAns !== null ? "disabled" : ""} onclick="answerQuiz(${i})">
        <span>${letters[i]}) ${escapeHtml(o)}</span>
        <span style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;">${tags}</span>
      </button>
    `;
  }).join("");

  let feedbackHtml = "";
  if (g.reveal) {
    const myOk = myAns === q.a;
    const oppOk = oppAns === q.a;
    feedbackHtml = `
      <div style="padding:11px 13px;border-radius:12px;background:rgba(15,23,42,0.88);border:1.5px solid #d4af37;display:flex;flex-direction:column;gap:6px;font-size:13.5px;">
        <div style="font-weight:800;color:#fde047;text-align:center;">📊 Soru Sonucu • Doğru Cevap: ${letters[q.a]}) ${escapeHtml(q.opts[q.a])}</div>
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
          <span style="font-weight:800;color:${myOk ? "#4ade80" : "#f87171"};">Sen: ${myOk ? `✅ DOĞRU (+${pts}p)` : "❌ YANLIŞ (0p)"}</span>
          <span style="font-weight:800;color:${oppOk ? "#4ade80" : "#f87171"};">${escapeHtml(gameState.peerName)}: ${oppOk ? `✅ DOĞRU (+${pts}p)` : "❌ YANLIŞ (0p)"}</span>
        </div>
        <button class="btn btn-primary btn-sm" style="margin-top:4px;" onclick="advanceQuizQuestion()">➡️ ${g.idx + 1 >= g.order.length ? "Final Sonucunu Gör" : "Sonraki Soru"}</button>
      </div>
    `;
  } else if (myAns !== null) {
    const myOk = myAns === q.a;
    feedbackHtml = `
      <div style="padding:10px 12px;border-radius:12px;background:${myOk ? "rgba(22,163,74,0.2)" : "rgba(220,38,38,0.2)"};border:1.5px solid ${myOk ? "#4ade80" : "#f87171"};text-align:center;font-size:13.5px;font-weight:800;color:${myOk ? "#86efac" : "#fca5a5"};">
        ${myOk ? `✅ DOĞRU BİLDİN! (+${pts} puan)` : `❌ YANLIŞ! Doğru cevap: ${letters[q.a]}) ${escapeHtml(q.opts[q.a])}`}
        <div style="font-size:12px;font-weight:600;color:var(--muted);margin-top:3px;">⏳ ${escapeHtml(gameState.peerName)} cevap verince iki tarafın sonucu görünecek...</div>
      </div>
    `;
  }

  playEl.innerHTML = `
    ${modeBar}
    <div class="board-status">Soru ${g.idx + 1}/${g.order.length} • ${lvlBadge} • Sen: ${myScore} — ${escapeHtml(gameState.peerName)}: ${oppScore}</div>
    <div style="padding:12px;border-radius:12px;background:var(--surface-2);border:1px solid var(--border);font-weight:700;font-size:14.5px;line-height:1.4;">
      ${escapeHtml(q.q)}
    </div>
    <div style="display:flex;flex-direction:column;gap:7px;">${optsHtml}</div>
    ${feedbackHtml}
  `;
}

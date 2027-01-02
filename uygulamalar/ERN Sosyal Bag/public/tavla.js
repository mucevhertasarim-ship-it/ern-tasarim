// ERN Sosyal Bağ — Klasik Türk Tavlası (2 Kişilik Canlı Karşılıklı)

GAME_TITLES.tavla = "🎲🪵 Tavla";
const DIE_PIPS = {
  1: [[50,50]],
  2: [[28,28],[72,72]],
  3: [[28,28],[50,50],[72,72]],
  4: [[28,28],[72,28],[28,72],[72,72]],
  5: [[28,28],[72,28],[50,50],[28,72],[72,72]],
  6: [[28,25],[72,25],[28,50],[72,50],[28,75],[72,75]]
};
function renderDieSvg(val) {
  const pts = DIE_PIPS[val] || DIE_PIPS[5];
  const dots = pts.map(([x,y]) => `<circle cx="${x}" cy="${y}" r="9.5" fill="#1c1917"/>`).join("");
  return `<svg viewBox="0 0 100 100" style="width:34px;height:34px;display:block;border-radius:8px;box-shadow:0 3px 8px rgba(0,0,0,0.55);"><rect width="100" height="100" rx="18" fill="#fffdf5" stroke="#c9a66b" stroke-width="5"/>${dots}</svg>`;
}

let boardFullscreen = false;
let tavlaPendingMode = null;

function setBoardFullscreen(on) {
  boardFullscreen = !!on;
  const gm = document.getElementById("gameModal");
  const isBoard = ["tavla", "dama", "chess", "morris"].includes(gameState.current);
  const isScrollGame = boardFullscreen && !!gameState.current && !isBoard;
  if (gm) {
    gm.classList.toggle("board-fullscreen", boardFullscreen);
    gm.classList.toggle("tavla-fullscreen", boardFullscreen && isBoard);
    gm.classList.toggle("scroll-game", isScrollGame);
  }
  document.body.classList.toggle("in-game-board", boardFullscreen && isBoard);
  if (typeof refreshGameSideCallDock === "function") refreshGameSideCallDock();
  if (typeof syncFloatingPip === "function") syncFloatingPip();
  const gBtn = document.getElementById("globalGameFsBtn");
  const gDrw = document.getElementById("globalGameFsDrawer");
  if (gBtn) gBtn.style.display = isScrollGame ? "inline-flex" : "none";
  if (gDrw) gDrw.style.display = "none";
  const gv = document.getElementById("globalFsVoiceBtn");
  const gvid = document.getElementById("globalFsVideoBtn");
  if (gv) gv.style.display = (isScrollGame && gameState.peerId) ? "inline-flex" : "none";
  if (gvid) gvid.style.display = (isScrollGame && gameState.peerId) ? "inline-flex" : "none";

  try {
    if (window.AndroidAudio && typeof window.AndroidAudio.setLandscape === "function") {
      window.AndroidAudio.setLandscape(boardFullscreen);
    }
    if (screen.orientation && screen.orientation.lock) {
      if (boardFullscreen) screen.orientation.lock("landscape").catch(() => {});
      else if (screen.orientation.unlock) screen.orientation.unlock();
    }
  } catch (_) {}
}

function toggleGlobalFsDrawer() {
  const el = document.getElementById("globalGameFsDrawer");
  if (el) el.style.display = el.style.display === "none" ? "flex" : "none";
}

function toggleBoardFullscreen() {
  setBoardFullscreen(!boardFullscreen);
  if (gameState.current === "tavla" && gameState.tavla) renderTavla();
  else if (gameState.current === "dama") renderDama();
  else if (gameState.current === "chess") renderChess();
  else if (gameState.current === "morris") renderMorris();
}

function toggleFsDrawer() {
  const el = document.getElementById("fsDrawer");
  if (el) el.style.display = el.style.display === "none" ? "flex" : "none";
}

function setTavlaFullscreen(on) { setBoardFullscreen(on); }
function toggleTavlaFullscreen() { toggleBoardFullscreen(); }

// Hook cleanly into games.js lifecycle
const _tavlaOrigStartBoard = startBoardGame;
startBoardGame = function (kind, waiting = false) {
  if (kind === "tavla") {
    gameState.current = "tavla";
    gameState.waitingAccept = waiting;
    document.getElementById("gameModalTitle").textContent = GAME_TITLES.tavla;
    document.getElementById("gameBackBtn").style.display = "inline-flex";
    document.getElementById("gameMenuView").style.display = "none";
    document.getElementById("gamePlayView").style.display = "flex";
    if (gameState.mySide === "w" && !tavlaPendingMode) {
      // Önce Erkek Tavlası mı Kız Tavlası mı seç — oyun başlayınca kilitlenir!
      gameState.tavla = null;
      renderTavlaModePicker();
    } else {
      initTavla(tavlaPendingMode || "erkek");
      tavlaPendingMode = null;
      setBoardFullscreen(true);
      renderTavla();
    }
    return;
  }
  const res = _tavlaOrigStartBoard(kind, waiting);
  setBoardFullscreen(true);
  return res;
};

const _tavlaOrigClose = closeGameModal;
closeGameModal = function () {
  setTavlaFullscreen(false);
  return _tavlaOrigClose();
};

const _tavlaOrigShowMenu = showGameMenu;
showGameMenu = function (skipNotify) {
  setTavlaFullscreen(false);
  return _tavlaOrigShowMenu(skipNotify);
};

// Fullscreen helpers defined above

function renderTavlaModePicker() {
  const playEl = document.getElementById("gamePlayView");
  playEl.innerHTML = `
    <div style="text-align:center;padding:8px 0;">
      <div style="font-size:16px;font-weight:800;margin-bottom:4px;">🎲 Hangi Tavlayı Oynamak İstersin?</div>
      <div style="font-size:12.5px;color:var(--muted);">Seçtiğin kuralla oyun kilitlenir ve başlar.</div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
      <div class="game-card" onclick="pickTavlaModeAndStart('erkek')" style="padding:18px 12px;border-color:#d4af37;">
        <div class="game-card-icon">🪵🎲</div>
        <div class="game-card-title">Erkek Tavlası</div>
        <div class="game-card-sub">Klasik 2-5-3-5 dizilim • Kırmalı &amp; Mars</div>
      </div>
      <div class="game-card" onclick="pickTavlaModeAndStart('kiz')" style="padding:18px 12px;border-color:#f472b6;">
        <div class="game-card-icon">🎀🎲</div>
        <div class="game-card-title">Kız Tavlası</div>
        <div class="game-card-sub">15 taş köşede • Kırmasız hızlı yarış</div>
      </div>
    </div>
  `;
}

function pickTavlaModeAndStart(mode) {
  initTavla(mode);
  setBoardFullscreen(true);
  sendGameSync({ type: "game-move", game: "tavla", state: gameState.tavla });
  renderTavla();
}

const _tavlaOrigHandleWS = handleGameWSMessage;
handleGameWSMessage = function (msg) {
  if (msg.type === "game-accept" && (gameState.current === "tavla" || msg.game === "tavla")) {
    gameState.waitingAccept = false;
    gameState.current = "tavla";
    try {
      document.getElementById("gameInviteBanner").classList.remove("open");
      const callOvTav = document.getElementById("callOverlay");
      if (callOvTav && callOvTav.classList.contains("open") && typeof minimizeCallForGame === "function") {
        minimizeCallForGame();
      }
      openModal("gameModal");
      document.getElementById("gameMenuView").style.display = "none";
      document.getElementById("gamePlayView").style.display = "flex";
    } catch (_) {}
    if (typeof playGameSound === "function") playGameSound("turn");
    if (!gameState.tavla) {
      initTavla("erkek");
    }
    setBoardFullscreen(true);
    sendGameSync({ type: "game-move", game: "tavla", state: gameState.tavla });
    renderTavla();
    return;
  }
  if (msg.type === "game-move" && msg.game === "tavla" && msg.state) {
    const prevTurn = gameState.tavla ? gameState.tavla.turn : null;
    const prevMoves = gameState.tavla ? (gameState.tavla.movesLeft || []).length : 0;
    const hadWin = gameState.tavla && gameState.tavla.winner;
    const nextMoves = (msg.state.movesLeft || []).length;
    gameState.waitingAccept = false;
    gameState.tavla = msg.state;
    if (typeof playGameSound === "function") {
      if (msg.state.winner && !hadWin) {
        if (typeof playOutcomeSound === "function") playOutcomeSound(msg.state.winner);
      } else {
        if (nextMoves > prevMoves) playGameSound("dice");
        else playGameSound("stone");
        if (typeof maybeNotifyMyTurn === "function") maybeNotifyMyTurn(prevTurn, msg.state.turn);
      }
    }
    renderTavla();
    return;
  }
  return _tavlaOrigHandleWS(msg);
};

// Points 1..24: { c: 'w'|'b', n: N } or null
// mode: 'erkek' (Klasik Türk Tavlası: 2-5-3-5, kırmalı)
//       'kiz'   (Kız Tavlası: 15 taş tek köşede, kırmasız hızlı yarış!)
function initTavla(mode = "erkek") {
  const pts = Array(25).fill(null);
  if (mode === "kiz") {
    pts[24] = { c: "w", n: 15 };
    pts[1]  = { c: "b", n: 15 };
  } else {
    pts[24] = { c: "w", n: 2 };
    pts[13] = { c: "w", n: 5 };
    pts[8]  = { c: "w", n: 3 };
    pts[6]  = { c: "w", n: 5 };

    pts[1]  = { c: "b", n: 2 };
    pts[12] = { c: "b", n: 5 };
    pts[17] = { c: "b", n: 3 };
    pts[19] = { c: "b", n: 5 };
  }

  gameState.tavla = {
    mode,
    pts,
    bar: { w: 0, b: 0 },
    off: { w: 0, b: 0 },
    turn: "w",
    dice: [],          // raw 2 rolled dice [d1, d2]
    movesLeft: [],     // remaining die values [d1, d2] or 4x for doubles
    selected: null,    // point index 1..24 or 'bar'
    winner: null,
    note: mode === "kiz" ? "🎀 Kız Tavlası hazır (kırmasız, 15 taş köşede) — Zar at!" : "🪵 Erkek Tavlası (Klasik) hazır — Zar at!"
  };
}

function switchTavlaMode(mode) {
  initTavla(mode);
  sendGameSync({ type: "game-move", game: "tavla", state: gameState.tavla });
  renderTavla();
}

function tavlaAllHome(g, col) {
  if (g.bar[col] > 0) return false;
  for (let i = 1; i <= 24; i++) {
    const p = g.pts[i];
    if (p && p.c === col) {
      if (col === "w" && i > 6) return false;
      if (col === "b" && i < 19) return false;
    }
  }
  return true;
}

function tavlaCanLand(g, dest, col) {
  const p = g.pts[dest];
  if (!p || p.c === col) return true;
  if (g.mode === "kiz") return false; // Kız tavlasında kırma yok!
  return p.n === 1;
}

// Returns array of { to: 1..24 | 'off', diceUsed: [d] | [d1,d2], mid: null|idx, hit: bool }
function tavlaMovesFrom(g, from, col) {
  if (!g.movesLeft.length) return [];
  const uniqDice = Array.from(new Set(g.movesLeft));
  const out = [];
  const dir = col === "w" ? -1 : 1;
  const opp = col === "w" ? "b" : "w";
  const isBlot = (idx) => g.mode !== "kiz" && !!(g.pts[idx] && g.pts[idx].c === opp && g.pts[idx].n === 1);

  if (from === "bar") {
    if (g.bar[col] <= 0) return [];
    for (const d of uniqDice) {
      const dest = col === "w" ? (25 - d) : d;
      if (tavlaCanLand(g, dest, col)) {
        out.push({ to: dest, diceUsed: [d], mid: null, hit: isBlot(dest) });
      }
    }
    return out;
  }

  if (g.bar[col] > 0) return []; // Önce kırık taş bardan girmeli
  const p = g.pts[from];
  if (!p || p.c !== col) return [];
  const canBearOff = tavlaAllHome(g, col);

  for (const d of uniqDice) {
    const dest = from + dir * d;
    if (dest >= 1 && dest <= 24) {
      if (tavlaCanLand(g, dest, col)) {
        out.push({ to: dest, diceUsed: [d], mid: null, hit: isBlot(dest) });
      }
    } else if (canBearOff) {
      const exact = (col === "w" && dest === 0) || (col === "b" && dest === 25);
      let higherExists = false;
      if (col === "w") {
        for (let k = from + 1; k <= 6; k++) if (g.pts[k] && g.pts[k].c === "w") higherExists = true;
      } else {
        for (let k = from - 1; k >= 19; k--) if (g.pts[k] && g.pts[k].c === "b") higherExists = true;
      }
      if (exact || !higherExists) out.push({ to: "off", diceUsed: [d], mid: null, hit: false });
    }
  }

  // Tek tıkla 2 zar toplamı hamle (ara hane açıksa doğrudan hedefe gider, gerekirse kırar!)
  if (g.movesLeft.length >= 2) {
    const pairs = g.movesLeft[0] === g.movesLeft[1]
      ? [[g.movesLeft[0], g.movesLeft[1]]]
      : [[g.movesLeft[0], g.movesLeft[1]], [g.movesLeft[1], g.movesLeft[0]]];
    for (const [da, db] of pairs) {
      const mid = from + dir * da;
      const dest2 = mid + dir * db;
      if (mid >= 1 && mid <= 24 && dest2 >= 1 && dest2 <= 24) {
        if (tavlaCanLand(g, mid, col) && tavlaCanLand(g, dest2, col) && !out.some(m => m.to === dest2)) {
          out.push({ to: dest2, diceUsed: [da, db], mid, hit: isBlot(mid) || isBlot(dest2) });
        }
      }
    }
  }
  return out;
}

function tavlaHasAnyMove(g, col) {
  if (g.bar[col] > 0) return tavlaMovesFrom(g, "bar", col).length > 0;
  for (let i = 1; i <= 24; i++) {
    if (tavlaMovesFrom(g, i, col).length > 0) return true;
  }
  return false;
}

function rollTavlaDice() {
  const g = gameState.tavla;
  if (!g || g.winner || !canPlayTurn(g.turn) || g.movesLeft.length > 0) return;
  if (typeof playGameSound === "function") playGameSound("dice");
  const d1 = 1 + Math.floor(Math.random() * 6);
  const d2 = 1 + Math.floor(Math.random() * 6);
  g.dice = [d1, d2];
  g.movesLeft = d1 === d2 ? [d1, d1, d1, d1] : [d1, d2];
  g.selected = g.bar[g.turn] > 0 ? "bar" : null;
  g.note = d1 === d2 ? `🎲 Çift ${d1}-${d2}! 4 hamle hakkın var!` : `🎲 Zar: ${d1} - ${d2}`;

  if (!tavlaHasAnyMove(g, g.turn)) {
    g.movesLeft = [];
    g.selected = null;
    g.note = `Zar ${d1}-${d2} geldi ama oynanacak hamle yok; sıra geçti.`;
    g.turn = g.turn === "w" ? "b" : "w";
  }

  sendGameSync({ type: "game-move", game: "tavla", state: g });
  renderTavla();
}

function executeTavlaMove(from, mv) {
  const g = gameState.tavla;
  const to = mv.to;
  const diceUsed = mv.diceUsed || [mv.die];
  if (typeof playGameSound === "function") playGameSound("stone");
  const col = g.turn;
  const opp = col === "w" ? "b" : "w";

  if (from === "bar") {
    g.bar[col]--;
  } else {
    g.pts[from].n--;
    if (g.pts[from].n <= 0) g.pts[from] = null;
  }

  let didHit = false;
  if (mv.mid && g.mode !== "kiz") {
    const midTarget = g.pts[mv.mid];
    if (midTarget && midTarget.c === opp && midTarget.n === 1) {
      g.bar[opp]++;
      g.pts[mv.mid] = null;
      didHit = true;
    }
  }

  if (to === "off") {
    g.off[col]++;
  } else {
    const target = g.pts[to];
    if (target && target.c === opp && target.n === 1 && g.mode !== "kiz") {
      g.bar[opp]++;
      g.pts[to] = { c: col, n: 1 };
      didHit = true;
    } else if (target && target.c === col) {
      target.n++;
    } else {
      g.pts[to] = { c: col, n: 1 };
    }
  }

  if (didHit) {
    g.note = "💥 Kırdın! Rakip taşı bara gitti!";
    if (typeof playGameSound === "function") playGameSound("capture");
  }

  for (const d of diceUsed) {
    const di = g.movesLeft.indexOf(d);
    if (di !== -1) g.movesLeft.splice(di, 1);
  }
  g.selected = g.bar[col] > 0 ? "bar" : null;

  if (g.off[col] >= 15) {
    g.winner = col;
    g.movesLeft = [];
    const mars = g.off[opp] === 0 ? " (MARS! 🔥)" : "";
    g.note = `🏆 Tavla Bitti! Kazanan: ${col === "w" ? "Beyaz" : "Siyah"}${mars}`;
    if (typeof playOutcomeSound === "function") playOutcomeSound(g.winner);
    else if (typeof playGameSound === "function") playGameSound("win");
  } else if (g.movesLeft.length === 0 || !tavlaHasAnyMove(g, col)) {
    if (g.movesLeft.length > 0) g.note = "Kalan zarla hamle yok; sıra rakibe geçti.";
    g.movesLeft = [];
    g.selected = null;
    g.turn = opp;
  }

  sendGameSync({ type: "game-move", game: "tavla", state: g });
  renderTavla();
}

function clickTavlaPoint(pt) {
  const g = gameState.tavla;
  if (!g || g.winner || !canPlayTurn(g.turn) || !g.movesLeft.length) return;

  // Kırık taş varsa otomatik bar seçili olsun ki tek tıkta tahtaya girebilsin
  if (g.bar[g.turn] > 0 && g.selected !== "bar") {
    g.selected = "bar";
  }

  // Seçili taştan geçerli bir hedefe (veya kırma noktasına) tıklandıysa oyna!
  if (g.selected !== null) {
    const moves = tavlaMovesFrom(g, g.selected, g.turn);
    const mv = moves.find(m => m.to === pt);
    if (mv) {
      executeTavlaMove(g.selected, mv);
      return;
    }
    if (typeof pt === "number" && g.pts[pt] && g.pts[pt].c !== g.turn) {
      if (g.mode === "kiz") {
        showRichToast("🎀 Kız Tavlası", "Kız Tavlası'nda taş kırma yoktur — boş veya kendi hanene oyna!");
      } else if (g.pts[pt].n >= 2) {
        showRichToast("🛡️ Kapı (Kırılamaz)", `Bu hanede rakibin ${g.pts[pt].n} taşı var. Sadece TEK (açık) taş kırılabilir!`);
      } else {
        showRichToast("🎲 Zar Denk Gelmiyor", `Bu açık taşa ulaşmak için kalan zarların [${g.movesLeft.join(", ")}] denk gelmiyor.`);
      }
      return;
    }
  }

  // Kendi taşını seç
  if (pt === "bar" && g.bar[g.turn] > 0) {
    g.selected = "bar";
    renderTavla();
    return;
  }
  if (typeof pt === "number" && g.bar[g.turn] === 0 && g.pts[pt] && g.pts[pt].c === g.turn) {
    g.selected = g.selected === pt ? null : pt;
    renderTavla();
  }
}

function renderTavlaPointHtml(idx, posClass, legalTargets, hitTargets, selected) {
  const g = gameState.tavla;
  const p = g.pts[idx];
  const isSel = selected === idx;
  const isHit = hitTargets.includes(idx);
  const isLeg = !isHit && legalTargets.includes(idx);
  const triCls = idx % 2 === 0 ? "tri-a" : "tri-b";
  let stones = "";
  if (p) {
    const show = Math.min(p.n, 5);
    for (let k = 0; k < show; k++) {
      const lbl = (k === show - 1 && p.n > 5) ? p.n : "";
      stones += `<div class="tavla-stone ${p.c}">${lbl}</div>`;
    }
  }
  return `<div class="tavla-pt ${posClass} ${triCls} ${isSel ? "sel" : ""} ${isHit ? "hit-leg" : ""} ${isLeg ? "leg" : ""}" onclick="clickTavlaPoint(${idx})">${stones}</div>`;
}

function renderTavla() {
  const g = gameState.tavla;
  const playEl = document.getElementById("gamePlayView");
  const myTurn = canPlayTurn(g.turn);
  if (myTurn && g.movesLeft.length > 0 && g.bar[g.turn] > 0 && g.selected === null) {
    g.selected = "bar";
  }
  const legalMoves = (myTurn && g.selected !== null) ? tavlaMovesFrom(g, g.selected, g.turn) : [];
  const legalTargets = legalMoves.map(m => m.to);
  const hitTargets = legalMoves.filter(m => m.hit).map(m => m.to);
  const canBearOffNow = legalTargets.includes("off");

  const canRollNow = myTurn && !g.winner && g.movesLeft.length === 0 && !gameState.waitingAccept;

  const status = gameState.waitingAccept
    ? `⏳ ${escapeHtml(gameState.peerName)} daveti kabul etmesi bekleniyor...`
    : g.winner
      ? escapeHtml(g.note)
      : myTurn
        ? (g.movesLeft.length ? `🟢 Sıra Sende! Kalan zar: [${g.movesLeft.join(", ")}]` : "🟢 Sıra Sende! Tahtadaki zarlara dokun")
        : `⏳ Sıra ${escapeHtml(gameState.peerName)} tarafında...`;

  // 4 koordinat kilitli bölge — Her oyuncu kendi taşlarını & evini ÖNÜNDE görür (Siyah için 180° gerçek masa çevirme!)
  let topLeft = "", topRight = "", botLeft = "", botRight = "";
  if (gameState.mySide === "b") {
    for (let i = 1; i <= 6; i++) topLeft += renderTavlaPointHtml(i, "top", legalTargets, hitTargets, g.selected);
    for (let i = 7; i <= 12; i++) topRight += renderTavlaPointHtml(i, "top", legalTargets, hitTargets, g.selected);
    for (let i = 24; i >= 19; i--) botLeft += renderTavlaPointHtml(i, "bot", legalTargets, hitTargets, g.selected);
    for (let i = 18; i >= 13; i--) botRight += renderTavlaPointHtml(i, "bot", legalTargets, hitTargets, g.selected);
  } else {
    for (let i = 13; i <= 18; i++) topLeft += renderTavlaPointHtml(i, "top", legalTargets, hitTargets, g.selected);
    for (let i = 19; i <= 24; i++) topRight += renderTavlaPointHtml(i, "top", legalTargets, hitTargets, g.selected);
    for (let i = 12; i >= 7; i--) botLeft += renderTavlaPointHtml(i, "bot", legalTargets, hitTargets, g.selected);
    for (let i = 6; i >= 1; i--) botRight += renderTavlaPointHtml(i, "bot", legalTargets, hitTargets, g.selected);
  }

  const d1Face = renderDieSvg(g.dice.length ? g.dice[0] : 5);
  const d2Face = renderDieSvg(g.dice.length ? g.dice[1] : 6);
  const modeLabel = g.mode === "kiz" ? "🎀 Kız Tavlası" : "🪵 Erkek Tavlası";

  const wIsMe = gameState.mySide === "w";
  const bIsMe = gameState.mySide === "b";
  const whiteOwner = wIsMe ? (state.myName || "Sen") : (gameState.peerName || "Rakip");
  const blackOwner = bIsMe ? (state.myName || "Sen") : (gameState.peerName || "Rakip");
  const wActive = !g.winner && g.turn === "w";
  const bActive = !g.winner && g.turn === "b";
  const checkBadge = typeof ME_CHECK_SVG !== "undefined" ? ME_CHECK_SVG : `<span class="me-check-badge">✓</span>`;

  const hudHtml = `
    <div class="tavla-hud">
      <div class="tavla-player-pill ${wIsMe ? "is-me-card" : ""} ${wActive ? "active-turn" : ""}">
        <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
          ${wIsMe ? checkBadge : ""}
          <span class="tavla-pill-role ${wIsMe ? "role-me" : "role-opp"}">${wIsMe ? "SEN • BEYAZ" : "RAKİP • BEYAZ"}</span>
        </div>
        <span class="tavla-pill-disc w"></span>
        <div class="tavla-pill-info">
          <div class="tavla-pill-name">${escapeHtml(whiteOwner)}</div>
          <div class="tavla-pill-stats">Toplanan: <strong>${g.off.w}/15</strong>${g.bar.w ? ` • 💥 Kırık: <strong>${g.bar.w}</strong>` : ""}</div>
        </div>
      </div>
      <div class="tavla-hud-center">${myTurn && !g.winner ? (g.movesLeft.length ? `🎲 [${g.movesLeft.join("-")}]` : "🟢 SIRA SENDE") : (g.winner ? "🏆 BİTTİ" : "⏳ RAKİP")}</div>
      <div class="tavla-player-pill ${bIsMe ? "is-me-card" : ""} ${bActive ? "active-turn" : ""}">
        <div style="display:flex;align-items:center;justify-content:center;gap:6px;">
          ${bIsMe ? checkBadge : ""}
          <span class="tavla-pill-role ${bIsMe ? "role-me" : "role-opp"}">${bIsMe ? "SEN • SİYAH" : "RAKİP • SİYAH"}</span>
        </div>
        <span class="tavla-pill-disc b"></span>
        <div class="tavla-pill-info">
          <div class="tavla-pill-name">${escapeHtml(blackOwner)}</div>
          <div class="tavla-pill-stats">Toplanan: <strong>${g.off.b}/15</strong>${g.bar.b ? ` • 💥 Kırık: <strong>${g.bar.b}</strong>` : ""}</div>
        </div>
      </div>
    </div>
  `;

  const fsMenu = boardFullscreen ? `
    <button type="button" class="fs-fab" onclick="toggleFsDrawer()" title="Menü">☰</button>
    <div id="fsDrawer" class="fs-drawer" style="display:none;">
      <div style="font-size:12px;font-weight:700;color:#fde047;">${modeLabel} • ${status}</div>
      ${canBearOffNow ? `<button class="btn btn-success btn-sm" onclick="clickTavlaPoint('off')">✨ Taş Topla</button>` : ""}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:5px;">
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(false);">📞 Ara</button>
        <button class="btn btn-sm" onclick="toggleFsDrawer();callGameOpponent(true);">📹 Görüntü</button>
      </div>
      <button class="btn btn-sm" onclick="toggleBoardFullscreen()">🗗 Normal Boyut</button>
      <button class="btn btn-sm" onclick="setBoardFullscreen(false);renderTavlaModePicker();">🔄 Yeni Oyun</button>
      <button class="btn btn-sm btn-danger" onclick="setBoardFullscreen(false);showGameMenu();">← Oyunlara Dön</button>
    </div>` : "";

  playEl.innerHTML = `
    ${fsMenu}
    ${hudHtml}
    ${typeof renderWaitingOverlayHtml === "function" ? renderWaitingOverlayHtml() : ""}
    <div class="fs-hide" style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;width:100%;">
      <span class="contact-badge" style="font-size:12px;font-weight:800;">${modeLabel}</span>
      <span style="font-size:12px;font-weight:700;color:var(--text);">${status}</span>
      <div style="display:flex;gap:5px;">
        ${canBearOffNow ? `<button class="btn btn-success btn-sm" onclick="clickTavlaPoint('off')">✨ Taş Topla</button>` : ""}
        <button class="btn btn-sm" onclick="toggleBoardFullscreen()" title="Yatay Dev Ekran">⛶ Tam Ekran</button>
        <button class="btn btn-sm" onclick="renderTavlaModePicker()" title="Yeni Oyun">🔄</button>
      </div>
    </div>
    <div class="tavla-board">
      <img class="tavla-bg-img" src="/static/tavla_board.jpg" alt="Sedef Tavla" draggable="false" />
      <div class="tavla-zone tl">${topLeft}</div>
      <div class="tavla-zone tr">${topRight}</div>
      <div class="tavla-zone bl">${botLeft}</div>
      <div class="tavla-zone br">${botRight}</div>
      <div class="tavla-bar-zone top-bar" onclick="clickTavlaPoint('bar')" title="Kırık Taşlar">
        ${g.bar.w ? `<span class="tavla-bar-badge w">⚪ ${g.bar.w}</span>` : ""}
        ${g.bar.b ? `<span class="tavla-bar-badge b">⚫ ${g.bar.b}</span>` : ""}
      </div>
      <button type="button" class="tavla-dice-overlay ${canRollNow ? "can-roll" : ""}" onclick="${canRollNow ? "rollTavlaDice()" : ""}" title="${canRollNow ? "Zar atmak için dokun!" : "Zarlar"}">
        <span class="tavla-die">${d1Face}</span>
        <span class="tavla-die">${d2Face}</span>
        ${canRollNow ? `<span class="tavla-die-hint">Zar At</span>` : ""}
      </button>
    </div>
  `;
}

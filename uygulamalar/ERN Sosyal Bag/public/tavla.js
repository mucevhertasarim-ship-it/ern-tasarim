// ERN Sosyal Bağ — Klasik Türk Tavlası (2 Kişilik Canlı Karşılıklı)

GAME_TITLES.tavla = "🎲🪵 Tavla";
const DICE_FACES = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];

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
    initTavla();
    renderTavla();
    return;
  }
  return _tavlaOrigStartBoard(kind, waiting);
};

const _tavlaOrigHandleWS = handleGameWSMessage;
handleGameWSMessage = function (msg) {
  if (msg.type === "game-accept" && gameState.current === "tavla") {
    gameState.waitingAccept = false;
    showRichToast("🎲 Tavla Başladı!", `${msg.fromName} masaya oturdu, zar at!`);
    sendGameSync({ type: "game-move", game: "tavla", state: gameState.tavla });
    renderTavla();
    return;
  }
  if (msg.type === "game-move" && msg.game === "tavla" && msg.state) {
    gameState.waitingAccept = false;
    gameState.tavla = msg.state;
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

// Returns array of { to: 1..24 | 'off', die: d }
function tavlaMovesFrom(g, from, col) {
  if (!g.movesLeft.length) return [];
  const uniqDice = Array.from(new Set(g.movesLeft));
  const out = [];
  const dir = col === "w" ? -1 : 1;

  if (from === "bar") {
    if (g.bar[col] <= 0) return [];
    for (const d of uniqDice) {
      const dest = col === "w" ? (25 - d) : d;
      if (tavlaCanLand(g, dest, col)) out.push({ to: dest, die: d });
    }
    return out;
  }

  if (g.bar[col] > 0) return []; // Must enter from bar first
  const p = g.pts[from];
  if (!p || p.c !== col) return [];
  const canBearOff = tavlaAllHome(g, col);

  for (const d of uniqDice) {
    const dest = from + dir * d;
    if (dest >= 1 && dest <= 24) {
      if (tavlaCanLand(g, dest, col)) out.push({ to: dest, die: d });
    } else if (canBearOff) {
      // Exact bear off, or highest occupied point if die exceeds
      const exact = (col === "w" && dest === 0) || (col === "b" && dest === 25);
      let higherExists = false;
      if (col === "w") {
        for (let k = from + 1; k <= 6; k++) if (g.pts[k] && g.pts[k].c === "w") higherExists = true;
      } else {
        for (let k = from - 1; k >= 19; k--) if (g.pts[k] && g.pts[k].c === "b") higherExists = true;
      }
      if (exact || !higherExists) out.push({ to: "off", die: d });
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

function executeTavlaMove(from, to, die) {
  const g = gameState.tavla;
  const col = g.turn;
  const opp = col === "w" ? "b" : "w";

  if (from === "bar") {
    g.bar[col]--;
  } else {
    g.pts[from].n--;
    if (g.pts[from].n <= 0) g.pts[from] = null;
  }

  if (to === "off") {
    g.off[col]++;
  } else {
    const target = g.pts[to];
    if (target && target.c === opp && target.n === 1) {
      g.bar[opp]++;
      g.pts[to] = { c: col, n: 1 };
      g.note = "💥 Kırdın! Rakip taşı bara gitti!";
    } else if (target && target.c === col) {
      target.n++;
    } else {
      g.pts[to] = { c: col, n: 1 };
    }
  }

  const di = g.movesLeft.indexOf(die);
  if (di !== -1) g.movesLeft.splice(di, 1);
  g.selected = g.bar[col] > 0 ? "bar" : null;

  if (g.off[col] >= 15) {
    g.winner = col;
    g.movesLeft = [];
    const mars = g.off[opp] === 0 ? " (MARS! 🔥)" : "";
    g.note = `🏆 Tavla Bitti! Kazanan: ${col === "w" ? "Beyaz" : "Siyah"}${mars}`;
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

  // If clicking a legal target from current selection, move there!
  if (g.selected !== null) {
    const moves = tavlaMovesFrom(g, g.selected, g.turn);
    const mv = moves.find(m => m.to === pt);
    if (mv) {
      executeTavlaMove(g.selected, mv.to, mv.die);
      return;
    }
  }

  // Otherwise select this point if it has our checker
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

function renderTavlaPointHtml(idx, posClass, legalTargets, selected) {
  const g = gameState.tavla;
  const p = g.pts[idx];
  const isSel = selected === idx;
  const isLeg = legalTargets.includes(idx);
  const triCls = idx % 2 === 0 ? "tri-a" : "tri-b";
  let stones = "";
  if (p) {
    const show = Math.min(p.n, 5);
    for (let k = 0; k < show; k++) {
      const lbl = (k === show - 1 && p.n > 5) ? p.n : "";
      stones += `<div class="tavla-stone ${p.c}">${lbl}</div>`;
    }
  }
  return `<div class="tavla-pt ${posClass} ${triCls} ${isSel ? "sel" : ""} ${isLeg ? "leg" : ""}" onclick="clickTavlaPoint(${idx})">${stones}</div>`;
}

function renderTavla() {
  const g = gameState.tavla;
  const playEl = document.getElementById("gamePlayView");
  const myTurn = canPlayTurn(g.turn);
  const legalMoves = (myTurn && g.selected !== null) ? tavlaMovesFrom(g, g.selected, g.turn) : [];
  const legalTargets = legalMoves.map(m => m.to);
  const canBearOffNow = legalTargets.includes("off");

  const status = gameState.waitingAccept
    ? `⏳ ${escapeHtml(gameState.peerName)} daveti kabul etmesi bekleniyor...`
    : g.winner
      ? escapeHtml(g.note)
      : myTurn
        ? (g.movesLeft.length ? `🟢 Sıra Sende! Kalan zar: [${g.movesLeft.join(", ")}]` : "🟢 Sıra Sende! Zar At butonuna bas")
        : `⏳ Sıra ${escapeHtml(gameState.peerName)} tarafında...`;

  // Top row: 13..18 | BAR | 19..24
  let topRow = "";
  for (let i = 13; i <= 18; i++) topRow += renderTavlaPointHtml(i, "top", legalTargets, g.selected);
  topRow += `<div class="tavla-bar" onclick="clickTavlaPoint('bar')" title="Kırık Taşlar">${g.bar.b ? `⚫${g.bar.b}` : ""}${g.bar.w ? `⚪${g.bar.w}` : ""}</div>`;
  for (let i = 19; i <= 24; i++) topRow += renderTavlaPointHtml(i, "top", legalTargets, g.selected);

  // Bottom row: 12..7 | BAR | 6..1
  let botRow = "";
  for (let i = 12; i >= 7; i--) botRow += renderTavlaPointHtml(i, "bot", legalTargets, g.selected);
  botRow += `<div class="tavla-bar" title="Toplanan Taşlar" style="font-size:9px;">⚪${g.off.w}<br/>⚫${g.off.b}</div>`;
  for (let i = 6; i >= 1; i--) botRow += renderTavlaPointHtml(i, "bot", legalTargets, g.selected);

  const diceStr = g.dice.length ? `${DICE_FACES[g.dice[0]]} ${DICE_FACES[g.dice[1]]}` : "🎲 🎲";

  const modeBar = `
    <div style="display:flex;gap:6px;justify-content:center;">
      <button class="btn btn-sm ${g.mode !== "kiz" ? "btn-primary" : ""}" onclick="switchTavlaMode('erkek')">🪵 Erkek Tavlası (Klasik)</button>
      <button class="btn btn-sm ${g.mode === "kiz" ? "btn-primary" : ""}" onclick="switchTavlaMode('kiz')">🎀 Kız Tavlası</button>
    </div>
  `;

  playEl.innerHTML = `
    ${modeBar}
    <div class="board-status">${status}</div>
    <div class="tavla-board">
      <div class="tavla-half">${topRow}</div>
      <div class="tavla-half">${botRow}</div>
    </div>
    <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
      <div class="tavla-dice-box">${diceStr}</div>
      <div style="display:flex;gap:6px;">
        ${myTurn && !g.winner && g.movesLeft.length === 0 ? `<button class="btn btn-primary" onclick="rollTavlaDice()">🎲 Zar At</button>` : ""}
        ${canBearOffNow ? `<button class="btn btn-success" onclick="clickTavlaPoint('off')">✨ Taş Topla</button>` : ""}
        <button class="btn btn-sm" onclick="switchTavlaMode('${g.mode || "erkek"}')">🔄</button>
      </div>
    </div>
    <div style="font-size:12px;color:var(--muted);display:flex;justify-content:space-between;">
      <span>${gameState.mySide === "w" ? "⚪ Beyaz Sensin (24→1)" : "⚫ Siyah Sensin (1→24)"}</span>
      <span>Toplanan: ⚪${g.off.w}/15 • ⚫${g.off.b}/15</span>
    </div>
  `;
}

import json
import random

# =========================================================================
# 1) UNO ROOM ENGINE (2-8 Players)
# =========================================================================
UNO_ROOMS: dict[str, dict] = {}
UNO_COLORS = ["red", "blue", "green", "yellow"]


def make_uno_deck() -> list[dict]:
    deck = []
    cid = 1
    for color in UNO_COLORS:
        deck.append({"id": cid, "color": color, "val": "0"}); cid += 1
        for val in ["1", "2", "3", "4", "5", "6", "7", "8", "9", "skip", "rev", "+2"]:
            for _ in range(2):
                deck.append({"id": cid, "color": color, "val": val}); cid += 1
    for _ in range(4):
        deck.append({"id": cid, "color": "wild", "val": "wild"}); cid += 1
        deck.append({"id": cid, "color": "wild", "val": "+4"}); cid += 1
    random.shuffle(deck)
    return deck


def uno_draw_cards(room: dict, count: int) -> list[dict]:
    drawn = []
    for _ in range(count):
        if not room["deck"]:
            if len(room["discard"]) > 1:
                top = room["discard"][-1]
                rest = room["discard"][:-1]
                random.shuffle(rest)
                room["deck"] = rest
                room["discard"] = [top]
            else:
                room["deck"] = make_uno_deck()
        if room["deck"]:
            drawn.append(room["deck"].pop())
    return drawn


async def broadcast_uno(room_code: str, clients: dict) -> None:
    room = UNO_ROOMS.get(room_code)
    if not room:
        return
    order = room["order"]
    top = room["discard"][-1] if room["discard"] else None
    public_players = [
        {
            "id": pid,
            "name": room["players"][pid]["name"],
            "count": len(room["players"][pid]["hand"]),
        }
        for pid in order
        if pid in room["players"]
    ]
    current_pid = order[room["turnIdx"] % len(order)] if (order and room["status"] == "playing") else None

    for pid in list(room["players"].keys()):
        if pid in clients:
            payload = {
                "type": "uno-state",
                "roomCode": room_code,
                "hostId": room["hostId"],
                "status": room["status"],
                "players": public_players,
                "currentTurn": current_pid,
                "direction": room["direction"],
                "activeColor": room["activeColor"],
                "topCard": top,
                "myHand": room["players"][pid]["hand"],
                "winner": room.get("winner"),
                "lastLog": room.get("lastLog", ""),
            }
            try:
                await clients[pid]["ws"].send_str(json.dumps(payload, ensure_ascii=False))
            except Exception:
                pass


# =========================================================================
# 2) DIXIT ROOM ENGINE (3-10 Players, works from 2+ for testing)
# =========================================================================
DIXIT_ROOMS: dict[str, dict] = {}
DIXIT_CARD_IDS = list(range(1, 31))  # 30 poetic illustrated cards rendered on client


def dixit_draw(room: dict, count: int) -> list[int]:
    out = []
    for _ in range(count):
        if not room["deck"]:
            used = set()
            for p in room["players"].values():
                used.update(p["hand"])
            pool = [c for c in DIXIT_CARD_IDS if c not in used] or list(DIXIT_CARD_IDS)
            random.shuffle(pool)
            room["deck"] = pool
        out.append(room["deck"].pop())
    return out


async def broadcast_dixit(room_code: str, clients: dict) -> None:
    room = DIXIT_ROOMS.get(room_code)
    if not room:
        return
    order = room["order"]
    storyteller_id = order[room["storytellerIdx"] % len(order)] if order else None
    players_pub = [
        {
            "id": pid,
            "name": room["players"][pid]["name"],
            "score": room["players"][pid]["score"],
            "submitted": pid in room["tableCards"],
            "voted": pid in room["votes"],
        }
        for pid in order
        if pid in room["players"]
    ]
    players_pub_sorted = sorted(players_pub, key=lambda x: x["score"], reverse=True)

    # Shuffled table cards for voting/results
    table_list = []
    if room["phase"] in ("voting", "results"):
        for cid in room["shuffledCards"]:
            owner = next((p for p, card in room["tableCards"].items() if card == cid), None)
            item = {"cardId": cid}
            if room["phase"] == "results":
                item["ownerId"] = owner
                item["ownerName"] = room["players"][owner]["name"] if owner in room["players"] else ""
                item["isStoryteller"] = (owner == storyteller_id)
                item["voters"] = [
                    room["players"][vp]["name"]
                    for vp, vcid in room["votes"].items()
                    if vcid == cid and vp in room["players"]
                ]
            table_list.append(item)

    for pid in list(room["players"].keys()):
        if pid in clients:
            payload = {
                "type": "dixit-state",
                "roomCode": room_code,
                "hostId": room["hostId"],
                "phase": room["phase"],  # lobby | clue | submit | voting | results
                "round": room["round"],
                "storytellerId": storyteller_id,
                "storytellerName": room["players"][storyteller_id]["name"] if storyteller_id in room["players"] else "",
                "clue": room["clue"],
                "players": players_pub_sorted,
                "myHand": room["players"][pid]["hand"],
                "mySubmittedCard": room["tableCards"].get(pid),
                "myVote": room["votes"].get(pid),
                "tableCards": table_list,
                "roundSummary": room.get("roundSummary", ""),
            }
            try:
                await clients[pid]["ws"].send_str(json.dumps(payload, ensure_ascii=False))
            except Exception:
                pass


# =========================================================================
# 3) VAMPİR KÖYLÜ ROOM ENGINE (4-15+ Players, works from 3+ for testing)
# =========================================================================
VK_ROOMS: dict[str, dict] = {}


def vk_check_winner(room: dict) -> str | None:
    alive = [p for p in room["players"].values() if p["alive"]]
    vamps = [p for p in alive if p["role"] == "vampir"]
    others = [p for p in alive if p["role"] != "vampir"]
    if not vamps:
        return "Köylüler Kazandı! Tüm vampirler yakalandı."
    if len(vamps) >= len(others):
        return "Vampirler Kazandı! Köy ele geçirildi."
    return None


async def broadcast_vk(room_code: str, clients: dict) -> None:
    room = VK_ROOMS.get(room_code)
    if not room:
        return
    reveal_all = room["phase"] == "ended"
    for pid, me in list(room["players"].items()):
        if pid not in clients:
            continue
        players_view = []
        for opid, op in room["players"].items():
            # Vampires see fellow vampires; everyone sees roles when game ends or player died
            show_role = reveal_all or (opid == pid) or (not op["alive"]) or (me["role"] == "vampir" and op["role"] == "vampir")
            players_view.append({
                "id": opid,
                "name": op["name"],
                "alive": op["alive"],
                "role": op["role"] if show_role else "?",
                "votes": sum(1 for v in room["dayVotes"].values() if v == opid),
            })

        payload = {
            "type": "vk-state",
            "roomCode": room_code,
            "hostId": room["hostId"],
            "phase": room["phase"],  # lobby | night | day | ended
            "dayNum": room["dayNum"],
            "myRole": me["role"],
            "myAlive": me["alive"],
            "myNightDone": pid in room["nightActed"],
            "myDayVoted": room["dayVotes"].get(pid),
            "seerInfo": room["seerHints"].get(pid, ""),
            "players": players_view,
            "lastNews": room.get("lastNews", ""),
            "winner": room.get("winner"),
        }
        try:
            await clients[pid]["ws"].send_str(json.dumps(payload, ensure_ascii=False))
        except Exception:
            pass


# =========================================================================
# UNIFIED MESSAGE HANDLER FOR SERVER.PY
# =========================================================================
async def handle_party_game_message(mtype: str, data: dict, my_phone: str, clients: dict) -> bool:
    if not my_phone or my_phone not in clients:
        return False
    my_name = clients[my_phone]["name"]

    # ---------------- UNO ----------------
    if mtype == "uno-join":
        rc = str(data.get("roomCode") or "UNO-1").strip().upper()[:20]
        room = UNO_ROOMS.get(rc)
        if not room:
            room = {
                "hostId": my_phone, "status": "lobby", "players": {}, "order": [],
                "deck": [], "discard": [], "turnIdx": 0, "direction": 1,
                "activeColor": "red", "winner": None, "lastLog": "Oda oluşturuldu."
            }
            UNO_ROOMS[rc] = room
        if my_phone not in room["players"]:
            room["players"][my_phone] = {"name": my_name, "hand": []}
            room["order"].append(my_phone)
        else:
            room["players"][my_phone]["name"] = my_name
        await broadcast_uno(rc, clients)
        return True

    if mtype == "uno-start":
        rc = str(data.get("roomCode") or "UNO-1").strip().upper()[:20]
        room = UNO_ROOMS.get(rc)
        if not room or len(room["order"]) < 2:
            await clients[my_phone]["ws"].send_str(json.dumps({
                "type": "game-error", "message": "UNO için odaya en az 2 oyuncu girmeli!"
            }, ensure_ascii=False))
            return True
        room["deck"] = make_uno_deck()
        room["discard"] = []
        room["direction"] = 1
        room["turnIdx"] = 0
        room["winner"] = None
        room["status"] = "playing"
        for pid in room["order"]:
            room["players"][pid]["hand"] = uno_draw_cards(room, 7)
        # First discard must be a non-wild card
        first = uno_draw_cards(room, 1)[0]
        while first["color"] == "wild":
            room["deck"].insert(0, first)
            first = uno_draw_cards(room, 1)[0]
        room["discard"].append(first)
        room["activeColor"] = first["color"]
        room["lastLog"] = "UNO başladı! Herkese 7 kart dağıtıldı."
        await broadcast_uno(rc, clients)
        return True

    if mtype == "uno-play":
        rc = str(data.get("roomCode") or "UNO-1").strip().upper()[:20]
        room = UNO_ROOMS.get(rc)
        if not room or room["status"] != "playing":
            return True
        order = room["order"]
        cur = order[room["turnIdx"] % len(order)]
        if cur != my_phone:
            return True
        card_id = data.get("cardId")
        chosen_color = data.get("chosenColor")
        hand = room["players"][my_phone]["hand"]
        card = next((c for c in hand if c["id"] == card_id), None)
        if not card:
            return True
        top = room["discard"][-1]
        playable = (card["color"] == "wild") or (card["color"] == room["activeColor"]) or (card["val"] == top["val"])
        if not playable:
            return True

        hand.remove(card)
        room["discard"].append(card)
        room["activeColor"] = chosen_color if (card["color"] == "wild" and chosen_color in UNO_COLORS) else (card["color"] if card["color"] != "wild" else "red")

        step = 1
        log = f"{my_name} kart attı."
        if card["val"] == "rev":
            if len(order) == 2:
                step = 2
            else:
                room["direction"] *= -1
            log = f"{my_name} yön değiştirdi 🔄!"
        elif card["val"] == "skip":
            step = 2
            log = f"{my_name} sıradakini engelledi 🚫!"
        elif card["val"] == "+2":
            nxt = order[(room["turnIdx"] + room["direction"]) % len(order)]
            room["players"][nxt]["hand"].extend(uno_draw_cards(room, 2))
            step = 2
            log = f"{my_name} +2 attı! {room['players'][nxt]['name']} 2 kart çekti."
        elif card["val"] == "+4":
            nxt = order[(room["turnIdx"] + room["direction"]) % len(order)]
            room["players"][nxt]["hand"].extend(uno_draw_cards(room, 4))
            step = 2
            log = f"{my_name} +4 Joker attı! {room['players'][nxt]['name']} 4 kart çekti."

        if len(hand) == 1:
            log = f"🔥 {my_name} UNO DEDİ! (1 kart kaldı!)"
        if len(hand) == 0:
            room["status"] = "ended"
            room["winner"] = my_name
            log = f"🏆 {my_name} UNO'yu KAZANDI!"
        else:
            room["turnIdx"] = (room["turnIdx"] + room["direction"] * step) % len(order)

        room["lastLog"] = log
        await broadcast_uno(rc, clients)
        return True

    if mtype == "uno-draw":
        rc = str(data.get("roomCode") or "UNO-1").strip().upper()[:20]
        room = UNO_ROOMS.get(rc)
        if not room or room["status"] != "playing":
            return True
        order = room["order"]
        if order[room["turnIdx"] % len(order)] != my_phone:
            return True
        room["players"][my_phone]["hand"].extend(uno_draw_cards(room, 1))
        room["turnIdx"] = (room["turnIdx"] + room["direction"]) % len(order)
        room["lastLog"] = f"{my_name} yerden kart çekti."
        await broadcast_uno(rc, clients)
        return True

    # ---------------- DIXIT ----------------
    if mtype == "dixit-join":
        rc = str(data.get("roomCode") or "DIXIT-1").strip().upper()[:20]
        room = DIXIT_ROOMS.get(rc)
        if not room:
            room = {
                "hostId": my_phone, "phase": "lobby", "round": 0, "players": {}, "order": [],
                "deck": [], "storytellerIdx": 0, "clue": "", "tableCards": {},
                "shuffledCards": [], "votes": {}, "roundSummary": ""
            }
            DIXIT_ROOMS[rc] = room
        if my_phone not in room["players"]:
            room["players"][my_phone] = {"name": my_name, "score": 0, "hand": []}
            room["order"].append(my_phone)
        else:
            room["players"][my_phone]["name"] = my_name
        await broadcast_dixit(rc, clients)
        return True

    if mtype == "dixit-start":
        rc = str(data.get("roomCode") or "DIXIT-1").strip().upper()[:20]
        room = DIXIT_ROOMS.get(rc)
        if not room or len(room["order"]) < 2:
            await clients[my_phone]["ws"].send_str(json.dumps({
                "type": "game-error", "message": "Dixit için odaya en az 2-3 oyuncu girmeli!"
            }, ensure_ascii=False))
            return True
        if room["phase"] == "lobby":
            room["deck"] = list(DIXIT_CARD_IDS)
            random.shuffle(room["deck"])
            room["round"] = 1
            room["storytellerIdx"] = 0
            for pid in room["order"]:
                room["players"][pid]["score"] = 0
                room["players"][pid]["hand"] = dixit_draw(room, 6)
        else:
            room["round"] += 1
            room["storytellerIdx"] = (room["storytellerIdx"] + 1) % len(room["order"])
            for pid in room["order"]:
                need = max(0, 6 - len(room["players"][pid]["hand"]))
                if need:
                    room["players"][pid]["hand"].extend(dixit_draw(room, need))
        room["phase"] = "clue"
        room["clue"] = ""
        room["tableCards"] = {}
        room["shuffledCards"] = []
        room["votes"] = {}
        room["roundSummary"] = ""
        await broadcast_dixit(rc, clients)
        return True

    if mtype == "dixit-clue":
        rc = str(data.get("roomCode") or "DIXIT-1").strip().upper()[:20]
        room = DIXIT_ROOMS.get(rc)
        if not room or room["phase"] != "clue":
            return True
        st_id = room["order"][room["storytellerIdx"] % len(room["order"])]
        if my_phone != st_id:
            return True
        card_id = int(data.get("cardId") or 0)
        clue = str(data.get("clue") or "").strip()[:80]
        if card_id not in room["players"][my_phone]["hand"] or not clue:
            return True
        room["players"][my_phone]["hand"].remove(card_id)
        room["tableCards"][my_phone] = card_id
        room["clue"] = clue
        room["phase"] = "submit"
        await broadcast_dixit(rc, clients)
        return True

    if mtype == "dixit-submit":
        rc = str(data.get("roomCode") or "DIXIT-1").strip().upper()[:20]
        room = DIXIT_ROOMS.get(rc)
        if not room or room["phase"] != "submit":
            return True
        if my_phone in room["tableCards"]:
            return True
        card_id = int(data.get("cardId") or 0)
        if card_id not in room["players"][my_phone]["hand"]:
            return True
        room["players"][my_phone]["hand"].remove(card_id)
        room["tableCards"][my_phone] = card_id
        if len(room["tableCards"]) >= len(room["order"]):
            cards = list(room["tableCards"].values())
            random.shuffle(cards)
            room["shuffledCards"] = cards
            room["phase"] = "voting"
        await broadcast_dixit(rc, clients)
        return True

    if mtype == "dixit-vote":
        rc = str(data.get("roomCode") or "DIXIT-1").strip().upper()[:20]
        room = DIXIT_ROOMS.get(rc)
        if not room or room["phase"] != "voting":
            return True
        st_id = room["order"][room["storytellerIdx"] % len(room["order"])]
        if my_phone == st_id or my_phone in room["votes"]:
            return True
        card_id = int(data.get("cardId") or 0)
        if card_id == room["tableCards"].get(my_phone):
            return True  # Cannot vote for own card
        room["votes"][my_phone] = card_id

        non_st_count = max(1, len(room["order"]) - 1)
        if len(room["votes"]) >= non_st_count:
            st_card = room["tableCards"][st_id]
            correct_voters = [p for p, cid in room["votes"].items() if cid == st_card]
            if len(correct_voters) == 0 or len(correct_voters) == non_st_count:
                for p in room["order"]:
                    if p != st_id:
                        room["players"][p]["score"] += 2
                room["roundSummary"] = "Herkes bildi veya kimse bilemedi! Anlatıcı 0, diğerleri +2 puan aldı."
            else:
                room["players"][st_id]["score"] += 3
                for p in correct_voters:
                    room["players"][p]["score"] += 3
                room["roundSummary"] = f"Harika ipucu! Anlatıcı ve doğru bilen {len(correct_voters)} kişi +3 puan aldı."
            # Bonus +1 for decoys
            for vp, vcid in room["votes"].items():
                if vcid != st_card:
                    owner = next((op for op, oc in room["tableCards"].items() if oc == vcid), None)
                    if owner and owner != st_id:
                        room["players"][owner]["score"] += 1
            room["phase"] = "results"
        await broadcast_dixit(rc, clients)
        return True

    # ---------------- VAMPİR KÖYLÜ ----------------
    if mtype == "vk-join":
        rc = str(data.get("roomCode") or "VAMPIR-1").strip().upper()[:20]
        room = VK_ROOMS.get(rc)
        if not room:
            room = {
                "hostId": my_phone, "phase": "lobby", "dayNum": 0, "players": {},
                "nightActed": set(), "vampTarget": None, "docSave": None,
                "seerHints": {}, "dayVotes": {}, "lastNews": "Oyuncular bekleniyor...", "winner": None
            }
            VK_ROOMS[rc] = room
        if my_phone not in room["players"]:
            room["players"][my_phone] = {"name": my_name, "alive": True, "role": "koylu"}
        else:
            room["players"][my_phone]["name"] = my_name
        await broadcast_vk(rc, clients)
        return True

    if mtype == "vk-start":
        rc = str(data.get("roomCode") or "VAMPIR-1").strip().upper()[:20]
        room = VK_ROOMS.get(rc)
        if not room or len(room["players"]) < 3:
            await clients[my_phone]["ws"].send_str(json.dumps({
                "type": "game-error", "message": "Vampir Köylü için en az 3-4 oyuncu odaya katılmalı!"
            }, ensure_ascii=False))
            return True
        pids = list(room["players"].keys())
        random.shuffle(pids)
        n = len(pids)
        vamp_count = max(1, n // 4)
        doc_count = 2 if n >= 12 else 1
        seer_count = 2 if n >= 14 else (1 if n >= 4 else 0)
        for i, pid in enumerate(pids):
            if i < vamp_count:
                role = "vampir"
            elif i < vamp_count + doc_count:
                role = "doktor"
            elif i < vamp_count + doc_count + seer_count:
                role = "gozcu"
            else:
                role = "koylu"
            room["players"][pid]["role"] = role
            room["players"][pid]["alive"] = True

        room["phase"] = "night"
        room["dayNum"] = 1
        room["nightActed"] = set()
        room["vampTarget"] = None
        room["docSave"] = None
        room["seerHints"] = {}
        room["dayVotes"] = {}
        room["winner"] = None
        room["lastNews"] = "🌙 1. Gece çöktü! Vampir, Doktor ve Gözcü gizlice seçimini yapsın."
        await broadcast_vk(rc, clients)
        return True

    if mtype == "vk-night-action":
        rc = str(data.get("roomCode") or "VAMPIR-1").strip().upper()[:20]
        room = VK_ROOMS.get(rc)
        if not room or room["phase"] != "night":
            return True
        me = room["players"].get(my_phone)
        target = data.get("targetId")
        if not me or not me["alive"] or target not in room["players"]:
            return True
        role = me["role"]
        if role == "vampir":
            room["vampTarget"] = target
            room["nightActed"].add(my_phone)
        elif role == "doktor":
            room["docSave"] = target
            room["nightActed"].add(my_phone)
        elif role == "gozcu":
            tinfo = room["players"][target]
            room["seerHints"][my_phone] = f"🔮 Gözcü Bilgisi: {tinfo['name']} → {'🧛 VAMPİR!' if tinfo['role'] == 'vampir' else '🧑‍🌾 Masum Köylü'}"
            room["nightActed"].add(my_phone)

        # Check if all alive night-roles have acted
        needed = [pid for pid, p in room["players"].items() if p["alive"] and p["role"] in ("vampir", "doktor", "gozcu")]
        if all(pid in room["nightActed"] for pid in needed):
            if room["vampTarget"] and room["vampTarget"] != room["docSave"]:
                victim = room["players"][room["vampTarget"]]
                victim["alive"] = False
                room["lastNews"] = f"☀️ Sabah oldu! Gece {victim['name']} vampir saldırısına uğradı!"
            else:
                room["lastNews"] = "☀️ Sabah oldu! Doktor kurtardı, bu gece kimse ölmedi!"
            win = vk_check_winner(room)
            if win:
                room["phase"] = "ended"
                room["winner"] = win
            else:
                room["phase"] = "day"
                room["dayVotes"] = {}
        await broadcast_vk(rc, clients)
        return True

    if mtype == "vk-day-vote":
        rc = str(data.get("roomCode") or "VAMPIR-1").strip().upper()[:20]
        room = VK_ROOMS.get(rc)
        if not room or room["phase"] != "day":
            return True
        me = room["players"].get(my_phone)
        target = data.get("targetId")
        if not me or not me["alive"] or target not in room["players"]:
            return True
        room["dayVotes"][my_phone] = target
        alive_ids = [pid for pid, p in room["players"].items() if p["alive"]]
        if len(room["dayVotes"]) >= len(alive_ids):
            counts: dict[str, int] = {}
            for tid in room["dayVotes"].values():
                counts[tid] = counts.get(tid, 0) + 1
            elim_id = max(counts, key=lambda k: counts[k])
            elim = room["players"][elim_id]
            elim["alive"] = False
            role_tr = {"vampir": "🧛 Vampir", "doktor": "🩺 Doktor", "gozcu": "🔮 Gözcü", "koylu": "🧑‍🌾 Köylü"}[elim["role"]]
            room["lastNews"] = f"⚖️ Oylama sonucu {elim['name']} köyden çıkarıldı! Rolü: {role_tr}."
            win = vk_check_winner(room)
            if win:
                room["phase"] = "ended"
                room["winner"] = win
            else:
                room["dayNum"] += 1
                room["phase"] = "night"
                room["nightActed"] = set()
                room["vampTarget"] = None
                room["docSave"] = None
                room["dayVotes"] = {}
        await broadcast_vk(rc, clients)
        return True

    if mtype == "uno-leave":
        rc = str(data.get("roomCode") or "").strip().upper()[:20]
        await _remove_from_uno(rc, my_phone, my_name, clients)
        return True

    if mtype == "dixit-leave":
        rc = str(data.get("roomCode") or "").strip().upper()[:20]
        await _remove_from_dixit(rc, my_phone, my_name, clients)
        return True

    if mtype == "vk-leave":
        rc = str(data.get("roomCode") or "").strip().upper()[:20]
        await _remove_from_vk(rc, my_phone, my_name, clients)
        return True

    return False


async def _notify_party_leave(pids: list[str], game: str, from_id: str, from_name: str, clients: dict) -> None:
    payload = json.dumps({
        "type": "game-leave",
        "game": game,
        "fromId": from_id,
        "fromName": from_name,
        "disconnected": True,
    }, ensure_ascii=False)
    for pid in pids:
        if pid in clients:
            try:
                await clients[pid]["ws"].send_str(payload)
            except Exception:
                pass


async def _remove_from_uno(rc: str, phone: str, leaving_name: str, clients: dict) -> None:
    room = UNO_ROOMS.get(rc)
    if not room or phone not in room.get("players", {}):
        return
    was_playing = room.get("status") == "playing"
    room["players"].pop(phone, None)
    if phone in room.get("order", []):
        idx = room["order"].index(phone)
        room["order"].remove(phone)
        if room["order"] and idx < room.get("turnIdx", 0):
            room["turnIdx"] = max(0, room["turnIdx"] - 1)
    if not room["players"]:
        UNO_ROOMS.pop(rc, None)
        return
    if room.get("hostId") == phone:
        room["hostId"] = room["order"][0] if room["order"] else next(iter(room["players"].keys()))
    room["lastLog"] = f"{leaving_name} odadan ayrıldı."
    if was_playing and len(room["players"]) < 2:
        room["status"] = "lobby"
        await _notify_party_leave(list(room["players"].keys()), "uno", phone, leaving_name, clients)
    await broadcast_uno(rc, clients)


async def _remove_from_dixit(rc: str, phone: str, leaving_name: str, clients: dict) -> None:
    room = DIXIT_ROOMS.get(rc)
    if not room or phone not in room.get("players", {}):
        return
    was_playing = room.get("phase") != "lobby"
    room["players"].pop(phone, None)
    if phone in room.get("order", []):
        room["order"].remove(phone)
    room.get("tableCards", {}).pop(phone, None)
    room.get("votes", {}).pop(phone, None)
    if not room["players"]:
        DIXIT_ROOMS.pop(rc, None)
        return
    if room.get("hostId") == phone:
        room["hostId"] = room["order"][0] if room["order"] else next(iter(room["players"].keys()))
    if was_playing and len(room["players"]) < 2:
        room["phase"] = "lobby"
        await _notify_party_leave(list(room["players"].keys()), "dixit", phone, leaving_name, clients)
    await broadcast_dixit(rc, clients)


async def _remove_from_vk(rc: str, phone: str, leaving_name: str, clients: dict) -> None:
    room = VK_ROOMS.get(rc)
    if not room or phone not in room.get("players", {}):
        return
    was_playing = room.get("phase") not in ("lobby", "ended")
    room["players"].pop(phone, None)
    room.get("nightActed", set()).discard(phone)
    room.get("dayVotes", {}).pop(phone, None)
    if not room["players"]:
        VK_ROOMS.pop(rc, None)
        return
    if room.get("hostId") == phone:
        room["hostId"] = next(iter(room["players"].keys()))
    room["lastNews"] = f"{leaving_name} köyden ayrıldı."
    if was_playing and len(room["players"]) < 3:
        room["phase"] = "lobby"
        await _notify_party_leave(list(room["players"].keys()), "vampir", phone, leaving_name, clients)
    await broadcast_vk(rc, clients)


async def cleanup_party_player(phone: str, clients: dict, leaving_name: str = "") -> None:
    nm = leaving_name or phone
    for rc in list(UNO_ROOMS.keys()):
        if phone in UNO_ROOMS.get(rc, {}).get("players", {}):
            await _remove_from_uno(rc, phone, nm, clients)
    for rc in list(DIXIT_ROOMS.keys()):
        if phone in DIXIT_ROOMS.get(rc, {}).get("players", {}):
            await _remove_from_dixit(rc, phone, nm, clients)
    for rc in list(VK_ROOMS.keys()):
        if phone in VK_ROOMS.get(rc, {}).get("players", {}):
            await _remove_from_vk(rc, phone, nm, clients)

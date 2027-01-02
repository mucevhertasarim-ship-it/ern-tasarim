import asyncio
import hashlib
import json
import os
import re
import secrets
import socket
import time
from pathlib import Path
from aiohttp import web, WSMsgType
from game_rooms import handle_party_game_message, cleanup_party_player

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
DATA_FILE = BASE_DIR / "data.json"

PORT = int(os.environ.get("PORT") or os.environ.get("SOSYALBAG_PORT") or "8090")

# Connected WebSocket clients: normalized_phone -> {ws, name, phone, displayPhone}
CLIENTS: dict[str, dict] = {}
# Background Android CallListenerService polling heartbeat: norm_phone -> unix_ts
BG_ONLINE: dict[str, float] = {}
# Buffered ringing calls for locked/waking phones: target_norm -> offer payload + ts
PENDING_CALLS: dict[str, dict] = {}
PENDING_INVITES: dict[str, dict] = {}
PENDING_ICE: dict[str, list[dict]] = {}
PENDING_NOTIFS: dict[str, list[dict]] = {}
USER_WAKE_EVENTS: dict[str, asyncio.Event] = {}

GAME_LABELS = {
    "tavla": "Tavla",
    "dama": "Türk Daması",
    "chess": "Satranç",
    "morris": "Dokuz Taş",
    "isimsehir": "İsim-Şehir",
    "hangman": "Kelime Avı",
    "quiz": "Bilgi Yarışması",
    "uno": "UNO",
    "dixit": "Dixit",
    "vampir": "Vampir Köylü",
}


def hash_pin(pin: str, salt: str) -> str:
    return hashlib.sha256(f"{salt}:{pin}".encode("utf-8")).hexdigest()


def is_user_in_call(phone: str, exclude_peer: str = "") -> bool:
    if not phone:
        return False
    # 1) Birebir sesli/görüntülü görüşmede mi?
    peer = ACTIVE_CALLS.get(phone)
    if peer and peer != exclude_peer:
        if peer in CLIENTS or is_bg_online(peer):
            return True
        # Eski/kopuk kayıt kaldıysa temizle
        ACTIVE_CALLS.pop(phone, None)
        ACTIVE_CALLS.pop(peer, None)
    # 2) Sesli veya görüntülü konferansta mı?
    for rm in CONF_ROOMS.values():
        if phone in rm.get("peers", {}):
            return True
    return False


def is_bg_online(phone: str) -> bool:
    return (time.time() - BG_ONLINE.get(phone, 0)) < 105


def wake_user(phone: str) -> None:
    ev = USER_WAKE_EVENTS.get(phone)
    if ev:
        ev.set()


async def cancel_outgoing_invites(
    from_phone: str,
    from_name: str,
    skip_targets: set[str] | None = None,
    reason: str = "cancel",
) -> None:
    if not from_phone:
        return
    skip = skip_targets or set()
    for tid in list(PENDING_INVITES.keys()):
        if tid in skip:
            continue
        inv = PENDING_INVITES.get(tid)
        if inv and inv.get("fromId") == from_phone:
            PENDING_INVITES.pop(tid, None)
            wake_user(tid)
            if tid in CLIENTS:
                try:
                    await CLIENTS[tid]["ws"].send_str(json.dumps({
                        "type": "invite-cancelled",
                        "kind": inv.get("kind", "game"),
                        "game": inv.get("game"),
                        "roomCode": inv.get("roomCode"),
                        "fromId": from_phone,
                        "fromName": from_name or from_phone,
                        "reason": reason,
                    }, ensure_ascii=False))
                except Exception:
                    pass

# Multiplayer İsim-Şehir rooms: room_code -> state
ISIM_SEHIR_ROOMS: dict[str, dict] = {}
# Multi-person Voice & Video Conference rooms: room_code -> { withVideo, peers: { phone: { name, photo } } }
CONF_ROOMS: dict[str, dict] = {}
# Active 2-player games: phone -> { peer: opp_phone, game: game_name }
ACTIVE_GAMES: dict[str, dict] = {}
# Active 1-on-1 voice/video calls: phone -> peer_phone
ACTIVE_CALLS: dict[str, str] = {}
# Mutual friend auto-restore across Render ephemeral restarts (only restores when BOTH sides declare each other!)
DECLARED_FRIENDS: dict[str, set[str]] = {}
TURKISH_LETTERS = list("ABCÇDEFGHİKLMNOÖPRSŞTUÜVYZ")


def score_isim_sehir_round(room: dict) -> dict:
    letter = room.get("letter", "A").lower()
    cats = ["isim", "sehir", "hayvan", "bitki", "esya", "artist"]
    subs = room.get("submissions", {})

    # Count normalized answers per category to split 10 vs 5 pts
    counts = {cat: {} for cat in cats}
    for pid, ans in subs.items():
        for cat in cats:
            val = str(ans.get(cat, "")).strip().lower()
            if val and val.startswith(letter):
                counts[cat][val] = counts[cat].get(val, 0) + 1

    round_scores = {}
    for pid, pinfo in room.get("players", {}).items():
        ans = subs.get(pid, {})
        pts = 0
        details = {}
        for cat in cats:
            raw = str(ans.get(cat, "")).strip()
            val = raw.lower()
            if val and val.startswith(letter):
                p = 10 if counts[cat].get(val, 0) == 1 else 5
            else:
                p = 0
            pts += p
            details[cat] = {"word": raw, "pts": p}
        pinfo["score"] = pinfo.get("score", 0) + pts
        round_scores[pid] = {
            "name": pinfo["name"],
            "roundPts": pts,
            "totalPts": pinfo["score"],
            "details": details,
        }
    return round_scores


async def broadcast_isim_sehir(room_code: str, extra: dict | None = None) -> None:
    room = ISIM_SEHIR_ROOMS.get(room_code)
    if not room:
        return
    players_list = [
        {
            "id": pid,
            "name": p["name"],
            "score": p.get("score", 0),
            "submitted": pid in room.get("submissions", {}),
        }
        for pid, p in room.get("players", {}).items()
    ]
    players_list.sort(key=lambda x: x["score"], reverse=True)
    payload = {
        "type": "isim-sehir-state",
        "roomCode": room_code,
        "hostId": room.get("hostId"),
        "status": room.get("status", "lobby"),
        "letter": room.get("letter", ""),
        "round": room.get("round", 0),
        "endsAt": room.get("endsAt", 0),
        "players": players_list,
        "lastResults": room.get("lastResults"),
    }
    if extra:
        payload.update(extra)
    txt = json.dumps(payload, ensure_ascii=False)
    for pid in list(room.get("players", {}).keys()):
        if pid in CLIENTS:
            try:
                await CLIENTS[pid]["ws"].send_str(txt)
            except Exception:
                pass


def normalize_phone(raw: str) -> str:
    digits = re.sub(r"\D+", "", str(raw or ""))
    if digits.startswith("90") and len(digits) == 12:
        digits = digits[2:]
    elif digits.startswith("0") and len(digits) == 11:
        digits = digits[1:]
    return digits


def format_phone(raw: str) -> str:
    d = normalize_phone(raw)
    if len(d) == 10:
        return f"0{d[0:3]} {d[3:6]} {d[6:8]} {d[8:10]}"
    return str(raw or "").strip()


def get_local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return "127.0.0.1"


def load_store() -> dict:
    if DATA_FILE.exists():
        try:
            data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
            data.setdefault("users", {})
            data.setdefault("messages", [])
            data.setdefault("friends", {})
            data.setdefault("friendRequests", {})
            # Mevcut sohbet geçmişi olan çiftleri ilk kez otomatik onaylı arkadaş yap (mevcut sohbetler bozulmasın!)
            if not data.get("_friendsMigrated"):
                fr = data["friends"]
                for m in data.get("messages", []):
                    a = normalize_phone(m.get("fromId"))
                    b = normalize_phone(m.get("toId"))
                    if a and b and a != b:
                        if b not in fr.setdefault(a, []):
                            fr[a].append(b)
                        if a not in fr.setdefault(b, []):
                            fr[b].append(a)
                data["_friendsMigrated"] = True
            return data
        except Exception:
            pass
    return {"users": {}, "messages": [], "friends": {}, "friendRequests": {}, "_friendsMigrated": True}


def are_friends(a: str, b: str) -> bool:
    if not a or not b or a == b:
        return True
    return b in STORE.get("friends", {}).get(a, [])


def add_friendship(a: str, b: str) -> None:
    if not a or not b or a == b:
        return
    fr = STORE.setdefault("friends", {})
    if b not in fr.setdefault(a, []):
        fr[a].append(b)
    if a not in fr.setdefault(b, []):
        fr[b].append(a)
    reqs = STORE.setdefault("friendRequests", {})
    if a in reqs:
        reqs[a] = [r for r in reqs[a] if r.get("fromId") != b]
    if b in reqs:
        reqs[b] = [r for r in reqs[b] if r.get("fromId") != a]


def remove_friendship(a: str, b: str) -> None:
    fr = STORE.setdefault("friends", {})
    if a in fr:
        fr[a] = [x for x in fr[a] if x != b]
    if b in fr:
        fr[b] = [x for x in fr[b] if x != a]


def get_outgoing_requests(phone: str) -> list[dict]:
    out = []
    for target, lst in STORE.get("friendRequests", {}).items():
        for r in lst:
            if r.get("fromId") == phone:
                u = STORE.get("users", {}).get(target, {})
                out.append({
                    "toId": target,
                    "toPhone": u.get("displayPhone") or format_phone(target),
                    "toName": u.get("name") or r.get("toName") or format_phone(target),
                    "ts": r.get("ts", 0),
                })
    return out


def save_store(data: dict) -> None:
    try:
        data["messages"] = data.get("messages", [])[-500:]
        DATA_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


STORE = load_store()


async def broadcast_presence() -> None:
    now = time.time()
    bg_active = {p for p, ts in list(BG_ONLINE.items()) if now - ts < 105}
    online_phones = list(set(CLIENTS.keys()) | bg_active)
    registered_users = {
        p: {
            "name": u.get("name", ""),
            "displayPhone": u.get("displayPhone", p),
            "photo": u.get("photo") or "",
        }
        for p, u in STORE.get("users", {}).items()
    }
    payload = json.dumps({
        "type": "presence",
        "onlinePhones": online_phones,
        "registeredUsers": registered_users,
    }, ensure_ascii=False)
    for info in list(CLIENTS.values()):
        try:
            await info["ws"].send_str(payload)
        except Exception:
            pass


async def ws_handler(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse(max_msg_size=15 * 1024 * 1024, heartbeat=35.0)
    await ws.prepare(request)

    my_phone = None

    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except Exception:
                continue

            mtype = data.get("type")

            if mtype == "join":
                raw_name = str(data.get("name") or "").strip()
                raw_phone = str(data.get("phone") or "").strip()
                norm = normalize_phone(raw_phone)
                if not norm:
                    norm = f"user_{int(time.time()*1000)}"
                disp = format_phone(raw_phone) or norm

                existing_user = STORE.setdefault("users", {}).get(norm, {})
                prev_name = str(existing_user.get("name") or "").strip()
                if (not raw_name or raw_name == "Misafir") and prev_name and prev_name != "Misafir":
                    name = prev_name
                else:
                    name = (raw_name or "Misafir")[:40]

                # Ücretsiz Kişisel Şifre (PIN) Doğrulaması — başkasının numarasıyla girişi engeller!
                raw_pin = str(data.get("pin") or "").strip()
                new_pin = str(data.get("newPin") or "").strip()
                auth_token = str(data.get("authToken") or "").strip()
                stored_hash = str(existing_user.get("pinHash") or "")
                stored_salt = str(existing_user.get("pinSalt") or "")
                stored_tokens = list(existing_user.get("authTokens") or [])
                session_token = auth_token if (auth_token and auth_token in stored_tokens) else ""

                if stored_hash:
                    if not session_token:
                        if raw_pin and stored_salt and hash_pin(raw_pin, stored_salt) == stored_hash:
                            session_token = secrets.token_hex(24)
                            stored_tokens = (stored_tokens + [session_token])[-8:]
                        else:
                            await ws.send_str(json.dumps({
                                "type": "auth-error",
                                "needPin": True,
                                "message": "🔒 Bu telefon numarası kişisel şifre (PIN) ile korunuyor. Lütfen doğru şifreni gir.",
                            }, ensure_ascii=False))
                            continue
                    if new_pin and len(new_pin) >= 4:
                        stored_salt = secrets.token_hex(12)
                        stored_hash = hash_pin(new_pin, stored_salt)
                        session_token = secrets.token_hex(24)
                        stored_tokens = [session_token]
                else:
                    pin_to_set = new_pin if len(new_pin) >= 4 else (raw_pin if len(raw_pin) >= 4 else "")
                    if pin_to_set:
                        stored_salt = secrets.token_hex(12)
                        stored_hash = hash_pin(pin_to_set, stored_salt)
                        session_token = secrets.token_hex(24)
                        stored_tokens = [session_token]

                raw_photo = data.get("photo")
                if isinstance(raw_photo, str) and raw_photo.startswith("data:image/") and len(raw_photo) < 120_000:
                    photo = raw_photo
                elif raw_photo == "":
                    photo = ""
                else:
                    photo = str(existing_user.get("photo") or "")

                my_phone = norm
                CLIENTS[my_phone] = {
                    "ws": ws,
                    "name": name,
                    "phone": my_phone,
                    "displayPhone": disp,
                    "photo": photo,
                }

                # Save/update user in directory so others can find them by phone number
                STORE.setdefault("users", {})[my_phone] = {
                    "phone": my_phone,
                    "displayPhone": disp,
                    "name": name,
                    "photo": photo,
                    "pinHash": stored_hash,
                    "pinSalt": stored_salt,
                    "authTokens": stored_tokens,
                    "lastSeen": int(time.time() * 1000),
                }
                save_store(STORE)

                # Karşılıklı daha önce eşleşmiş arkadaşları Render yeniden başlasa bile otomatik geri yükle (iki taraf da onaylı tutuyorsa!)
                raw_known = data.get("knownFriends") or []
                if isinstance(raw_known, list):
                    my_decl = DECLARED_FRIENDS.setdefault(my_phone, set())
                    restored_peers: list[str] = []
                    for kf in raw_known[:200]:
                        kn = normalize_phone(kf)
                        if kn and kn != my_phone:
                            my_decl.add(kn)
                            if my_phone in DECLARED_FRIENDS.get(kn, set()) and not are_friends(my_phone, kn):
                                add_friendship(my_phone, kn)
                                restored_peers.append(kn)
                    if restored_peers:
                        save_store(STORE)
                        for rp in restored_peers:
                            if rp in CLIENTS:
                                try:
                                    await CLIENTS[rp]["ws"].send_str(json.dumps({
                                        "type": "friends-sync",
                                        "friends": list(STORE.get("friends", {}).get(rp, [])),
                                    }, ensure_ascii=False))
                                except Exception:
                                    pass

                # Send messages involving this user (skip messages hidden/deleted for this user)
                history = [
                    m for m in STORE.get("messages", [])
                    if my_phone not in (m.get("deletedFor") or [])
                    and (
                        m.get("fromId") == my_phone
                        or m.get("toId") == my_phone
                        or my_phone in (m.get("recipients") or [])
                    )
                ][-150:]

                await ws.send_str(json.dumps({
                    "type": "joined",
                    "myId": my_phone,
                    "name": name,
                    "displayPhone": disp,
                    "authToken": session_token,
                    "hasPin": bool(stored_hash),
                    "friends": list(STORE.get("friends", {}).get(my_phone, [])),
                    "incomingRequests": list(STORE.get("friendRequests", {}).get(my_phone, [])),
                    "outgoingRequests": get_outgoing_requests(my_phone),
                    "history": history,
                }, ensure_ascii=False))
                await broadcast_presence()

                # Eğer telefon kilitliyken bekleyen bir arama varsa hemen WebView'a düşür!
                pc = PENDING_CALLS.get(my_phone)
                if pc and (time.time() - pc.get("_ts", 0)) < 45:
                    offer_msg = {k: v for k, v in pc.items() if not k.startswith("_")}
                    try:
                        await ws.send_str(json.dumps(offer_msg, ensure_ascii=False))
                        for ice_msg in PENDING_ICE.get(my_phone, []):
                            await ws.send_str(json.dumps(ice_msg, ensure_ascii=False))
                    except Exception:
                        pass

                # Eğer telefon kilitliyken bekleyen bir oyun/konferans daveti varsa hemen WebView'a düşür!
                pi = PENDING_INVITES.get(my_phone)
                if pi and (time.time() - pi.get("_ts", 0)) < 45 and pi.get("_ws_payload"):
                    try:
                        await ws.send_str(json.dumps(pi["_ws_payload"], ensure_ascii=False))
                    except Exception:
                        pass

            elif mtype == "friend-request":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                target_norm = normalize_phone(data.get("toId"))
                if not target_norm or len(target_norm) < 7 or target_norm == my_phone:
                    await ws.send_str(json.dumps({
                        "type": "friend-error",
                        "message": "Geçerli bir telefon numarası gir (kendi numaranı ekleyemezsin)."
                    }, ensure_ascii=False))
                    continue
                if are_friends(my_phone, target_norm):
                    u = STORE.get("users", {}).get(target_norm, {})
                    await ws.send_str(json.dumps({
                        "type": "friend-accepted",
                        "peer": {
                            "phone": target_norm,
                            "displayPhone": u.get("displayPhone") or format_phone(target_norm),
                            "name": u.get("name") or data.get("toName") or format_phone(target_norm),
                            "photo": u.get("photo") or "",
                        },
                    }, ensure_ascii=False))
                    continue
                # Eğer karşı taraf zaten bize istek göndermişse otomatik karşılıklı onayla!
                my_in = STORE.setdefault("friendRequests", {}).get(my_phone, [])
                if any(r.get("fromId") == target_norm for r in my_in):
                    add_friendship(my_phone, target_norm)
                    save_store(STORE)
                    u_t = STORE.get("users", {}).get(target_norm, {})
                    u_m = STORE.get("users", {}).get(my_phone, {})
                    await ws.send_str(json.dumps({
                        "type": "friend-accepted",
                        "peer": {
                            "phone": target_norm,
                            "displayPhone": u_t.get("displayPhone") or format_phone(target_norm),
                            "name": u_t.get("name") or format_phone(target_norm),
                            "photo": u_t.get("photo") or "",
                        },
                    }, ensure_ascii=False))
                    if target_norm in CLIENTS:
                        try:
                            await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                                "type": "friend-accepted",
                                "peer": {
                                    "phone": my_phone,
                                    "displayPhone": u_m.get("displayPhone") or format_phone(my_phone),
                                    "name": u_m.get("name") or format_phone(my_phone),
                                    "photo": u_m.get("photo") or "",
                                },
                            }, ensure_ascii=False))
                        except Exception:
                            pass
                    continue

                req_list = STORE.setdefault("friendRequests", {}).setdefault(target_norm, [])
                req_list = [r for r in req_list if r.get("fromId") != my_phone]
                req_obj = {
                    "fromId": my_phone,
                    "fromName": CLIENTS[my_phone]["name"],
                    "fromPhone": CLIENTS[my_phone]["displayPhone"],
                    "fromPhoto": CLIENTS[my_phone].get("photo") or "",
                    "toName": str(data.get("toName") or "").strip(),
                    "ts": int(time.time() * 1000),
                }
                req_list.append(req_obj)
                STORE["friendRequests"][target_norm] = req_list
                save_store(STORE)

                u_t = STORE.get("users", {}).get(target_norm, {})
                await ws.send_str(json.dumps({
                    "type": "friend-request-sent",
                    "toId": target_norm,
                    "toPhone": u_t.get("displayPhone") or format_phone(target_norm),
                    "toName": u_t.get("name") or str(data.get("toName") or "").strip() or format_phone(target_norm),
                    "registered": bool(u_t),
                }, ensure_ascii=False))

                if target_norm in CLIENTS:
                    try:
                        await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                            "type": "friend-request-incoming",
                            "request": req_obj,
                        }, ensure_ascii=False))
                    except Exception:
                        pass
                elif is_bg_online(target_norm):
                    PENDING_NOTIFS.setdefault(target_norm, []).append({
                        "fromId": my_phone,
                        "fromName": CLIENTS[my_phone]["name"],
                        "text": "🤝 Seni kişi listesine eklemek istiyor (Onay bekleniyor)",
                        "ts": req_obj["ts"],
                    })
                    PENDING_NOTIFS[target_norm] = PENDING_NOTIFS[target_norm][-10:]
                    wake_user(target_norm)

            elif mtype == "friend-respond":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                from_norm = normalize_phone(data.get("fromId"))
                accept = bool(data.get("accept"))
                reqs = STORE.setdefault("friendRequests", {})
                if my_phone in reqs:
                    reqs[my_phone] = [r for r in reqs[my_phone] if r.get("fromId") != from_norm]
                if accept and from_norm and from_norm != my_phone:
                    add_friendship(my_phone, from_norm)
                    save_store(STORE)
                    u_f = STORE.get("users", {}).get(from_norm, {})
                    u_m = STORE.get("users", {}).get(my_phone, {})
                    await ws.send_str(json.dumps({
                        "type": "friend-accepted",
                        "peer": {
                            "phone": from_norm,
                            "displayPhone": u_f.get("displayPhone") or format_phone(from_norm),
                            "name": u_f.get("name") or format_phone(from_norm),
                            "photo": u_f.get("photo") or "",
                        },
                    }, ensure_ascii=False))
                    if from_norm in CLIENTS:
                        try:
                            await CLIENTS[from_norm]["ws"].send_str(json.dumps({
                                "type": "friend-accepted",
                                "peer": {
                                    "phone": my_phone,
                                    "displayPhone": u_m.get("displayPhone") or format_phone(my_phone),
                                    "name": u_m.get("name") or format_phone(my_phone),
                                    "photo": u_m.get("photo") or "",
                                },
                            }, ensure_ascii=False))
                        except Exception:
                            pass
                else:
                    save_store(STORE)
                    await ws.send_str(json.dumps({
                        "type": "friend-requests-sync",
                        "incomingRequests": list(reqs.get(my_phone, [])),
                        "outgoingRequests": get_outgoing_requests(my_phone),
                    }, ensure_ascii=False))
                    if from_norm in CLIENTS:
                        try:
                            await CLIENTS[from_norm]["ws"].send_str(json.dumps({
                                "type": "friend-rejected",
                                "fromId": my_phone,
                                "fromName": CLIENTS[my_phone]["name"],
                            }, ensure_ascii=False))
                        except Exception:
                            pass

            elif mtype == "friend-cancel":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                target_norm = normalize_phone(data.get("toId"))
                reqs = STORE.setdefault("friendRequests", {})
                if target_norm in reqs:
                    reqs[target_norm] = [r for r in reqs[target_norm] if r.get("fromId") != my_phone]
                    save_store(STORE)
                await ws.send_str(json.dumps({
                    "type": "friend-requests-sync",
                    "incomingRequests": list(reqs.get(my_phone, [])),
                    "outgoingRequests": get_outgoing_requests(my_phone),
                }, ensure_ascii=False))
                if target_norm in CLIENTS:
                    try:
                        await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                            "type": "friend-requests-sync",
                            "incomingRequests": list(reqs.get(target_norm, [])),
                            "outgoingRequests": get_outgoing_requests(target_norm),
                        }, ensure_ascii=False))
                    except Exception:
                        pass

            elif mtype == "friend-remove":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                target_norm = normalize_phone(data.get("toId"))
                if target_norm:
                    DECLARED_FRIENDS.get(my_phone, set()).discard(target_norm)
                    DECLARED_FRIENDS.get(target_norm, set()).discard(my_phone)
                    remove_friendship(my_phone, target_norm)
                    save_store(STORE)
                    if target_norm in CLIENTS:
                        try:
                            await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                                "type": "friend-removed",
                                "fromId": my_phone,
                                "fromName": CLIENTS[my_phone]["name"],
                            }, ensure_ascii=False))
                        except Exception:
                            pass

            elif mtype == "chat":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                sender = CLIENTS[my_phone]
                to_raw = data.get("toId")
                to_norm = normalize_phone(to_raw) if to_raw and not str(to_raw).startswith("demo_") and not str(to_raw).startswith("c_") else to_raw
                if data.get("kind", "text") != "broadcast" and to_norm and to_norm != my_phone and not are_friends(my_phone, to_norm):
                    await ws.send_str(json.dumps({
                        "type": "friend-error",
                        "message": "🔒 Bu kişiyle mesajlaşmak için önce gönderdiğin bağlantı isteğinin onaylanması gerekiyor."
                    }, ensure_ascii=False))
                    continue
                recipients_raw = data.get("recipients") or []
                recipients_norm = [
                    normalize_phone(r) if not str(r).startswith("demo_") and not str(r).startswith("c_") else r
                    for r in recipients_raw
                ]
                if data.get("kind") == "broadcast":
                    recipients_norm = [r for r in recipients_norm if r and (r == my_phone or are_friends(my_phone, r))]

                record = {
                    "id": data.get("id") or f"m_{int(time.time()*1000)}",
                    "fromId": my_phone,
                    "fromName": sender["name"],
                    "fromPhone": sender["displayPhone"],
                    "toId": to_norm,
                    "toName": data.get("toName", ""),
                    "circle": data.get("circle", "Aile"),
                    "kind": data.get("kind", "text"),  # text | image | audio | broadcast
                    "text": data.get("text", ""),
                    "media": data.get("media"),
                    "recipients": recipients_norm,
                    "ts": int(time.time() * 1000),
                }

                storable = dict(record)
                if storable.get("media") and len(storable["media"]) > 1_200_000:
                    storable["media"] = None
                    if storable["kind"] == "image":
                        storable["text"] = (storable["text"] or "") + " [Fotoğraf]"
                    elif storable["kind"] == "audio":
                        storable["text"] = (storable["text"] or "") + " [Sesli Mesaj]"
                STORE.setdefault("messages", []).append(storable)
                save_store(STORE)

                out = json.dumps({"type": "chat", "message": record}, ensure_ascii=False)
                targets = {my_phone}
                if record["kind"] == "broadcast":
                    for r in recipients_norm:
                        targets.add(r)
                elif to_norm:
                    targets.add(to_norm)

                for tid in targets:
                    if tid in CLIENTS:
                        try:
                            await CLIENTS[tid]["ws"].send_str(out)
                        except Exception:
                            pass
                    elif tid != my_phone and is_bg_online(tid):
                        PENDING_NOTIFS.setdefault(tid, []).append({
                            "fromId": my_phone,
                            "fromName": record["fromName"],
                            "text": record.get("text") or "Yeni mesaj",
                            "ts": record["ts"],
                        })
                        PENDING_NOTIFS[tid] = PENDING_NOTIFS[tid][-10:]
                        wake_user(tid)

            elif mtype == "delete-message":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                msg_id = str(data.get("id") or "").strip()
                local_only = bool(data.get("localOnly"))
                if not msg_id:
                    continue
                msgs = STORE.get("messages", [])
                target_msg = next((m for m in msgs if m.get("id") == msg_id), None)
                if not target_msg:
                    continue
                if target_msg.get("fromId") == my_phone and not local_only:
                    STORE["messages"] = [m for m in msgs if m.get("id") != msg_id]
                    save_store(STORE)
                    del_payload = json.dumps({"type": "delete-message", "id": msg_id}, ensure_ascii=False)
                    notify_ids = {my_phone}
                    if target_msg.get("toId"):
                        notify_ids.add(normalize_phone(target_msg["toId"]) or target_msg["toId"])
                    for r in (target_msg.get("recipients") or []):
                        notify_ids.add(normalize_phone(r) or r)
                    for tid in notify_ids:
                        if tid in CLIENTS:
                            try:
                                await CLIENTS[tid]["ws"].send_str(del_payload)
                            except Exception:
                                pass
                elif (
                    target_msg.get("fromId") == my_phone
                    or target_msg.get("toId") == my_phone
                    or my_phone in (target_msg.get("recipients") or [])
                ):
                    df = target_msg.setdefault("deletedFor", [])
                    if my_phone not in df:
                        df.append(my_phone)
                        save_store(STORE)
                    try:
                        await ws.send_str(json.dumps({"type": "delete-message", "id": msg_id}, ensure_ascii=False))
                    except Exception:
                        pass

            elif mtype in ("typing", "chat-read", "photo-sending"):
                target_norm = normalize_phone(data.get("toId"))
                if not my_phone or not target_norm or target_norm not in CLIENTS:
                    continue
                try:
                    await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                        "type": mtype,
                        "fromId": my_phone,
                        "fromName": CLIENTS[my_phone]["name"],
                        "isTyping": bool(data.get("isTyping")),
                        "active": bool(data.get("active")),
                    }, ensure_ascii=False))
                except Exception:
                    pass

            elif mtype in ("webrtc-offer", "webrtc-renegotiate", "webrtc-answer", "webrtc-ice", "call-end", "call-reject"):
                target_norm = normalize_phone(data.get("toId"))
                if not target_norm and mtype in ("call-end", "call-reject") and my_phone:
                    target_norm = ACTIVE_CALLS.get(my_phone) or ""
                if not my_phone:
                    continue
                if mtype in ("call-end", "call-reject"):
                    # İptal / kapatma her iki tarafta da tüm bekleyen arama kayıtlarını eksiksiz temizlesin!
                    my_name_cur = CLIENTS.get(my_phone, {}).get("name") or my_phone
                    extra_targets: set[str] = set()
                    if target_norm:
                        extra_targets.add(target_norm)
                    prev_peer = ACTIVE_CALLS.pop(my_phone, None)
                    if prev_peer:
                        extra_targets.add(prev_peer)
                    for pid, pc_item in list(PENDING_CALLS.items()):
                        if pc_item.get("fromId") == my_phone:
                            PENDING_CALLS.pop(pid, None)
                            PENDING_ICE.pop(pid, None)
                            extra_targets.add(pid)
                    PENDING_CALLS.pop(my_phone, None)
                    PENDING_ICE.pop(my_phone, None)
                    for tid in extra_targets:
                        PENDING_CALLS.pop(tid, None)
                        PENDING_ICE.pop(tid, None)
                        if ACTIVE_CALLS.get(tid) == my_phone:
                            ACTIVE_CALLS.pop(tid, None)
                        wake_user(tid)
                        if tid in CLIENTS:
                            try:
                                out_pl = dict(data)
                                out_pl["type"] = mtype
                                out_pl["fromId"] = my_phone
                                out_pl["fromName"] = my_name_cur
                                await CLIENTS[tid]["ws"].send_str(json.dumps(out_pl, ensure_ascii=False))
                            except Exception:
                                pass
                    continue

                if not target_norm:
                    continue
                if mtype == "webrtc-offer" and target_norm != my_phone and not are_friends(my_phone, target_norm):
                    await ws.send_str(json.dumps({
                        "type": "call-error",
                        "message": "🔒 Arama yapabilmek için önce bu kişinin bağlantı isteğini onaylaması gerekiyor."
                    }, ensure_ascii=False))
                    continue

                if mtype == "webrtc-offer":
                    # Yeni arama başlatırken göndericinin eski/bekleyen tüm davetlerini temizle (temiz sayfa!)
                    await cancel_outgoing_invites(my_phone, CLIENTS[my_phone]["name"])

                if mtype == "webrtc-offer" and target_norm != my_phone and is_user_in_call(target_norm, exclude_peer=my_phone):
                    t_user = STORE.get("users", {}).get(target_norm, {})
                    t_name = (CLIENTS.get(target_norm, {}).get("name") or t_user.get("name") or format_phone(target_norm))
                    await ws.send_str(json.dumps({
                        "type": "call-busy",
                        "fromId": target_norm,
                        "fromName": t_name,
                        "message": f"📞 {t_name} şu an başka bir görüşmede (Meşgul). Daha sonra tekrar deneyebilirsin."
                    }, ensure_ascii=False))
                    if target_norm in CLIENTS:
                        try:
                            await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                                "type": "call-missed-while-busy",
                                "fromId": my_phone,
                                "fromName": CLIENTS[my_phone]["name"],
                                "withVideo": bool(data.get("withVideo")),
                            }, ensure_ascii=False))
                        except Exception:
                            pass
                    continue

                reachable_ws = target_norm in CLIENTS
                reachable_bg = is_bg_online(target_norm)

                if not reachable_ws and not reachable_bg:
                    if my_phone in CLIENTS and mtype == "webrtc-offer":
                        await ws.send_str(json.dumps({
                            "type": "call-error",
                            "message": "Bu numara şu an çevrimiçi değil. Karşı taraf uygulamayı açınca hemen arayabilirsin."
                        }, ensure_ascii=False))
                    continue

                payload = dict(data)
                payload["fromId"] = my_phone
                payload["fromName"] = CLIENTS[my_phone]["name"]
                if mtype == "webrtc-offer":
                    payload["fromPhoto"] = CLIENTS[my_phone].get("photo") or ""
                    # Kilitli/arka plandaki telefon uyansın diye aramayı sakla ve uyandır!
                    PENDING_CALLS[target_norm] = {**payload, "_ts": time.time(), "ts": int(time.time() * 1000)}
                    PENDING_ICE[target_norm] = []
                    ACTIVE_CALLS[my_phone] = target_norm
                    ACTIVE_CALLS[target_norm] = my_phone
                    wake_user(target_norm)
                elif mtype == "webrtc-ice":
                    if target_norm in PENDING_CALLS:
                        PENDING_ICE.setdefault(target_norm, []).append(payload)
                elif mtype == "webrtc-answer":
                    PENDING_CALLS.pop(target_norm, None)
                    PENDING_CALLS.pop(my_phone, None)
                    PENDING_ICE.pop(target_norm, None)
                    PENDING_ICE.pop(my_phone, None)
                    ACTIVE_CALLS[my_phone] = target_norm
                    ACTIVE_CALLS[target_norm] = my_phone
                    wake_user(target_norm)
                elif mtype in ("call-end", "call-reject"):
                    PENDING_CALLS.pop(target_norm, None)
                    PENDING_CALLS.pop(my_phone, None)
                    PENDING_ICE.pop(target_norm, None)
                    PENDING_ICE.pop(my_phone, None)
                    ACTIVE_CALLS.pop(my_phone, None)
                    if ACTIVE_CALLS.get(target_norm) == my_phone:
                        ACTIVE_CALLS.pop(target_norm, None)
                    wake_user(target_norm)

                if reachable_ws:
                    try:
                        await CLIENTS[target_norm]["ws"].send_str(json.dumps(payload, ensure_ascii=False))
                    except Exception:
                        pass

            elif mtype == "ws-audio":
                target_norm = normalize_phone(data.get("toId"))
                if not my_phone or not target_norm or target_norm not in CLIENTS:
                    continue
                try:
                    await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                        "type": "ws-audio",
                        "fromId": my_phone,
                        "sr": data.get("sr", 16000),
                        "pcm": data.get("pcm", ""),
                    }, ensure_ascii=False))
                except Exception:
                    pass

            elif mtype == "ws-video":
                target_norm = normalize_phone(data.get("toId"))
                if not my_phone or not target_norm or target_norm not in CLIENTS:
                    continue
                frame = data.get("frame") or ""
                if len(frame) > 180_000:
                    continue
                try:
                    await CLIENTS[target_norm]["ws"].send_str(json.dumps({
                        "type": "ws-video",
                        "fromId": my_phone,
                        "frame": frame,
                    }, ensure_ascii=False))
                except Exception:
                    pass

            elif mtype == "conf-join":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                room_code = str(data.get("roomCode") or "TOPLANTI-1").strip().upper()[:24]
                room = CONF_ROOMS.setdefault(room_code, {"withVideo": bool(data.get("withVideo")), "peers": {}, "invited": set(), "hadMultiple": False})
                room.setdefault("invited", set()).discard(my_phone)
                if PENDING_INVITES.get(my_phone, {}).get("roomCode") == room_code:
                    PENDING_INVITES.pop(my_phone, None)
                    wake_user(my_phone)
                existing_peers = [
                    {"id": pid, "name": p["name"], "photo": p.get("photo", "")}
                    for pid, p in room["peers"].items() if pid != my_phone and pid in CLIENTS
                ]
                my_entry = {"id": my_phone, "name": CLIENTS[my_phone]["name"], "photo": CLIENTS[my_phone].get("photo") or ""}
                room["peers"][my_phone] = {"name": my_entry["name"], "photo": my_entry["photo"]}
                if len(room["peers"]) >= 2:
                    room["hadMultiple"] = True
                await ws.send_str(json.dumps({
                    "type": "conf-peers",
                    "roomCode": room_code,
                    "peers": existing_peers,
                }, ensure_ascii=False))
                join_evt = json.dumps({"type": "conf-peer-joined", "roomCode": room_code, "peer": my_entry}, ensure_ascii=False)
                for pid in list(room["peers"].keys()):
                    if pid != my_phone and pid in CLIENTS:
                        try:
                            await CLIENTS[pid]["ws"].send_str(join_evt)
                        except Exception:
                            pass

            elif mtype == "conf-leave":
                room_code = str(data.get("roomCode") or "").strip().upper()[:24]
                room = CONF_ROOMS.get(room_code)
                leaving_name = (CLIENTS.get(my_phone, {}).get("name") or my_phone) if my_phone else ""
                if room and my_phone in room.get("peers", {}):
                    leaving_name = room["peers"][my_phone].get("name") or leaving_name
                    del room["peers"][my_phone]
                    if len(room["peers"]) == 0:
                        CONF_ROOMS.pop(room_code, None)
                        await cancel_outgoing_invites(my_phone, leaving_name, reason="conf-leave")
                    elif len(room["peers"]) == 1 and room.get("hadMultiple"):
                        # Odada tek kişi kaldıysa konferansı otomatik dağıt ve kapat!
                        end_evt = json.dumps({
                            "type": "conf-ended",
                            "roomCode": room_code,
                            "fromName": leaving_name,
                            "reason": "alone",
                        }, ensure_ascii=False)
                        for pid in list(room["peers"].keys()):
                            if pid in CLIENTS:
                                try:
                                    await CLIENTS[pid]["ws"].send_str(end_evt)
                                except Exception:
                                    pass
                        CONF_ROOMS.pop(room_code, None)
                        await cancel_outgoing_invites(my_phone, leaving_name, reason="conf-leave")
                    else:
                        left_evt = json.dumps({"type": "conf-peer-left", "roomCode": room_code, "peerId": my_phone, "fromName": leaving_name}, ensure_ascii=False)
                        for pid in list(room["peers"].keys()):
                            if pid in CLIENTS:
                                try:
                                    await CLIENTS[pid]["ws"].send_str(left_evt)
                                except Exception:
                                    pass
                elif my_phone:
                    await cancel_outgoing_invites(my_phone, leaving_name, reason="conf-leave")

            elif mtype == "conf-invite":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                PENDING_INVITES.pop(my_phone, None)
                room_code = str(data.get("roomCode") or "TOPLANTI-1").strip().upper()[:24]
                with_video = bool(data.get("withVideo"))
                targets = data.get("targets") or []
                norm_targets = {normalize_phone(t) for t in targets if normalize_phone(t) and normalize_phone(t) != my_phone}
                await cancel_outgoing_invites(my_phone, CLIENTS[my_phone]["name"], skip_targets=norm_targets)
                room = CONF_ROOMS.get(room_code)
                if room is not None:
                    room.setdefault("invited", set())
                inv_payload = {
                    "type": "conf-invite",
                    "roomCode": room_code,
                    "withVideo": with_video,
                    "fromId": my_phone,
                    "fromName": CLIENTS[my_phone]["name"],
                }
                inv_evt = json.dumps(inv_payload, ensure_ascii=False)
                title_txt = "📹 Görüntülü Konferans" if with_video else "🎙️ Sesli Konferans"
                for t in targets:
                    tn = normalize_phone(t)
                    if tn and tn != my_phone and are_friends(my_phone, tn) and (tn in CLIENTS or is_bg_online(tn)):
                        if room is not None:
                            room["invited"].add(tn)
                        PENDING_INVITES[tn] = {
                            "kind": "conf",
                            "title": title_txt,
                            "fromId": my_phone,
                            "fromName": CLIENTS[my_phone]["name"],
                            "withVideo": with_video,
                            "roomCode": room_code,
                            "_ws_payload": inv_payload,
                            "_ts": time.time(),
                            "ts": int(time.time() * 1000),
                        }
                        wake_user(tn)
                        if tn in CLIENTS:
                            try:
                                await CLIENTS[tn]["ws"].send_str(inv_evt)
                            except Exception:
                                pass

            elif mtype in ("conf-offer", "conf-answer", "conf-ice", "conf-reject"):
                target_norm = normalize_phone(data.get("toId"))
                if not my_phone:
                    continue
                if mtype == "conf-reject":
                    PENDING_INVITES.pop(my_phone, None)
                    wake_user(my_phone)
                    rc_rej = str(data.get("roomCode") or "").strip().upper()[:24]
                    my_nm = CLIENTS.get(my_phone, {}).get("name") or my_phone
                    rej_reason = data.get("reason") or "reject"
                    if target_norm and target_norm in CLIENTS:
                        try:
                            payload = dict(data)
                            payload["fromId"] = my_phone
                            payload["fromName"] = my_nm
                            await CLIENTS[target_norm]["ws"].send_str(json.dumps(payload, ensure_ascii=False))
                        except Exception:
                            pass
                    # Davet edilen son kişi de reddettiyse ve odada sadece kurucu tek başına bekliyorsa odayı ANINDA kapat!
                    rm = CONF_ROOMS.get(rc_rej) if rc_rej else None
                    if rm is None:
                        for k_rc, k_rm in list(CONF_ROOMS.items()):
                            if my_phone in k_rm.get("invited", set()):
                                rc_rej = k_rc
                                rm = k_rm
                                break
                    if rm is not None:
                        rm.setdefault("invited", set()).discard(my_phone)
                        if len(rm.get("peers", {})) <= 1 and len(rm.get("invited", set())) == 0:
                            end_evt = json.dumps({
                                "type": "conf-ended",
                                "roomCode": rc_rej,
                                "fromId": my_phone,
                                "fromName": my_nm,
                                "reason": "busy" if rej_reason == "busy" else "rejected",
                            }, ensure_ascii=False)
                            for pid in list(rm.get("peers", {}).keys()):
                                if pid in CLIENTS:
                                    try:
                                        await CLIENTS[pid]["ws"].send_str(end_evt)
                                    except Exception:
                                        pass
                            CONF_ROOMS.pop(rc_rej, None)
                    continue
                if not target_norm or target_norm not in CLIENTS:
                    continue
                payload = dict(data)
                payload["fromId"] = my_phone
                payload["fromName"] = CLIENTS[my_phone]["name"]
                payload["fromPhoto"] = CLIENTS[my_phone].get("photo") or ""
                try:
                    await CLIENTS[target_norm]["ws"].send_str(json.dumps(payload, ensure_ascii=False))
                except Exception:
                    pass

            elif mtype in ("game-invite", "game-accept", "game-reject", "game-invite-cancel", "game-move", "game-reset", "game-leave"):
                target_norm = normalize_phone(data.get("toId"))
                if mtype == "game-invite" and my_phone and target_norm and target_norm != my_phone and not are_friends(my_phone, target_norm):
                    await ws.send_str(json.dumps({
                        "type": "game-error",
                        "message": "🔒 Oyun daveti göndermek için önce bu kişinin bağlantı isteğini onaylaması gerekiyor."
                    }, ensure_ascii=False))
                    continue
                reachable_ws = bool(target_norm and target_norm in CLIENTS)
                reachable_bg = bool(target_norm and is_bg_online(target_norm))
                if not my_phone or not target_norm or (not reachable_ws and not (mtype == "game-invite" and reachable_bg)):
                    if my_phone and my_phone in CLIENTS and mtype == "game-invite":
                        await ws.send_str(json.dumps({
                            "type": "game-error",
                            "message": "Seçilen kişi şu an çevrimiçi değil. Karşılıklı oynamak için arkadaşın uygulamayı açmalı."
                        }, ensure_ascii=False))
                    continue
                payload = dict(data)
                payload["fromId"] = my_phone
                payload["fromName"] = CLIENTS[my_phone]["name"]
                if mtype == "game-invite":
                    await cancel_outgoing_invites(my_phone, CLIENTS[my_phone]["name"], skip_targets={target_norm})
                    ACTIVE_GAMES.pop(my_phone, None)
                    glabel = GAME_LABELS.get(str(data.get("game") or ""), "Oyun")
                    PENDING_INVITES[target_norm] = {
                        "kind": "game",
                        "title": f"🎲 {glabel} Oynamak İstiyor",
                        "fromId": my_phone,
                        "fromName": CLIENTS[my_phone]["name"],
                        "game": data.get("game"),
                        "_ws_payload": payload,
                        "_ts": time.time(),
                        "ts": int(time.time() * 1000),
                    }
                    wake_user(target_norm)
                elif mtype == "game-accept":
                    PENDING_INVITES.pop(my_phone, None)
                    PENDING_INVITES.pop(target_norm, None)
                    gname = str(data.get("game") or "")
                    ACTIVE_GAMES[my_phone] = {"peer": target_norm, "game": gname}
                    ACTIVE_GAMES[target_norm] = {"peer": my_phone, "game": gname}
                    wake_user(target_norm)
                elif mtype == "game-move":
                    gname = str(data.get("game") or "")
                    if gname:
                        ACTIVE_GAMES[my_phone] = {"peer": target_norm, "game": gname}
                        ACTIVE_GAMES[target_norm] = {"peer": my_phone, "game": gname}
                elif mtype in ("game-reject", "game-invite-cancel", "game-leave"):
                    PENDING_INVITES.pop(my_phone, None)
                    PENDING_INVITES.pop(target_norm, None)
                    ACTIVE_GAMES.pop(my_phone, None)
                    if ACTIVE_GAMES.get(target_norm, {}).get("peer") == my_phone:
                        ACTIVE_GAMES.pop(target_norm, None)
                    wake_user(target_norm)
                    if mtype == "game-invite-cancel":
                        await cancel_outgoing_invites(my_phone, CLIENTS[my_phone]["name"], skip_targets={target_norm})
                if reachable_ws:
                    try:
                        await CLIENTS[target_norm]["ws"].send_str(json.dumps(payload, ensure_ascii=False))
                    except Exception:
                        pass

            elif mtype == "isim-sehir-join":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                room_code = str(data.get("roomCode") or "OYUN-1").strip().upper()[:20]
                room = ISIM_SEHIR_ROOMS.get(room_code)
                if not room:
                    room = {
                        "hostId": my_phone,
                        "status": "lobby",
                        "letter": "",
                        "round": 0,
                        "endsAt": 0,
                        "players": {},
                        "submissions": {},
                        "lastResults": None,
                    }
                    ISIM_SEHIR_ROOMS[room_code] = room
                room["players"].setdefault(my_phone, {"name": CLIENTS[my_phone]["name"], "score": 0})
                room["players"][my_phone]["name"] = CLIENTS[my_phone]["name"]
                await broadcast_isim_sehir(room_code)

            elif mtype == "isim-sehir-start":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                room_code = str(data.get("roomCode") or "OYUN-1").strip().upper()[:20]
                room = ISIM_SEHIR_ROOMS.get(room_code)
                if not room:
                    continue
                if len(room.get("players", {})) < 2:
                    await ws.send_str(json.dumps({
                        "type": "game-error",
                        "message": "İsim-Şehir başlaması için odaya en az 2 oyuncu katılmalı! Önce '📨 Davet Et' ile arkadaşlarını çağır."
                    }, ensure_ascii=False))
                    continue
                if room.get("hostId") and room.get("hostId") != my_phone:
                    await ws.send_str(json.dumps({
                        "type": "game-error",
                        "message": "Oyunu sadece oda kurucusu başlatabilir."
                    }, ensure_ascii=False))
                    continue
                import random
                letter = str(data.get("letter") or "").strip().upper()
                if not letter or len(letter) > 2:
                    letter = random.choice(TURKISH_LETTERS)
                room["status"] = "playing"
                room["letter"] = letter
                room["round"] = room.get("round", 0) + 1
                room["submissions"] = {}
                room["lastResults"] = None
                room["endsAt"] = int(time.time() * 1000) + 60_000
                await broadcast_isim_sehir(room_code)

            elif mtype == "isim-sehir-submit":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                room_code = str(data.get("roomCode") or "OYUN-1").strip().upper()[:20]
                room = ISIM_SEHIR_ROOMS.get(room_code)
                if not room or room.get("status") != "playing":
                    continue
                room["submissions"][my_phone] = data.get("answers") or {}
                finish_now = bool(data.get("finishNow"))
                all_done = len(room["submissions"]) >= len(room["players"])
                if all_done or finish_now:
                    room["lastResults"] = score_isim_sehir_round(room)
                    room["status"] = "results"
                await broadcast_isim_sehir(room_code)

            elif mtype == "isim-sehir-finish":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                room_code = str(data.get("roomCode") or "OYUN-1").strip().upper()[:20]
                room = ISIM_SEHIR_ROOMS.get(room_code)
                if not room or room.get("status") != "playing":
                    continue
                room["lastResults"] = score_isim_sehir_round(room)
                room["status"] = "results"
                await broadcast_isim_sehir(room_code)

            elif mtype == "isim-sehir-leave":
                room_code = str(data.get("roomCode") or "").strip().upper()[:20]
                room = ISIM_SEHIR_ROOMS.get(room_code)
                if my_phone:
                    await cancel_outgoing_invites(my_phone, CLIENTS.get(my_phone, {}).get("name") or my_phone, reason="room-leave")
                if room and my_phone in room.get("players", {}):
                    leaving_nm = room["players"][my_phone].get("name") or my_phone
                    was_playing = room.get("status") == "playing"
                    del room["players"][my_phone]
                    if not room["players"]:
                        del ISIM_SEHIR_ROOMS[room_code]
                    else:
                        if room.get("hostId") == my_phone:
                            room["hostId"] = next(iter(room["players"].keys()))
                        if was_playing and len(room["players"]) < 2:
                            room["status"] = "lobby"
                            for pid in list(room["players"].keys()):
                                if pid in CLIENTS:
                                    try:
                                        await CLIENTS[pid]["ws"].send_str(json.dumps({
                                            "type": "game-leave",
                                            "game": "isimsehir",
                                            "fromId": my_phone,
                                            "fromName": leaving_nm,
                                        }, ensure_ascii=False))
                                    except Exception:
                                        pass
                        await broadcast_isim_sehir(room_code)

            elif mtype == "room-invite":
                if not my_phone or my_phone not in CLIENTS:
                    continue
                PENDING_INVITES.pop(my_phone, None)
                targets = data.get("targets") or []
                norm_tset = {normalize_phone(x) for x in targets if normalize_phone(x) and normalize_phone(x) != my_phone}
                await cancel_outgoing_invites(my_phone, CLIENTS[my_phone]["name"], skip_targets=norm_tset)
                sent = 0
                glabel = GAME_LABELS.get(str(data.get("game") or ""), "Grup Oyunu")
                for raw_t in targets:
                    t_norm = normalize_phone(raw_t)
                    if t_norm and t_norm != my_phone and are_friends(my_phone, t_norm) and (t_norm in CLIENTS or is_bg_online(t_norm)):
                        rm_payload = {
                            "type": "room-invite",
                            "fromId": my_phone,
                            "fromName": CLIENTS[my_phone]["name"],
                            "game": data.get("game"),
                            "roomCode": data.get("roomCode"),
                        }
                        PENDING_INVITES[t_norm] = {
                            "kind": "room",
                            "title": f"🎲 {glabel} Oynamak İstiyor",
                            "fromId": my_phone,
                            "fromName": CLIENTS[my_phone]["name"],
                            "game": data.get("game"),
                            "roomCode": data.get("roomCode"),
                            "_ws_payload": rm_payload,
                            "_ts": time.time(),
                            "ts": int(time.time() * 1000),
                        }
                        wake_user(t_norm)
                        if t_norm in CLIENTS:
                            try:
                                await CLIENTS[t_norm]["ws"].send_str(json.dumps(rm_payload, ensure_ascii=False))
                            except Exception:
                                pass
                        sent += 1
                await ws.send_str(json.dumps({
                    "type": "room-invite-sent",
                    "count": sent,
                }, ensure_ascii=False))

            elif mtype and (mtype.startswith("uno-") or mtype.startswith("dixit-") or mtype.startswith("vk-")):
                try:
                    if mtype in ("uno-leave", "dixit-leave", "vk-leave") and my_phone:
                        await cancel_outgoing_invites(my_phone, CLIENTS.get(my_phone, {}).get("name") or my_phone, reason="room-leave")
                    await handle_party_game_message(mtype, data, my_phone, CLIENTS)
                except Exception as e:
                    print(f"[PARTY ERR] {mtype}: {e}", flush=True)

    finally:
        if my_phone and my_phone in CLIENTS and CLIENTS[my_phone]["ws"] is ws:
            leaving_name = CLIENTS[my_phone].get("name") or my_phone
            del CLIENTS[my_phone]
            # Bu kullanıcının bekleyen tüm giden davetlerini iki tarafta da iptal et!
            await cancel_outgoing_invites(my_phone, leaving_name, reason="disconnect")
            # Clean up any active or ringing 1-on-1 call if this user closed/dropped abruptly!
            call_peers: set[str] = set()
            call_peer = ACTIVE_CALLS.pop(my_phone, None)
            if call_peer:
                call_peers.add(call_peer)
            for pid, pc_item in list(PENDING_CALLS.items()):
                if pc_item.get("fromId") == my_phone:
                    PENDING_CALLS.pop(pid, None)
                    PENDING_ICE.pop(pid, None)
                    call_peers.add(pid)
            PENDING_CALLS.pop(my_phone, None)
            PENDING_ICE.pop(my_phone, None)
            for cp in call_peers:
                if ACTIVE_CALLS.get(cp) == my_phone:
                    ACTIVE_CALLS.pop(cp, None)
                PENDING_CALLS.pop(cp, None)
                PENDING_ICE.pop(cp, None)
                wake_user(cp)
                if cp in CLIENTS:
                    try:
                        await CLIENTS[cp]["ws"].send_str(json.dumps({
                            "type": "call-end",
                            "fromId": my_phone,
                            "fromName": leaving_name,
                            "disconnected": True,
                        }, ensure_ascii=False))
                    except Exception:
                        pass
            # Clean up any active 2-player game and notify the opponent immediately!
            ag = ACTIVE_GAMES.pop(my_phone, None)
            if ag:
                peer = ag.get("peer")
                if peer and ACTIVE_GAMES.get(peer, {}).get("peer") == my_phone:
                    ACTIVE_GAMES.pop(peer, None)
                if peer and peer in CLIENTS:
                    try:
                        await CLIENTS[peer]["ws"].send_str(json.dumps({
                            "type": "game-leave",
                            "game": ag.get("game", ""),
                            "fromId": my_phone,
                            "fromName": leaving_name,
                            "disconnected": True,
                        }, ensure_ascii=False))
                    except Exception:
                        pass
            # Clean up party games (UNO, Dixit, Vampir Köylü)
            await cleanup_party_player(my_phone, CLIENTS, leaving_name)
            # Clean up any active İsim-Şehir rooms this peer was in
            for rc in list(ISIM_SEHIR_ROOMS.keys()):
                rm = ISIM_SEHIR_ROOMS.get(rc)
                if rm and my_phone in rm.get("players", {}):
                    del rm["players"][my_phone]
                    if not rm["players"]:
                        ISIM_SEHIR_ROOMS.pop(rc, None)
                    else:
                        if rm.get("hostId") == my_phone:
                            rm["hostId"] = next(iter(rm["players"].keys()))
                        await broadcast_isim_sehir(rc)
            # Clean up any active conference rooms this peer was in
            for rc in list(CONF_ROOMS.keys()):
                rm = CONF_ROOMS.get(rc)
                if rm and my_phone in rm["peers"]:
                    rm["peers"].pop(my_phone, None)
                    if len(rm["peers"]) == 0:
                        CONF_ROOMS.pop(rc, None)
                    elif len(rm["peers"]) == 1 and rm.get("hadMultiple"):
                        end_evt = json.dumps({
                            "type": "conf-ended",
                            "roomCode": rc,
                            "fromName": leaving_name,
                            "reason": "alone",
                        }, ensure_ascii=False)
                        for pid in list(rm["peers"].keys()):
                            if pid in CLIENTS:
                                try:
                                    await CLIENTS[pid]["ws"].send_str(end_evt)
                                except Exception:
                                    pass
                        CONF_ROOMS.pop(rc, None)
                    else:
                        left_evt = json.dumps({"type": "conf-peer-left", "roomCode": rc, "peerId": my_phone, "fromName": leaving_name}, ensure_ascii=False)
                        for pid in list(rm["peers"].keys()):
                            if pid in CLIENTS:
                                try:
                                    await CLIENTS[pid]["ws"].send_str(left_evt)
                                except Exception:
                                    pass
            await broadcast_presence()

    return ws


async def lookup_handler(request: web.Request) -> web.Response:
    raw = request.query.get("phone", "")
    norm = normalize_phone(raw)
    if not norm or len(norm) < 7:
        return web.json_response({"found": False, "error": "Lütfen geçerli bir telefon numarası gir."})

    user = STORE.get("users", {}).get(norm)
    if user:
        return web.json_response({
            "found": True,
            "user": {
                "phone": norm,
                "displayPhone": user.get("displayPhone", format_phone(norm)),
                "name": user.get("name", "Kullanıcı"),
                "online": (norm in CLIENTS) or is_bg_online(norm),
            },
        })
    return web.json_response({
        "found": False,
        "phone": norm,
        "displayPhone": format_phone(norm),
    })


async def sync_contacts_handler(request: web.Request) -> web.Response:
    try:
        body = await request.json()
    except Exception:
        body = {}
    phones = body.get("phones") or []
    users = STORE.get("users", {})
    matches = {}
    for raw in phones:
        norm = normalize_phone(raw)
        if norm and norm in users:
            u = users[norm]
            matches[norm] = {
                "phone": norm,
                "displayPhone": u.get("displayPhone", format_phone(norm)),
                "name": u.get("name", "Kullanıcı"),
                "photo": u.get("photo") or "",
                "online": (norm in CLIENTS) or is_bg_online(norm),
                "installed": True,
            }
    return web.json_response({"matches": matches})


@web.middleware
async def no_cache_middleware(request: web.Request, handler):
    resp = await handler(request)
    if request.path == "/" or request.path.startswith("/static/"):
        resp.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
        resp.headers["Pragma"] = "no-cache"
        resp.headers["Expires"] = "0"
    return resp


async def index_handler(_request: web.Request) -> web.FileResponse:
    return web.FileResponse(PUBLIC_DIR / "index.html")


async def poll_handler(request: web.Request) -> web.Response:
    raw_phone = request.query.get("phone", "")
    since = int(request.query.get("since", "0") or 0)
    norm = normalize_phone(raw_phone)
    if not norm:
        return web.json_response({"call": None, "messages": [], "serverTs": int(time.time() * 1000)})

    was_online = is_bg_online(norm) or (norm in CLIENTS)
    BG_ONLINE[norm] = time.time()
    if not was_online:
        asyncio.create_task(broadcast_presence())

    def build_resp():
        now = time.time()
        call_obj = None
        pc = PENDING_CALLS.get(norm)
        if pc and (now - pc.get("_ts", 0)) < 45:
            fid = pc.get("fromId") or ""
            fname = str(pc.get("fromName") or "").strip()
            if not fname or fname == "Misafir":
                stored_u = STORE.get("users", {}).get(fid, {})
                fname = str(stored_u.get("name") or "").strip() or format_phone(fid) or fid
            call_obj = {
                "fromId": fid,
                "fromName": fname,
                "fromPhone": format_phone(fid),
                "withVideo": bool(pc.get("withVideo")),
                "ts": pc.get("ts", int(now * 1000)),
            }
        invite_obj = None
        pi = PENDING_INVITES.get(norm)
        if pi and (now - pi.get("_ts", 0)) < 45:
            ifid = pi.get("fromId") or ""
            ifname = str(pi.get("fromName") or "").strip()
            if not ifname or ifname == "Misafir":
                stored_u = STORE.get("users", {}).get(ifid, {})
                ifname = str(stored_u.get("name") or "").strip() or format_phone(ifid) or ifid
            invite_obj = {
                "kind": pi.get("kind", "game"),
                "title": pi.get("title", "🎲 Oyun Daveti"),
                "fromId": ifid,
                "fromName": ifname,
                "fromPhone": format_phone(ifid),
                "ts": pi.get("ts", int(now * 1000)),
            }
        msgs = [m for m in PENDING_NOTIFS.get(norm, []) if m.get("ts", 0) > since]
        if msgs:
            PENDING_NOTIFS[norm] = []
        return call_obj, invite_obj, msgs

    call_obj, invite_obj, msgs = build_resp()
    if not call_obj and not invite_obj and not msgs:
        ev = asyncio.Event()
        USER_WAKE_EVENTS[norm] = ev
        try:
            await asyncio.wait_for(ev.wait(), timeout=55.0)
        except asyncio.TimeoutError:
            pass
        finally:
            if USER_WAKE_EVENTS.get(norm) is ev:
                USER_WAKE_EVENTS.pop(norm, None)
        BG_ONLINE[norm] = time.time()
        call_obj, invite_obj, msgs = build_resp()

    return web.json_response(
        {"call": call_obj, "invite": invite_obj, "messages": msgs, "serverTs": int(time.time() * 1000)},
        headers={"Access-Control-Allow-Origin": "*"},
    )


async def check_phone_handler(request: web.Request) -> web.Response:
    norm = normalize_phone(request.query.get("phone", ""))
    user = STORE.get("users", {}).get(norm) if norm else None
    return web.json_response(
        {"registered": bool(user), "hasPin": bool(user and user.get("pinHash"))},
        headers={"Access-Control-Allow-Origin": "*"},
    )


async def info_handler(_request: web.Request) -> web.Response:
    return web.json_response(
        {
            "app": "ERN Sosyal Bağ",
            "version": "2.6.3",
            "localIp": get_local_ip(),
            "port": PORT,
            "downloadUrl": "https://erntasarim.com/uygulamalar",
        },
        headers={"Access-Control-Allow-Origin": "*"},
    )


def create_app() -> web.Application:
    app = web.Application(middlewares=[no_cache_middleware])
    app.router.add_get("/", index_handler)
    app.router.add_get("/api/info", info_handler)
    app.router.add_get("/api/check-phone", check_phone_handler)
    app.router.add_get("/api/poll", poll_handler)
    app.router.add_get("/api/lookup", lookup_handler)
    app.router.add_post("/api/sync-contacts", sync_contacts_handler)
    app.router.add_get("/ws", ws_handler)
    app.router.add_static("/static", PUBLIC_DIR, show_index=False)
    return app


if __name__ == "__main__":
    local_ip = get_local_ip()
    print("=" * 56)
    print("  ERN Sosyal Bağ — Özel İletişim & Oyun Platformu")
    print("=" * 56)
    print(f"  Bilgisayardan aç : http://localhost:{PORT}")
    print(f"  Telefondan aç    : http://{local_ip}:{PORT}")
    print("  Kapatmak için    : Bu pencereyi kapat veya CTRL+C")
    print("=" * 56)
    web.run_app(create_app(), host="0.0.0.0", port=PORT, print=None)

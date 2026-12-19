#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Serveur Flask-SocketIO pour la roue multi-joueurs
Lancer avec: python server.py
"""

from flask import Flask, send_from_directory, request, Response
from flask_socketio import SocketIO, emit, join_room, leave_room
from flask_cors import CORS
import random
import string
from datetime import datetime
import os
import ssl

# Le serveur est dans code/server/, les fichiers web sont dans code/
app = Flask(__name__, static_folder='..', static_url_path='')
CORS(app)
app.config['SECRET_KEY'] = 'roue-secret-key-2024'
socketio = SocketIO(app, cors_allowed_origins="*", async_mode="threading")

# Stockage des sessions en mémoire
sessions = {}
# Format: { 'CODE123': { 'host': 'socket_id', 'objective': '', 'participants': [{'id': 'sid', 'name': 'Alice'}], 'spinning': False } }

def generate_code():
    """Génère un code de session unique à 4 chiffres"""
    while True:
        code = ''.join(random.choices(string.digits, k=4))
        if code not in sessions:
            return code

@app.route('/')
def index():
    """Sert la page principale"""
    return send_from_directory('..', 'index.html')


# --- Icônes PWA générées par le serveur (aucun fichier binaire dans le dépôt) ---
import math
import struct
import zlib

_ICON_CACHE = {}
# Palette du design "affiche" : papier crème, encre, couleurs franches.
_ICON_PAPER = (246, 241, 231)
_ICON_INK = (22, 19, 14)
_ICON_COLORS = [(255,77,46),(255,200,0),(36,56,255),(10,122,75),
                (255,138,0),(159,216,255),(246,241,231),(22,19,14)]

def _icon_png(size, maskable=False):
    """Dessine l'icône PWA (roue style affiche) pixel par pixel, renvoie un PNG."""
    key = (size, maskable)
    if key in _ICON_CACHE:
        return _ICON_CACHE[key]
    cx = cy = size / 2
    radius = size * (0.335 if maskable else 0.375)
    ring = max(3, size * 0.016)
    hub = size * 0.105
    hub_core = size * 0.045
    pointer_half = size * 0.07
    pointer_top = cy - radius - size * 0.09
    pointer_bottom = pointer_top + size * 0.125
    shadow_off = size * 0.022
    dot_step = max(8, size // 23)
    rows = []
    for y in range(size):
        row = bytearray()
        for x in range(size):
            # papier crème à pois, comme le fond du site
            r, g, b = _ICON_PAPER
            if x % dot_step == 0 and y % dot_step == 0:
                r, g, b = (214, 205, 188)
            # ombre dure décalée de la roue
            if math.hypot(x - cx - shadow_off, y - cy - shadow_off) <= radius + ring:
                r, g, b = _ICON_INK
            dx, dy = x - cx, y - cy
            dist = math.hypot(dx, dy)
            if dist <= radius + ring:
                if dist > radius:
                    r, g, b = _ICON_INK
                else:
                    angle = (math.degrees(math.atan2(dy, dx)) + 90) % 360
                    r, g, b = _ICON_COLORS[int(angle // 45) % 8]
                    if angle % 45 < 2.2:
                        r, g, b = _ICON_INK
                if dist <= hub + ring:
                    r, g, b = _ICON_INK
                if dist <= hub:
                    r, g, b = _ICON_PAPER
                if dist <= hub_core:
                    r, g, b = (255, 77, 46)
            # pointeur encre en haut, bordé de papier
            if pointer_top - ring <= y <= pointer_bottom:
                half = pointer_half * (pointer_bottom - y) / (pointer_bottom - pointer_top) + ring
                if abs(x - cx) <= half:
                    r, g, b = _ICON_PAPER
            if pointer_top <= y <= pointer_bottom:
                half = pointer_half * (pointer_bottom - y) / (pointer_bottom - pointer_top)
                if abs(x - cx) <= half:
                    r, g, b = _ICON_INK
            row += bytes((r, g, b))
        rows.append(b'\x00' + bytes(row))
    raw = b''.join(rows)
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data) & 0xffffffff)
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 6))
           + chunk(b'IEND', b''))
    _ICON_CACHE[key] = png
    return png

@app.route('/icons/<name>')
def serve_icon(name):
    """Sert les icônes PWA générées à la volée."""
    icons = {
        'icon-192.png': (192, False),
        'icon-512.png': (512, False),
        'icon-maskable-512.png': (512, True),
        'apple-touch-icon.png': (180, False),
    }
    if name not in icons:
        return ('Not found', 404)
    size, maskable = icons[name]
    response = Response(_icon_png(size, maskable), mimetype='image/png')
    response.headers['Cache-Control'] = 'public, max-age=604800'
    return response

@app.route('/<path:path>')
def serve_static(path):
    """Sert les fichiers statiques"""
    return send_from_directory('..', path)

@app.route('/health')
def health():
    """Simple healthcheck endpoint for cloud providers."""
    return {"status": "ok", "time": datetime.utcnow().isoformat() + "Z"}

@socketio.on('connect')
def handle_connect():
    """Connexion d'un client"""
    print(f'Client connecté: {request.sid}')
    emit('connected', {'message': 'Connexion établie'})

@socketio.on('disconnect')
def handle_disconnect():
    """Déconnexion d'un client"""
    sid = request.sid
    print(f'Client déconnecté: {sid}')
    
    # Retirer le participant de toutes les sessions
    changed = False
    for code, session in list(sessions.items()):
        # Si c'est le host qui se déconnecte, supprimer la session
        if session['host'] == sid:
            socketio.emit('session_closed', {'code': code}, room=code)
            del sessions[code]
            print(f'Session {code} fermée (host déconnecté)')
            changed = True
        else:
            # Retirer le participant
            session['participants'] = [p for p in session['participants'] if p['id'] != sid]
            socketio.emit('participant_left', {
                'participants': session['participants']
            }, room=code)
            changed = True
    if changed:
        broadcast_active_sessions()

@socketio.on('create_session')
def handle_create_session(data):
    """Créer une nouvelle session (Host)"""
    code = generate_code()
    host_name = data.get('host_name', data.get('name', 'Host'))  # Fix: chercher host_name
    
    sessions[code] = {
        'host': request.sid,
        'host_name': host_name,
        'objective': '',
        'participants': [{'id': request.sid, 'name': host_name, 'is_host': True}],
        'spinning': False,
        'result': None,
        'created_at': datetime.utcnow().isoformat() + 'Z'
    }
    
    join_room(code)
    
    emit('session_created', {
        'code': code,
        'host_name': host_name
    })
    
    print(f'Session créée: {code} par {host_name}')
    broadcast_active_sessions()

@socketio.on('join_session')
def handle_join_session(data):
    """Rejoindre une session existante"""
    code = data.get('code', '').strip()
    name = data.get('participant_name', data.get('name', 'Anonyme'))  # Fix: chercher participant_name
    
    if code not in sessions:
        emit('error', {'message': 'Code de session invalide'})
        return
    
    session = sessions[code]
    
    # Vérifier si déjà dans la session
    existing = next((p for p in session['participants'] if p['id'] == request.sid), None)
    if existing:
        existing['name'] = name
    else:
        session['participants'].append({'id': request.sid, 'name': name, 'is_host': False})
    
    join_room(code)
    
    emit('session_joined', {
        'code': code,
        'objective': session['objective'],
        'participants': session['participants']
    })
    
    # Notifier tous les participants
    socketio.emit('participant_joined', {
        'participants': session['participants']
    }, room=code)
    
    print(f'{name} a rejoint la session {code}')
    broadcast_active_sessions()

@socketio.on('update_objective')
def handle_update_objective(data):
    """Mettre à jour l'objectif (Host uniquement)"""
    code = data.get('code')
    objective = data.get('objective', '')
    
    if code not in sessions:
        return
    
    session = sessions[code]
    
    if request.sid != session['host']:
        emit('error', {'message': 'Seul le host peut modifier l\'objectif'})
        return
    
    session['objective'] = objective
    
    # Notifier tous les participants
    socketio.emit('objective_updated', {
        'objective': objective
    }, room=code)
    broadcast_active_sessions()


def _broadcast_wheel_result(code, session):
    """Envoie le résultat à chaque participant, une seule fois par lancer."""
    if not session.get('spinning'):
        return
    session['spinning'] = False
    winner_name = session.get('result')
    for participant in session['participants']:
        socketio.emit('wheel_result', {
            'winner': winner_name,
            'is_winner': participant['id'] == session.get('winner_id')
        }, room=participant['id'])
    print(f'Gagnant de la session {code}: {winner_name}')
    broadcast_active_sessions()

def _auto_wheel_result(code, spin_id):
    """Résultat automatique du serveur, sans dépendre du client host."""
    socketio.sleep(5.6)
    session = sessions.get(code)
    if session and session.get('spin_id') == spin_id:
        _broadcast_wheel_result(code, session)

@socketio.on('spin_wheel')
def handle_spin_wheel(data):
    """Lancer la roue (Host uniquement)"""
    code = data.get('code')
    
    if code not in sessions:
        return
    
    session = sessions[code]
    
    if request.sid != session['host']:
        emit('error', {'message': 'Seul le host peut lancer la roue'})
        return
    
    if len(session['participants']) < 1:
        emit('error', {'message': 'Aucun participant'})
        return
    
    session['spinning'] = True
    session['spin_id'] = session.get('spin_id', 0) + 1
    spin_id = session['spin_id']

    # Le serveur tire le gagnant une seule fois : toutes les roues
    # s'arrêtent ainsi sur la même personne, sur tous les écrans.
    winner_index = random.randrange(len(session['participants']))
    winner = session['participants'][winner_index]
    session['winner_id'] = winner['id']
    session['result'] = winner['name']

    # Notifier tous que la roue commence à tourner
    socketio.emit('wheel_spinning', {
        'participants': session['participants'],
        'objective': session['objective'],
        'winner_index': winner_index,
        'winner': winner['name'],
        'winner_id': winner['id']
    }, room=code)

    # Le serveur envoie lui-même le résultat à la fin de l'animation
    # (4,5 s + marge). Avant, tout dépendait du téléphone du host :
    # écran verrouillé, app en arrière-plan ou reconnexion = aucun résultat.
    socketio.start_background_task(_auto_wheel_result, code, spin_id)

    print(f'Roue lancée dans la session {code}')

@socketio.on('wheel_result')
def handle_wheel_result(data):
    """Envoyer le résultat de la roue (Host uniquement)"""
    code = data.get('code')
    winner_name = data.get('winner')
    
    if code not in sessions:
        return
    
    session = sessions[code]
    
    if request.sid != session['host']:
        return
    
    _broadcast_wheel_result(code, session)

@socketio.on('leave_session')
def handle_leave_session(data):
    """Quitter la session explicitement"""
    code = data.get('code')
    if not code or code not in sessions:
        return
    session = sessions[code]
    # Si le host quitte, fermer la session
    if request.sid == session['host']:
        socketio.emit('session_closed', {'code': code}, room=code)
        del sessions[code]
        print(f'Session {code} fermée (host a quitté)')
    else:
        session['participants'] = [p for p in session['participants'] if p['id'] != request.sid]
        socketio.emit('participant_left', {
            'participants': session['participants']
        }, room=code)
        print(f'Un participant a quitté la session {code}')
    broadcast_active_sessions()

def sessions_summary():
    """Retourne un résumé des sessions actives pour l'affichage public"""
    result = []
    for code, s in sessions.items():
        result.append({
            'code': code,
            'host_name': s.get('host_name') or 'Host',
            'objective': s.get('objective') or '',
            'participants_count': len(s.get('participants') or []),
            'spinning': s.get('spinning', False),
            'created_at': s.get('created_at')
        })
    # Trier par date de création décroissante si dispo
    try:
        result.sort(key=lambda x: x.get('created_at') or '', reverse=True)
    except Exception:
        pass
    return result

def broadcast_active_sessions():
    """Diffuse à tous la liste des sessions actives"""
    socketio.emit('active_sessions', {
        'sessions': sessions_summary()
    })

@socketio.on('get_active_sessions')
def handle_get_active_sessions():
    """Un client demande la liste des sessions actives"""
    emit('active_sessions', {
        'sessions': sessions_summary()
    })

if __name__ == '__main__':
    # Mode local: utiliser éventuellement SSL auto-signé si présent OU si USE_SSL=true
    port = int(os.environ.get('PORT', '5000'))
    use_ssl_env = os.environ.get('USE_SSL', 'false').lower() in ('1', 'true', 'yes')

    cert_file = 'cert.pem'
    key_file = 'key.pem'
    have_certs = os.path.exists(cert_file) and os.path.exists(key_file)
    use_ssl = use_ssl_env and have_certs

    print('=' * 60)
    print('🎡 Serveur Roue Multi-joueurs')
    print('=' * 60)
    if use_ssl:
        print('🔒 HTTPS local activé (certificat auto-signé)')
        socketio.run(app, host='0.0.0.0', port=port, debug=False, ssl_context=(cert_file, key_file), allow_unsafe_werkzeug=True)
    else:
        print('🌐 HTTP (local/dev). En production (Render), utilisez gunicorn -k gthread.')
        socketio.run(app, host='0.0.0.0', port=port, debug=False, allow_unsafe_werkzeug=True)

(function () {
  const cfg = window.MEETING_CONFIG;
  if (!cfg) return;

  const state = {
    localStream: null,
    screenStream: null,
    micEnabled: true,
    camEnabled: true,
    screenSharing: false,
    peers: new Map(), // userId -> { pc, pendingCandidates, info, stream }
    ws: null,
    whiteboard: null,
    startTime: Date.now(),
  };

  // DOM Elements
  const localVideo = document.getElementById('localVideo');
  const localTile = document.getElementById('localTile');
  const localAvatarOverlay = document.getElementById('localAvatarOverlay');
  const localMicBadge = document.getElementById('localMicBadge');
  const localCamBadge = document.getElementById('localCamBadge');
  const videoGrid = document.getElementById('videoGrid');
  const participantList = document.getElementById('participantList');
  const participantCount = document.getElementById('participantCount');
  const chatMessages = document.getElementById('chatMessages');
  const chatForm = document.getElementById('chatForm');
  const chatInput = document.getElementById('chatInput');
  const fileUploadForm = document.getElementById('fileUploadForm');
  const fileInput = document.getElementById('fileInput');
  const fileList = document.getElementById('fileList');
  const fileUploadStatus = document.getElementById('fileUploadStatus');
  const cameraSelect = document.getElementById('cameraSelect');

  // Meeting Duration Timer
  setInterval(() => {
    const elapsed = Math.floor((Date.now() - state.startTime) / 1000);
    const hrs = Math.floor(elapsed / 3600);
    const mins = Math.floor((elapsed % 3600) / 60);
    const secs = elapsed % 60;
    const pad = (n) => String(n).padStart(2, '0');
    document.getElementById('meetingTimer').textContent =
      hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }, 1000);

  // Copy Invite Link
  const copyInviteBtn = document.getElementById('copyRoomInvite');
  copyInviteBtn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(copyInviteBtn.dataset.url);
    copyInviteBtn.innerHTML = '<i class="fa-solid fa-check"></i> <span>Copied!</span>';
    setTimeout(() => {
      copyInviteBtn.innerHTML = '<i class="fa-solid fa-link"></i> <span>Copy Invite</span>';
    }, 2000);
  });

  // Sidebar Tabs & Toggle
  document.querySelectorAll('.sidebar-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.sidebar-tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.sidebar-pane').forEach((p) => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`pane-${tab.dataset.tab}`).classList.add('active');
    });
  });

  document.getElementById('toggleSidebarBtn').addEventListener('click', () => {
    document.getElementById('roomSidebar').classList.toggle('collapsed');
  });

  // Whiteboard Toggle
  const wbPanel = document.getElementById('whiteboardPanel');
  const toggleWbBtn = document.getElementById('toggleWhiteboardBtn');
  function toggleWhiteboard(forceState) {
    const show = typeof forceState === 'boolean' ? forceState : !wbPanel.classList.contains('active');
    wbPanel.classList.toggle('active', show);
    toggleWbBtn.classList.toggle('active', show);
    if (show && state.whiteboard) {
      setTimeout(() => state.whiteboard.resizeCanvas(true), 50);
    }
  }
  toggleWbBtn.addEventListener('click', () => toggleWhiteboard());
  document.getElementById('wbCloseBtn').addEventListener('click', () => toggleWhiteboard(false));

  // Media Initialization
  async function initLocalMedia() {
    try {
      state.localStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      localVideo.srcObject = state.localStream;
    } catch (err) {
      console.warn('Camera+Mic unavailable, trying audio-only:', err);
      try {
        state.localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        state.camEnabled = false;
      } catch (audioErr) {
        console.warn('No local media devices available; joining in receive-only mode.', audioErr);
        state.localStream = new MediaStream();
        state.micEnabled = false;
        state.camEnabled = false;
      }
    }
    updateLocalUI();
    await populateCameraList();
  }

  async function populateCameraList() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((d) => d.kind === 'videoinput');
      cameraSelect.innerHTML = '';
      if (videoDevices.length <= 1) {
        cameraSelect.style.display = 'none';
        return;
      }
      cameraSelect.style.display = 'inline-block';
      videoDevices.forEach((dev, idx) => {
        const opt = document.createElement('option');
        opt.value = dev.deviceId;
        opt.textContent = dev.label || `Camera ${idx + 1}`;
        cameraSelect.appendChild(opt);
      });
    } catch (e) {
      console.warn('Could not enumerate cameras:', e);
    }
  }

  cameraSelect.addEventListener('change', async () => {
    const deviceId = cameraSelect.value;
    if (!deviceId) return;
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: deviceId } },
      });
      const newTrack = newStream.getVideoTracks()[0];
      const oldTrack = state.localStream.getVideoTracks()[0];
      if (oldTrack) {
        state.localStream.removeTrack(oldTrack);
        oldTrack.stop();
      }
      state.localStream.addTrack(newTrack);
      newTrack.enabled = state.camEnabled;
      if (!state.screenSharing) {
        localVideo.srcObject = state.localStream;
        replaceOutgoingVideoTrack(newTrack);
      }
    } catch (e) {
      console.error('Failed to switch camera:', e);
    }
  });

  function replaceOutgoingVideoTrack(newTrack) {
    state.peers.forEach((peer) => {
      if (!peer.pc) return;
      const sender = peer.pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) {
        sender.replaceTrack(newTrack).catch((err) => console.warn('replaceTrack error:', err));
      }
    });
  }

  function updateLocalUI() {
    const micBtn = document.getElementById('toggleMicBtn');
    const camBtn = document.getElementById('toggleCamBtn');

    micBtn.classList.toggle('off', !state.micEnabled);
    micBtn.innerHTML = state.micEnabled
      ? '<i class="fa-solid fa-microphone"></i>'
      : '<i class="fa-solid fa-microphone-slash"></i>';
    localMicBadge.classList.toggle('muted', !state.micEnabled);
    localMicBadge.innerHTML = state.micEnabled
      ? '<i class="fa-solid fa-microphone"></i>'
      : '<i class="fa-solid fa-microphone-slash"></i>';

    camBtn.classList.toggle('off', !state.camEnabled);
    camBtn.innerHTML = state.camEnabled
      ? '<i class="fa-solid fa-video"></i>'
      : '<i class="fa-solid fa-video-slash"></i>';
    localCamBadge.classList.toggle('muted', !state.camEnabled);
    localCamBadge.innerHTML = state.camEnabled
      ? '<i class="fa-solid fa-video"></i>'
      : '<i class="fa-solid fa-video-slash"></i>';

    const showAvatar = !state.camEnabled && !state.screenSharing;
    localAvatarOverlay.classList.toggle('hidden', !showAvatar);
    localTile.classList.toggle('is-screen', state.screenSharing);
    renderParticipantList();
  }

  function sendWs(type, data = {}) {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type, ...data }));
    }
  }

  function broadcastMediaState() {
    sendWs('media_state', {
      mic_enabled: state.micEnabled,
      cam_enabled: state.camEnabled,
      screen_sharing: state.screenSharing,
    });
  }

  // Mic & Camera Controls
  document.getElementById('toggleMicBtn').addEventListener('click', () => {
    const audioTracks = state.localStream ? state.localStream.getAudioTracks() : [];
    if (audioTracks.length === 0) return;
    state.micEnabled = !state.micEnabled;
    audioTracks.forEach((t) => (t.enabled = state.micEnabled));
    updateLocalUI();
    broadcastMediaState();
  });

  document.getElementById('toggleCamBtn').addEventListener('click', () => {
    const videoTracks = state.localStream ? state.localStream.getVideoTracks() : [];
    if (videoTracks.length === 0) return;
    state.camEnabled = !state.camEnabled;
    videoTracks.forEach((t) => (t.enabled = state.camEnabled));
    updateLocalUI();
    broadcastMediaState();
  });

  // Screen Sharing
  const shareScreenBtn = document.getElementById('shareScreenBtn');
  async function startScreenShare() {
    try {
      state.screenStream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: 'always' },
        audio: false,
      });
      const screenTrack = state.screenStream.getVideoTracks()[0];
      state.screenSharing = true;
      localVideo.srcObject = state.screenStream;
      replaceOutgoingVideoTrack(screenTrack);
      shareScreenBtn.classList.add('active');
      updateLocalUI();
      broadcastMediaState();

      screenTrack.onended = () => stopScreenShare();
    } catch (err) {
      console.warn('Screen share cancelled or failed:', err);
    }
  }

  function stopScreenShare() {
    if (!state.screenSharing) return;
    state.screenSharing = false;
    if (state.screenStream) {
      state.screenStream.getTracks().forEach((t) => t.stop());
      state.screenStream = null;
    }
    const camTrack = state.localStream ? state.localStream.getVideoTracks()[0] : null;
    localVideo.srcObject = state.localStream;
    if (camTrack) {
      replaceOutgoingVideoTrack(camTrack);
    }
    shareScreenBtn.classList.remove('active');
    updateLocalUI();
    broadcastMediaState();
  }

  shareScreenBtn.addEventListener('click', () => {
    if (state.screenSharing) {
      stopScreenShare();
    } else {
      startScreenShare();
    }
  });

  // WebRTC Peer Connection Management (Mesh architecture; replaceable with SFU adapter)
  function ensurePeerEntry(userInfo) {
    const uid = userInfo.user_id;
    let entry = state.peers.get(uid);
    if (!entry) {
      entry = {
        pc: null,
        pendingCandidates: [],
        info: {
          user_id: uid,
          username: userInfo.username,
          display_name: userInfo.display_name || userInfo.username,
          avatar_url: userInfo.avatar_url || '',
          is_host: Boolean(userInfo.is_host),
          mic_enabled: userInfo.mic_enabled !== undefined ? userInfo.mic_enabled : true,
          cam_enabled: userInfo.cam_enabled !== undefined ? userInfo.cam_enabled : true,
          screen_sharing: Boolean(userInfo.screen_sharing),
        },
        stream: null,
      };
      state.peers.set(uid, entry);
      createRemoteTile(entry.info);
      renderParticipantList();
    } else {
      Object.assign(entry.info, userInfo);
      updateRemoteTileUI(uid);
      renderParticipantList();
    }
    return entry;
  }

  function createPeerConnection(uid) {
    const entry = state.peers.get(uid);
    if (!entry) return null;
    if (entry.pc) return entry.pc;

    const pc = new RTCPeerConnection({ iceServers: cfg.iceServers });
    entry.pc = pc;

    // Add local tracks
    if (state.localStream) {
      state.localStream.getTracks().forEach((track) => {
        if (track.kind === 'video' && state.screenSharing && state.screenStream) {
          const screenTrack = state.screenStream.getVideoTracks()[0];
          if (screenTrack) {
            pc.addTrack(screenTrack, state.screenStream);
            return;
          }
        }
        pc.addTrack(track, state.localStream);
      });
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendWs('ice_candidate', {
          target_user_id: uid,
          payload: event.candidate,
        });
      }
    };

    pc.ontrack = (event) => {
      const [remoteStream] = event.streams;
      entry.stream = remoteStream;
      const videoEl = document.getElementById(`video-${uid}`);
      if (videoEl && videoEl.srcObject !== remoteStream) {
        videoEl.srcObject = remoteStream;
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        pc.restartIce();
      }
    };

    return pc;
  }

  async function initiateOffer(uid) {
    const pc = createPeerConnection(uid);
    if (!pc) return;
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      sendWs('offer', {
        target_user_id: uid,
        payload: pc.localDescription,
      });
    } catch (e) {
      console.error('Error creating offer:', e);
    }
  }

  async function handleOffer(data) {
    const entry = ensurePeerEntry({
      user_id: data.sender_id,
      username: data.sender_username,
      display_name: data.sender_display_name,
      avatar_url: data.sender_avatar,
      is_host: data.is_host,
    });
    const pc = createPeerConnection(data.sender_id);
    try {
      await pc.setRemoteDescription(new RTCSessionDescription(data.payload));
      for (const cand of entry.pendingCandidates) {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      }
      entry.pendingCandidates = [];
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      sendWs('answer', {
        target_user_id: data.sender_id,
        payload: pc.localDescription,
      });
    } catch (e) {
      console.error('Error handling offer:', e);
    }
  }

  async function handleAnswer(data) {
    const entry = state.peers.get(data.sender_id);
    if (!entry || !entry.pc) return;
    try {
      await entry.pc.setRemoteDescription(new RTCSessionDescription(data.payload));
      for (const cand of entry.pendingCandidates) {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      }
      entry.pendingCandidates = [];
    } catch (e) {
      console.error('Error handling answer:', e);
    }
  }

  async function handleIceCandidate(data) {
    const entry = state.peers.get(data.sender_id);
    if (!entry) return;
    if (entry.pc && entry.pc.remoteDescription) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(data.payload));
      } catch (e) {
        console.warn('Error adding ICE candidate:', e);
      }
    } else {
      entry.pendingCandidates.push(data.payload);
    }
  }

  function removePeer(uid) {
    const entry = state.peers.get(uid);
    if (entry) {
      if (entry.pc) {
        entry.pc.close();
      }
      state.peers.delete(uid);
    }
    const tile = document.getElementById(`tile-${uid}`);
    if (tile) tile.remove();
    renderParticipantList();
  }

  function createRemoteTile(info) {
    if (document.getElementById(`tile-${info.user_id}`)) return;
    const tile = document.createElement('div');
    tile.className = 'video-tile';
    tile.id = `tile-${info.user_id}`;

    const video = document.createElement('video');
    video.id = `video-${info.user_id}`;
    video.autoplay = true;
    video.playsInline = true;

    const overlay = document.createElement('div');
    overlay.className = 'video-avatar-overlay hidden';
    overlay.id = `avatar-${info.user_id}`;

    const circle = document.createElement('div');
    circle.className = 'avatar-circle';
    if (info.avatar_url) {
      const img = document.createElement('img');
      img.src = info.avatar_url;
      img.alt = info.username;
      circle.appendChild(img);
    } else {
      circle.textContent = (info.username || '?').slice(0, 1).toUpperCase();
    }

    const label = document.createElement('span');
    label.style.cssText = 'font-size:0.9rem;color:var(--text-secondary);';
    label.textContent = info.display_name;
    overlay.append(circle, label);

    const footer = document.createElement('div');
    footer.className = 'tile-footer';
    const nameBadge = document.createElement('span');
    nameBadge.className = 'tile-name';
    nameBadge.textContent = info.is_host ? `${info.display_name} • Host` : info.display_name;

    const indicators = document.createElement('div');
    indicators.className = 'tile-indicators';
    const micPill = document.createElement('span');
    micPill.className = 'indicator-pill';
    micPill.id = `mic-${info.user_id}`;
    micPill.innerHTML = '<i class="fa-solid fa-microphone"></i>';

    const camPill = document.createElement('span');
    camPill.className = 'indicator-pill';
    camPill.id = `cam-${info.user_id}`;
    camPill.innerHTML = '<i class="fa-solid fa-video"></i>';

    indicators.append(micPill, camPill);
    footer.append(nameBadge, indicators);
    tile.append(video, overlay, footer);
    videoGrid.appendChild(tile);
    updateRemoteTileUI(info.user_id);
  }

  function updateRemoteTileUI(uid) {
    const entry = state.peers.get(uid);
    if (!entry) return;
    const { mic_enabled, cam_enabled, screen_sharing } = entry.info;
    const tile = document.getElementById(`tile-${uid}`);
    const overlay = document.getElementById(`avatar-${uid}`);
    const micPill = document.getElementById(`mic-${uid}`);
    const camPill = document.getElementById(`cam-${uid}`);

    if (tile) tile.classList.toggle('is-screen', Boolean(screen_sharing));
    if (overlay) overlay.classList.toggle('hidden', Boolean(cam_enabled || screen_sharing));
    if (micPill) {
      micPill.classList.toggle('muted', !mic_enabled);
      micPill.innerHTML = mic_enabled
        ? '<i class="fa-solid fa-microphone"></i>'
        : '<i class="fa-solid fa-microphone-slash"></i>';
    }
    if (camPill) {
      camPill.classList.toggle('muted', !cam_enabled);
      camPill.innerHTML = cam_enabled
        ? '<i class="fa-solid fa-video"></i>'
        : '<i class="fa-solid fa-video-slash"></i>';
    }
  }

  function renderParticipantList() {
    participantCount.textContent = String(1 + state.peers.size);
    participantList.innerHTML = '';

    // Self entry
    participantList.appendChild(
      buildParticipantCard({
        user_id: cfg.userId,
        display_name: `${cfg.displayName} (You)`,
        is_host: cfg.isHost,
        mic_enabled: state.micEnabled,
        cam_enabled: state.camEnabled,
        isSelf: true,
      })
    );

    state.peers.forEach((entry) => {
      participantList.appendChild(buildParticipantCard(entry.info));
    });
  }

  function buildParticipantCard(p) {
    const card = document.createElement('div');
    card.className = 'participant-card';

    const left = document.createElement('div');
    left.style.minWidth = '0';
    const name = document.createElement('div');
    name.style.cssText = 'font-weight:600;font-size:0.88rem;';
    name.textContent = p.is_host ? `${p.display_name} (Host)` : p.display_name;

    const status = document.createElement('div');
    status.style.cssText = 'font-size:0.75rem;color:var(--text-secondary);margin-top:0.15rem;';
    status.textContent = `${p.mic_enabled ? 'Mic on' : 'Muted'} • ${p.cam_enabled ? 'Cam on' : 'Cam off'}`;
    left.append(name, status);

    const right = document.createElement('div');
    if (cfg.isHost && !p.isSelf) {
      const kickBtn = document.createElement('button');
      kickBtn.type = 'button';
      kickBtn.className = 'btn btn-danger btn-sm';
      kickBtn.innerHTML = '<i class="fa-solid fa-user-slash"></i>';
      kickBtn.title = 'Remove participant';
      kickBtn.addEventListener('click', () => kickParticipant(p.user_id, p.display_name));
      right.appendChild(kickBtn);
    }

    card.append(left, right);
    return card;
  }

  async function kickParticipant(uid, name) {
    if (!confirm(`Remove ${name} from this meeting?`)) return;
    const res = await fetch(`/room/${cfg.meetingId}/remove/${uid}/`, {
      method: 'POST',
      headers: { 'X-CSRFToken': cfg.csrfToken },
    });
    if (!res.ok) {
      alert('Failed to remove participant.');
    }
  }

  // Chat
  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    sendWs('chat_message', { message: text });
    chatInput.value = '';
  });

  function appendChatMessage(data) {
    const box = document.createElement('div');
    box.className = `chat-msg ${data.sender_id === cfg.userId ? 'own' : ''}`;

    const header = document.createElement('div');
    header.className = 'chat-msg-header';
    const sender = document.createElement('strong');
    sender.textContent = data.sender_display_name || data.sender_username;
    const time = document.createElement('span');
    time.textContent = data.timestamp;
    header.append(sender, time);

    const body = document.createElement('div');
    body.textContent = data.message;

    box.append(header, body);
    chatMessages.appendChild(box);
    chatMessages.scrollTop = chatMessages.scrollHeight;
  }

  // File Sharing
  fileUploadForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!fileInput.files.length) {
      fileUploadStatus.textContent = 'Please select a file first.';
      return;
    }
    const formData = new FormData();
    formData.append('file', fileInput.files[0]);
    fileUploadStatus.textContent = 'Uploading...';

    try {
      const res = await fetch(cfg.uploadUrl, {
        method: 'POST',
        headers: { 'X-CSRFToken': cfg.csrfToken },
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        fileUploadStatus.textContent = json.error || 'Upload failed.';
      } else {
        fileUploadStatus.textContent = 'File shared!';
        fileInput.value = '';
        setTimeout(() => (fileUploadStatus.textContent = ''), 2500);
      }
    } catch (err) {
      fileUploadStatus.textContent = 'Network error during upload.';
    }
  });

  function appendSharedFile(f) {
    const noFiles = document.getElementById('noFilesMsg');
    if (noFiles) noFiles.remove();

    const card = document.createElement('div');
    card.className = 'file-card';

    const info = document.createElement('div');
    info.style.minWidth = '0';
    const name = document.createElement('div');
    name.style.cssText = 'font-size:0.86rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    name.textContent = f.filename;

    const meta = document.createElement('div');
    meta.style.cssText = 'font-size:0.74rem;color:var(--text-secondary);';
    meta.textContent = `${f.size} • ${f.uploaded_by}`;
    info.append(name, meta);

    const dl = document.createElement('a');
    dl.href = f.download_url;
    dl.className = 'btn btn-secondary btn-sm';
    dl.title = 'Download';
    dl.innerHTML = '<i class="fa-solid fa-download"></i>';

    card.append(info, dl);
    fileList.prepend(card);
  }

  // WebSocket Connection
  function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/meeting/${cfg.meetingId}/`;
    state.ws = new WebSocket(wsUrl);

    state.ws.onopen = () => {
      broadcastMediaState();
    };

    state.ws.onmessage = async (event) => {
      const data = JSON.parse(event.data);
      switch (data.type) {
        case 'peer_joined':
          if (data.user_id !== cfg.userId) {
            ensurePeerEntry(data);
            sendWs('peer_info', {
              target_user_id: data.user_id,
              mic_enabled: state.micEnabled,
              cam_enabled: state.camEnabled,
              screen_sharing: state.screenSharing,
            });
            await initiateOffer(data.user_id);
          }
          break;
        case 'peer_info':
          if (data.user_id !== cfg.userId) {
            ensurePeerEntry(data);
          }
          break;
        case 'peer_left':
          if (data.user_id !== cfg.userId) {
            removePeer(data.user_id);
          }
          break;
        case 'offer':
          await handleOffer(data);
          break;
        case 'answer':
          await handleAnswer(data);
          break;
        case 'ice_candidate':
          await handleIceCandidate(data);
          break;
        case 'media_state':
          if (data.user_id !== cfg.userId && state.peers.has(data.user_id)) {
            const entry = state.peers.get(data.user_id);
            entry.info.mic_enabled = data.mic_enabled;
            entry.info.cam_enabled = data.cam_enabled;
            entry.info.screen_sharing = data.screen_sharing;
            updateRemoteTileUI(data.user_id);
            renderParticipantList();
          }
          break;
        case 'chat_message':
          appendChatMessage(data);
          break;
        case 'file_shared':
          appendSharedFile(data.file);
          break;
        case 'whiteboard_draw':
        case 'whiteboard_text':
        case 'whiteboard_clear':
          if (data.sender_id !== cfg.userId && state.whiteboard) {
            state.whiteboard.handleRemote(data.type, data.payload);
          }
          break;
        case 'participant_removed':
          if (data.target_user_id === cfg.userId) {
            cleanupAll();
            alert('You have been removed from this meeting by the host.');
            window.location.href = cfg.dashboardUrl;
          } else {
            removePeer(data.target_user_id);
          }
          break;
        case 'meeting_ended':
          cleanupAll();
          alert(`Meeting ended by ${data.ended_by}.`);
          window.location.href = cfg.dashboardUrl;
          break;
      }
    };

    state.ws.onclose = (e) => {
      if (e.code === 4003) {
        window.location.href = cfg.dashboardUrl;
      }
    };
  }

  function cleanupAll() {
    state.peers.forEach((entry) => {
      if (entry.pc) entry.pc.close();
    });
    state.peers.clear();
    if (state.localStream) {
      state.localStream.getTracks().forEach((t) => t.stop());
    }
    if (state.screenStream) {
      state.screenStream.getTracks().forEach((t) => t.stop());
    }
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.close();
    }
  }

  window.addEventListener('beforeunload', cleanupAll);

  // Boot
  (async function boot() {
    await initLocalMedia();
    state.whiteboard = new window.CollaborativeWhiteboard('whiteboardCanvas', (type, payload) => {
      sendWs(type, { payload });
    });
    connectWebSocket();
    renderParticipantList();
    chatMessages.scrollTop = chatMessages.scrollHeight;
  })();
})();

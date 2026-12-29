(() => {
  'use strict';

  // ==================== CONSTANTS & HELPERS ====================
  const AVATARS = ['🎤', '🎧', '🎸', '🎹', '🥁', '🎷', '🔥', '⭐', '🦊', '🐱', '🐼', '🚀'];
  const STORAGE_KEY = 'melodyrush_profile_v1';
  const RING_CIRCUMFERENCE = 2 * Math.PI * 27; // r = 27 -> ~169.65

  const QUESTION_META = {
    mcq: {
      badge: '🎯 Trắc nghiệm: Chọn tên bài hát đúng',
      cls: 'type-mcq',
      placeholder: '',
      hintBtn: '',
    },
    fill_lyric: {
      badge: '📝 Điền lời bài hát: Điền từ còn thiếu vào chỗ trống',
      cls: 'type-fill_lyric',
      placeholder: 'Nhập từ còn thiếu trong lời bài hát (không cần dấu)...',
      hintBtn: '💡 Gợi ý chữ cái đầu (-20% điểm)',
    },
    type_title: {
      badge: '⌨️ Tự gõ: Nghe nhạc và điền tên bài hát',
      cls: 'type-type_title',
      placeholder: 'Gõ tên bài hát đang phát (không cần dấu tiếng Việt)...',
      hintBtn: '💡 Gợi ý tên ca sĩ (-20% điểm)',
    },
    guess_artist: {
      badge: '🎤 Đoán ca sĩ: Ai là người thể hiện bài hát này?',
      cls: 'type-guess_artist',
      placeholder: 'Nhập tên ca sĩ / nhóm nhạc (VD: Sơn Tùng, BLACKPINK)...',
      hintBtn: '💡 Gợi ý chữ cái đầu (-20% điểm)',
    },
  };

  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeVietnamese(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/\([^)]*\)/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function levenshtein(a, b) {
    const m = a.length;
    const n = b.length;
    if (m === 0) return n;
    if (n === 0) return m;
    const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return dp[m][n];
  }

  function isFuzzyMatch(guessRaw, targetRaw) {
    const guess = normalizeVietnamese(guessRaw);
    const target = normalizeVietnamese(targetRaw);
    if (!guess || !target) return false;
    if (guess === target) return true;
    if (guess.length >= 4 && target.includes(guess) && guess.length / target.length >= 0.65) return true;
    if (target.length >= 4 && guess.includes(target)) return true;
    const maxDist = target.length <= 4 ? 1 : target.length <= 10 ? 2 : 3;
    return levenshtein(guess, target) <= maxDist;
  }

  function isArtistMatch(guessRaw, track) {
    const candidates = [track.artist, ...(track.artistAliases || [])];
    // Split featured artists (ft., feat., &, x, ,)
    const parts = String(track.artist || '').split(/\s*(?:ft\.|feat\.|&|,|\bx\b)\s*/i);
    for (const part of parts) {
      if (part.trim().length >= 2) candidates.push(part.trim());
    }
    return candidates.some((cand) => isFuzzyMatch(guessRaw, cand));
  }

  function maskWordsHint(phrase) {
    return String(phrase || '')
      .split(/\s+/)
      .map((w) => (w.length <= 1 ? w : w[0] + '*'.repeat(Math.min(w.length - 1, 5))))
      .join(' ');
  }

  function buildHintForTrack(track, qType) {
    if (qType === 'type_title') {
      return `🎤 Ca sĩ: ${track.artist}`;
    }
    if (qType === 'fill_lyric' && track.lyric) {
      return `🔤 Gợi ý từ khóa: ${maskWordsHint(track.lyric.answer)}`;
    }
    if (qType === 'guess_artist') {
      return `🎤 Tên ca sĩ: ${maskWordsHint(track.artist)}`;
    }
    return '';
  }

  function renderLyricQuoteHtml(text, revealedAnswer = null) {
    const safe = escapeHtml(text).replace(/\s*\/\s*/g, '<br />');
    const blankHtml = revealedAnswer
      ? `<span class="lyric-blank filled">${escapeHtml(revealedAnswer)}</span>`
      : `<span class="lyric-blank">_____</span>`;
    return safe.replace(/___/g, blankHtml);
  }

  // ==================== WEB AUDIO SFX SYNTHESIZER ====================
  const SFX = (() => {
    let ctx = null;
    function getCtx() {
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) ctx = new AudioCtx();
      }
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      return ctx;
    }

    function playTone(freq, duration, type = 'sine', gainVal = 0.12, delay = 0) {
      const c = getCtx();
      if (!c || state.muted) return;
      const now = c.currentTime + delay;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(gainVal, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + duration);
    }

    return {
      correct() {
        playTone(523.25, 0.14, 'triangle', 0.14, 0);
        playTone(659.25, 0.14, 'triangle', 0.14, 0.08);
        playTone(783.99, 0.24, 'triangle', 0.16, 0.16);
      },
      wrong() {
        playTone(220, 0.18, 'sawtooth', 0.09, 0);
        playTone(175, 0.25, 'sawtooth', 0.09, 0.12);
      },
      tick() {
        playTone(880, 0.05, 'sine', 0.05, 0);
      },
      fanfare() {
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          playTone(f, 0.28, 'triangle', 0.14, i * 0.1);
        });
      },
    };
  })();

  // ==================== APP STATE ====================
  const state = {
    mode: 'solo', // 'solo' | 'host' | 'guest'
    myId: 'local-player',
    profile: {
      name: '',
      avatar: AVATARS[0],
      bestScore: 0,
      gamesPlayed: 0,
    },
    settings: {
      category: 'all',
      customQuery: '',
      gameMode: 'mixed', // 'mixed' | 'mcq' | 'fill_lyric' | 'type_title' | 'guess_artist'
      rounds: 10,
      duration: 20,
    },
    roomCode: '',
    players: [],
    rounds: [],
    roundSession: null,
    totalRounds: 10,
    currentRoundIndex: 0,
    currentPublicRound: null,
    currentQuestionType: 'mcq',
    roundPhase: 'idle', // 'idle' | 'playing' | 'reveal'
    roundStartTime: 0,
    roundDuration: 20,
    hasAnswered: false,
    usedHint: false,
    usedFiftyFiftyThisRound: false,
    fiftyFiftyLeft: 2,
    roundOutcomes: [], // 'correct' | 'wrong' | null
    selectedChoiceIndex: null,
    wrongGuesses: [],
    muted: false,
    volume: 0.75,
    timerInterval: null,
    nextRoundTimer: null,
    vizInterval: null,
    sceneInterval: null,
    lastTickSecond: -1,
    recapPlayingId: null,
  };

  let network = null;

  // ==================== DOM REFERENCES ====================
  const audioPlayer = $('audioPlayer');
  const screens = {
    home: $('screenHome'),
    lobby: $('screenLobby'),
    game: $('screenGame'),
    results: $('screenResults'),
  };

  // ==================== UI HELPERS ====================
  function showScreen(name) {
    Object.entries(screens).forEach(([key, el]) => {
      el.classList.toggle('active', key === name);
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function showToast(message, type = 'info') {
    const container = $('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-8px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 3200);
  }

  function spawnFloatingReaction(emoji, senderName) {
    const layer = $('reactionsLayer');
    const el = document.createElement('div');
    el.className = 'floating-react';
    const left = 12 + Math.random() * 76;
    el.style.left = `${left}%`;
    el.innerHTML = `${escapeHtml(emoji)}<span>${escapeHtml(senderName)}</span>`;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 2250);
  }

  function appendChat(sender, text, isSystem = false) {
    const box = $('chatMessages');
    const div = document.createElement('div');
    div.className = `chat-msg${isSystem ? ' system' : ''}`;
    if (isSystem) {
      div.textContent = text;
    } else {
      div.innerHTML = `<strong>${escapeHtml(sender)}:</strong>${escapeHtml(text)}`;
    }
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  // ==================== PROFILE STORAGE ====================
  function loadProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (saved.name) state.profile.name = saved.name;
      if (saved.avatar && AVATARS.includes(saved.avatar)) state.profile.avatar = saved.avatar;
      if (typeof saved.bestScore === 'number') state.profile.bestScore = saved.bestScore;
      if (typeof saved.gamesPlayed === 'number') state.profile.gamesPlayed = saved.gamesPlayed;
    } catch { /* ignore */ }

    $('inputPlayerName').value = state.profile.name;
    $('bestScoreValue').textContent = state.profile.bestScore.toLocaleString('vi-VN');
    $('gamesPlayedValue').textContent = state.profile.gamesPlayed;
  }

  function saveProfile() {
    state.profile.name = $('inputPlayerName').value.trim().slice(0, 18) || 'Người chơi';
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.profile));
    } catch { /* ignore */ }
    $('bestScoreValue').textContent = state.profile.bestScore.toLocaleString('vi-VN');
    $('gamesPlayedValue').textContent = state.profile.gamesPlayed;
  }

  function ensurePlayerName() {
    const raw = $('inputPlayerName').value.trim();
    if (!raw) {
      const randomNames = ['Thánh Nhạc', 'DJ Ẩn Danh', 'Tai Vàng', 'Fan Cứng', 'Ca Sĩ Phòng Tắm'];
      const picked = randomNames[Math.floor(Math.random() * randomNames.length)];
      $('inputPlayerName').value = picked;
    }
    saveProfile();
  }

  // ==================== VISUALIZER & AUDIO ====================
  function initVisualizerBars() {
    const viz = $('visualizer');
    viz.innerHTML = '';
    for (let i = 0; i < 20; i++) {
      const bar = document.createElement('div');
      bar.className = 'viz-bar';
      viz.appendChild(bar);
    }
  }

  function startVisualizer() {
    stopVisualizer();
    const bars = $('visualizer').querySelectorAll('.viz-bar');
    $('stageScreen').classList.add('playing');
    state.vizInterval = setInterval(() => {
      bars.forEach((bar, idx) => {
        const centerBoost = 1 - Math.abs(idx - 9.5) / 12;
        const h = 4 + Math.random() * 24 * (0.45 + centerBoost * 0.7);
        bar.style.height = `${Math.round(h)}px`;
      });
    }, 115);
  }

  function stopVisualizer() {
    if (state.vizInterval) {
      clearInterval(state.vizInterval);
      state.vizInterval = null;
    }
    $('stageScreen').classList.remove('playing');
    $('visualizer').querySelectorAll('.viz-bar').forEach((bar) => {
      bar.style.height = '4px';
    });
  }

  function setStageThumbnail(primaryUrl, fallbackArtwork, blurCover = false) {
    const screen = $('stageScreen');
    const img = $('stageThumb');
    screen.classList.toggle('blur-cover', Boolean(blurCover));

    img.onload = () => {
      // YouTube returns a 120x90 gray placeholder with HTTP 200 for unavailable video IDs!
      if (img.naturalWidth <= 120 && fallbackArtwork && img.src !== fallbackArtwork) {
        screen.classList.add('blur-cover');
        img.src = fallbackArtwork;
      }
    };
    img.onerror = () => {
      if (fallbackArtwork && img.src !== fallbackArtwork) {
        screen.classList.add('blur-cover');
        img.src = fallbackArtwork;
      }
    };
    img.src = primaryUrl || fallbackArtwork || '';
  }

  function startSceneSlideshow(sceneFrames = [], fallbackArtwork = '') {
    stopSceneSlideshow();
    if (!sceneFrames || !sceneFrames.length) {
      // No text-free MV frame -> keep static blurred cover so cover text doesn't spoil
      setStageThumbnail(fallbackArtwork, fallbackArtwork, true);
      return;
    }

    // Keep a single clean, static text-free MV frame (no zoom, no slideshow jump)
    setStageThumbnail(sceneFrames[0], fallbackArtwork, false);
  }

  function stopSceneSlideshow() {
    if (state.sceneInterval) {
      clearInterval(state.sceneInterval);
      state.sceneInterval = null;
    }
    $('stageScreen')?.classList.remove('blur-cover');
  }

  function startStageVideo({ videoPreviewUrl = '', stageYtId = '', clipStart = 50, qType = 'mcq' }) {
    const screen = $('stageScreen');
    const videoEl = $('stageVideo');
    const wrap = $('stageVideoWrap');
    const frame = $('stageVideoFrame');
    const tip = $('fileProtocolTip');

    stopStageVideo();
    if (qType === 'guess_artist') {
      screen.classList.add('mode-guess_artist');
    }

    const startYoutubeFallback = () => {
      const isFileProtocol = window.location.protocol === 'file:';
      if (stageYtId && !isFileProtocol) {
        const startSec = Math.max(15, Number(clipStart) || 52);
        frame.src = `https://www.youtube.com/embed/${encodeURIComponent(stageYtId)}?autoplay=1&mute=1&controls=0&modestbranding=1&rel=0&playsinline=1&start=${startSec}&iv_load_policy=3&disablekb=1&loop=1&playlist=${encodeURIComponent(stageYtId)}`;
        wrap.classList.remove('hidden');
        screen.classList.add('has-video');
        $('liveBadgeText').textContent = 'LIVE MV CLIP';
        tip.classList.add('hidden');
      } else {
        $('liveBadgeText').textContent = 'LIVE STAGE';
        tip.classList.toggle('hidden', !(stageYtId && isFileProtocol));
      }
    };

    // Priority 1: Native HTML5 HD Music Video clip from iTunes (exact MV with 100% synced audio+video!)
    if (videoPreviewUrl) {
      audioPlayer.pause();
      audioPlayer.currentTime = 0;

      videoEl.onerror = () => {
        videoEl.classList.add('hidden');
        screen.classList.remove('has-video');
        startYoutubeFallback();
        if (state.currentPublicRound?.previewUrl) {
          playTrackAudio(state.currentPublicRound.previewUrl);
        }
      };
      videoEl.src = videoPreviewUrl;
      videoEl.muted = state.muted;
      videoEl.volume = state.muted ? 0 : state.volume;
      videoEl.currentTime = 0;
      videoEl.classList.remove('hidden');
      screen.classList.add('has-video');
      $('liveBadgeText').textContent = 'LIVE MV CLIP';
      tip.classList.add('hidden');

      const p = videoEl.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          $('btnManualPlay').classList.add('hidden');
          startVisualizer();
        }).catch(() => {
          stopVisualizer();
          $('btnManualPlay').classList.remove('hidden');
        });
      }
      return true;
    }

    // Priority 2: YouTube embed fallback (on http/https) or static clean MV frame
    startYoutubeFallback();
    return false;
  }

  function stopStageVideo() {
    const videoEl = $('stageVideo');
    if (videoEl) {
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
      videoEl.classList.add('hidden');
    }
    const frame = $('stageVideoFrame');
    if (frame) frame.src = 'about:blank';
    $('stageVideoWrap')?.classList.add('hidden');
    $('stageScreen')?.classList.remove('has-video', 'mode-guess_artist');
    $('fileProtocolTip')?.classList.add('hidden');
  }

  function playTrackAudio(url) {
    $('btnManualPlay').classList.add('hidden');
    audioPlayer.pause();
    audioPlayer.src = url;
    audioPlayer.volume = state.muted ? 0 : state.volume;
    audioPlayer.currentTime = 0;

    const playPromise = audioPlayer.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => startVisualizer())
        .catch(() => {
          stopVisualizer();
          $('btnManualPlay').classList.remove('hidden');
        });
    }
  }

  function stopAudio() {
    audioPlayer.pause();
    audioPlayer.currentTime = 0;
    stopVisualizer();
    $('btnManualPlay').classList.add('hidden');
  }

  // ==================== LOBBY RENDERING & SYNC ====================
  function syncSettingsUI() {
    const isEditable = state.mode === 'solo' || state.mode === 'host';
    document.querySelectorAll('.cat-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cat === state.settings.category);
      btn.disabled = !isEditable;
    });

    $('customQueryBox').classList.toggle('hidden', state.settings.category !== 'custom');
    $('inputCustomQuery').value = state.settings.customQuery;
    $('inputCustomQuery').disabled = !isEditable;

    $('selectGameMode').value = state.settings.gameMode;
    $('selectGameMode').disabled = !isEditable;

    $('inputRounds').value = String(state.settings.rounds);
    $('inputRounds').disabled = !isEditable;
    document.querySelectorAll('.preset-pill').forEach((btn) => {
      btn.disabled = !isEditable;
    });

    $('selectDuration').value = String(state.settings.duration);
    $('selectDuration').disabled = !isEditable;

    $('settingsHint').textContent = isEditable
      ? 'Tùy chỉnh chủ đề & kiểu câu hỏi theo ý bạn'
      : 'Chỉ chủ phòng mới có thể thay đổi cài đặt';

    const startBtn = $('btnStartGame');
    if (state.mode === 'guest') {
      startBtn.disabled = true;
      startBtn.textContent = '⏳ Đang chờ chủ phòng bắt đầu...';
    } else {
      startBtn.disabled = false;
      startBtn.textContent = state.mode === 'solo' ? '🎧 Bắt đầu chơi Solo!' : '🚀 Bắt đầu trận đấu!';
    }
  }

  function renderLobbyPlayers() {
    $('lobbyPlayerCount').textContent = String(state.players.length);
    const list = $('lobbyPlayerList');
    list.innerHTML = state.players
      .map(
        (p) => `
        <li class="player-item">
          <div class="player-item-left">
            <div class="player-avatar">${escapeHtml(p.avatar)}</div>
            <span class="player-name">${escapeHtml(p.name)}${p.id === state.myId ? ' (Bạn)' : ''}</span>
          </div>
          ${p.isHost ? '<span class="player-tag">👑 Chủ phòng</span>' : '<span class="player-tag" style="background:rgba(16,185,129,0.16);color:#6ee7b7;">Sẵn sàng</span>'}
        </li>
      `
      )
      .join('');
  }

  function broadcastRoomState() {
    if (state.mode !== 'host' || !network) return;
    network.broadcast({
      type: 'room_state',
      players: state.players,
      settings: state.settings,
    });
  }

  function enterLobby(mode, roomCode = '') {
    state.mode = mode;
    state.roomCode = roomCode;
    $('chatMessages').innerHTML = '';

    if (mode === 'solo') {
      state.myId = 'local-player';
      state.players = [createPlayerObj(state.myId, state.profile.name, state.profile.avatar, true)];
      $('roomCodeBanner').classList.add('hidden');
      $('lobbyChatSection').classList.add('hidden');
      $('lobbyRoleBadge').textContent = '🎧 Chế độ Solo';
    } else {
      $('roomCodeBanner').classList.remove('hidden');
      $('lobbyChatSection').classList.remove('hidden');
      $('lobbyRoomCode').textContent = roomCode;
      $('lobbyRoleBadge').textContent = mode === 'host' ? '👑 Chủ phòng' : '🎮 Thành viên';
      appendChat('', `Đã vào phòng ${roomCode}. Gửi mã này cho bạn bè cùng chơi nhé!`, true);
    }

    syncSettingsUI();
    renderLobbyPlayers();
    showScreen('lobby');
  }

  function createPlayerObj(id, name, avatar, isHost = false) {
    return {
      id,
      name,
      avatar,
      isHost,
      score: 0,
      streak: 0,
      bestStreak: 0,
      correctCount: 0,
      roundResult: null,
    };
  }

  // ==================== NETWORK HANDLERS ====================
  function initNetwork() {
    if (network) network.disconnect();
    network = new window.RoomNetwork({
      onGuestConnected() {},
      onGuestDisconnected(peerId) {
        const leaving = state.players.find((p) => p.id === peerId);
        if (leaving) {
          state.players = state.players.filter((p) => p.id !== peerId);
          appendChat('', `${leaving.name} đã rời phòng.`, true);
          showToast(`${leaving.name} đã rời phòng.`);
          renderLobbyPlayers();
          renderScoreboard();
          broadcastRoomState();
          checkAllAnsweredHost();
        }
      },
      onHostDisconnected() {
        clearTimers();
        stopAudio();
        showToast('Chủ phòng đã đóng phòng!', 'error');
        leaveToHome();
      },
      onMessage(msg, senderPeerId) {
        handleNetworkMessage(msg, senderPeerId);
      },
      onError(err) {
        showToast(`Lỗi mạng: ${err.message || err.type}`, 'error');
      },
    });
  }

  function handleNetworkMessage(msg, senderPeerId) {
    if (!msg || !msg.type) return;

    // HOST receives from Guest
    if (state.mode === 'host') {
      switch (msg.type) {
        case 'join': {
          const p = msg.player || {};
          const existing = state.players.find((x) => x.id === senderPeerId);
          if (!existing) {
            const newPlayer = createPlayerObj(
              senderPeerId,
              String(p.name || 'Bạn bè').slice(0, 18),
              AVATARS.includes(p.avatar) ? p.avatar : '🎧',
              false
            );
            state.players.push(newPlayer);
            appendChat('', `${newPlayer.avatar} ${newPlayer.name} đã tham gia phòng!`, true);
            showToast(`${newPlayer.name} vừa vào phòng!`, 'success');
          }
          renderLobbyPlayers();
          broadcastRoomState();
          break;
        }
        case 'chat': {
          const sender = state.players.find((p) => p.id === senderPeerId);
          if (!sender) return;
          const cleanText = String(msg.text || '').trim().slice(0, 120);
          if (!cleanText) return;
          appendChat(sender.name, cleanText);
          network.broadcast({ type: 'chat', sender: sender.name, text: cleanText });
          break;
        }
        case 'react': {
          const sender = state.players.find((p) => p.id === senderPeerId);
          if (!sender) return;
          spawnFloatingReaction(msg.emoji, sender.name);
          network.broadcast({ type: 'react', emoji: msg.emoji, sender: sender.name });
          break;
        }
        case 'submit_answer': {
          gradePlayerAnswerHost(senderPeerId, msg);
          break;
        }
        case 'request_hint': {
          if (state.roundPhase !== 'playing') return;
          const track = state.rounds[state.currentRoundIndex];
          if (track) {
            const hintText = buildHintForTrack(track, track.questionType);
            network.sendToPeer(senderPeerId, { type: 'hint_response', hintText });
          }
          break;
        }
        case 'request_5050': {
          if (state.roundPhase !== 'playing') return;
          const track = state.rounds[state.currentRoundIndex];
          if (track && track.questionType === 'mcq') {
            const wrongIdxs = track.choices
              .map((c, idx) => (c.isCorrect ? -1 : idx))
              .filter((idx) => idx !== -1);
            // Pick 2 random wrong choices to eliminate
            wrongIdxs.sort(() => Math.random() - 0.5);
            network.sendToPeer(senderPeerId, { type: 'fifty_fifty_response', eliminate: wrongIdxs.slice(0, 2) });
          }
          break;
        }
      }
      return;
    }

    // GUEST receives from Host
    if (state.mode === 'guest') {
      switch (msg.type) {
        case 'room_state':
          state.players = msg.players || [];
          state.settings = { ...state.settings, ...(msg.settings || {}) };
          syncSettingsUI();
          renderLobbyPlayers();
          break;
        case 'chat':
          appendChat(msg.sender, msg.text);
          break;
        case 'react':
          spawnFloatingReaction(msg.emoji, msg.sender);
          break;
        case 'loading_game':
          $('lobbyLoading').classList.remove('hidden');
          $('lobbyLoadingText').textContent = msg.text || 'Chủ phòng đang chuẩn bị nhạc...';
          break;
        case 'round_start':
          $('lobbyLoading').classList.add('hidden');
          state.players = msg.players || state.players;
          startRoundClient(msg.roundIndex, msg.totalRounds, msg.roundData, msg.duration);
          break;
        case 'scoreboard_update':
          state.players = msg.players || state.players;
          renderScoreboard();
          break;
        case 'answer_feedback':
          applyMyAnswerFeedback(msg);
          break;
        case 'hint_response':
          $('hintOutput').textContent = msg.hintText || '';
          break;
        case 'fifty_fifty_response':
          applyFiftyFiftyElimination(msg.eliminate || []);
          break;
        case 'round_reveal':
          state.players = msg.players || state.players;
          showRoundReveal(msg.revealData);
          break;
        case 'game_over':
          state.players = msg.players || state.players;
          showResultsScreen(msg.recap || []);
          break;
        case 'back_to_lobby':
          clearTimers();
          stopAudio();
          state.players = msg.players || state.players;
          renderLobbyPlayers();
          syncSettingsUI();
          showScreen('lobby');
          break;
      }
    }
  }

  // ==================== GAME FLOW (HOST / SOLO) ====================
  async function startGameHostOrSolo() {
    if (state.settings.category === 'custom' && !state.settings.customQuery.trim()) {
      showToast('Hãy nhập ít nhất 1 tên ca sĩ, bài hát hoặc thể loại!', 'error');
      $('inputCustomQuery').focus();
      return;
    }

    const requestedRounds = Math.max(1, Math.min(100, parseInt($('inputRounds').value, 10) || 10));
    state.settings.rounds = requestedRounds;
    $('inputRounds').value = String(requestedRounds);

    $('btnStartGame').disabled = true;
    $('lobbyLoading').classList.remove('hidden');
    $('lobbyLoadingText').textContent = 'Đang khởi động nhanh vòng 1...';

    if (state.mode === 'host') {
      network.broadcast({ type: 'loading_game', text: 'Đang khởi động trận đấu...' });
    }

    try {
      if (state.roundSession) state.roundSession.cancel();
      const session = await window.MusicFetcher.createRoundSession({
        category: state.settings.category,
        customQuery: state.settings.customQuery,
        count: requestedRounds,
        gameMode: state.settings.gameMode,
      });

      state.roundSession = session;
      state.totalRounds = session.totalRounds;
      state.rounds = [];
      state.currentRoundIndex = 0;

      state.players.forEach((p) => {
        p.score = 0;
        p.streak = 0;
        p.bestStreak = 0;
        p.correctCount = 0;
        p.roundResult = null;
      });

      $('lobbyLoading').classList.add('hidden');
      $('btnStartGame').disabled = false;

      await launchRoundHost(0);
    } catch (err) {
      $('lobbyLoading').classList.add('hidden');
      $('btnStartGame').disabled = false;
      showToast(err.message || 'Lỗi tải nhạc, hãy kiểm tra kết nối mạng!', 'error');
    }
  }

  async function launchRoundHost(index) {
    clearTimers();
    state.currentRoundIndex = index;

    const track = state.roundSession ? await state.roundSession.getRound(index) : state.rounds[index];
    if (!track) {
      // No more tracks available -> conclude cleanly
      const recap = state.rounds.map((r) => ({
        id: r.id,
        title: r.title,
        artist: r.artist,
        genre: r.genre,
        artwork: r.artwork,
        ytThumb: r.ytThumb,
        ytUrl: r.ytUrl,
        previewUrl: r.previewUrl,
      }));
      if (state.mode === 'host') {
        network.broadcast({ type: 'game_over', players: state.players, recap });
      }
      showResultsScreen(recap);
      return;
    }

    state.rounds[index] = track;
    // Silently pre-fetch next 3 rounds while players play this round!
    state.roundSession?.prefetchAhead(index + 1);

    state.players.forEach((p) => {
      p.roundResult = null;
    });

    const publicRound = {
      questionType: track.questionType,
      previewUrl: track.previewUrl,
      videoPreviewUrl: track.videoPreviewUrl || '',
      genre: track.genre,
      ytThumb: track.ytThumb,
      sceneFrames: track.sceneFrames || [],
      stageYtId: track.stageYtId || track.ytId || '',
      clipStart: track.clipStart || 52,
      artwork: track.artwork,
      choices: track.questionType === 'mcq'
        ? track.choices.map((c) => ({ title: c.title, artist: c.artist }))
        : [],
      lyricPrompt: track.questionType === 'fill_lyric' && track.lyric
        ? { text: track.lyric.text, hintWords: track.lyric.hintWords }
        : null,
    };

    const duration = Number(state.settings.duration);

    if (state.mode === 'host') {
      network.broadcast({
        type: 'round_start',
        roundIndex: index,
        totalRounds: state.totalRounds,
        roundData: publicRound,
        duration,
        players: state.players,
      });
    }

    startRoundClient(index, state.totalRounds, publicRound, duration);
  }

  function gradePlayerAnswerHost(playerId, payload) {
    if (state.roundPhase !== 'playing') return;
    const player = state.players.find((p) => p.id === playerId);
    if (!player || player.roundResult) return;

    const track = state.rounds[state.currentRoundIndex];
    const qType = track.questionType;
    const elapsedSec = (Date.now() - state.roundStartTime) / 1000;
    const remaining = Math.max(0, state.roundDuration - elapsedSec);

    // Handle explicit Give Up on typing modes
    if (payload.giveUp) {
      player.streak = 0;
      player.roundResult = { correct: false, points: 0, rank: null };
      const fb = { type: 'answer_feedback', correct: false, final: true, gaveUp: true };
      if (playerId === state.myId) applyMyAnswerFeedback(fb);
      else if (state.mode === 'host') network.sendToPeer(playerId, fb);
      renderScoreboard();
      if (state.mode === 'host') network.broadcast({ type: 'scoreboard_update', players: state.players });
      checkAllAnsweredHost();
      return;
    }

    let isCorrect = false;
    if (qType === 'mcq') {
      const idx = Number(payload.choiceIndex);
      isCorrect = Boolean(track.choices[idx]?.isCorrect);
    } else if (qType === 'fill_lyric' && track.lyric) {
      isCorrect = isFuzzyMatch(payload.text, track.lyric.answer);
    } else if (qType === 'type_title') {
      isCorrect = isFuzzyMatch(payload.text, track.title);
    } else if (qType === 'guess_artist') {
      isCorrect = isArtistMatch(payload.text, track);
    }

    // For typing modes: allow unlimited retries when wrong!
    if (qType !== 'mcq' && !isCorrect) {
      const retryFb = {
        type: 'answer_feedback',
        correct: false,
        final: false,
        guessText: String(payload.text || '').trim().slice(0, 40),
      };
      if (playerId === state.myId) applyMyAnswerFeedback(retryFb);
      else if (state.mode === 'host') network.sendToPeer(playerId, retryFb);
      return;
    }

    let points = 0;
    if (isCorrect) {
      player.streak += 1;
      player.bestStreak = Math.max(player.bestStreak, player.streak);
      player.correctCount += 1;
      const base = 500 + Math.round((remaining / state.roundDuration) * 500);
      const streakBonus = player.streak >= 2 ? Math.min(player.streak - 1, 5) * 100 : 0;
      points = base + streakBonus;
      if (payload.usedHint) points = Math.round(points * 0.8);
      player.score += points;
    } else {
      player.streak = 0;
    }

    const correctSoFar = state.players.filter((p) => p.roundResult?.correct).length;
    player.roundResult = {
      correct: isCorrect,
      points,
      rank: isCorrect ? correctSoFar + 1 : null,
    };

    const feedback = {
      type: 'answer_feedback',
      correct: isCorrect,
      final: true,
      points,
      elapsedSec: Number(elapsedSec.toFixed(1)),
      streak: player.streak,
      rank: player.roundResult.rank,
      choiceIndex: payload.choiceIndex,
    };

    if (playerId === state.myId) {
      applyMyAnswerFeedback(feedback);
    } else if (state.mode === 'host') {
      network.sendToPeer(playerId, feedback);
    }

    renderScoreboard();
    if (state.mode === 'host') {
      network.broadcast({ type: 'scoreboard_update', players: state.players });
    }

    checkAllAnsweredHost();
  }

  function checkAllAnsweredHost() {
    if (state.mode === 'guest' || state.roundPhase !== 'playing') return;
    const allDone = state.players.every((p) => p.roundResult !== null);
    if (allDone) {
      setTimeout(() => {
        if (state.roundPhase === 'playing') triggerRevealHost();
      }, 650);
    }
  }

  function triggerRevealHost() {
    if (state.roundPhase !== 'playing') return;
    clearTimers();

    state.players.forEach((p) => {
      if (!p.roundResult) {
        p.streak = 0;
        p.roundResult = { correct: false, points: 0, rank: null };
      }
    });

    const track = state.rounds[state.currentRoundIndex];
    const correctIndex = track.choices.findIndex((c) => c.isCorrect);
    const revealData = {
      questionType: track.questionType,
      title: track.title,
      artist: track.artist,
      genre: track.genre,
      artwork: track.artwork,
      ytThumb: track.ytThumb,
      ytUrl: track.ytUrl,
      lyricText: track.lyric?.text || '',
      lyricAnswer: track.lyric?.answer || '',
      correctIndex,
      isLastRound: state.currentRoundIndex >= state.totalRounds - 1,
    };

    if (state.mode === 'host') {
      network.broadcast({
        type: 'round_reveal',
        revealData,
        players: state.players,
      });
    }

    showRoundReveal(revealData);

    let autoSec = 5;
    $('nextRoundCountdown').textContent = revealData.isLastRound
      ? `Xem bảng vinh danh sau ${autoSec}s...`
      : `Vòng tiếp theo sau ${autoSec}s...`;

    state.nextRoundTimer = setInterval(() => {
      autoSec -= 1;
      if (autoSec <= 0) {
        clearInterval(state.nextRoundTimer);
        state.nextRoundTimer = null;
        advanceAfterRevealHost();
      } else {
        $('nextRoundCountdown').textContent = revealData.isLastRound
          ? `Xem bảng vinh danh sau ${autoSec}s...`
          : `Vòng tiếp theo sau ${autoSec}s...`;
      }
    }, 1000);
  }

  let advancingRound = false;
  async function advanceAfterRevealHost() {
    if (advancingRound) return;
    advancingRound = true;
    if (state.nextRoundTimer) {
      clearInterval(state.nextRoundTimer);
      state.nextRoundTimer = null;
    }
    try {
      if (state.currentRoundIndex + 1 < state.totalRounds) {
        await launchRoundHost(state.currentRoundIndex + 1);
      } else {
        const recap = state.rounds.map((r) => ({
          id: r.id,
          title: r.title,
          artist: r.artist,
          genre: r.genre,
          artwork: r.artwork,
          ytThumb: r.ytThumb,
          ytUrl: r.ytUrl,
          previewUrl: r.previewUrl,
        }));
        if (state.mode === 'host') {
          network.broadcast({ type: 'game_over', players: state.players, recap });
        }
        showResultsScreen(recap);
      }
    } finally {
      advancingRound = false;
    }
  }

  // ==================== GAME FLOW (CLIENT / SHARED UI) ====================
  function renderRoundDots(totalRounds, currentIndex) {
    const container = $('roundDots');
    if (!container) return;
    let html = '';
    for (let i = 0; i < totalRounds; i++) {
      let cls = 'round-dot';
      if (state.roundOutcomes[i] === 'correct') cls += ' correct';
      else if (state.roundOutcomes[i] === 'wrong') cls += ' wrong';
      else if (i === currentIndex) cls += ' current';
      html += `<span class="${cls}" title="Vòng ${i + 1}"></span>`;
    }
    container.innerHTML = html;
  }

  function applyFiftyFiftyElimination(indices) {
    document.querySelectorAll('.choice-btn').forEach((btn, idx) => {
      if (indices.includes(idx)) {
        btn.classList.add('eliminated');
        btn.disabled = true;
      }
    });
  }

  function startRoundClient(roundIndex, totalRounds, roundData, duration) {
    clearTimers();
    const qType = roundData.questionType || 'mcq';
    if (roundIndex === 0) {
      state.fiftyFiftyLeft = 2;
      state.roundOutcomes = new Array(totalRounds).fill(null);
    }
    state.currentRoundIndex = roundIndex;
    state.currentPublicRound = roundData;
    state.currentQuestionType = qType;
    state.roundPhase = 'playing';
    state.roundDuration = duration;
    state.roundStartTime = Date.now();
    state.hasAnswered = false;
    state.usedHint = false;
    state.usedFiftyFiftyThisRound = false;
    state.selectedChoiceIndex = null;
    state.wrongGuesses = [];
    state.lastTickSecond = -1;

    showScreen('game');
    renderRoundDots(totalRounds, roundIndex);
    window.VFX?.roundStart(roundIndex + 1 === totalRounds ? 'VÒNG CUỐI!' : `VÒNG ${roundIndex + 1}`);
    $('potentialPtsPill').textContent = '⚡ +1000 đ';
    $('potentialPtsPill').classList.remove('hidden');

    // Top bar & Question Type Banner
    $('gameRoundCounter').textContent = `${roundIndex + 1} / ${totalRounds}`;
    $('gameGenrePill').textContent = `🎵 Thể loại: ${roundData.genre}`;

    const qMeta = QUESTION_META[qType] || QUESTION_META.mcq;
    const qBanner = $('questionTypeBanner');
    qBanner.className = `question-type-banner ${qMeta.cls}`;
    qBanner.textContent = qMeta.badge;

    // Reset 16:9 Stage Screen & Start Live MV Clip (synced audio+video!) or static MV frame
    const stageScreen = $('stageScreen');
    stageScreen.classList.remove('revealed');
    startSceneSlideshow(roundData.sceneFrames, roundData.artwork);
    const usingNativeMvAudio = startStageVideo({
      videoPreviewUrl: roundData.videoPreviewUrl,
      stageYtId: roundData.stageYtId,
      clipStart: roundData.clipStart,
      qType,
    });
    $('btnWatchYt').classList.add('hidden');
    $('ytProgressFill').style.width = '0%';
    $('revealInfo').classList.add('hidden');
    $('feedbackBanner').classList.add('hidden');
    $('nextRoundBar').classList.add('hidden');
    $('wrongGuessesList').innerHTML = '';
    $('wrongGuessesList').classList.add('hidden');

    // Reset Timer Ring
    const ring = $('timerRingProgress');
    ring.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    ring.style.strokeDashoffset = '0';
    ring.classList.remove('urgent');
    $('timerText').classList.remove('urgent');
    $('timerText').textContent = String(duration);

    // Karaoke Lyric Card (only for fill_lyric)
    if (qType === 'fill_lyric' && roundData.lyricPrompt) {
      $('lyricCard').classList.remove('hidden');
      $('lyricQuote').innerHTML = renderLyricQuoteHtml(roundData.lyricPrompt.text);
      $('lyricMeta').textContent = `Gợi ý độ dài: ${roundData.lyricPrompt.hintWords} từ`;
    } else {
      $('lyricCard').classList.add('hidden');
    }

    // Answer Controls
    if (qType === 'mcq') {
      $('mcqWrapper').classList.remove('hidden');
      $('typingArea').classList.add('hidden');
      $('fiftyFiftyLeft').textContent = String(state.fiftyFiftyLeft);
      $('btnFiftyFifty').disabled = state.fiftyFiftyLeft <= 0;
      const keys = ['A', 'B', 'C', 'D'];
      $('mcqGrid').innerHTML = roundData.choices
        .map(
          (c, idx) => `
          <button type="button" class="choice-btn" data-idx="${idx}">
            <span class="choice-key">${keys[idx]}</span>
            <span class="choice-text">
              <span class="choice-title">${escapeHtml(c.title)}</span>
              <span class="choice-artist">${escapeHtml(c.artist)}</span>
            </span>
          </button>
        `
        )
        .join('');
    } else {
      $('mcqWrapper').classList.add('hidden');
      $('typingArea').classList.remove('hidden');
      $('inputGuess').value = '';
      $('inputGuess').placeholder = qMeta.placeholder;
      $('inputGuess').disabled = false;
      $('btnSubmitGuess').disabled = false;
      $('btnHint').textContent = qMeta.hintBtn;
      $('btnHint').disabled = false;
      $('btnGiveUp').disabled = false;
      $('hintOutput').textContent = '';
      setTimeout(() => $('inputGuess').focus(), 100);
    }

    renderScoreboard();
    updateMyStreakPill();
    if (!usingNativeMvAudio) {
      playTrackAudio(roundData.previewUrl);
    }

    // Countdown & YouTube Progress Bar tick
    state.timerInterval = setInterval(() => {
      const elapsed = (Date.now() - state.roundStartTime) / 1000;
      const left = Math.max(0, duration - elapsed);
      const ceilSec = Math.ceil(left);
      const progressPct = Math.min(100, (elapsed / duration) * 100);

      $('timerText').textContent = String(ceilSec);
      $('ytProgressFill').style.width = `${progressPct}%`;
      ring.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - left / duration));
      const livePotential = 500 + Math.round((left / duration) * 500);
      $('potentialPtsPill').textContent = `⚡ +${livePotential} đ`;

      if (ceilSec <= 5 && ceilSec > 0) {
        ring.classList.add('urgent');
        $('timerText').classList.add('urgent');
        if (ceilSec !== state.lastTickSecond && !state.hasAnswered) {
          state.lastTickSecond = ceilSec;
          SFX.tick();
        }
      }

      if (left <= 0) {
        clearInterval(state.timerInterval);
        state.timerInterval = null;
        if (state.mode !== 'guest') {
          triggerRevealHost();
        }
      }
    }, 100);
  }

  function submitMyChoice(idx) {
    if (state.roundPhase !== 'playing' || state.hasAnswered) return;
    state.hasAnswered = true;
    state.selectedChoiceIndex = idx;

    document.querySelectorAll('.choice-btn').forEach((btn, i) => {
      btn.disabled = true;
      if (i === idx) btn.classList.add('selected');
    });

    if (state.mode === 'guest') {
      network.sendToHost({ type: 'submit_answer', choiceIndex: idx });
    } else {
      gradePlayerAnswerHost(state.myId, { choiceIndex: idx });
    }
  }

  function submitMyTypingGuess() {
    if (state.roundPhase !== 'playing' || state.hasAnswered) return;
    const text = $('inputGuess').value.trim();
    if (!text) return;

    // Clear input immediately so player can keep guessing quickly if wrong
    $('inputGuess').value = '';

    if (state.mode === 'guest') {
      network.sendToHost({ type: 'submit_answer', text, usedHint: state.usedHint });
    } else {
      gradePlayerAnswerHost(state.myId, { text, usedHint: state.usedHint });
    }
  }

  function giveUpCurrentRound() {
    if (state.roundPhase !== 'playing' || state.hasAnswered) return;
    state.hasAnswered = true;
    $('inputGuess').disabled = true;
    $('btnSubmitGuess').disabled = true;
    $('btnHint').disabled = true;
    $('btnGiveUp').disabled = true;
    $('btnGiveUp').disabled = true;

    if (state.mode === 'guest') {
      network.sendToHost({ type: 'submit_answer', giveUp: true });
    } else {
      gradePlayerAnswerHost(state.myId, { giveUp: true });
    }
  }

  function applyMyAnswerFeedback(fb) {
    const banner = $('feedbackBanner');
    banner.classList.remove('hidden', 'correct', 'wrong', 'info');

    if (fb.correct) {
      state.hasAnswered = true;
      state.roundOutcomes[state.currentRoundIndex] = 'correct';
      renderRoundDots(state.roundOutcomes.length, state.currentRoundIndex);
      $('btnFiftyFifty').disabled = true;
      $('inputGuess').disabled = true;
      $('btnSubmitGuess').disabled = true;
      $('btnHint').disabled = true;
      $('btnGiveUp').disabled = true;
      SFX.correct();
      window.VFX?.correct(fb.points, fb.streak);
      setTimeout(() => window.VFX?.bumpScores(), 120);
      banner.classList.add('correct');
      const speedTag = typeof fb.elapsedSec === 'number' ? ` • ⚡ ${fb.elapsedSec}s` : '';
      const streakMsg = fb.streak >= 2 ? ` • 🔥 Combo x${fb.streak}` : '';
      const rankMsg = state.players.length > 1 && fb.rank ? ` (Nhanh #${fb.rank})` : '';
      banner.textContent = `🎉 Chính xác! +${fb.points} điểm${speedTag}${streakMsg}${rankMsg}`;
    } else if (fb.final === false) {
      // Wrong typing guess -> allow unlimited retries!
      SFX.wrong();
      window.VFX?.wrong();
      if (fb.guessText) {
        state.wrongGuesses.push(fb.guessText);
        const list = $('wrongGuessesList');
        list.classList.remove('hidden');
        list.innerHTML = state.wrongGuesses
          .slice(-6)
          .map((g) => `<span class="wrong-chip">❌ ${escapeHtml(g)}</span>`)
          .join('');
      }
      const input = $('inputGuess');
      input.classList.remove('input-shake');
      void input.offsetWidth;
      input.classList.add('input-shake');
      input.focus();

      banner.classList.add('wrong');
      banner.textContent = `❌ "${fb.guessText}" chưa đúng — thử lại đi nhé! (Lần thử #${state.wrongGuesses.length})`;
    } else if (fb.gaveUp) {
      state.hasAnswered = true;
      SFX.wrong();
      banner.classList.add('info');
      banner.textContent = '🏳️ Bạn đã bỏ cuộc vòng này — chờ mở đáp án nhé!';
    } else {
      state.hasAnswered = true;
      SFX.wrong();
      window.VFX?.wrong();
      banner.classList.add('wrong');
      banner.textContent = '😅 Tiếc quá, chưa chính xác rồi!';
    }

    updateMyStreakPill();
  }

  function showRoundReveal(reveal) {
    state.roundPhase = 'reveal';
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }

    // Reveal official YouTube Thumbnail & show Watch MV link
    stopSceneSlideshow();
    $('potentialPtsPill').classList.add('hidden');
    $('btnFiftyFifty').disabled = true;
    if (state.roundOutcomes[state.currentRoundIndex] === null) {
      state.roundOutcomes[state.currentRoundIndex] = 'wrong';
      renderRoundDots(state.roundOutcomes.length, state.currentRoundIndex);
    }
    $('stageScreen').classList.add('revealed');
    setStageThumbnail(reveal.ytThumb, reveal.artwork, false);
    $('liveBadgeText').textContent = 'MV THUMBNAIL';

    if (reveal.ytUrl) {
      const watchBtn = $('btnWatchYt');
      watchBtn.href = reveal.ytUrl;
      watchBtn.classList.remove('hidden');
    }

    // Fill lyric blank if this was a fill_lyric round
    if (reveal.questionType === 'fill_lyric' && reveal.lyricText) {
      $('lyricCard').classList.remove('hidden');
      $('lyricQuote').innerHTML = renderLyricQuoteHtml(reveal.lyricText, reveal.lyricAnswer);
      $('lyricMeta').textContent = `✅ Đáp án đúng: "${reveal.lyricAnswer}"`;
    }

    $('revealGenreTag').textContent = reveal.genre || 'Music';
    $('revealTitle').textContent = reveal.title;
    $('revealArtist').textContent = reveal.artist;
    $('revealInfo').classList.remove('hidden');

    // Highlight MCQ buttons
    document.querySelectorAll('.choice-btn').forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === reveal.correctIndex) {
        btn.classList.add('correct');
      } else if (idx === state.selectedChoiceIndex) {
        btn.classList.add('wrong');
      }
    });

    $('inputGuess').disabled = true;
    $('btnSubmitGuess').disabled = true;
    $('btnHint').disabled = true;
    $('btnGiveUp').disabled = true;

    if (!state.hasAnswered) {
      const banner = $('feedbackBanner');
      banner.classList.remove('hidden', 'correct', 'wrong');
      banner.classList.add('info');
      if (reveal.questionType === 'fill_lyric' && reveal.lyricAnswer) {
        banner.textContent = `⏰ Hết giờ! Từ còn thiếu là "${reveal.lyricAnswer}"`;
      } else if (reveal.questionType === 'guess_artist') {
        banner.textContent = `⏰ Hết giờ! Ca sĩ thể hiện là ${reveal.artist}`;
      } else {
        banner.textContent = `⏰ Hết giờ! Đáp án là "${reveal.title}" — ${reveal.artist}`;
      }
    }

    renderScoreboard();
    updateMyStreakPill();

    const nextBar = $('nextRoundBar');
    nextBar.classList.remove('hidden');
    const nextBtn = $('btnNextRound');
    if (state.mode === 'guest') {
      nextBtn.classList.add('hidden');
      $('nextRoundCountdown').textContent = reveal.isLastRound
        ? 'Đang tổng kết điểm số...'
        : 'Đang chờ chủ phòng chuyển vòng...';
    } else {
      nextBtn.classList.remove('hidden');
      nextBtn.textContent = reveal.isLastRound ? 'Xem kết quả 🏆' : 'Vòng tiếp theo →';
    }
  }

  function renderScoreboard() {
    const sorted = [...state.players].sort((a, b) => b.score - a.score);
    const list = $('scoreboardList');
    list.innerHTML = sorted
      .map((p, idx) => {
        let statusHtml = '<span class="score-status">⏳ Đang nghe...</span>';
        if (p.roundResult) {
          if (p.roundResult.correct) {
            statusHtml = `<span class="score-status done-correct">✅ +${p.roundResult.points}${p.streak >= 2 ? ` 🔥x${p.streak}` : ''}</span>`;
          } else {
            statusHtml = '<span class="score-status done-wrong">❌ Chưa đúng</span>';
          }
        }
        return `
          <li class="score-row${p.id === state.myId ? ' is-me' : ''}">
            <div class="score-row-left">
              <span class="score-rank">#${idx + 1}</span>
              <span class="player-avatar" style="width:32px;height:32px;font-size:1rem;">${escapeHtml(p.avatar)}</span>
              <div class="score-meta">
                <span class="score-name">${escapeHtml(p.name)}</span>
                ${statusHtml}
              </div>
            </div>
            <span class="score-points">${p.score.toLocaleString('vi-VN')}</span>
          </li>
        `;
      })
      .join('');
  }

  function updateMyStreakPill() {
    const me = state.players.find((p) => p.id === state.myId);
    const pill = $('myStreakPill');
    if (me && me.streak >= 2) {
      pill.textContent = `🔥 Combo x${me.streak}`;
      pill.classList.remove('hidden');
    } else {
      pill.classList.add('hidden');
    }
  }

  // ==================== RESULTS / PODIUM SCREEN ====================
  function showResultsScreen(recap) {
    clearTimers();
    stopAudio();
    stopStageVideo();
    state.roundPhase = 'idle';

    const sorted = [...state.players].sort((a, b) => b.score - a.score);

    const me = sorted.find((p) => p.id === state.myId);
    if (me) {
      state.profile.gamesPlayed += 1;
      if (me.score > state.profile.bestScore) {
        state.profile.bestScore = me.score;
      }
      saveProfile();
    }

    const podiumOrder = [
      { idx: 1, cls: 'podium-2', medal: '🥈' },
      { idx: 0, cls: 'podium-1', medal: '🥇' },
      { idx: 2, cls: 'podium-3', medal: '🥉' },
    ];
    $('resultsPodium').innerHTML = podiumOrder
      .map(({ idx, cls, medal }) => {
        const p = sorted[idx];
        if (!p) return '';
        return `
          <div class="podium-slot ${cls}">
            <div class="podium-avatar">${escapeHtml(p.avatar)}</div>
            <div class="podium-name">${escapeHtml(p.name)}</div>
            <div class="podium-score">${p.score.toLocaleString('vi-VN')} đ</div>
            <div class="podium-bar">${medal}</div>
          </div>
        `;
      })
      .join('');

    $('finalStandings').innerHTML = sorted
      .map(
        (p, idx) => `
        <li class="score-row${p.id === state.myId ? ' is-me' : ''}">
          <div class="score-row-left">
            <span class="score-rank">#${idx + 1}</span>
            <span class="player-avatar" style="width:34px;height:34px;">${escapeHtml(p.avatar)}</span>
            <div class="score-meta">
              <span class="score-name">${escapeHtml(p.name)}</span>
              <span class="score-status">Đúng ${p.correctCount}/${recap.length} bài • Combo cao nhất: ${p.bestStreak}</span>
            </div>
          </div>
          <span class="score-points">${p.score.toLocaleString('vi-VN')} đ</span>
        </li>
      `
      )
      .join('');

    $('recapList').innerHTML = recap
      .map(
        (song, idx) => `
        <li class="recap-item">
          <img class="recap-thumb" src="${escapeHtml(song.ytThumb || song.artwork)}" onerror="this.src='${escapeHtml(song.artwork)}'" alt="" loading="lazy" />
          <div class="recap-info">
            <strong>${idx + 1}. ${escapeHtml(song.title)}</strong>
            <span>${escapeHtml(song.artist)} • ${escapeHtml(song.genre)}</span>
          </div>
          ${song.ytUrl ? `<a class="icon-btn" href="${escapeHtml(song.ytUrl)}" target="_blank" rel="noopener noreferrer" title="Mở MV trên YouTube">🎬</a>` : ''}
          <button type="button" class="icon-btn recap-play-btn" data-url="${escapeHtml(song.previewUrl)}" data-id="${escapeHtml(song.id)}" title="Nghe lại đoạn nhạc">▶️</button>
        </li>
      `
      )
      .join('');

    $('btnPlayAgain').classList.toggle('hidden', state.mode === 'guest');
    showScreen('results');

    SFX.fanfare();
    window.VFX?.victory();
    if (typeof window.confetti === 'function') {
      window.confetti({ particleCount: 90, spread: 75, origin: { y: 0.6 } });
    }
  }

  function clearTimers() {
    if (state.timerInterval) {
      clearInterval(state.timerInterval);
      state.timerInterval = null;
    }
    if (state.nextRoundTimer) {
      clearInterval(state.nextRoundTimer);
      state.nextRoundTimer = null;
    }
    stopSceneSlideshow();
  }

  function leaveToHome() {
    clearTimers();
    stopAudio();
    stopStageVideo();
    if (state.roundSession) {
      state.roundSession.cancel();
      state.roundSession = null;
    }
    if (network) {
      network.disconnect();
      network = null;
    }
    state.mode = 'solo';
    state.roomCode = '';
    state.players = [];
    state.roundPhase = 'idle';
    showScreen('home');
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    const picker = $('avatarPicker');
    picker.innerHTML = AVATARS.map(
      (emoji) => `
      <button type="button" class="avatar-option${emoji === state.profile.avatar ? ' selected' : ''}" data-avatar="${emoji}" role="radio" aria-checked="${emoji === state.profile.avatar}">
        ${emoji}
      </button>
    `
    ).join('');

    picker.addEventListener('click', (e) => {
      const btn = e.target.closest('.avatar-option');
      if (!btn) return;
      state.profile.avatar = btn.dataset.avatar;
      picker.querySelectorAll('.avatar-option').forEach((b) => {
        const isSel = b === btn;
        b.classList.toggle('selected', isSel);
        b.setAttribute('aria-checked', String(isSel));
      });
      saveProfile();
    });

    $('inputPlayerName').addEventListener('blur', saveProfile);

    $('brandLogo').addEventListener('click', () => {
      if (state.roundPhase === 'playing') {
        if (!confirm('Bạn đang trong ván chơi, rời về trang chủ nhé?')) return;
      }
      leaveToHome();
    });

    $('volumeSlider').addEventListener('input', (e) => {
      state.volume = Number(e.target.value) / 100;
      state.muted = state.volume === 0;
      audioPlayer.volume = state.volume;
      const v = $('stageVideo');
      if (v) {
        v.muted = state.muted;
        v.volume = state.volume;
      }
      $('btnMute').textContent = state.muted ? '🔇' : '🔊';
    });

    $('btnMute').addEventListener('click', () => {
      state.muted = !state.muted;
      audioPlayer.volume = state.muted ? 0 : state.volume;
      const v = $('stageVideo');
      if (v) {
        v.muted = state.muted;
        v.volume = state.muted ? 0 : state.volume;
      }
      $('btnMute').textContent = state.muted ? '🔇' : '🔊';
    });

    const dialog = $('dialogHowToPlay');
    $('btnHowToPlay').addEventListener('click', () => dialog.showModal());
    $('btnCloseHowToPlay').addEventListener('click', () => dialog.close());
    $('btnGotIt').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) dialog.close();
    });

    $('btnStartSolo').addEventListener('click', () => {
      ensurePlayerName();
      enterLobby('solo');
    });

    $('btnCreateRoom').addEventListener('click', async () => {
      ensurePlayerName();
      const btn = $('btnCreateRoom');
      btn.disabled = true;
      showToast('Đang tạo phòng chơi chung...');
      try {
        initNetwork();
        const { roomCode, peerId } = await network.createRoom();
        state.myId = peerId;
        state.players = [createPlayerObj(peerId, state.profile.name, state.profile.avatar, true)];
        enterLobby('host', roomCode);
        showToast(`Đã tạo phòng ${roomCode} thành công!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    $('formJoinRoom').addEventListener('submit', async (e) => {
      e.preventDefault();
      ensurePlayerName();
      const code = $('inputRoomCode').value.trim().toUpperCase();
      if (code.length < 4) {
        showToast('Vui lòng nhập mã phòng hợp lệ!', 'error');
        return;
      }
      const btn = $('btnJoinRoom');
      btn.disabled = true;
      btn.textContent = 'Đang vào...';
      try {
        initNetwork();
        const { roomCode, peerId } = await network.joinRoom(code, {
          name: state.profile.name,
          avatar: state.profile.avatar,
        });
        state.myId = peerId;
        enterLobby('guest', roomCode);
        showToast(`Đã vào phòng ${roomCode}!`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Vào phòng';
      }
    });

    $('btnLeaveLobby').addEventListener('click', leaveToHome);
    $('btnLeaveGame').addEventListener('click', leaveToHome);
    $('btnBackHome').addEventListener('click', leaveToHome);

    $('btnCopyCode').addEventListener('click', () => {
      navigator.clipboard?.writeText(state.roomCode)
        .then(() => showToast(`Đã sao chép mã phòng: ${state.roomCode}`, 'success'))
        .catch(() => showToast(`Mã phòng của bạn: ${state.roomCode}`));
    });

    $('btnCopyLink').addEventListener('click', () => {
      const url = new URL(window.location.href);
      url.searchParams.set('room', state.roomCode);
      navigator.clipboard?.writeText(url.toString())
        .then(() => showToast('Đã sao chép link mời bạn bè!', 'success'))
        .catch(() => showToast('Hãy gửi mã phòng cho bạn bè nhé!'));
    });

    $('categoryGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('.cat-chip');
      if (!btn || btn.disabled) return;
      state.settings.category = btn.dataset.cat;
      syncSettingsUI();
      broadcastRoomState();
    });

    $('inputCustomQuery').addEventListener('input', (e) => {
      state.settings.customQuery = e.target.value;
      broadcastRoomState();
    });

    $('quickTags').addEventListener('click', (e) => {
      const pill = e.target.closest('.tag-pill');
      if (!pill || state.mode === 'guest') return;
      state.settings.customQuery = pill.dataset.q;
      $('inputCustomQuery').value = pill.dataset.q;
      broadcastRoomState();
    });

    $('selectGameMode').addEventListener('change', (e) => {
      state.settings.gameMode = e.target.value;
      broadcastRoomState();
    });

    $('inputRounds').addEventListener('input', (e) => {
      const val = parseInt(e.target.value, 10);
      if (!isNaN(val) && val >= 1 && val <= 100) {
        state.settings.rounds = val;
        broadcastRoomState();
      }
    });

    $('inputRounds').addEventListener('blur', (e) => {
      const clamped = Math.max(1, Math.min(100, parseInt(e.target.value, 10) || 10));
      state.settings.rounds = clamped;
      e.target.value = String(clamped);
      broadcastRoomState();
    });

    $('roundsPresets').addEventListener('click', (e) => {
      const pill = e.target.closest('.preset-pill');
      if (!pill || pill.disabled) return;
      const val = Number(pill.dataset.r);
      state.settings.rounds = val;
      $('inputRounds').value = String(val);
      broadcastRoomState();
    });

    $('selectDuration').addEventListener('change', (e) => {
      state.settings.duration = Number(e.target.value);
      broadcastRoomState();
    });

    $('btnStartGame').addEventListener('click', startGameHostOrSolo);

    $('formChat').addEventListener('submit', (e) => {
      e.preventDefault();
      const text = $('inputChat').value.trim();
      if (!text) return;
      $('inputChat').value = '';
      if (state.mode === 'host') {
        appendChat(state.profile.name, text);
        network.broadcast({ type: 'chat', sender: state.profile.name, text });
      } else if (state.mode === 'guest') {
        network.sendToHost({ type: 'chat', text });
      }
    });

    document.addEventListener('click', (e) => {
      const reactBtn = e.target.closest('.react-btn');
      if (!reactBtn) return;
      const emoji = reactBtn.dataset.emoji;
      if (state.mode === 'solo' || state.mode === 'host') {
        spawnFloatingReaction(emoji, state.profile.name);
        if (state.mode === 'host') {
          network.broadcast({ type: 'react', emoji, sender: state.profile.name });
        }
      } else if (state.mode === 'guest') {
        network.sendToHost({ type: 'react', emoji });
      }
    });

    $('mcqGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('.choice-btn');
      if (!btn || btn.disabled) return;
      submitMyChoice(Number(btn.dataset.idx));
    });

    $('formTyping').addEventListener('submit', (e) => {
      e.preventDefault();
      submitMyTypingGuess();
    });

    $('btnHint').addEventListener('click', () => {
      if (state.usedHint || state.roundPhase !== 'playing') return;
      state.usedHint = true;
      $('btnHint').disabled = true;
      if (state.mode === 'guest') {
        $('hintOutput').textContent = 'Đang lấy gợi ý...';
        network.sendToHost({ type: 'request_hint' });
      } else {
        const track = state.rounds[state.currentRoundIndex];
        $('hintOutput').textContent = buildHintForTrack(track, track.questionType);
      }
    });

    $('btnGiveUp').addEventListener('click', giveUpCurrentRound);

    $('btnFiftyFifty').addEventListener('click', () => {
      if (
        state.roundPhase !== 'playing' ||
        state.hasAnswered ||
        state.usedFiftyFiftyThisRound ||
        state.fiftyFiftyLeft <= 0 ||
        state.currentQuestionType !== 'mcq'
      ) return;

      state.usedFiftyFiftyThisRound = true;
      state.fiftyFiftyLeft -= 1;
      $('fiftyFiftyLeft').textContent = String(state.fiftyFiftyLeft);
      $('btnFiftyFifty').disabled = true;

      if (state.mode === 'guest') {
        network.sendToHost({ type: 'request_5050' });
      } else {
        const track = state.rounds[state.currentRoundIndex];
        const wrongIdxs = track.choices
          .map((c, idx) => (c.isCorrect ? -1 : idx))
          .filter((idx) => idx !== -1)
          .sort(() => Math.random() - 0.5);
        applyFiftyFiftyElimination(wrongIdxs.slice(0, 2));
      }
    });

    $('btnManualPlay').addEventListener('click', () => {
      const v = $('stageVideo');
      if (v && !v.classList.contains('hidden') && v.src) {
        v.muted = state.muted;
        v.volume = state.muted ? 0 : state.volume;
        v.play().then(() => {
          $('btnManualPlay').classList.add('hidden');
          startVisualizer();
        }).catch(() => {});
      } else {
        audioPlayer.play().then(() => {
          $('btnManualPlay').classList.add('hidden');
          startVisualizer();
        }).catch(() => {});
      }
    });

    $('btnNextRound').addEventListener('click', advanceAfterRevealHost);

    // Keyboard shortcuts 1-4 for MCQ
    document.addEventListener('keydown', (e) => {
      if (state.roundPhase !== 'playing' || state.currentQuestionType !== 'mcq' || state.hasAnswered) return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      const idx = ['1', '2', '3', '4'].indexOf(e.key);
      if (idx !== -1) submitMyChoice(idx);
    });

    $('btnPlayAgain').addEventListener('click', () => {
      stopAudio();
      if (state.mode === 'host') {
        network.broadcast({ type: 'back_to_lobby', players: state.players });
      }
      renderLobbyPlayers();
      syncSettingsUI();
      showScreen('lobby');
    });

    $('recapList').addEventListener('click', (e) => {
      const btn = e.target.closest('.recap-play-btn');
      if (!btn) return;
      const url = btn.dataset.url;
      const id = btn.dataset.id;

      if (state.recapPlayingId === id && !audioPlayer.paused) {
        audioPlayer.pause();
        btn.textContent = '▶️';
        state.recapPlayingId = null;
        return;
      }

      document.querySelectorAll('.recap-play-btn').forEach((b) => { b.textContent = '▶️'; });
      state.recapPlayingId = id;
      btn.textContent = '⏸️';
      audioPlayer.src = url;
      audioPlayer.volume = state.muted ? 0 : state.volume;
      audioPlayer.play().catch(() => {});
    });

    audioPlayer.addEventListener('ended', () => {
      stopVisualizer();
      document.querySelectorAll('.recap-play-btn').forEach((b) => { b.textContent = '▶️'; });
      state.recapPlayingId = null;
    });
  }

  // ==================== INIT ====================
  function init() {
    loadProfile();
    initVisualizerBars();
    bindEvents();

    const params = new URLSearchParams(window.location.search);
    const inviteRoom = params.get('room');
    if (inviteRoom) {
      $('inputRoomCode').value = inviteRoom.toUpperCase().slice(0, 6);
      showToast(`Đã điền sẵn mã phòng ${inviteRoom.toUpperCase()} — bấm "Vào phòng" để tham gia!`, 'info');
    }
  }

  init();
})();

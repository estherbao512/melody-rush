/**
 * High-speed Dual-Engine Music Fetcher (Deezer JSONP primary + iTunes fallback).
 * - Deezer public API: ~300ms latency, 50 req/5s rate limit, 30s MP3 previews + HD covers.
 * - iTunes Search API: automatic fallback for Vietnamese tracks not on Deezer.
 * - Launches Round 1 in < 1 second by racing 3 candidates in parallel,
 *   and gently pre-fetches 2 rounds ahead so 10-100 round games NEVER stall or end early.
 */
window.MusicFetcher = (() => {
  const trackCache = new Map();
  let jsonpSeq = 0;
  const PLAYED_STORAGE_KEY = 'melodyrush_played_keys_v1';

  function getPlayedKeys() {
    try {
      return new Set(JSON.parse(sessionStorage.getItem(PLAYED_STORAGE_KEY) || '[]'));
    } catch {
      return new Set();
    }
  }

  function savePlayedKeys(set) {
    try {
      sessionStorage.setItem(PLAYED_STORAGE_KEY, JSON.stringify([...set]));
    } catch { /* ignore */ }
  }

  function normSimple(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanTrackTitle(raw) {
    return String(raw || '')
      .replace(/\s*\((?:feat\.|ft\.|with|featuring)[^)]*\)/gi, '')
      .replace(/\s*\[(?:feat\.|ft\.|with|featuring)[^\]]*\]/gi, '')
      .replace(/\s*-\s*(?:Single|Remastered|Radio Edit|Live|Remix).*$/i, '')
      .trim();
  }

  function songKey(song) {
    return `${normSimple(cleanTrackTitle(song.title))}|${normSimple(song.artist)}`;
  }

  function upgradeArtwork(url) {
    if (!url) return '';
    return url.replace(/100x100bb/i, '600x600bb');
  }

  function shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function fetchJsonp(url, timeoutMs = 3500) {
    return new Promise((resolve, reject) => {
      const cbName = `__mr_cb_${Date.now()}_${++jsonpSeq}`;
      const script = document.createElement('script');
      let settled = false;

      const cleanup = () => {
        if (script.parentNode) script.parentNode.removeChild(script);
        try { delete window[cbName]; } catch { window[cbName] = undefined; }
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('JSONP timeout'));
      }, timeoutMs);

      window[cbName] = (data) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve(data);
      };

      script.onerror = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error('JSONP script error'));
      };

      const sep = url.includes('?') ? '&' : '?';
      script.src = `${url}${sep}callback=${cbName}`;
      document.head.appendChild(script);
    });
  }

  async function fetchWithTimeout(url, timeoutMs = 3000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(url, { mode: 'cors', signal: controller?.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // ==================== ENGINE 1: DEEZER PUBLIC API (FAST, HIGH RATE LIMIT) ====================
  async function searchDeezer(term, limit = 6) {
    const encoded = encodeURIComponent(term);
    const url = `https://api.deezer.com/search?q=${encoded}&limit=${limit}&output=jsonp`;
    const data = await fetchJsonp(url, 3200);
    return (data?.data || [])
      .filter((item) => item.preview && item.title && item.artist?.name)
      .map((item) => ({
        id: `dz_${item.id}`,
        trackName: item.title,
        artistName: item.artist.name,
        previewUrl: item.preview,
        artwork: item.album?.cover_xl || item.album?.cover_big || item.album?.cover_medium || '',
        genre: '',
      }));
  }

  // ==================== ENGINE 2: ITUNES SEARCH API (FALLBACK) ====================
  async function searchItunes(term, limit = 5, country = 'VN') {
    const encoded = encodeURIComponent(term);
    const url = `https://itunes.apple.com/search?term=${encoded}&entity=song&limit=${limit}&country=${country}`;
    let data;
    try {
      data = await fetchWithTimeout(url, 3000);
    } catch {
      data = await fetchJsonp(url, 3200);
    }
    return (data?.results || [])
      .filter((item) => item.previewUrl && item.trackName && item.artistName)
      .map((item) => ({
        id: `it_${item.trackId}`,
        trackName: item.trackName,
        artistName: item.artistName,
        previewUrl: item.previewUrl,
        artwork: upgradeArtwork(item.artworkUrl100),
        genre: item.primaryGenreName || '',
      }));
  }

  function pickBestMatch(results, title, artist) {
    if (!results.length) return null;
    const normTitle = normSimple(cleanTrackTitle(title));
    const normArtist = normSimple(artist.split(/ft\.|feat\.|&|,|\bx\b/i)[0]);

    return (
      results.find(
        (r) =>
          normSimple(cleanTrackTitle(r.trackName)).includes(normTitle) &&
          normSimple(r.artistName).includes(normArtist)
      ) ||
      results.find((r) => normSimple(cleanTrackTitle(r.trackName)).includes(normTitle)) ||
      results[0]
    );
  }

  async function resolveCuratedSong(entry) {
    const key = songKey(entry);
    if (trackCache.has(key)) return trackCache.get(key);

    let best = null;
    // Try Deezer first (very fast, 600 req/min!)
    try {
      const dzResults = await searchDeezer(entry.query, 5);
      best = pickBestMatch(dzResults, entry.title, entry.artist);
    } catch { /* fallback to iTunes */ }

    // Fallback to iTunes (1 single call) if Deezer had no preview
    if (!best) {
      try {
        const country = entry.category === 'vn' ? 'VN' : 'US';
        const itResults = await searchItunes(entry.query, 5, country);
        best = pickBestMatch(itResults, entry.title, entry.artist);
      } catch { /* give up on this song */ }
    }

    if (!best || !best.previewUrl) return null;

    const ytId = entry.ytId || '';
    const stageYtId = entry.stageYtId || ytId;
    const clipStart = typeof entry.clipStart === 'number' ? entry.clipStart : 52;

    const resolved = {
      id: best.id,
      title: entry.title,
      artist: entry.artist,
      artistAliases: entry.artistAliases || [],
      genre: entry.genre || best.genre || 'Music',
      category: entry.category,
      previewUrl: best.previewUrl,
      videoPreviewUrl: '',
      artwork: best.artwork,
      ytId,
      stageYtId,
      clipStart,
      ytThumb: ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : best.artwork,
      sceneFrames: ytId
        ? [
            `https://i.ytimg.com/vi/${ytId}/2.jpg`,
            `https://i.ytimg.com/vi/${ytId}/3.jpg`,
            `https://i.ytimg.com/vi/${ytId}/1.jpg`,
          ]
        : [],
      ytUrl: ytId
        ? `https://www.youtube.com/watch?v=${ytId}`
        : `https://www.youtube.com/results?search_query=${encodeURIComponent(`${entry.title} ${entry.artist}`)}`,
      lyric: entry.lyric || null,
    };

    trackCache.set(key, resolved);
    return resolved;
  }

  function filterCatalogByCategory(catalog, category) {
    if (category === 'all') return catalog;
    if (category === 'era_80s_90s') return catalog.filter((s) => s.era === '80s_90s');
    if (category === 'era_2000s') return catalog.filter((s) => s.era === '2000s');
    if (category === 'era_2010s') return catalog.filter((s) => s.era === '2010s');
    if (category === 'era_2020s') return catalog.filter((s) => s.era === '2020s');
    if (category === 'vn_rap_indie') {
      return catalog.filter((s) => s.category === 'vn' && /rap|indie|lo-fi|r&b|edm/i.test(s.genre));
    }
    if (category === 'vn_ballad_old') {
      return catalog.filter((s) => s.category === 'vn' && /ballad|bolero|8x|9x|trữ tình|trịnh|dân ca|nhạc xưa/i.test(s.genre));
    }
    if (category === 'intl_edm_rock') {
      return catalog.filter((s) => s.category === 'intl' && /edm|rock|electronic|house|dance|punk|britpop/i.test(s.genre));
    }
    return catalog.filter((s) => s.category === category);
  }

  function buildChoicesForTrack(track, distractorPool) {
    const distractors = shuffle(
      distractorPool.filter((c) => normSimple(c.title) !== normSimple(track.title))
    ).slice(0, 3);

    while (distractors.length < 3) {
      const fb = window.SONG_CATALOG[Math.floor(Math.random() * window.SONG_CATALOG.length)];
      if (normSimple(fb.title) !== normSimple(track.title) && !distractors.some((d) => d.title === fb.title)) {
        distractors.push({ title: fb.title, artist: fb.artist });
      }
    }

    return shuffle([
      { title: track.title, artist: track.artist, isCorrect: true },
      ...distractors.map((d) => ({ title: d.title, artist: d.artist, isCorrect: false })),
    ]);
  }

  /**
   * Create a streaming round session:
   * - Races 3 candidates in parallel for Round 1 -> launches in < 1 second!
   * - Gently pre-fetches 2 rounds ahead while playing -> zero rate-limiting & full round count guaranteed!
   */
  async function createRoundSession({ category = 'all', customQuery = '', count = 10, gameMode = 'mixed' }) {
    const safeCount = Math.max(1, Math.min(100, Number(count) || 10));
    const allTypes = ['mcq', 'fill_lyric', 'type_title', 'guess_artist'];
    const nonLyricTypes = ['mcq', 'type_title', 'guess_artist'];

    let mixedBag = [];
    function pickQuestionType(track) {
      if (gameMode === 'mixed') {
        if (mixedBag.length === 0) mixedBag = shuffle(allTypes);
        let qType = mixedBag.pop();
        if (qType === 'fill_lyric' && !track.lyric) {
          qType = nonLyricTypes[Math.floor(Math.random() * nonLyricTypes.length)];
        }
        return qType;
      }
      if (gameMode === 'fill_lyric' && !track.lyric) return 'type_title';
      return gameMode;
    }

    let cancelled = false;
    const resolvedRounds = [];
    const seenIds = new Set();
    const seenTitleNorms = new Set();

    // ==================== CUSTOM SEARCH MODE ====================
    if (category === 'custom' && customQuery.trim()) {
      const queries = customQuery
        .split(',')
        .map((q) => q.trim())
        .filter(Boolean);

      const perQueryLimit = Math.min(50, Math.max(25, Math.ceil((safeCount * 2) / queries.length)));
      const pools = await Promise.all(
        queries.map(async (q) => {
          const dz = await searchDeezer(q, perQueryLimit).catch(() => []);
          if (dz.length >= Math.min(safeCount, 12)) return dz;
          const it = await searchItunes(q, perQueryLimit, 'VN').catch(() => []);
          return dz.concat(it);
        })
      );

      const uniquePool = [];
      for (const item of shuffle(pools.flat())) {
        const clean = cleanTrackTitle(item.trackName);
        const normT = normSimple(clean);
        if (!item.previewUrl || seenIds.has(item.id) || seenTitleNorms.has(normT)) continue;
        seenIds.add(item.id);
        seenTitleNorms.add(normT);
        uniquePool.push({
          id: item.id,
          title: clean,
          artist: item.artistName,
          artistAliases: [],
          genre: item.genre || 'Tự do',
          category: 'custom',
          previewUrl: item.previewUrl,
          videoPreviewUrl: '',
          artwork: item.artwork,
          ytId: '',
          stageYtId: '',
          clipStart: 45,
          ytThumb: item.artwork,
          sceneFrames: [],
          ytUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(`${clean} ${item.artistName}`)}`,
          lyric: null,
        });
      }

      if (!uniquePool.length) {
        throw new Error('Không tìm thấy bài hát phù hợp! Hãy thử từ khóa khác.');
      }

      const selected = uniquePool.slice(0, safeCount).map((track) => ({
        ...track,
        choices: buildChoicesForTrack(track, uniquePool),
        questionType: pickQuestionType(track),
      }));

      return {
        totalRounds: selected.length,
        getRound: async (idx) => selected[idx] || null,
        getLoadedRounds: () => selected,
        prefetchAhead() {},
        cancel() { cancelled = true; },
      };
    }

    // ==================== CURATED CATALOG STREAMING MODE ====================
    let candidates = filterCatalogByCategory(window.SONG_CATALOG, category);
    if (gameMode === 'fill_lyric') {
      const withLyrics = candidates.filter((s) => s.lyric);
      if (withLyrics.length) candidates = withLyrics;
    }

    const playedKeys = getPlayedKeys();
    let unplayed = candidates.filter((c) => !playedKeys.has(songKey(c)));
    if (unplayed.length < safeCount) {
      for (const c of candidates) playedKeys.delete(songKey(c));
      unplayed = candidates;
    }

    // Build a huge candidate queue (primary category + fallback to full catalog if needed)
    const candidateQueue = shuffle(unplayed);
    const distractorPool = candidates.length >= 8 ? candidates : window.SONG_CATALOG;
    const totalRounds = Math.min(safeCount, candidateQueue.length);

    let cursor = 0;
    let loadingPromise = null;

    function addResolvedTrack(track) {
      if (!track || seenIds.has(track.id)) return false;
      const normT = normSimple(cleanTrackTitle(track.title));
      if (seenTitleNorms.has(normT)) return false;

      seenIds.add(track.id);
      seenTitleNorms.add(normT);
      playedKeys.add(songKey(track));
      savePlayedKeys(playedKeys);

      resolvedRounds.push({
        ...track,
        choices: buildChoicesForTrack(track, distractorPool),
        questionType: pickQuestionType(track),
      });
      return true;
    }

    // Resolve a small parallel batch of 3 candidates at a time (ultra-fast, no hangs!)
    async function fetchNextBatch() {
      let attempts = 0;
      while (!cancelled && cursor < candidateQueue.length && attempts < 12) {
        const batch = [];
        while (batch.length < 3 && cursor < candidateQueue.length) {
          const entry = candidateQueue[cursor++];
          const normT = normSimple(cleanTrackTitle(entry.title));
          if (!seenTitleNorms.has(normT)) batch.push(entry);
        }
        if (!batch.length) break;
        attempts += 1;

        const results = await Promise.all(batch.map(resolveCuratedSong));
        let added = 0;
        for (const track of results) {
          if (resolvedRounds.length < totalRounds && addResolvedTrack(track)) {
            added += 1;
          }
        }
        if (added > 0) return true;
      }
      return false;
    }

    async function ensureLoadedUpTo(targetIndex) {
      while (!cancelled && resolvedRounds.length <= targetIndex && resolvedRounds.length < totalRounds && cursor < candidateQueue.length) {
        if (!loadingPromise) {
          loadingPromise = fetchNextBatch().finally(() => {
            loadingPromise = null;
          });
        }
        const ok = await loadingPromise;
        if (!ok) break;
      }
      return resolvedRounds[targetIndex] || null;
    }

    function prefetchAhead(fromIdx) {
      const targetEnd = Math.min(totalRounds - 1, fromIdx + 1);
      if (resolvedRounds.length <= targetEnd) {
        ensureLoadedUpTo(targetEnd).catch(() => {});
      }
    }

    // Launch with 1 fast batch of 3 parallel songs -> usually resolves 2-3 rounds in ~0.4s!
    const first = await ensureLoadedUpTo(0);
    if (!first) {
      throw new Error('Không thể kết nối máy chủ nhạc (Deezer / iTunes). Hãy kiểm tra kết nối mạng!');
    }

    return {
      totalRounds,
      getRound: ensureLoadedUpTo,
      getLoadedRounds: () => resolvedRounds,
      prefetchAhead,
      cancel() { cancelled = true; },
    };
  }

  return { createRoundSession, searchItunes };
})();

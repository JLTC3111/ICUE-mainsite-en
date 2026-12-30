import { subscribeToPageResume } from '../../../shared/resilience/pageResume.js';
import { FILE_SERVER } from '../../../shared/site-routes/fileServer.js';
export const HOME_BG_VIDEO_STORAGE_KEY = 'home_bg_video_enabled';

export function readHomeBackgroundVideoEnabledPreference() {
  try {
    const raw = localStorage.getItem(HOME_BG_VIDEO_STORAGE_KEY);
    if (raw === null) return true;
    return raw === '1' || raw === 'true' || raw === 'on';
  } catch {
    return true;
  }
}

export function readHomeBackgroundVideoEnabledState() {
  if (typeof window !== 'undefined' && window.HomeBackgroundVideoManager?.isEnabled) {
    return !!window.HomeBackgroundVideoManager.isEnabled();
  }
  return readHomeBackgroundVideoEnabledPreference();
}

const HomeBackgroundVideoManager = (() => {
  const STORAGE_KEY_ENABLED = HOME_BG_VIDEO_STORAGE_KEY;
  let _enabled = true; // In-memory state

  const initEnabledState = () => {
    _enabled = readHomeBackgroundVideoEnabledPreference();
  };

  const getUserEnabled = () => _enabled;

  const setUserEnabled = (enabled) => {
    _enabled = enabled;
    try {
      localStorage.setItem(STORAGE_KEY_ENABLED, enabled ? '1' : '0');
    } catch (e) {
      // ignore
    }
  };

  // Initialize state immediately
  initEnabledState();

  // The desktop clips are the Vietnamese site's 720p copies. The phone clips are
  // this site's own portrait ones.
  const videoPlaylist = [
    {
      id: 'momentum',
      desktop: `${FILE_SERVER}/bgVideos/home_bg_1_720.mp4`,
      mobile: `${FILE_SERVER}/en/bgVideos/home_bg_1_mobile.mp4`,
      prefersLightNav: true
    },
    {
      id: 'harmony',
      desktop: `${FILE_SERVER}/bgVideos/home_bg_2_720.mp4`,
      mobile: `${FILE_SERVER}/en/bgVideos/home_bg_2_mobile.mp4`,
      prefersLightNav: true
    },
    {
      id: 'luminous',
      // The file opens on black; start where its fade-in is already visible.
      desktop: `${FILE_SERVER}/bgVideos/home_bg_3_720.mp4#t=0.7`,
      mobile: `${FILE_SERVER}/en/bgVideos/home_bg_3_mobile.mp4#t=0.7`,
      prefersLightNav: true
    },
    {
      id: 'kaleidoscope',
      desktop: `${FILE_SERVER}/bgVideos/home_bg_4_720.mp4`,
      mobile: `${FILE_SERVER}/en/bgVideos/home_bg_4_mobile.mp4`,
      prefersLightNav: true
    },
  ];

  let unsubscribeResume = null;
  let recoveryMetadataHandler = null;
  let needsMediaRecovery = false;
  let videoEl = null;
  let resizeHandler = null;
  let visibilityHandler = null;
  let endFallbackHandler = null;
  let isTransitioning = false;
  let watchdogTimer = null;
  let lastProgressTime = 0;
  let lastCurrentTime = 0;
  let playRetryTimer = null;
  let playHandler = null;
  let pauseHandler = null;
  let waitingHandler = null;
  let stalledHandler = null;
  let errorHandler = null;
  let activeMeta = null;
  let errorSwapAttempted = false;
  let currentIndex = -1;
  let standbyEl = null;
  let handingOver = false;
  let handoverStart = 0;
  let failedStandbySrc = null;
  let scheduledWarmupSrc = null;
  let heroVisibilityObserver = null;
  let heroInViewport = true;
  let lifecycle = 0;
  let playFallbackTimer = null;
  let transitionTimer = null;
  let warmupTask = null;
  let warmupUsesIdle = false;
  let canPlayHandler = null;
  let metadataHandler = null;

  // How long the next clip may take to start before it takes over regardless.
  const HANDOVER_LIMIT_MS = 5000;

  const logHomeBg = (...args) => {
    if (import.meta.env?.DEV) console.log('[HomeBackgroundVideo]', ...args);
  };

  const debounce = (fn, delay = 200) => {
    let timer;
    function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), delay);
    }
    debounced.cancel = () => clearTimeout(timer);
    return debounced;
  };

  const cancelWarmup = () => {
    if (warmupTask === null) return;
    if (warmupUsesIdle) window.cancelIdleCallback(warmupTask);
    else clearTimeout(warmupTask);
    warmupTask = null;
    scheduledWarmupSrc = null;
  };

  const scheduleIdleTask = (task) => {
    cancelWarmup();
    const token = lifecycle;
    const run = () => {
      warmupTask = null;
      scheduledWarmupSrc = null;
      if (token === lifecycle && videoEl && heroInViewport && !shouldKeepStatic() && !document.hidden) task();
    };
    warmupUsesIdle = typeof window.requestIdleCallback === 'function';
    if (warmupUsesIdle) {
      warmupTask = window.requestIdleCallback(run, { timeout: 2000 });
    } else {
      warmupTask = setTimeout(run, 100);
    }
  };

  // Keep phones on the smaller asset after rotation, and include the 768px
  // boundary used by the mobile layout.
  const isMobileViewport = () => window.matchMedia(
    '(max-width: 768px), (max-width: 1024px) and (max-height: 600px) and (pointer: coarse)',
  ).matches;

  const chooseSrc = (meta) => (isMobileViewport() && meta.mobile ? meta.mobile : meta.desktop);

  const getConnection = () => navigator.connection || navigator.mozConnection || navigator.webkitConnection;

  const canPlayVideosInThisContext = () => {
    const connection = getConnection();
    const slowNetwork = connection && (connection.saveData || /(slow-2g|2g)/i.test(connection.effectiveType || ''));
    // Mobile is allowed: keep video available and let the user toggle.
    // Still respect reduced-motion and data-saver/slow-network.
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches && !slowNetwork;
  };

  const shouldKeepStatic = () => {
    if (!getUserEnabled()) return true;
    return !canPlayVideosInThisContext();
  };

  const syncRootVideoStateAttr = () => {
    if (!document?.documentElement) return;
    const shouldHide = shouldKeepStatic();
    
    // Safety check: ensure we have the element reference even if internal state is cleared
    const el = videoEl || document.getElementById('bgVideo');

    if (shouldHide) {
      document.documentElement.setAttribute('data-home-bg-video', 'off');
      // Direct force hide to ensure it applies even if CSS is lagging or overridden
      if (el) el.style.display = 'none';
    } else {
      document.documentElement.removeAttribute('data-home-bg-video');
      if (el) el.style.display = '';
    }
  };

  const enforceVideoNonInteractive = (el) => {
    if (!el) return;
    el.controls = false;
    el.disablePictureInPicture = true;
    el.setAttribute('tabindex', '-1');
    el.setAttribute('aria-hidden', 'true');
    el.style.pointerEvents = 'none';
    el.style.touchAction = 'none';
    el.style.userSelect = 'none';
  };

  const configurePlayer = (el) => {
    el.loop = false;
    el.muted = true;
    el.playsInline = true;
    el.setAttribute('muted', '');
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    enforceVideoNonInteractive(el);
  };

  const ensureVideoElement = () => {
    videoEl = document.getElementById('bgVideo');
    if (!videoEl) {
        const mediaContainer = document.querySelector('.home-hero__media');
        if (mediaContainer) {
            videoEl = document.createElement('video');
            videoEl.id = 'bgVideo';
            videoEl.className = 'video-bg';
            enforceVideoNonInteractive(videoEl);
            const overlay = mediaContainer.querySelector('.home-hero__overlay');
            if (overlay) {
                mediaContainer.insertBefore(videoEl, overlay);
            } else {
                mediaContainer.appendChild(videoEl);
            }
        }
    }
    if (videoEl) {
      configurePlayer(videoEl);
      videoEl.preload = 'metadata';
      videoEl.setAttribute('autoplay', '');
    }
    return videoEl;
  };

  // Simplified - no longer needed since we use direct src assignment
  // Kept for backward compatibility but returns early
  const ensureSources = () => {
    return { desktop: null, mobile: null };
  };

  const applyNavTheme = (meta) => {
    if (typeof window.setNavLinkContrast === 'function') {
      window.setNavLinkContrast(!!meta?.prefersLightNav);
    }
  };

  const clearVideoSources = (el = videoEl) => {
    if (!el) return;
    el.pause();
    el.removeAttribute('src');
    el.removeAttribute('data-active-src');
    el.querySelectorAll('source').forEach(source => source.removeAttribute('src'));
    el.load();
  };

  const persistIndex = (index) => {
    try {
      sessionStorage.setItem('home_bg_video_index', String(index));
    } catch (e) {
      // Storage may be blocked by browser privacy settings.
    }
  };

  const nextIndex = () => {
    if (!videoPlaylist.length) return -1;
    try {
      const cached = parseInt(sessionStorage.getItem('home_bg_video_index') ?? '-1', 10);
      if (Number.isInteger(cached) && cached >= 0) {
        return (cached + 1) % videoPlaylist.length;
      }
    } catch (e) {
      // ignore
    }
    return Math.floor(Math.random() * videoPlaylist.length);
  };

  const playerListeners = () => [
    ['ended', handleEnded],
    ['playing', playHandler],
    ['pause', pauseHandler],
    ['waiting', waitingHandler],
    ['stalled', stalledHandler],
    ['error', errorHandler],
    ['timeupdate', endFallbackHandler],
  ].filter(([, handler]) => handler);
  const bindPlayer = (el) => playerListeners().forEach(([type, handler]) => el.addEventListener(type, handler));
  const unbindPlayer = (el) => playerListeners().forEach(([type, handler]) => el.removeEventListener(type, handler));

  // The standby player sits behind the current one and loads the next clip, so
  // a switch only has to start a clip that is already there.
  const makeStandby = (el) => {
    el.removeAttribute('id');
    el.removeAttribute('autoplay');
    el.preload = 'auto';
    el.style.zIndex = '0';
    el.addEventListener('error', handleStandbyError);
  };

  const prepareStandby = (meta) => {
    const src = chooseSrc(meta);
    if (!src || standbyEl?.getAttribute('data-active-src') === src) return;
    if (!standbyEl) {
      standbyEl = document.createElement('video');
      standbyEl.className = 'video-bg';
      configurePlayer(standbyEl);
      makeStandby(standbyEl);
      videoEl.after(standbyEl);
    }
    standbyEl.src = src;
    standbyEl.setAttribute('data-active-src', src);
    standbyEl.setAttribute('data-video-key', meta.id);
    standbyEl.load();
  };

  const endHandover = () => {
    handingOver = false;
    isTransitioning = false;
    clearTimeout(transitionTimer);
    standbyEl.removeEventListener('timeupdate', handleStandbyProgress);
  };

  const cancelHandover = () => {
    if (!handingOver) return;
    endHandover();
    standbyEl.pause();
  };

  const releaseStandby = () => {
    cancelHandover();
    if (standbyEl) clearVideoSources(standbyEl);
  };

  const handleStandbyError = () => {
    const wasHandingOver = handingOver;
    failedStandbySrc = standbyEl.getAttribute('data-active-src');
    releaseStandby();
    // Nothing is preloaded now, so this loads the clip in the current player.
    if (wasHandingOver) handleEnded();
  };

  // The current clip keeps moving in front until the next one moves as well.
  // "playing" is too early for that: Firefox sends it before the first frame.
  const startHandover = () => {
    handingOver = true;
    handoverStart = standbyEl.currentTime;
    standbyEl.addEventListener('timeupdate', handleStandbyProgress);
    transitionTimer = setTimeout(completeHandover, HANDOVER_LIMIT_MS);
    standbyEl.play()?.catch?.(err => logHomeBg('standby play failed', err));
  };

  const handleStandbyProgress = () => {
    if (standbyEl.currentTime > handoverStart) completeHandover();
  };

  const completeHandover = () => {
    const previous = videoEl;
    const index = (currentIndex + 1) % videoPlaylist.length;
    endHandover();
    releaseCurrentClip();
    unbindPlayer(previous);

    videoEl = standbyEl;
    videoEl.removeEventListener('error', handleStandbyError);
    videoEl.id = 'bgVideo';
    videoEl.style.zIndex = '';
    standbyEl = previous;
    makeStandby(previous);

    // The previous clip shows through until this one has drawn a frame, so its
    // player is only reused once playback here has moved on.
    bindPlayer(videoEl);
    activeMeta = videoPlaylist[index];
    errorSwapAttempted = false;
    goToIndex(index);
    if (videoEl.paused) attemptPlay('handover');
  };

  // Loading two clips at once would stall the visible one on slow networks.
  const isCurrentClipLoaded = () => {
    const { buffered, currentTime, duration } = videoEl;
    for (let i = 0; i < buffered.length; i += 1) {
      if (buffered.start(i) <= currentTime && buffered.end(i) >= duration - 0.5) return true;
    }
    return false;
  };

  const scheduleNextVideoWarmup = () => {
    if (videoPlaylist.length <= 1 || currentIndex < 0) return;
    const expectedIndex = currentIndex;
    const upcoming = videoPlaylist[(currentIndex + 1) % videoPlaylist.length];
    const src = chooseSrc(upcoming);
    if (!src || scheduledWarmupSrc === src || failedStandbySrc === src) return;
    if (standbyEl?.getAttribute('data-active-src') === src || !isCurrentClipLoaded()) return;
    scheduleIdleTask(() => {
      if (currentIndex !== expectedIndex || !videoEl?.isConnected) {
        scheduledWarmupSrc = null;
        return;
      }
      prepareStandby(upcoming);
      scheduledWarmupSrc = null;
    });
    scheduledWarmupSrc = src;
  };

  const attemptPlay = (label = 'play') => {
    if (!videoEl || !heroInViewport || shouldKeepStatic() || document.hidden) return;
    const el = videoEl;
    const token = lifecycle;
    const isCurrent = () => token === lifecycle && el === videoEl && heroInViewport && !shouldKeepStatic() && !document.hidden;
    const playPromise = el.play();
    if (playPromise?.catch) {
      playPromise.catch(err => {
        if (!isCurrent()) return;
        console.warn('[HomeBackgroundVideo] Autoplay blocked:', err);
        logHomeBg('play failed', { label, err });
        el.muted = true;
        el.setAttribute('muted', '');
        clearTimeout(playFallbackTimer);
        playFallbackTimer = setTimeout(() => {
          playFallbackTimer = null;
          if (!isCurrent() || !el.paused) return;
          el.play().catch(e2 => {
            if (isCurrent()) console.warn('[HomeBackgroundVideo] Retry play failed:', e2);
          });
        }, 200);
      });
    }
  };

  const releaseCurrentClip = () => {
    lifecycle += 1;
    cancelWarmup();
    if (recoveryMetadataHandler) videoEl.removeEventListener('loadedmetadata', recoveryMetadataHandler);
    recoveryMetadataHandler = null;
    needsMediaRecovery = false;
    clearTimeout(playFallbackTimer);
    if (canPlayHandler) videoEl.removeEventListener('canplay', canPlayHandler);
    if (metadataHandler) videoEl.removeEventListener('loadedmetadata', metadataHandler);
  };

  const activateVideo = (meta) => {
    if (!videoEl || !meta || shouldKeepStatic()) return;
    enforceVideoNonInteractive(videoEl);

    const chosenSrc = chooseSrc(meta);
    if (!chosenSrc) return;
    
    // Skip if already active to avoid unnecessary reloads
    const currentActiveSrc = videoEl.getAttribute('data-active-src');
    if (currentActiveSrc === chosenSrc) {
      logHomeBg('skip activate - already active', meta.id);
      return;
    }

    releaseCurrentClip();
    releaseStandby();

    videoEl.src = chosenSrc;
    videoEl.setAttribute('data-active-src', chosenSrc);
    videoEl.setAttribute('data-video-key', meta.id);
    activeMeta = meta;
    errorSwapAttempted = false;

    logHomeBg('activate', meta.id, { chosenSrc });

    videoEl.load();

    try {
      videoEl.currentTime = 0;
    } catch (e) {
      logHomeBg('currentTime reset failed', e);
    }

    if (videoEl.readyState >= 2) {
      attemptPlay('ready');
    } else {
      metadataHandler = () => logHomeBg('loadedmetadata', { duration: videoEl.duration, src: videoEl.currentSrc || videoEl.src });
      canPlayHandler = () => attemptPlay('canplay');
      videoEl.addEventListener('loadedmetadata', metadataHandler, { once: true });
      videoEl.addEventListener('canplay', canPlayHandler, { once: true });
    }

    if (playRetryTimer) clearTimeout(playRetryTimer);
    playRetryTimer = setTimeout(() => {
      if (!videoEl || isTransitioning || !videoEl.paused) return;
      logHomeBg('retry watchdog: forcing play', { currentTime: videoEl.currentTime, duration: videoEl.duration });
      attemptPlay('retry-watchdog');
    }, 1500);

  };

  const goToIndex = (index) => {
    if (!videoPlaylist[index]) return;
    currentIndex = index;
    failedStandbySrc = null;
    persistIndex(index);
    const meta = videoPlaylist[index];
    activateVideo(meta);
    applyNavTheme(meta);
  };

  const handleEnded = () => {
    if (!videoEl || !videoPlaylist.length || isTransitioning || !heroInViewport || shouldKeepStatic() || document.hidden) return;
    isTransitioning = true;
    const upcomingIndex = (currentIndex + 1) % videoPlaylist.length;
    logHomeBg('handleEnded', { currentIndex, nextIndex: upcomingIndex });
    if (failedStandbySrc !== chooseSrc(videoPlaylist[upcomingIndex])) {
      prepareStandby(videoPlaylist[upcomingIndex]);
      startHandover();
      return;
    }
    goToIndex(upcomingIndex);
    transitionTimer = setTimeout(() => { isTransitioning = false; }, 500);
  };

  const handleResize = () => {
    if (currentIndex === -1 || !videoPlaylist[currentIndex] || !heroInViewport || shouldKeepStatic() || document.hidden) return;
    activateVideo(videoPlaylist[currentIndex]);
  };

  const recoverPlayback = () => {
    if (!videoEl || !heroInViewport || shouldKeepStatic() || document.hidden) return;
    handleResize();
    if (needsMediaRecovery || videoEl.error) {
      const el = videoEl;
      const token = ++lifecycle;
      clearTimeout(playFallbackTimer);
      const position = el.currentTime;
      if (recoveryMetadataHandler) el.removeEventListener('loadedmetadata', recoveryMetadataHandler);
      recoveryMetadataHandler = () => {
        if (el !== videoEl || lifecycle !== token || shouldKeepStatic()) return;
        if (Number.isFinite(position) && position > 0 && position < el.duration) {
          try { el.currentTime = position; } catch { /* Browser can reject a seek. */ }
        }
        attemptPlay('reconnected-media');
      };
      el.addEventListener('loadedmetadata', recoveryMetadataHandler, { once: true });
      needsMediaRecovery = false;
      el.load();
    }
    attemptPlay('resume');
  };

  const pausePlayback = () => {
    cancelHandover();
    standbyEl?.pause();
    videoEl.pause();
  };

  const handleVisibilityChange = () => {
    if (!videoEl) return;
    if (document.hidden) {
      pausePlayback();
    } else if (!shouldKeepStatic()) {
      recoverPlayback();
    }
  };

  const observeHeroVisibility = () => {
    heroVisibilityObserver?.disconnect();
    heroVisibilityObserver = null;
    heroInViewport = true;

    const hero = document.querySelector('.home-hero');
    if (!hero || typeof IntersectionObserver !== 'function') return;

    heroVisibilityObserver = new IntersectionObserver((entries) => {
      const entry = entries[0];
      if (!entry || !videoEl) return;
      heroInViewport = entry.isIntersecting;
      if (!heroInViewport) {
        pausePlayback();
      } else if (!document.hidden && !shouldKeepStatic()) {
        recoverPlayback();
      }
    }, { rootMargin: '100px 0px', threshold: 0.01 });
    heroVisibilityObserver.observe(hero);
  };

  const init = () => {
    HomeBackgroundVideoManager.destroy();
    if (!ensureVideoElement()) return;

    // Bind toggle UI whenever Home is (re)rendered
    HomeBackgroundVideoManager.bindToggleUI();

    syncRootVideoStateAttr();

    if (shouldKeepStatic()) {
      clearVideoSources();
      applyNavTheme({ prefersLightNav: false });
      return;
    }

    const startIndex = nextIndex();
    if (startIndex === -1) return;
    goToIndex(startIndex);

    observeHeroVisibility();

    let lastLogTime = 0;
    const throttleLog = (msg, data) => {
      const now = Date.now();
      if (now - lastLogTime > 1000) { // Only log once per second
        logHomeBg(msg, data);
        lastLogTime = now;
      }
    };
    playHandler = () => {
      needsMediaRecovery = false;
      throttleLog('playing', { currentIndex });
      scheduleNextVideoWarmup();
    };
    pauseHandler = () => throttleLog('pause', { currentIndex, src: videoEl?.currentSrc || videoEl?.src });
    waitingHandler = () => throttleLog('waiting', { currentIndex, src: videoEl?.currentSrc || videoEl?.src });
    stalledHandler = () => { needsMediaRecovery = true; throttleLog('stalled', { currentIndex }); };
    errorHandler = () => {
      needsMediaRecovery = true;
      const currentSrc = videoEl?.currentSrc || videoEl?.src;
      logHomeBg('error', { error: videoEl?.error, currentSrc, active: videoEl?.getAttribute('data-active-src') });
      if (!activeMeta || errorSwapAttempted) return;
      const mobileSrc = activeMeta.mobile || activeMeta.desktop;
      const desktopSrc = activeMeta.desktop;
      const matchesMobile = currentSrc && mobileSrc && currentSrc.includes(mobileSrc);
      const matchesDesktop = currentSrc && desktopSrc && currentSrc.includes(desktopSrc);
      const trySwap = (nextSrc, reason) => {
        if (!nextSrc || nextSrc === currentSrc) return;
        errorSwapAttempted = true;
        logHomeBg('error fallback swap', { reason, nextSrc });
        videoEl.src = nextSrc;
        videoEl.setAttribute('data-active-src', nextSrc);
        videoEl.load();
        attemptPlay('error-swap');
      };
      if (matchesMobile && desktopSrc) {
        trySwap(desktopSrc, 'mobile->desktop');
      } else if (matchesDesktop && mobileSrc && mobileSrc !== desktopSrc) {
        trySwap(mobileSrc, 'desktop->mobile');
      }
    };

    // Universal fallback: some browsers (especially mobile) don't reliably fire 'ended'.
    // This persistent timeupdate listener ensures videos always transition.
    endFallbackHandler = function () {
      try {
        if (!videoEl || videoEl.paused || isTransitioning) return;
        const duration = videoEl.duration;
        if (!duration || !isFinite(duration)) return;

        scheduleNextVideoWarmup();
        const timeRemaining = duration - videoEl.currentTime;
        // Trigger transition when less than 1 second remains
        if (timeRemaining <= 1.0 && timeRemaining >= 0) {
          logHomeBg('fallback timeupdate', { currentTime: videoEl.currentTime, duration });
          handleEnded();
        }
      } catch (e) {
        console.warn('[HomeBackgroundVideo] endFallback error', e);
      }
    };
    bindPlayer(videoEl);

    if (!watchdogTimer) {
      lastProgressTime = Date.now();
      lastCurrentTime = 0;
      watchdogTimer = setInterval(() => {
        if (!videoEl || videoEl.paused || isTransitioning) return;
        const duration = videoEl.duration;
        const currentTime = videoEl.currentTime || 0;
        const now = Date.now();
        if (currentTime !== lastCurrentTime) {
          lastCurrentTime = currentTime;
          lastProgressTime = now;
        }

        if (duration && isFinite(duration)) {
          const remaining = duration - currentTime;
          if (remaining <= 1.0 && remaining >= 0) {
            logHomeBg('fallback watchdog near-end', { currentTime, duration });
            handleEnded();
          } else if (currentTime > 0.1 && now - lastProgressTime > 5000) {
            logHomeBg('fallback watchdog stalled', { currentTime, duration });
            handleEnded();
          }
        }
      }, 1000);
    }
    resizeHandler = debounce(() => {
      handleResize();
      // Ensure toggle UI state persists correctly across layout changes
      bindToggleUI(); 
    }, 300);
    window.addEventListener('resize', resizeHandler, { passive: true });
    visibilityHandler = handleVisibilityChange;
    document.addEventListener('visibilitychange', visibilityHandler, { passive: true });
    unsubscribeResume = subscribeToPageResume(recoverPlayback, { minHiddenMs: 0 });
  };

  const destroy = () => {
    unsubscribeResume?.();
    unsubscribeResume = null;
    needsMediaRecovery = false;
    if (videoEl && recoveryMetadataHandler) videoEl.removeEventListener('loadedmetadata', recoveryMetadataHandler);
    recoveryMetadataHandler = null;
    // Invalidate rejected play promises before detaching the media element.
    lifecycle += 1;
    cancelWarmup();
    clearTimeout(playFallbackTimer);
    clearTimeout(transitionTimer);
    playFallbackTimer = null;
    transitionTimer = null;
    isTransitioning = false;
    activeMeta = null;
    releaseStandby();
    standbyEl?.remove();
    standbyEl = null;
    if (videoEl) {
      if (canPlayHandler) videoEl.removeEventListener('canplay', canPlayHandler);
      if (metadataHandler) videoEl.removeEventListener('loadedmetadata', metadataHandler);
      canPlayHandler = null;
      metadataHandler = null;
      clearVideoSources();
      videoEl.pause();
      unbindPlayer(videoEl);
      playHandler = null;
      pauseHandler = null;
      waitingHandler = null;
      stalledHandler = null;
      errorHandler = null;
      endFallbackHandler = null;
    }
    if (playRetryTimer) {
      clearTimeout(playRetryTimer);
      playRetryTimer = null;
    }
    if (watchdogTimer) {
      clearInterval(watchdogTimer);
      watchdogTimer = null;
    }
    if (resizeHandler) {
      window.removeEventListener('resize', resizeHandler);
      resizeHandler.cancel();
      resizeHandler = null;
    }
    if (visibilityHandler) {
      document.removeEventListener('visibilitychange', visibilityHandler);
      visibilityHandler = null;
    }
    heroVisibilityObserver?.disconnect();
    heroVisibilityObserver = null;
    heroInViewport = true;
    scheduledWarmupSrc = null;
    currentIndex = -1;
    videoEl = null;
    applyNavTheme(null);
  };

  let toggleDelegationBound = false;
  const ensureToggleDelegation = () => {
    if (toggleDelegationBound) return;
    toggleDelegationBound = true;

    const handler = (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement)) return;
      if (target.id !== 'homeVideoToggleDesktop' && target.id !== 'homeVideoToggleMobile') return;
      if (target.disabled) return;
      setEnabled(!!target.checked);
    };

    document.addEventListener('change', handler, true);
    document.addEventListener('input', handler, true);
  };

  const bindToggleUI = () => {
    ensureToggleDelegation();
    const desktopToggle = document.getElementById('homeVideoToggleDesktop');
    const mobileToggle = document.getElementById('homeVideoToggleMobile');
    const toggles = [desktopToggle, mobileToggle].filter(Boolean);

    if (!toggles.length) return;

    const enabled = getUserEnabled();
    const canPlay = canPlayVideosInThisContext();
    syncRootVideoStateAttr();

    toggles.forEach((toggle) => {
      toggle.checked = enabled;
      toggle.disabled = !canPlay;
    });
  };

  const setEnabled = (enabled) => {
    setUserEnabled(!!enabled);
    syncRootVideoStateAttr();
    if (enabled) {
      HomeBackgroundVideoManager.init();
    } else {
      HomeBackgroundVideoManager.destroy();
      applyNavTheme({ prefersLightNav: false });
    }

    window.dispatchEvent(new CustomEvent('icue:homeVideoEnabled', {
      detail: { enabled: !!enabled },
    }));

    // Keep both (desktop + mobile) toggles in sync.
    bindToggleUI();
  };

  const isEnabled = () => getUserEnabled();

  return { init, destroy, bindToggleUI, setEnabled, isEnabled, canToggleVideos: canPlayVideosInThisContext };
})();

export default HomeBackgroundVideoManager;

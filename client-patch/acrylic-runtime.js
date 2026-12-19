(() => {
  const root = document.documentElement
  const currentScript = document.currentScript
  const acrylicUrl = currentScript?.dataset?.acrylicUrl
    || (currentScript?.src ? new URL("../background/acrylic-settings.css", currentScript.src).href : null)
  if (!acrylicUrl) return
  const settingsUrl = new URL(acrylicUrl)
  const styleId = "orca-acrylic-settings"
  const canvasId = "oa-bg-canvas"
  const storageKey = "orca-acrylic.chat-state.v1"
  const acrylicBackground = /orca-plugin-image:\/\/installed\/local\.orca-acrylic-background\/([a-f0-9]{64}|[a-f0-9]{32}|dev)\//
  const chatSurfaceSelector = ":is([data-terminal-chat-pane], [data-structured-agent-session-overlay-tab-id], [data-room-overlay-tab-id]) [data-native-chat-root]"
  const layoutPaneSelector = "[data-tab-group-body-id], [data-browser-overlay-tab-id], .pane[data-leaf-id]"
  const neighborTolerance = 28

  let revision = null
  let generation = 0
  let latestToken = ""
  let subscribed = false

  let randomEnabled = false
  let randomSeed = ""
  let randomOpacity = null
  let randomPool = []
  let shuffleBag = []
  let lastPicked = ""
  const assignments = new Map()
  const previousAssignments = new Map()
  const pinnedAssignments = new Map()
  let lastHandledActionSeq = 0
  let pendingActiveAction = null
  let lastFocusedChatKey = ""
  const fallbackKeys = new WeakMap()
  let fallbackSeq = 0

  let chatObserver = null
  let resizeObserver = null
  const observedElements = new Set()
  let listenersAttached = false
  let rafId = 0

  function unwrapCssUrl(value) {
    const trimmed = String(value || "").trim()
    if (!trimmed || trimmed === "none") return ""
    const match = trimmed.match(/^url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]+))\s*\)$/i)
    if (!match) return ""
    const raw = match[1] ?? match[2] ?? match[3] ?? ""
    return raw.replace(/\\(.)/g, "$1").trim()
  }

  function loadPersistedState() {
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (Number.isFinite(parsed?.lastActionSeq)) {
        lastHandledActionSeq = Math.max(0, Math.trunc(parsed.lastActionSeq))
      }
      if (parsed?.pinned && typeof parsed.pinned === "object") {
        for (const [key, entry] of Object.entries(parsed.pinned)) {
          if (!key || !entry || typeof entry !== "object") continue
          if (typeof entry.image !== "string" || !entry.image.startsWith("url(")) continue
          const opacity = Number.isFinite(entry.opacity) ? Math.max(0, Math.min(1, entry.opacity)) : null
          const video = typeof entry.video === "string" && (entry.video.startsWith("file://") || entry.video.startsWith("orca-plugin-image://"))
            ? entry.video
            : ""
          const id = typeof entry.id === "string" ? entry.id : ""
          pinnedAssignments.set(key, { id, image: entry.image, video, opacity })
        }
      }
    } catch {}
  }

  function savePersistedState() {
    try {
      while (pinnedAssignments.size > 200) {
        const oldestKey = pinnedAssignments.keys().next().value
        if (oldestKey === undefined) break
        pinnedAssignments.delete(oldestKey)
      }
      const pinned = {}
      for (const [key, entry] of pinnedAssignments) {
        pinned[key] = entry
      }
      localStorage.setItem(storageKey, JSON.stringify({
        lastActionSeq: lastHandledActionSeq,
        pinned,
      }))
    } catch {}
  }

  function shuffle(items) {
    const copy = items.slice()
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1))
      const tmp = copy[i]
      copy[i] = copy[j]
      copy[j] = tmp
    }
    return copy
  }

  function pickRandomImage(avoidUrl = "") {
    if (!randomPool.length) return ""
    if (randomPool.length === 1) return randomPool[0]
    if (!shuffleBag.length) {
      shuffleBag = shuffle(randomPool)
      const avoid = avoidUrl || lastPicked
      if (avoid && shuffleBag[shuffleBag.length - 1] === avoid) {
        const swap = shuffleBag[0]
        shuffleBag[0] = shuffleBag[shuffleBag.length - 1]
        shuffleBag[shuffleBag.length - 1] = swap
      }
    } else if (avoidUrl && shuffleBag[shuffleBag.length - 1] === avoidUrl && shuffleBag.length > 1) {
      const idx = shuffleBag.findIndex((item) => item !== avoidUrl)
      if (idx !== -1) {
        const swap = shuffleBag[idx]
        shuffleBag[idx] = shuffleBag[shuffleBag.length - 1]
        shuffleBag[shuffleBag.length - 1] = swap
      }
    }
    const chosen = shuffleBag.pop()
    lastPicked = chosen
    return chosen
  }

  function getChatKey(chatRoot) {
    const structured = chatRoot.closest("[data-structured-agent-session-overlay-tab-id]")
    if (structured) {
      const id = structured.getAttribute("data-structured-agent-session-overlay-tab-id")
      if (id) return "structured:" + id
    }
    const room = chatRoot.closest("[data-room-overlay-tab-id]")
    if (room) {
      const id = room.getAttribute("data-room-overlay-tab-id")
      if (id) return "room:" + id
    }
    const terminal = chatRoot.closest("[data-terminal-tab-id]")
    if (terminal) {
      const tabId = terminal.getAttribute("data-terminal-tab-id") || ""
      const leafId = chatRoot.closest("[data-leaf-id]")?.getAttribute("data-leaf-id") || ""
      if (tabId || leafId) return "terminal:" + tabId + ":" + leafId
    }
    let fallback = fallbackKeys.get(chatRoot)
    if (!fallback) {
      fallback = "chat:" + (++fallbackSeq)
      fallbackKeys.set(chatRoot, fallback)
    }
    return fallback
  }

  function isElementVisible(el) {
    if (!el.isConnected) return false
    if (el.closest("[inert]")) return false
    if (typeof el.checkVisibility === "function") {
      if (!el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true })) return false
    }
    const rect = el.getBoundingClientRect()
    return rect.width > 10 && rect.height > 10
  }

  function findChatRootFromTarget(target) {
    if (!(target instanceof Element)) return null
    const direct = target.closest("[data-native-chat-root]")
    if (direct && direct.matches(chatSurfaceSelector)) return direct
    const host = target.closest("[data-structured-agent-session-overlay-tab-id], [data-room-overlay-tab-id], .pane[data-leaf-id], [data-terminal-tab-id]")
    if (!host) return null
    const nested = host.querySelector("[data-native-chat-root]")
    return nested && nested.matches(chatSurfaceSelector) ? nested : null
  }

  function rememberFocusedChat(event) {
    const chatRoot = findChatRootFromTarget(event.target)
    if (!chatRoot || !isElementVisible(chatRoot)) return
    lastFocusedChatKey = getChatKey(chatRoot)
  }

  function resolveActiveChatKey(visiblePanes) {
    if (!visiblePanes.length) return ""
    const activeEl = document.activeElement
    if (activeEl instanceof Element) {
      const activePane = visiblePanes.find((pane) => pane.root === activeEl || pane.root.contains(activeEl))
      if (activePane) {
        lastFocusedChatKey = activePane.key
        return activePane.key
      }
    }
    const focusedGroupPanes = visiblePanes.filter((pane) => !pane.unfocusedSplitGroup)
    if (focusedGroupPanes.length === 1) {
      return focusedGroupPanes[0].key
    }
    if (focusedGroupPanes.length > 1) {
      const remembered = focusedGroupPanes.find((pane) => pane.key === lastFocusedChatKey)
      return remembered ? remembered.key : focusedGroupPanes[0].key
    }
    const rememberedAny = visiblePanes.find((pane) => pane.key === lastFocusedChatKey)
    return rememberedAny ? rememberedAny.key : visiblePanes[0].key
  }

  function verticalOverlap(a, b) {
    return Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
  }

  function horizontalOverlap(a, b) {
    return Math.min(a.right, b.right) - Math.max(a.left, b.left)
  }

  function splitGapFeather(upperBottom, lowerTop) {
    const gap = Math.round(lowerTop - upperBottom)
    if (gap >= 16) return Math.min(48, Math.max(24, gap))
    return 32
  }

  function computeBackgroundTiles(panes, viewportWidth, viewportHeight, obstacles = []) {
    if (!panes.length) return []
    if (panes.length === 1 && !obstacles.length) {
      return [{
        key: panes[0].key,
        image: panes[0].image,
        video: panes[0].video || "",
        opacity: panes[0].opacity,
        left: 0,
        top: 0,
        width: viewportWidth,
        height: viewportHeight,
        featherTop: 0,
        featherBottom: 0,
      }]
    }

    const allPanes = obstacles.length ? [...panes, ...obstacles] : panes
    const tiles = panes.map((pane) => {
      const leftNeighbors = allPanes.filter(
        (other) => other !== pane && other.right <= pane.left + neighborTolerance && verticalOverlap(pane, other) > 10
      )
      const rightNeighbors = allPanes.filter(
        (other) => other !== pane && other.left >= pane.right - neighborTolerance && verticalOverlap(pane, other) > 10
      )
      const topNeighbors = allPanes.filter(
        (other) => other !== pane && other.bottom <= pane.top + neighborTolerance && horizontalOverlap(pane, other) > 10
      )
      const bottomNeighbors = allPanes.filter(
        (other) => other !== pane && other.top >= pane.bottom - neighborTolerance && horizontalOverlap(pane, other) > 10
      )

      const left = leftNeighbors.length
        ? Math.round((Math.max(...leftNeighbors.map((other) => other.right)) + pane.left) / 2)
        : 0
      const right = rightNeighbors.length
        ? Math.round((pane.right + Math.min(...rightNeighbors.map((other) => other.left))) / 2)
        : viewportWidth

      let top = 0
      let featherTop = 0
      if (topNeighbors.length) {
        const nearestBottom = Math.max(...topNeighbors.map((other) => other.bottom))
        const gap = Math.round(pane.top - nearestBottom)
        featherTop = splitGapFeather(nearestBottom, pane.top)
        top = gap >= 16 ? Math.round(nearestBottom + 2) : Math.max(0, Math.round(nearestBottom - featherTop / 2))
      }

      let bottom = viewportHeight
      let featherBottom = 0
      if (bottomNeighbors.length) {
        const nearestTop = Math.min(...bottomNeighbors.map((other) => other.top))
        const gap = Math.round(nearestTop - pane.bottom)
        const overlap = splitGapFeather(pane.bottom, nearestTop)
        bottom = gap >= 16
          ? Math.min(viewportHeight, Math.round(pane.bottom + 2 + overlap))
          : Math.min(viewportHeight, Math.round(pane.bottom + overlap / 2))
        if (bottomNeighbors.every((other) => other.isObstacle === true)) {
          featherBottom = overlap
        }
      }

      return {
        key: pane.key,
        image: pane.image,
        video: pane.video || "",
        opacity: pane.opacity,
        left: Math.max(0, left),
        top: Math.max(0, top),
        width: Math.max(1, right - Math.max(0, left)),
        height: Math.max(1, bottom - Math.max(0, top)),
        featherTop,
        featherBottom,
      }
    })

    tiles.sort((a, b) => (a.top - b.top) || (a.left - b.left))
    return tiles
  }

  function collectNonChatPanes(visiblePanes) {
    const obstacles = []
    const elements = []
    for (const el of document.querySelectorAll(layoutPaneSelector)) {
      if (el.closest("[data-floating-terminal-panel]")) continue
      if (!isElementVisible(el)) continue
      const rect = el.getBoundingClientRect()
      if (rect.width <= 20 || rect.height <= 20) continue
      const overlapsChat = visiblePanes.some(
        (pane) => horizontalOverlap(pane, rect) > 20 && verticalOverlap(pane, rect) > 20
      )
      if (overlapsChat) continue
      const duplicate = obstacles.some(
        (existing) => Math.abs(existing.left - rect.left) < 12
          && Math.abs(existing.top - rect.top) < 12
          && Math.abs(existing.right - rect.right) < 12
          && Math.abs(existing.bottom - rect.bottom) < 12
      )
      if (duplicate) continue
      elements.push(el)
      obstacles.push({
        isObstacle: true,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      })
    }
    return { obstacles, elements }
  }

  function ensureCanvas() {
    if (!document.body) return null
    let canvas = document.getElementById(canvasId)
    if (!canvas) {
      canvas = document.createElement("div")
      canvas.id = canvasId
      canvas.setAttribute("aria-hidden", "true")
      document.body.append(canvas)
    }
    return canvas
  }

  function removeCanvas() {
    document.getElementById(canvasId)?.remove()
    root.removeAttribute("data-oa-has-active-chat-bg")
  }

  function syncResizeTargets(elements) {
    if (typeof ResizeObserver !== "function") return
    if (!resizeObserver) {
      resizeObserver = new ResizeObserver(() => scheduleApply())
    }
    const nextSet = new Set(elements)
    for (const el of observedElements) {
      if (!nextSet.has(el)) {
        resizeObserver.unobserve(el)
        observedElements.delete(el)
      }
    }
    for (const el of nextSet) {
      if (!observedElements.has(el)) {
        resizeObserver.observe(el)
        observedElements.add(el)
      }
    }
  }

  function syncTileVideo(tileEl, videoUrl) {
    const existing = tileEl.querySelector(":scope > video.oa-bg-tile-video")
    if (!videoUrl) {
      if (existing) existing.remove()
      return
    }
    let videoEl = existing
    if (!videoEl) {
      videoEl = document.createElement("video")
      videoEl.className = "oa-bg-tile-video"
      videoEl.muted = true
      videoEl.loop = true
      videoEl.playsInline = true
      videoEl.autoplay = true
      videoEl.disablePictureInPicture = true
      videoEl.disableRemotePlayback = true
      videoEl.preload = "auto"
      videoEl.addEventListener("error", () => videoEl.remove(), { once: true })
      tileEl.append(videoEl)
    }
    if (videoEl.dataset.oaSrc !== videoUrl) {
      videoEl.dataset.oaSrc = videoUrl
      videoEl.src = videoUrl
    }
    const modalOpen = document.body?.hasAttribute("data-modal-overlay-open")
      || document.body?.hasAttribute("data-onboarding-overlay-open")
    if (modalOpen) {
      if (!videoEl.paused) videoEl.pause()
    } else if (videoEl.paused) {
      videoEl.play().catch(() => {})
    }
  }

  function renderTiles(tiles) {
    const canvas = ensureCanvas()
    if (!canvas) return
    while (canvas.childElementCount > tiles.length) {
      canvas.lastElementChild.remove()
    }
    while (canvas.childElementCount < tiles.length) {
      const tileEl = document.createElement("div")
      tileEl.className = "oa-bg-tile"
      canvas.append(tileEl)
    }

    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i]
      const el = canvas.children[i]
      const leftPx = tile.left + "px"
      const topPx = tile.top + "px"
      const widthPx = tile.width + "px"
      const heightPx = tile.height + "px"
      if (el.style.left !== leftPx) el.style.left = leftPx
      if (el.style.top !== topPx) el.style.top = topPx
      if (el.style.width !== widthPx) el.style.width = widthPx
      if (el.style.height !== heightPx) el.style.height = heightPx
      if (tile.image) {
        if (el.style.getPropertyValue("--oa-tile-image") !== tile.image) {
          el.style.setProperty("--oa-tile-image", tile.image)
        }
      } else if (el.style.getPropertyValue("--oa-tile-image")) {
        el.style.removeProperty("--oa-tile-image")
      }
      if (Number.isFinite(tile.opacity)) {
        const opacityText = String(tile.opacity)
        if (el.style.getPropertyValue("--oa-tile-opacity") !== opacityText) {
          el.style.setProperty("--oa-tile-opacity", opacityText)
        }
        if (!el.hasAttribute("data-oa-tile-opacity")) el.setAttribute("data-oa-tile-opacity", "")
      } else {
        if (el.hasAttribute("data-oa-tile-opacity")) el.removeAttribute("data-oa-tile-opacity")
        if (el.style.getPropertyValue("--oa-tile-opacity")) el.style.removeProperty("--oa-tile-opacity")
      }
      if (tile.featherTop > 0) {
        const featherPx = tile.featherTop + "px"
        if (el.style.getPropertyValue("--oa-feather-top") !== featherPx) {
          el.style.setProperty("--oa-feather-top", featherPx)
        }
        if (!el.hasAttribute("data-oa-feather-top")) el.setAttribute("data-oa-feather-top", "")
      } else {
        if (el.hasAttribute("data-oa-feather-top")) el.removeAttribute("data-oa-feather-top")
        if (el.style.getPropertyValue("--oa-feather-top")) el.style.removeProperty("--oa-feather-top")
      }
      if (tile.featherBottom > 0) {
        const featherBottomPx = tile.featherBottom + "px"
        if (el.style.getPropertyValue("--oa-feather-bottom") !== featherBottomPx) {
          el.style.setProperty("--oa-feather-bottom", featherBottomPx)
        }
        if (!el.hasAttribute("data-oa-feather-bottom")) el.setAttribute("data-oa-feather-bottom", "")
      } else {
        if (el.hasAttribute("data-oa-feather-bottom")) el.removeAttribute("data-oa-feather-bottom")
        if (el.style.getPropertyValue("--oa-feather-bottom")) el.style.removeProperty("--oa-feather-bottom")
      }
      syncTileVideo(el, tile.video)
    }
    root.setAttribute("data-oa-has-active-chat-bg", "")
  }

  function processPendingAction(visiblePanes) {
    if (!pendingActiveAction) return
    if (Date.now() > pendingActiveAction.expiresAt) {
      lastHandledActionSeq = Math.max(lastHandledActionSeq, pendingActiveAction.seq)
      pendingActiveAction = null
      savePersistedState()
      return
    }
    if (!visiblePanes.length) return
    const targetKey = resolveActiveChatKey(visiblePanes)
    if (!targetKey) return
    pinnedAssignments.set(targetKey, {
      id: pendingActiveAction.id,
      image: pendingActiveAction.image,
      video: pendingActiveAction.video,
      opacity: pendingActiveAction.opacity,
    })
    lastHandledActionSeq = Math.max(lastHandledActionSeq, pendingActiveAction.seq)
    pendingActiveAction = null
    savePersistedState()
  }

  function applyChatBackgrounds() {
    rafId = 0
    if (!root.hasAttribute("data-orca-acrylic")) {
      syncResizeTargets([])
      removeCanvas()
      return
    }

    const visiblePanes = []
    const visibleRoots = []
    for (const chatRoot of document.querySelectorAll(chatSurfaceSelector)) {
      if (!isElementVisible(chatRoot)) continue
      const rect = chatRoot.getBoundingClientRect()
      const key = getChatKey(chatRoot)
      visibleRoots.push(chatRoot)
      visiblePanes.push({
        key,
        root: chatRoot,
        unfocusedSplitGroup: Boolean(chatRoot.closest("[data-unfocused-split-group]")),
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
      })
    }

    processPendingAction(visiblePanes)
    const { obstacles, elements: obstacleElements } = collectNonChatPanes(visiblePanes)
    syncResizeTargets([...visibleRoots, ...obstacleElements])

    const hasPinnedVisible = visiblePanes.some((pane) => pinnedAssignments.has(pane.key))
    const shouldRenderCanvas = (randomEnabled && randomPool.length > 0) || hasPinnedVisible
    if (!visiblePanes.length || !shouldRenderCanvas) {
      removeCanvas()
      return
    }

    const baseImage = root.style.getPropertyValue("--orca-theme-background-image").trim()
    const baseVideo = document.querySelector(".theme-background-video video")?.getAttribute("src") || ""
    const styledPanes = visiblePanes.map((pane) => {
      const pinned = pinnedAssignments.get(pane.key)
      if (pinned) {
        return {
          ...pane,
          image: pinned.image,
          video: pinned.video || "",
          opacity: pinned.opacity,
        }
      }
      if (randomEnabled && randomPool.length > 0) {
        let image = assignments.get(pane.key)
        if (!image || !randomPool.includes(image)) {
          image = pickRandomImage(previousAssignments.get(pane.key) || "")
          assignments.set(pane.key, image)
        }
        return {
          ...pane,
          image,
          video: "",
          opacity: randomOpacity,
        }
      }
      return {
        ...pane,
        image: baseImage,
        video: baseVideo,
        opacity: null,
      }
    })

    const tiles = computeBackgroundTiles(styledPanes, window.innerWidth, window.innerHeight, obstacles)
    renderTiles(tiles)
  }

  function scheduleApply() {
    if (rafId) return
    rafId = requestAnimationFrame(applyChatBackgrounds)
  }

  function stopChatObservers() {
    if (chatObserver) {
      chatObserver.disconnect()
      chatObserver = null
    }
    if (resizeObserver) {
      resizeObserver.disconnect()
      resizeObserver = null
      observedElements.clear()
    }
    if (listenersAttached) {
      window.removeEventListener("resize", scheduleApply)
      listenersAttached = false
    }
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
  }

  function startChatObservers() {
    if (!document.body) return
    if (!listenersAttached) {
      window.addEventListener("resize", scheduleApply)
      listenersAttached = true
    }
    if (chatObserver) return
    chatObserver = new MutationObserver((mutations) => {
      for (const mut of mutations) {
        const target = mut.target
        if (target instanceof Element) {
          if (target.id === canvasId || target.closest("#" + canvasId)) continue
          if (target.parentElement?.closest("[data-native-chat-root]")) continue
        }
        if (mut.type === "attributes") {
          scheduleApply()
          return
        }
        if (mut.type === "childList" && (mut.addedNodes.length || mut.removedNodes.length)) {
          for (const node of mut.addedNodes) {
            if (node instanceof Element && node.id !== canvasId) {
              scheduleApply()
              return
            }
          }
          for (const node of mut.removedNodes) {
            if (node instanceof Element && node.id !== canvasId) {
              scheduleApply()
              return
            }
          }
        }
      }
    })
    chatObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: [
        "style",
        "class",
        "hidden",
        "inert",
        "data-unfocused-split-group",
        "data-modal-overlay-open",
        "data-onboarding-overlay-open",
        "data-structured-agent-session-overlay-tab-id",
        "data-room-overlay-tab-id",
        "data-terminal-tab-id",
        "data-leaf-id",
      ],
    })
  }

  function syncChatAction(styles) {
    const seq = parseInt(styles.getPropertyValue("--oa-chat-action-seq").trim(), 10) || 0
    if (!seq || seq <= lastHandledActionSeq) return
    const mode = styles.getPropertyValue("--oa-chat-action-mode").trim()
    const id = styles.getPropertyValue("--oa-chat-action-id").trim()
    if (mode === "clear-all") {
      pendingActiveAction = null
      pinnedAssignments.clear()
      lastHandledActionSeq = seq
      savePersistedState()
      return
    }
    if (mode === "remove-id") {
      pendingActiveAction = null
      if (id && id !== "none") {
        for (const [key, entry] of pinnedAssignments) {
          if (entry.id === id) pinnedAssignments.delete(key)
        }
      }
      lastHandledActionSeq = seq
      savePersistedState()
      return
    }
    if (mode === "active") {
      const image = styles.getPropertyValue("--oa-chat-action-image").trim()
      if (!image || !image.startsWith("url(")) {
        lastHandledActionSeq = seq
        savePersistedState()
        return
      }
      const video = unwrapCssUrl(styles.getPropertyValue("--oa-chat-action-video").trim())
      const rawOpacity = parseFloat(styles.getPropertyValue("--oa-chat-action-opacity").trim())
      const opacity = Number.isFinite(rawOpacity) ? Math.max(0, Math.min(1, rawOpacity)) : 1
      pendingActiveAction = {
        seq,
        id: id && id !== "none" ? id : "",
        image,
        video,
        opacity,
        expiresAt: Date.now() + 5000,
      }
    }
  }

  function syncChatConfig() {
    if (!root.hasAttribute("data-orca-acrylic")) {
      randomEnabled = false
      randomOpacity = null
      randomPool = []
      pendingActiveAction = null
      root.removeAttribute("data-oa-random-chat-bg")
      stopChatObservers()
      removeCanvas()
      return
    }
    const styles = getComputedStyle(root)
    const enabled = styles.getPropertyValue("--oa-random-chat-bg").trim() === "1"
    const seed = styles.getPropertyValue("--oa-random-chat-seed").trim()
    const rawRandomOpacity = parseFloat(styles.getPropertyValue("--oa-random-chat-opacity").trim())
    randomOpacity = Number.isFinite(rawRandomOpacity) ? Math.max(0, Math.min(1, rawRandomOpacity)) : null
    const count = Math.max(0, Math.min(500, parseInt(styles.getPropertyValue("--oa-chat-bg-count").trim(), 10) || 0))
    const pool = []
    for (let i = 0; i < count; i++) {
      const value = styles.getPropertyValue("--oa-chat-bg-" + i).trim()
      if (value && value.startsWith("url(")) pool.push(value)
    }

    const active = enabled && pool.length > 0
    const seedChanged = randomSeed !== "" && seed !== randomSeed
    const poolChanged = pool.length !== randomPool.length || pool.some((item, idx) => item !== randomPool[idx])
    randomEnabled = active
    randomSeed = seed
    randomPool = pool

    if (active) {
      if (seedChanged) {
        previousAssignments.clear()
        for (const [key, url] of assignments) previousAssignments.set(key, url)
        assignments.clear()
        shuffleBag = []
      } else if (poolChanged) {
        const valid = new Set(pool)
        for (const [key, url] of assignments) {
          if (!valid.has(url)) assignments.delete(key)
        }
        shuffleBag = shuffleBag.filter((url) => valid.has(url))
      }
      root.setAttribute("data-oa-random-chat-bg", "")
    } else {
      root.removeAttribute("data-oa-random-chat-bg")
    }

    syncChatAction(styles)
    startChatObservers()
    applyChatBackgrounds()
  }

  function loadStylesheet(next) {
    const token = next + "-" + (++generation)
    latestToken = token
    const stylesheet = document.createElement("link")
    stylesheet.rel = "stylesheet"
    settingsUrl.searchParams.set("revision", token)
    stylesheet.href = settingsUrl.href
    stylesheet.addEventListener("load", () => {
      if (revision !== next || token !== latestToken) {
        stylesheet.remove()
        return
      }
      const previous = document.getElementById(styleId)
      if (previous && previous !== stylesheet) previous.remove()
      stylesheet.id = styleId
      syncChatConfig()
    }, { once: true })
    stylesheet.addEventListener("error", () => stylesheet.remove(), { once: true })
    document.head.append(stylesheet)
  }

  function update(force = false) {
    const background = root.style.getPropertyValue("--orca-theme-background-image")
    const match = root.hasAttribute("data-theme-background")
      ? background.match(acrylicBackground)?.[1] ?? null
      : null
    root.toggleAttribute("data-orca-acrylic", Boolean(match))
    if (!match) {
      revision = null
      latestToken = ""
      document.getElementById(styleId)?.remove()
      syncChatConfig()
      return
    }
    if (!force && match === revision && document.getElementById(styleId)) return
    revision = match
    loadStylesheet(match)
  }

  function subscribe() {
    if (subscribed || typeof window.api?.plugins?.onChanged !== "function") return
    subscribed = true
    window.api.plugins.onChanged(() => update(true))
  }

  loadPersistedState()
  document.addEventListener("pointerdown", rememberFocusedChat, true)
  document.addEventListener("focusin", rememberFocusedChat, true)
  new MutationObserver(() => update(false)).observe(root, {
    attributes: true,
    attributeFilter: ["style", "data-theme-background"],
  })
  subscribe()
  window.addEventListener("DOMContentLoaded", () => {
    subscribe()
    if (root.hasAttribute("data-orca-acrylic")) {
      startChatObservers()
      applyChatBackgrounds()
    }
  }, { once: true })
  update(false)
})()

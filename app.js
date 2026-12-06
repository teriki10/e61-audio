;(() => {
  "use strict"
  const $ = (id) => document.getElementById(id)
  const paths = {
    phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10 18h4"/>',
    queue: '<path d="M3 5h14M3 10h10M3 15h7m6-4 5 4-5 4z"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9a2.5 2.5 0 0 1 4.9.4c0 1.8-2.5 2-2.5 4.2m0 3h.01"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    disc: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M6 12a6 6 0 0 1 6-6"/>',
    spectrum: '<path d="M3 11v3m4-8v13m5-16v19m5-15v11m4-8v4"/>',
    sliders:
      '<path d="M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2"/><circle cx="13" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
    repeat:
      '<path d="m16 2 3.5 3.5L16 9M4 12V9a3.5 3.5 0 0 1 3.5-3.5h12M8 22l-3.5-3.5L8 15m12-3v3a3.5 3.5 0 0 1-3.5 3.5h-12"/>',
    prev: '<path d="M6 5v14M18 5l-10 7 10 7z"/>',
    next: '<path d="M18 5v14M6 5l10 7-10 7z"/>',
    play: '<path d="m8 4 12 8-12 8z"/>',
    pause: '<path d="M7 5h3v14H7zM14 5h3v14h-3z"/>',
    flat: '<path d="M3 12h18"/><circle cx="12" cy="12" r="2"/>',
    fm: '<path d="M4.6 5a10 10 0 0 0 0 14m3-11a6.4 6.4 0 0 0 0 8m11.8-11a10 10 0 0 1 0 14m-3-11a6.4 6.4 0 0 1 0 8"/><circle cx="12" cy="12" r="1.5"/>',
    voice: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M6 11a6 6 0 0 0 12 0m-6 7v3m-3 0h6"/>',
    night: '<path d="M20.5 14.5A9 9 0 0 1 9.5 3.5a9 9 0 1 0 11 11z"/>',
    bass: '<rect x="5" y="2.5" width="14" height="19" rx="2"/><circle cx="12" cy="14" r="4"/><path d="M11 6h2"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13m-8 4v5m4-5v5"/>',
  }
  function icon(key) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + paths[key] + "</svg>"
  }
  document.querySelectorAll("[data-icon]").forEach((node) => {
    node.innerHTML = icon(node.dataset.icon)
  })
  const audio = $("audio")
  const engine = new CabinAudio(audio)
  const remoteMode = () => document.body.dataset.mode === "spotify"
  const meter = new CabinMeter($("spectrum"), engine)
  const demo = { id: "demo", title: "Yölinja", url: "./yolinja.mp3" }
  const queue = [demo]
  let current = demo,
    lastObjectUrl = "",
    serial = 0,
    lastMeter = "preview",
    activePreset = "fm"
  let noticeTimer,
    storageDegraded = false,
    importPending = false
  const settingKey = "e61-audio-prefs-v1"
  const presetKeys = ["fm", "flat", "bass", "voice", "night"]
  const frequencies = ["60 Hz", "250 Hz", "1 kHz", "4 kHz", "12 kHz"]
  const time = (sec) =>
    Number.isFinite(sec) ? Math.floor(sec / 60) + ":" + String(Math.floor(sec % 60)).padStart(2, "0") : "–:––"
  const pad = (n) => String(n).padStart(2, "0")
  function say(message) {
    clearTimeout(noticeTimer)
    $("notice").textContent = message
    noticeTimer = setTimeout(() => {
      $("notice").textContent = ""
    }, 6500)
  }
  function saveSettings() {
    try {
      localStorage.setItem(
        settingKey,
        JSON.stringify({
          preset: activePreset,
          gains: engine.gains,
          bypass: engine.bypassed,
          repeat: audio.loop,
        }),
      )
    } catch {}
  }
  function restoreSettings() {
    let data = {}
    try {
      data = JSON.parse(localStorage.getItem(settingKey)) || {}
    } catch {}
    activePreset = presetKeys.includes(data.preset) ? data.preset : "fm"
    engine.setPreset(activePreset)
    if (
      data.preset === "custom" &&
      Array.isArray(data.gains) &&
      data.gains.length === 5 &&
      data.gains.every(Number.isFinite)
    ) {
      data.gains.forEach((value, i) => engine.setBand(i, value))
      activePreset = "custom"
    }
    engine.setBypass(data.bypass === true)
    audio.loop = data.repeat === true
    $("loop").setAttribute("aria-pressed", String(audio.loop))
  }
  function makeControls() {
    for (const key of presetKeys) {
      const option = document.createElement("button")
      option.className = "preset"
      option.dataset.key = key
      option.innerHTML = '<i aria-hidden="true">' + icon(key) + "</i>" + CabinAudio.presets[key].name
      option.addEventListener("click", () => {
        activePreset = key
        engine.setPreset(key)
        engine.setBypass(false)
        drawEQ()
        saveSettings()
      })
      $("presets").append(option)
    }
    frequencies.forEach((frequency, i) => {
      const band = document.createElement("div")
      band.className = "band"
      band.innerHTML =
        '<label for="band' +
        i +
        '"><span class="freq">' +
        frequency +
        '</span><output id="gain' +
        i +
        '" class="gain" for="band' +
        i +
        '"></output></label><input id="band' +
        i +
        '" class="fader" type="range" min="-8" max="8" step="1" aria-label="' +
        frequency +
        ' vahvistus">'
      $("faders").append(band)
      $("band" + i).addEventListener("input", (event) => {
        engine.setBand(i, Number(event.target.value))
        activePreset = "custom"
        engine.setBypass(false)
        drawEQ()
        saveSettings()
      })
    })
  }
  function drawEQ() {
    $("presets")
      .querySelectorAll("button")
      .forEach((button) => button.setAttribute("aria-pressed", String(activePreset === button.dataset.key)))
    $("bypass").setAttribute("aria-pressed", String(!engine.bypassed))
    $("eqState").textContent = engine.bypassed ? "EQ ohitettu" : "EQ käytössä"
    $("profileDesc").textContent = engine.bypassed
      ? "Kuulet kappaleen ilman taajuuskorjausta."
      : CabinAudio.presets[activePreset]?.description || "Oma säätö tallentuu tähän laitteeseen."
    engine.gains.forEach((value, i) => {
      const label = (value > 0 ? "+" : "") + value + " dB"
      $("gain" + i).textContent = label
      $("band" + i).value = value
      $("band" + i).setAttribute("aria-valuetext", label)
    })
  }
  const dbReady = new Promise((resolve, reject) => {
    const request = indexedDB.open("e61-aanipoyta", 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore("tracks", { keyPath: "id" })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error("Tallennus on varattu."))
  })
  async function dbAction(mode, action) {
    const db = await dbReady
    return new Promise((resolve, reject) => {
      const tx = db.transaction("tracks", mode)
      const request = action(tx.objectStore("tracks"))
      tx.oncomplete = () => resolve(request.result)
      tx.onerror = tx.onabort = () => reject(tx.error || request.error)
    })
  }
  function updateTime() {
    const known = Number.isFinite(audio.duration) && audio.duration > 0
    const part = known ? audio.currentTime / audio.duration : 0
    $("seek").disabled = !known
    $("seek").value = Math.round(part * 1000)
    $("seek").style.setProperty("--fill", part * 100 + "%")
    $("seek").setAttribute("aria-valuetext", time(audio.currentTime) + " / " + time(audio.duration))
    $("elapsed").textContent = time(audio.currentTime)
    $("duration").textContent = time(audio.duration)
  }
  function setMeter(mode) {
    lastMeter = mode
    meter.setMode(mode)
    $("monitorMode").textContent = {
      preview: "ESIKATSELU",
      live: "LIVE",
      hold: "PYSÄYTETTY",
      empty: "VALMIINA",
    }[mode]
    $("monitorFoot").textContent = {
      preview: "Yölinja · näyte kohdasta 0:06",
      live: "Soivan äänen spektri",
      hold: "Viimeinen mitattu näyte",
      empty: "Odottaa toistoa",
    }[mode]
    $("monitorFoot").parentElement.parentElement.classList.toggle("live", mode === "live")
  }
  function updatePlay() {
    const playing = !audio.paused && !audio.ended
    const action = playing ? "Tauko" : "Toista"
    $("play").setAttribute("aria-label", action)
    $("play").title = action
    $("play").innerHTML = icon(playing ? "pause" : "play")
    $("playerState").textContent = playing
      ? "Toistetaan"
      : audio.error
        ? "Toistovirhe"
        : audio.ended
          ? "Päättynyt"
          : audio.currentTime > 0
            ? "Tauolla"
            : "Valmiina"
    $("playerState").classList.toggle("active", playing)
    if (!playing && lastMeter === "live") setMeter("hold")
    if ("mediaSession" in navigator && !remoteMode())
      navigator.mediaSession.playbackState = playing ? "playing" : "paused"
  }
  function updateQueue() {
    const here = queue.indexOf(current)
    $("qCount").textContent = queue.length
    $("pos").textContent = pad(here + 1) + " / " + pad(queue.length)
    $("next").disabled = queue.length < 2
    const list = $("queueList")
    list.replaceChildren()
    queue.forEach((track, i) => {
      const li = document.createElement("li")
      li.className = "queue-row"
      const start = document.createElement("button")
      start.className = "queue-track"
      start.setAttribute("aria-current", String(track === current))
      const num = document.createElement("span")
      num.className = "queue-id"
      num.textContent = pad(i + 1)
      const title = document.createElement("span")
      title.className = "queue-text"
      title.textContent = track.title
      start.append(num, title)
      start.onclick = () => {
        $("queueDialog").close()
        if (current !== track) select(track)
        void playTrack()
      }
      li.append(start)
      if (track !== demo) {
        const del = document.createElement("button")
        del.className = "toolbtn"
        del.disabled = importPending
        del.setAttribute("aria-label", "Poista jonosta " + track.title)
        del.innerHTML = icon("trash")
        del.onclick = async () => {
          del.disabled = true
          if (track.saved) {
            try {
              await dbAction("readwrite", (s) => s.delete(track.id))
            } catch {
              say("Poisto epäonnistui. Yritä uudelleen.")
              del.disabled = false
              return
            }
          }
          if (current === track) select(demo)
          queue.splice(queue.indexOf(track), 1)
          updateQueue()
        }
        li.append(del)
      }
      list.append(li)
    })
  }
  function select(track) {
    serial++
    audio.pause()
    current = track
    const oldUrl = lastObjectUrl
    lastObjectUrl = track === demo ? "" : URL.createObjectURL(track.blob)
    audio.src = lastObjectUrl || demo.url
    audio.load()
    if (oldUrl) URL.revokeObjectURL(oldUrl)
    $("title").textContent = track.title
    $("artist").textContent = track === demo ? "E61 Audio" : "Oma musiikkikirjasto"
    $("trackKind").textContent = track === demo ? "TESTIRAITA" : "OMA KAPPALE"
    $("cover").classList.toggle("custom", track !== demo)
    updateMetadata()
    setMeter(track === demo ? "preview" : "empty")
    updatePlay()
    updateQueue()
    updateTime()
  }
  async function playTrack() {
    if (remoteMode()) return
    const attempt = ++serial
    try {
      await engine.play()
      if (attempt === serial && !audio.paused) {
        updatePlay()
        setMeter("live")
      }
    } catch (error) {
      if (attempt !== serial || error.name === "AbortError") return
      audio.pause()
      updatePlay()
      say(
        error.name === "NotAllowedError"
          ? "Käynnistä ääni napauttamalla toistopainiketta."
          : "Toisto epäonnistui. Kokeile MP3-, AAC- tai WAV-tiedostoa.",
      )
    }
  }
  function nextTrack(delta) {
    if (delta < 0 && (audio.currentTime > 3 || queue.length === 1)) {
      if (Number.isFinite(audio.duration)) audio.currentTime = 0
      updateTime()
      return
    }
    if (queue.length < 2) return
    select(queue[(queue.indexOf(current) + delta + queue.length) % queue.length])
    void playTrack()
  }
  async function importFiles(files) {
    if (!files.length || importPending) return
    importPending = true
    $("add").disabled = $("queueAdd").disabled = true
    const records = []
    const base = Date.now()
    try {
      for (const [i, file] of Array.from(files).entries()) {
        if (
          !file.size ||
          (!file.type.startsWith("audio/") && !/\.(mp3|m4a|aac|wav|flac|aiff?|ogg|opus)$/i.test(file.name))
        )
          continue
        const record = {
          id: crypto.randomUUID?.() || base + "-" + i + "-" + Math.random().toString(36).slice(2),
          title: file.name.replace(/\.[^.]+$/, "") || file.name,
          blob: file,
          added: base + i,
        }
        records.push(record)
        queue.push(record)
      }
      if (!records.length) {
        say("Valitse äänitiedosto, esimerkiksi MP3 tai M4A.")
        return
      }
      // Prepare the selected file without unexpectedly interrupting music already playing.
      if (audio.paused) select(records[0])
      else updateQueue()
      for (const row of records) {
        try {
          await dbAction("readwrite", (s) =>
            s.put({ id: row.id, title: row.title, blob: row.blob, added: row.added }),
          )
          row.saved = true
        } catch {
          storageDegraded = true
        }
      }
      if (storageDegraded)
        $("storageNote").textContent =
          "Osa kappaleista on käytössä vain tällä avauskerralla. Tarkista selaimen vapaa tallennustila."
      say(
        records.some((r) => !r.saved)
          ? "Kappaleet lisättiin. Kaikkia ei voitu tallentaa seuraavaa kertaa varten."
          : records.length === 1
            ? "Kappale lisätty jonoon."
            : records.length + " kappaletta lisätty jonoon.",
      )
    } finally {
      importPending = false
      $("add").disabled = $("queueAdd").disabled = false
      updateQueue()
    }
  }
  $("play").onclick = () => {
    if (audio.paused || audio.ended) void playTrack()
    else {
      serial++
      audio.pause()
    }
  }
  $("prev").onclick = () => nextTrack(-1)
  $("next").onclick = () => nextTrack(1)
  $("loop").onclick = () => {
    audio.loop = !audio.loop
    $("loop").setAttribute("aria-pressed", String(audio.loop))
    saveSettings()
  }
  $("bypass").onclick = () => {
    engine.setBypass(!engine.bypassed)
    drawEQ()
    saveSettings()
  }
  $("seek").oninput = (e) => {
    if (Number.isFinite(audio.duration)) {
      audio.currentTime = (audio.duration * Number(e.target.value)) / 1000
      updateTime()
    }
  }
  ;["loadedmetadata", "durationchange", "timeupdate"].forEach((event) =>
    audio.addEventListener(event, updateTime),
  )
  audio.addEventListener("playing", () => {
    updatePlay()
    setMeter("live")
  })
  audio.addEventListener("pause", updatePlay)
  audio.addEventListener("error", () => {
    updatePlay()
    say("Tiedostoa ei voitu toistaa. Tarkista tiedostomuoto ja yhteys.")
  })
  audio.addEventListener("ended", () => {
    const i = queue.indexOf(current)
    if (i + 1 < queue.length) {
      select(queue[i + 1])
      void playTrack()
    } else updatePlay()
  })
  $("add").onclick = () => $("files").click()
  $("queueAdd").onclick = () => {
    $("queueDialog").close()
    $("files").click()
  }
  $("files").onchange = (event) => {
    const files = Array.from(event.target.files)
    event.target.value = ""
    void importFiles(files)
  }
  $("helpOpen").onclick = () => $("helpDialog").showModal()
  $("queueOpen").onclick = () => $("queueDialog").showModal()
  document.querySelectorAll("dialog").forEach((dialog) => {
    dialog.querySelector(".close").onclick = () => dialog.close()
    dialog.onclick = (e) => {
      if (
        e.target === dialog &&
        !(
          e.clientX >= dialog.getBoundingClientRect().left &&
          e.clientX <= dialog.getBoundingClientRect().right &&
          e.clientY >= dialog.getBoundingClientRect().top &&
          e.clientY <= dialog.getBoundingClientRect().bottom
        )
      )
        dialog.close()
    }
  })
  function updateMetadata() {
    if ("mediaSession" in navigator && window.MediaMetadata && !remoteMode())
      navigator.mediaSession.metadata = new MediaMetadata({
        title: current.title,
        artist: current === demo ? "E61 Audio" : "Oma musiikkikirjasto",
        artwork:
          current === demo
            ? [{ src: new URL("yolinja.jpg", document.baseURI).href, type: "image/jpeg" }]
            : [],
      })
  }
  function syncSession() {
    if (!("mediaSession" in navigator)) return
    const actions = {
      play: () => void playTrack(),
      pause: () => audio.pause(),
      previoustrack: () => nextTrack(-1),
      nexttrack: () => nextTrack(1),
    }
    for (const [name, handler] of Object.entries(actions)) {
      try {
        navigator.mediaSession.setActionHandler(name, remoteMode() ? null : handler)
      } catch {}
    }
    if (remoteMode()) {
      navigator.mediaSession.metadata = null
      navigator.mediaSession.playbackState = "none"
    } else {
      updateMetadata()
      updatePlay()
    }
  }
  document.addEventListener("e61modechange", () => {
    if (remoteMode()) {
      serial++
      audio.pause()
    }
    syncSession()
  })
  syncSession()
  async function enableOffline() {
    const state = $("offlineStatus")
    state.textContent = "Offline-tallennus ei ole vielä valmis."
    if (!("serviceWorker" in navigator)) return
    try {
      const registration = await navigator.serviceWorker.register("./sw.js")
      const installing = registration.installing
      installing?.addEventListener("statechange", () => {
        if (installing.state === "redundant" && !registration.active)
          state.textContent = "Offline-tallennus ei onnistunut tällä avauskerralla."
      })
      await navigator.serviceWorker.ready
      state.textContent = "Offline-valmis tällä laitteella. Soitin ja Yölinja avautuvat myös ilman verkkoa."
    } catch {
      state.textContent = "Offline-tallennus ei onnistunut tässä selaimessa."
    }
  }
  restoreSettings()
  makeControls()
  drawEQ()
  select(demo)
  void dbAction("readonly", (s) => s.getAll())
    .then((rows) => {
      queue.push(
        ...rows
          .filter((r) => r.blob instanceof Blob && !queue.some((t) => t.id === r.id))
          .sort((a, b) => a.added - b.added)
          .map((r) => ({ ...r, saved: true })),
      )
      updateQueue()
    })
    .catch(() => {
      $("storageNote").textContent =
        "Selaimen tallennustila ei ole käytettävissä. Tiedostot ovat käytössä tämän avauskerran ajan."
    })
  void enableOffline()
})()

;(() => {
  "use strict"
  const $ = (id) => document.getElementById(id)
  const api = window.SpotifyRemote
  const modeKey = "e61-source"
  const pollMs = 18000
  let remote = false,
    busy = false,
    callbackBusy = false,
    generation = 0,
    timer,
    retryTimer
  let phones = [],
    playback = null,
    selected = "",
    message = ""
  const status = () => api?.getStatus() || { connected: false, redirectUri: new URL("./", location.href).href }
  const returnLink = () => api?.getReturnLink?.() || ""
  const activePhone = () => phones.find((d) => d.id === selected && d.is_active && !d.is_restricted)
  const matches = (data) => !!selected && data?.device?.id === selected && !data.device.is_restricted
  const disallowKey = { play: "resuming", pause: "pausing", next: "skipping_next", previous: "skipping_prev" }
  const allowed = (action, data) => !data?.actions?.disallows?.[disallowKey[action]]
  const candidate = (d) => d?.id && !d.is_restricted && String(d.type).toLowerCase() === "smartphone"

  function contentLink(item) {
    try {
      const url = new URL(item?.external_urls?.spotify)
      if (url.origin === "https://open.spotify.com") return url.href
    } catch {}
    if (/^[A-Za-z0-9]+$/.test(item?.id || "") && ["track", "episode"].includes(item.type)) {
      return "https://open.spotify.com/" + item.type + "/" + item.id
    }
    return ""
  }

  function render() {
    const state = status(),
      returning = !!returnLink()
    $("spSetup").hidden = state.connected && !returning
    $("spConnected").hidden = !state.connected || returning
    $("spReturn").hidden = !returning
    $("spFinish").hidden = !state.hasPending || returning || state.connected
    const configured = !!window.E61SpotifyClientId
    $("spForm").hidden = returning
    $("spInstructions").hidden = returning || configured
    $("spId").hidden = $("spIdLabel").hidden = configured
    $("spSignInHint").hidden = !configured
    if (!returning) {
      $("spManualCopy").hidden = true
      $("spManualCopy").value = ""
    }
    $("spRedirect").textContent = state.redirectUri
    const cooldown = (state.retryAt || 0) - Date.now()
    const waiting = busy || callbackBusy || cooldown > 0
    clearTimeout(retryTimer)
    if (remote && !document.hidden && cooldown > 0) {
      retryTimer = setTimeout(() => {
        render()
        schedule(0)
      }, cooldown + 100)
    }
    $("spConnect").disabled = waiting || !api || !navigator.onLine
    $("spSubmitReturn").disabled = waiting || !navigator.onLine
    $("spRefresh").disabled = waiting || !navigator.onLine
    $("spDevice").disabled = waiting || !phones.length
    $("spDisconnect").disabled = callbackBusy
    const device = phones.find((d) => d.id === selected)
    const current = activePhone() && matches(playback) ? playback : null
    const canControl = !!current && !waiting && navigator.onLine
    const item = current?.item
    $("spState").textContent = current ? (current.is_playing ? "TOISTETAAN" : "TAUOLLA") : "TOISTO"
    $("spTitle").textContent =
      item?.name ||
      (current ? device?.name || "iPhone" : device ? "Aloita toisto iPhonessa" : "Valitse iPhone")
    $("spArtist").textContent =
      item?.artists?.map((a) => a.name).join(", ") ||
      item?.show?.name ||
      (current ? "" : "Avaa Spotify iPhonessa, käynnistä kappale ja päivitä laitteet tästä.")
    const link = item ? contentLink(item) : ""
    $("spLink").hidden = !link
    if (link) $("spLink").href = link
    else $("spLink").removeAttribute("href")
    const toggle = current?.is_playing ? "pause" : "play"
    $("spToggle").textContent = toggle === "pause" ? "Tauko" : "Toista"
    $("spToggle").disabled = !canControl || !allowed(toggle, current)
    $("spPrevious").disabled = !canControl || !allowed("previous", current)
    $("spNext").disabled = !canControl || !allowed("next", current)
    $("spMessage").textContent = !navigator.onLine ? "Spotify-ohjaus tarvitsee verkkoyhteyden." : message
  }

  function updatePhones() {
    const select = $("spDevice")
    select.replaceChildren(new Option(phones.length ? "Valitse puhelin" : "Ei näkyviä puhelimia", ""))
    for (const phone of phones) select.add(new Option(phone.name, phone.id))
    if (!phones.some((phone) => phone.id === selected)) selected = ""
    select.value = selected
  }

  function schedule(delay = pollMs) {
    clearTimeout(timer)
    const state = status()
    if (remote && state.connected && !document.hidden && navigator.onLine && !busy && !callbackBusy) {
      timer = setTimeout(refresh, Math.max(delay, (state.retryAt || 0) - Date.now() + 100))
    }
  }

  function nextPoll() {
    const remaining = playback?.item?.duration_ms - playback?.progress_ms
    if (
      matches(playback) &&
      playback.is_playing &&
      Number.isFinite(playback.progress_ms) &&
      Number.isFinite(remaining)
    ) {
      return Math.max(1500, Math.min(pollMs, remaining + 600))
    }
    return pollMs
  }

  async function refresh() {
    clearTimeout(timer)
    if (!remote || !status().connected || busy || callbackBusy || document.hidden || !navigator.onLine) return
    if (Date.now() < (status().retryAt || 0)) {
      schedule(100)
      return
    }
    busy = true
    const run = generation
    render()
    try {
      // Wait for both operations, including when one fails, before polling again.
      const [deviceResult, playbackResult] = await Promise.allSettled([api.getDevices(), api.getPlayback()])
      if (run !== generation) return
      if (deviceResult.status === "rejected") throw deviceResult.reason
      if (playbackResult.status === "rejected") throw playbackResult.reason
      phones = deviceResult.value.filter(candidate)
      playback = playbackResult.value
      updatePhones()
      message = ""
    } catch (error) {
      if (run === generation) {
        playback = null
        message = error.message || "Spotify-yhteys katkesi."
      }
    } finally {
      busy = false
      render()
      schedule(run === generation ? nextPoll() : 0)
    }
  }

  async function command(action) {
    if (
      busy ||
      !remote ||
      !navigator.onLine ||
      !activePhone() ||
      !matches(playback) ||
      !allowed(action, playback)
    )
      return
    const id = selected,
      run = generation
    clearTimeout(timer)
    busy = true
    render()
    try {
      // Recheck the target after a phone-side device or playback change.
      const fresh = await api.getPlayback()
      if (run !== generation || !remote || id !== selected) return
      playback = fresh
      if (
        !matches(fresh) ||
        !allowed(action, fresh) ||
        (action === "play" && fresh.is_playing) ||
        (action === "pause" && !fresh.is_playing)
      ) {
        message = "Toistotila muuttui iPhonessa. Päivitetään näkymä."
        return
      }
      await api.command(action, id)
      if (run === generation) {
        playback = null
        message = "Päivitetään toistotilaa…"
      }
    } catch (error) {
      if (run === generation) {
        playback = null
        message = error.message || "Toistokomento epäonnistui."
      }
    } finally {
      busy = false
      render()
      schedule(650)
    }
  }

  function switchMode(useRemote) {
    const changed = remote !== useRemote
    remote = useRemote
    if (changed) generation++
    document.body.dataset.mode = remote ? "spotify" : "local"
    $("localMode").setAttribute("aria-pressed", String(!remote))
    $("spMode").setAttribute("aria-pressed", String(remote))
    $("localPanels").hidden = $("queueOpen").hidden = $("add").hidden = remote
    $("spPanel").hidden = !remote
    if (changed) document.dispatchEvent(new Event("e61modechange"))
    try {
      localStorage.setItem(modeKey, remote ? "spotify" : "local")
    } catch {}
    if (changed) playback = null
    render()
    schedule(0)
  }

  async function copy(text) {
    if (!text) return false
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      return false
    }
  }
  $("spCopy").onclick = async () => {
    if (await copy(status().redirectUri)) message = "Paluuosoite kopioitu."
    else {
      const selection = window.getSelection(),
        range = document.createRange()
      range.selectNodeContents($("spRedirect"))
      selection.removeAllRanges()
      selection.addRange(range)
      message = "Osoite on valittu. Kopioi se laitteen Kopioi-toiminnolla."
    }
    render()
  }
  $("spCopyReturn").onclick = async () => {
    const link = returnLink()
    if (!link) message = "Paluulinkki on vanhentunut. Aloita kirjautuminen uudelleen."
    else if (await copy(link)) message = "Paluulinkki kopioitu. Avaa nyt Koti-valikon E61 Audio."
    else {
      const field = $("spManualCopy")
      field.hidden = false
      field.value = link
      field.focus()
      field.select()
      message = "Linkki on valittu. Kopioi se laitteen Kopioi-toiminnolla."
    }
    render()
  }
  $("spFinishForm").onsubmit = async (event) => {
    event.preventDefault()
    if (callbackBusy) return
    callbackBusy = true
    render()
    try {
      await api.finishFromLink($("spReturnInput").value.trim())
      $("spReturnInput").value = ""
      message = ""
    } catch (error) {
      message = error.message || "Kirjautumisen viimeistely epäonnistui."
    } finally {
      callbackBusy = false
      render()
      schedule(0)
    }
  }
  $("spForm").onsubmit = async (event) => {
    event.preventDefault()
    if (callbackBusy || busy) return
    callbackBusy = true
    render()
    try {
      await api.connect($("spId").value.trim())
    } catch (error) {
      message = error.message || "Yhdistäminen epäonnistui."
    } finally {
      callbackBusy = false
      render()
    }
  }
  $("spDisconnect").onclick = () => {
    generation++
    clearTimeout(timer)
    api.disconnect()
    selected = ""
    phones = []
    playback = null
    updatePhones()
    message = "Tilin yhteys katkaistu."
    render()
  }
  $("spDevice").onchange = () => {
    selected = $("spDevice").value
    message = ""
    render()
    schedule(nextPoll())
  }
  $("spToggle").onclick = () => command(playback?.is_playing ? "pause" : "play")
  $("spPrevious").onclick = () => command("previous")
  $("spNext").onclick = () => command("next")
  $("spRefresh").onclick = refresh
  $("localMode").onclick = () => switchMode(false)
  $("spMode").onclick = () => switchMode(true)
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) render()
    schedule(0)
  })
  window.addEventListener("online", () => {
    render()
    schedule(0)
  })
  window.addEventListener("offline", () => {
    generation++
    playback = null
    render()
    clearTimeout(timer)
  })

  async function initialize() {
    const query = new URLSearchParams(location.search)
    const returning = query.has("code") || query.has("error")
    let restored = false
    try {
      restored = localStorage.getItem(modeKey) === "spotify"
    } catch {}
    callbackBusy = true
    switchMode(returning || restored)
    if (api) {
      try {
        await api.handleCallback()
      } catch (error) {
        message = returnLink() ? "" : error.message || "Kirjautuminen epäonnistui."
      }
    } else message = "Spotify-ohjausta ei voitu ladata. Päivitä sivu verkkoyhteydessä."
    $("spId").value = status().clientId || window.E61SpotifyClientId || ""
    callbackBusy = false
    render()
    schedule(0)
  }
  void initialize()
})()
